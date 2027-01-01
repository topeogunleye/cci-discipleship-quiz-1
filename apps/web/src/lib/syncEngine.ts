/**
 * syncEngine.ts — Offline-first CRDT sync loop for DiscipleOS v2.
 *
 * Architecture:
 * 1. Every study action (answer_submitted, review_rated, streak_heartbeat, bookmark_toggled)
 *    is written immediately to IndexedDB (`discipleos-study` -> `events`) and merged into the
 *    canonical log via `study-core` WASM `mergeLogs()` (`merge_event_logs`).
 * 2. Unsynced event IDs are tracked in the IndexedDB `meta` store (`sync_checkpoint`).
 * 3. Whenever the client is online (on boot, after new events, on `online` reconnect, or on
 *    manual sync click), the sync loop pushes unsynced deltas to Supabase (`sync_user_progress`
 *    RPC with optimistic CAS + `schemaVersion: 2` envelope) or an HTTP sync endpoint (`/api/sync`),
 *    merges any remote events back through `study-core` WASM `mergeLogs()`, and persists the
 *    canonical merged log + updated checkpoint to IndexedDB.
 */
import { createClient, type SupabaseClient, type Session } from '@supabase/supabase-js';
import { apiCredentials, apiUrl } from './apiBase';
import {
  canonicalizeLog,
  loadEvents,
  loadMeta,
  mergeLogs,
  reduceLog,
  saveEvents,
  saveMeta,
  type StudyEvent,
} from './studyCore';

export type SyncStateKind = 'offline' | 'syncing' | 'pending' | 'synced' | 'local-only' | 'error';

export interface SyncStatusSnapshot {
  state: SyncStateKind;
  isOnline: boolean;
  pendingCount: number;
  totalEvents: number;
  lastSyncedAt: number | null;
  serverVersion: number;
  deviceId: string;
  accountEmail: string | null;
  supabaseConfigured: boolean;
  videoSessionReady: boolean;
  lastError: string | null;
  hasSyncedBefore: boolean;
  canSync: boolean;
}

export interface SyncCheckpoint {
  version: number;
  lastSyncedAt: number | null;
  syncedEventIds: string[];
  accountEmail?: string | null;
  accountId?: string | null;
}

export interface SyncTransportResult {
  ok: boolean;
  version: number;
  remoteEvents: StudyEvent[];
  unconfigured?: boolean;
  conflict?: boolean;
  error?: string;
}

export interface SyncTransport {
  pullAndPush(params: {
    deviceId: string;
    baseVersion: number;
    deltaEvents: StudyEvent[];
    fullMergedLog: StudyEvent[];
    buildV2Envelope: (
      merged: StudyEvent[],
      existingRemoteData?: unknown,
    ) => Record<string, unknown>;
  }): Promise<SyncTransportResult>;
}

const META_DEVICE_ID = 'sync_device_id';
const META_CHECKPOINT = 'sync_checkpoint';
const META_ACCOUNT_CHECKPOINT_PREFIX = 'sync_checkpoint_account:';
export const AUTH_CONFIG_CACHE_KEY = 'discipleos-auth-config-v1';

const AUTH_CONFIG_TIMEOUT_MS = 6_000;
const HTTP_SYNC_TIMEOUT_MS = 8_000;
const SUPABASE_RPC_TIMEOUT_MS = 10_000;

interface CachedSupabaseAuthConfig {
  configured: true;
  url: string;
  publishableKey: string;
}

function readCachedAuthConfig(): CachedSupabaseAuthConfig | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(AUTH_CONFIG_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedSupabaseAuthConfig> | null;
    if (
      parsed &&
      parsed.configured === true &&
      typeof parsed.url === 'string' &&
      /^https?:\/\/[^/\s]+/i.test(parsed.url) &&
      typeof parsed.publishableKey === 'string' &&
      parsed.publishableKey.trim().length > 0
    ) {
      return {
        configured: true,
        url: parsed.url.trim(),
        publishableKey: parsed.publishableKey.trim(),
      };
    }
  } catch {
    // Ignore storage read errors
  }
  return null;
}

function writeCachedAuthConfig(cfg: CachedSupabaseAuthConfig | null): void {
  if (typeof localStorage === 'undefined') return;
  try {
    if (!cfg) {
      localStorage.removeItem(AUTH_CONFIG_CACHE_KEY);
    } else {
      localStorage.setItem(AUTH_CONFIG_CACHE_KEY, JSON.stringify(cfg));
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function isTransientNetworkFetchError(err: unknown): boolean {
  if (!err) return false;
  if (typeof DOMException !== 'undefined' && err instanceof DOMException && err.name === 'AbortError') {
    return true;
  }
  const name = typeof (err as { name?: unknown }).name === 'string' ? (err as { name: string }).name : '';
  if (name === 'AbortError' || name === 'TimeoutError') return true;
  const msg =
    typeof err === 'string'
      ? err
      : err instanceof Error
        ? err.message
        : String((err as { message?: unknown }).message ?? '');
  return (
    /^(load failed|failed to fetch|network request failed|networkerror|the operation was aborted\.?)$/i.test(
      msg.trim(),
    ) ||
    /fetch(?:ing)? failed|networkerror when attempting to fetch|aborted due to timeout|signal is aborted/i.test(
      msg,
    )
  );
}

export function formatSyncErrorMessage(raw: unknown): string {
  const msg =
    typeof raw === 'string'
      ? raw.trim()
      : raw instanceof Error
        ? raw.message.trim()
        : '';
  if (!msg) return 'Unable to sync right now. Your progress remains saved on this device.';
  if (isTransientNetworkFetchError(raw)) {
    return 'Could not reach cloud backup right now. Your study records remain saved on this device.';
  }
  return msg;
}

async function fetchWithTimeout(
  fetcher: typeof fetch,
  input: RequestInfo | URL,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || typeof AbortController === 'undefined') {
    return fetcher(input, init);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetcher(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function withPromiseTimeout<T>(promise: PromiseLike<T>, timeoutMs: number): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return await promise;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error('Sync request timed out');
      err.name = 'TimeoutError';
      reject(err);
    }, timeoutMs);
  });
  try {
    return await Promise.race([Promise.resolve(promise), timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function emptyCheckpoint(
  accountEmail: string | null = null,
  accountId: string | null = null,
): SyncCheckpoint {
  return {
    version: 0,
    lastSyncedAt: null,
    syncedEventIds: [],
    accountEmail,
    accountId,
  };
}

function accountCheckpointKey(accountId: string): string {
  return `${META_ACCOUNT_CHECKPOINT_PREFIX}${accountId}`;
}

function deriveAccountId(session: Session | null): string | null {
  if (!session?.user) return null;
  const raw = session.user.id || session.user.email || '';
  const trimmed = raw.trim().toLowerCase();
  return trimmed || null;
}

function generateDeviceId(): string {
  const bytes = new Uint8Array(8);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `web-${hex}`;
}

const MAX_PROGRESS_DOC_BYTES = 5 * 1024 * 1024; // Matches Supabase sync_user_progress 5 MB cap

function asPlainObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function pickLatestIsoDate(a: unknown, b: string | null): string | null {
  const isoA = typeof a === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(a) ? a : null;
  if (!isoA) return b;
  if (!b) return isoA;
  return isoA >= b ? isoA : b;
}

/**
 * Build a Supabase `user_progress` snapshot compatible with the existing v1 RPC validator
 * (`p_data ->> 'schemaVersion' = '2'`) while carrying the v2 CRDT `v2EventLog` AND
 * preserving all legacy v1 deck progress, `completedToday`, `streak`, `deviceCounters`,
 * and any extra fields already stored in `existingRemoteData`.
 */
export function buildSupabaseProgressEnvelope(
  mergedLog: StudyEvent[],
  deviceId: string,
  existingRemoteData?: unknown,
): Record<string, unknown> {
  const remoteRoot = asPlainObject(existingRemoteData);
  const remoteProgress = asPlainObject(remoteRoot.progress);
  const remoteCompletedToday = asPlainObject(remoteRoot.completedToday);
  const remoteStreak = asPlainObject(remoteRoot.streak);
  const remoteDeviceCounters = asPlainObject(remoteRoot.deviceCounters);

  const state = reduceLog(mergedLog);
  const progressByDeck: Record<string, unknown> = { ...remoteProgress };
  const v2Cards: Record<string, unknown> = {};

  for (const [cardId, card] of Object.entries(state.cards)) {
    v2Cards[cardId] = {
      attempts: card.attempts,
      misses: Math.max(0, card.attempts - card.correct),
      lastSeen: card.last_review_ms ?? card.last_answer_ms ?? 0,
      dueAt: card.due_at_ms ?? 0,
      stability: card.stability ?? null,
      difficulty: card.difficulty ?? null,
    };
  }
  if (Object.keys(v2Cards).length > 0 || progressByDeck['v2-fsrs']) {
    progressByDeck['v2-fsrs'] = { cards: v2Cards, best: null };
  }

  const completedToday: Record<string, unknown> = { ...remoteCompletedToday };
  for (const day of state.streak_days) {
    if (typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)) {
      completedToday[day] = true;
    }
  }

  const v2LastStreakDate =
    state.streak_days.length > 0 ? state.streak_days[state.streak_days.length - 1] : null;
  const lastStreakDate = pickLatestIsoDate(remoteStreak.lastStreakDate, v2LastStreakDate);

  return {
    ...remoteRoot,
    schemaVersion: 2,
    progress: progressByDeck,
    completedToday,
    streak: {
      ...remoteStreak,
      lastStreakDate,
    },
    deviceCounters: {
      ...remoteDeviceCounters,
      [deviceId]: { events: mergedLog.length },
    },
    v2EventLog: mergedLog,
  };
}

/** Extract v2 CRDT events from a remote Supabase `user_progress` JSONB document. */
export function extractRemoteEvents(remoteData: unknown): StudyEvent[] {
  if (!remoteData || typeof remoteData !== 'object') return [];
  const doc = remoteData as Record<string, unknown>;
  if (Array.isArray(doc.v2EventLog)) {
    return doc.v2EventLog as StudyEvent[];
  }
  return [];
}

/**
 * Default transport that tries:
 * 1. Authenticated Supabase RPC (`get_user_progress` + `sync_user_progress`) when signed in.
 * 2. Fallback HTTP delta endpoint `POST /api/sync` (used by lightweight edge deployments and E2E).
 */
export class DefaultSyncTransport implements SyncTransport {
  private supabase: SupabaseClient | null = null;
  private session: Session | null = null;
  private fetcher: typeof fetch;
  private syncEndpoint: string;
  private timeoutMs: number;

  constructor(opts: { fetcher?: typeof fetch; syncEndpoint?: string; timeoutMs?: number } = {}) {
    this.fetcher = opts.fetcher ?? ((input, init) => globalThis.fetch(input, init));
    this.syncEndpoint = opts.syncEndpoint ?? apiUrl('/api/sync');
    this.timeoutMs = opts.timeoutMs ?? HTTP_SYNC_TIMEOUT_MS;
  }

  setSupabase(client: SupabaseClient | null, session: Session | null): void {
    this.supabase = client;
    this.session = session;
  }

  async pullAndPush(params: {
    deviceId: string;
    baseVersion: number;
    deltaEvents: StudyEvent[];
    fullMergedLog: StudyEvent[];
    buildV2Envelope: (
      merged: StudyEvent[],
      existingRemoteData?: unknown,
    ) => Record<string, unknown>;
  }): Promise<SyncTransportResult> {
    // Path 1: Authenticated Supabase RPC with optimistic CAS
    if (this.supabase && this.session) {
      let readRes: { data: unknown; error: { message: string } | null };
      try {
        readRes = await withPromiseTimeout(
          this.supabase.rpc('get_user_progress'),
          SUPABASE_RPC_TIMEOUT_MS,
        );
      } catch (err) {
        return {
          ok: false,
          version: params.baseVersion,
          remoteEvents: [],
          error: formatSyncErrorMessage(err),
        };
      }
      if (readRes.error) {
        return {
          ok: false,
          version: params.baseVersion,
          remoteEvents: [],
          error: formatSyncErrorMessage(readRes.error.message),
        };
      }
      const remoteDoc = (readRes.data as { version?: number; data?: unknown } | null) ?? {
        version: 0,
        data: null,
      };
      const remoteVersion = Number.isInteger(remoteDoc.version) ? Number(remoteDoc.version) : 0;
      const remoteEvents = extractRemoteEvents(remoteDoc.data);
      const merged = mergeLogs(params.fullMergedLog, remoteEvents);
      const envelope = params.buildV2Envelope(merged, remoteDoc.data);
      const encodedBytes = new TextEncoder().encode(JSON.stringify(envelope)).byteLength;
      if (encodedBytes > MAX_PROGRESS_DOC_BYTES) {
        return {
          ok: false,
          version: remoteVersion,
          remoteEvents,
          error: 'Study progress backup exceeds the 5 MB cloud storage limit.',
        };
      }

      let writeRes: { data: unknown; error: { message: string } | null };
      try {
        writeRes = await withPromiseTimeout(
          this.supabase.rpc('sync_user_progress', {
            p_expected_version: remoteVersion,
            p_data: envelope,
          }),
          SUPABASE_RPC_TIMEOUT_MS,
        );
      } catch (err) {
        return {
          ok: false,
          version: remoteVersion,
          remoteEvents,
          error: formatSyncErrorMessage(err),
        };
      }
      if (writeRes.error) {
        return {
          ok: false,
          version: remoteVersion,
          remoteEvents,
          error: formatSyncErrorMessage(writeRes.error.message),
        };
      }
      const payload = writeRes.data as { ok?: boolean; version?: number; data?: unknown } | null;
      if (payload?.ok === true) {
        return {
          ok: true,
          version: Number(payload.version ?? remoteVersion + 1),
          remoteEvents: extractRemoteEvents(payload.data),
        };
      }
      return {
        ok: false,
        conflict: true,
        version: Number(payload?.version ?? remoteVersion),
        remoteEvents: extractRemoteEvents(payload?.data),
      };
    }

    // Path 2: HTTP Delta Sync endpoint (/api/sync)
    try {
      const res = await fetchWithTimeout(
        this.fetcher,
        this.syncEndpoint,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          cache: 'no-store',
          body: JSON.stringify({
            schemaVersion: 2,
            deviceId: params.deviceId,
            baseVersion: params.baseVersion,
            deltaEvents: params.deltaEvents,
          }),
        },
        this.timeoutMs,
      );
      if (res.status === 404 || res.status === 405 || res.status === 501) {
        return {
          ok: false,
          version: params.baseVersion,
          remoteEvents: [],
          unconfigured: true,
        };
      }
      const contentType = res.headers?.get?.('content-type') ?? '';
      let parsedBody: unknown = null;
      let jsonValid = false;
      try {
        parsedBody = await res.json();
        jsonValid = Boolean(parsedBody && typeof parsedBody === 'object' && !Array.isArray(parsedBody));
      } catch {
        jsonValid = false;
      }
      // Static hosts (e.g. SPA HTML fallback) or non-JSON endpoints returning 200 OK
      // without a structured sync payload must be treated as unconfigured, never as synced!
      if (res.ok && (!jsonValid || (contentType && !/json/i.test(contentType)))) {
        return {
          ok: false,
          version: params.baseVersion,
          remoteEvents: [],
          unconfigured: true,
        };
      }
      const json = (jsonValid ? parsedBody : {}) as {
        ok?: boolean;
        version?: number;
        remoteEvents?: StudyEvent[];
        conflict?: boolean;
        error?: string;
      };
      if (!res.ok) {
        return {
          ok: false,
          version: Number(json.version ?? params.baseVersion),
          remoteEvents: Array.isArray(json.remoteEvents) ? json.remoteEvents : [],
          conflict: res.status === 409 || Boolean(json.conflict),
          error: formatSyncErrorMessage(json.error || `Sync failed (${res.status})`),
        };
      }
      if (json.ok !== true) {
        return {
          ok: false,
          version: params.baseVersion,
          remoteEvents: [],
          unconfigured: json.ok === undefined && !json.error && !json.conflict,
          conflict: Boolean(json.conflict),
          error: json.error ? formatSyncErrorMessage(json.error) : undefined,
        };
      }
      return {
        ok: true,
        version: Number(json.version ?? params.baseVersion + 1),
        remoteEvents: Array.isArray(json.remoteEvents) ? json.remoteEvents : [],
      };
    } catch (err) {
      // If no authenticated session exists and `/api/sync` could not even be reached
      // (e.g. transient edge/DNS timeout on a static deployment without `/api/sync`),
      // fall back cleanly to local-only device storage instead of alarming a guest with
      // a red "Failed to fetch" banner.
      if (!this.session && isTransientNetworkFetchError(err)) {
        return {
          ok: false,
          version: params.baseVersion,
          remoteEvents: [],
          unconfigured: true,
        };
      }
      return {
        ok: false,
        version: params.baseVersion,
        remoteEvents: [],
        error: formatSyncErrorMessage(err),
      };
    }
  }
}

const VIDEO_SESSION_RENEWAL_MS = 4 * 60 * 1000;

export class OfflineSyncController {
  private deviceId = 'web-local';
  private checkpoint: SyncCheckpoint = emptyCheckpoint();
  private eventLog: StudyEvent[] = [];
  private isOnline: boolean;
  private syncing = false;
  private localOnly = false;
  private lastError: string | null = null;
  private supabaseClient: SupabaseClient | null = null;
  private currentSession: Session | null = null;
  private accountEmail: string | null = null;
  private accountId: string | null = null;
  private sessionEpoch = 0;
  private authChecked = false;
  private authAttempted = false;
  private authDiscoveryFailed = false;
  private authSubscription: { unsubscribe: () => void } | null = null;
  private authConfigTimeoutMs: number;
  private supabaseConfigured = false;
  private videoSessionReady = false;
  private playbackTickets = new Map<string, { ticket: string; expiresAt: number }>();
  private playbackTicketRequests = new Map<string, Promise<string | null>>();
  private videoRenewalTimer: ReturnType<typeof setInterval> | null = null;
  private transport: SyncTransport;
  private listeners = new Set<(status: SyncStatusSnapshot, log: StudyEvent[]) => void>();
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private onlineHandler: (() => void) | null = null;
  private offlineHandler: (() => void) | null = null;

  constructor(
    opts: { transport?: SyncTransport; isOnline?: boolean; authConfigTimeoutMs?: number } = {},
  ) {
    this.transport = opts.transport ?? new DefaultSyncTransport();
    this.authConfigTimeoutMs = opts.authConfigTimeoutMs ?? AUTH_CONFIG_TIMEOUT_MS;
    this.isOnline =
      opts.isOnline !== undefined
        ? opts.isOnline
        : typeof navigator === 'undefined'
          ? true
          : navigator.onLine;

    if (typeof window !== 'undefined' && opts.isOnline === undefined) {
      this.onlineHandler = () => {
        this.isOnline = true;
        this.lastError = null;
        if (!this.supabaseConfigured) {
          this.localOnly = false;
        }
        this.emit();
        void this.handleOnlineRecovery();
      };
      this.offlineHandler = () => {
        this.isOnline = false;
        this.emit();
      };
      window.addEventListener('online', this.onlineHandler);
      window.addEventListener('offline', this.offlineHandler);
    }
  }

  private canSyncNow(): boolean {
    if (!this.authChecked) return false;
    if (this.supabaseConfigured) {
      return Boolean(this.accountEmail && this.accountId);
    }
    return !this.localOnly;
  }

  private hasVerifiedSyncEvidence(): boolean {
    const ts = this.checkpoint.lastSyncedAt;
    if (ts === null || !Number.isFinite(ts)) return false;
    if (this.supabaseConfigured) {
      if (!this.accountEmail || !this.accountId) return false;
      const matchesEmail =
        (this.checkpoint.accountEmail ?? '').toLowerCase() === this.accountEmail.toLowerCase();
      const matchesId =
        this.checkpoint.accountId !== undefined && this.checkpoint.accountId !== null
          ? this.checkpoint.accountId === this.accountId
          : matchesEmail;
      return matchesEmail && matchesId;
    }
    // Non-Supabase custom HTTP sync transport (e.g. local/edge /api/sync)
    return !this.checkpoint.accountEmail && !this.checkpoint.accountId;
  }

  getDeviceId(): string {
    return this.deviceId;
  }

  getEventLog(): StudyEvent[] {
    return this.eventLog;
  }

  getPendingEvents(): StudyEvent[] {
    const syncedSet = new Set(this.checkpoint.syncedEventIds);
    return this.eventLog.filter((ev) => !syncedSet.has(ev.id));
  }

  getStatus(): SyncStatusSnapshot {
    const canSync = this.canSyncNow();
    const hasSyncedBefore = this.hasVerifiedSyncEvidence();
    const pendingCount = this.getPendingEvents().length;
    const isGuestWithCloudAuth = this.supabaseConfigured && !this.accountEmail;

    let state: SyncStateKind;
    if (!this.isOnline) {
      state = 'offline';
    } else if (isGuestWithCloudAuth) {
      state = 'local-only';
    } else if (this.syncing) {
      state = 'syncing';
    } else if (this.lastError) {
      state = 'error';
    } else if (!canSync) {
      state = 'local-only';
    } else if (pendingCount > 0) {
      state = 'pending';
    } else if (hasSyncedBefore) {
      state = 'synced';
    } else if (this.accountEmail) {
      // Signed in, online, 0 pending, but no verified sync has completed yet for this account.
      state = 'pending';
    } else {
      // Unauthenticated local session with no prior sync evidence.
      state = 'local-only';
    }

    return {
      state,
      isOnline: this.isOnline,
      pendingCount,
      totalEvents: this.eventLog.length,
      lastSyncedAt: hasSyncedBefore ? this.checkpoint.lastSyncedAt : null,
      serverVersion: hasSyncedBefore ? this.checkpoint.version : 0,
      deviceId: this.deviceId,
      accountEmail: this.accountEmail,
      supabaseConfigured: this.supabaseConfigured,
      videoSessionReady: this.videoSessionReady,
      lastError: isGuestWithCloudAuth ? null : this.lastError,
      hasSyncedBefore,
      canSync,
    };
  }

  subscribe(listener: (status: SyncStatusSnapshot, log: StudyEvent[]) => void): () => void {
    this.listeners.add(listener);
    listener(this.getStatus(), this.eventLog);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snap = this.getStatus();
    for (const listener of this.listeners) {
      listener(snap, this.eventLog);
    }
  }

  /**
   * Hydrate persisted device ID, sync checkpoint, and event log from IndexedDB,
   * attach online/offline listeners, and optionally initialize Supabase auth.
   */
  async init(opts: { initSupabase?: boolean } = {}): Promise<StudyEvent[]> {
    if (typeof indexedDB !== 'undefined') {
      const savedId = await loadMeta<string>(META_DEVICE_ID).catch(() => null);
      if (savedId) {
        this.deviceId = savedId;
      } else {
        this.deviceId = generateDeviceId();
        await saveMeta(META_DEVICE_ID, this.deviceId).catch(() => {});
      }

      const savedCp = await loadMeta<SyncCheckpoint>(META_CHECKPOINT).catch(() => null);
      if (
        savedCp &&
        Array.isArray(savedCp.syncedEventIds) &&
        !savedCp.accountEmail &&
        !savedCp.accountId
      ) {
        this.checkpoint = savedCp;
      }

      const persisted = await loadEvents().catch(() => []);
      this.eventLog = canonicalizeLog(persisted);
    } else {
      this.deviceId = generateDeviceId();
    }

    this.emit();

    if (opts.initSupabase !== false) {
      this.authAttempted = true;
      await this.initSupabaseAuth();
    } else {
      this.authChecked = true;
      this.emit();
    }

    if (this.isOnline && this.canSyncNow() && this.getPendingEvents().length > 0) {
      void this.syncNow();
    }

    return this.eventLog;
  }

  private async activateSupabaseConfig(cfg: CachedSupabaseAuthConfig): Promise<void> {
    this.supabaseConfigured = true;
    this.authDiscoveryFailed = false;
    if (this.authSubscription) {
      this.authSubscription.unsubscribe();
      this.authSubscription = null;
    }
    if (typeof indexedDB !== 'undefined') {
      // Purge any legacy unauthenticated `/api/sync` checkpoint so cloud-auth deployments
      // never leak a stale device-level `lastSyncedAt` timestamp.
      await saveMeta(META_CHECKPOINT, emptyCheckpoint(null, null)).catch(() => {});
    }
    this.supabaseClient = createClient(cfg.url, cfg.publishableKey, {
      auth: { autoRefreshToken: true, persistSession: true, detectSessionInUrl: true },
    });
    const { data } = await this.supabaseClient.auth.getSession();
    this.authChecked = true;
    await this.applySession(data.session ?? null);
    const sub = this.supabaseClient.auth.onAuthStateChange((_ev, session) => {
      void this.applySession(session ?? null);
    });
    this.authSubscription = sub?.data?.subscription ?? null;
  }

  private async initSupabaseAuth(): Promise<void> {
    const cachedCfg = readCachedAuthConfig();
    if (!this.isOnline || typeof fetch === 'undefined') {
      if (cachedCfg && !this.supabaseConfigured) {
        try {
          await this.activateSupabaseConfig(cachedCfg);
          return;
        } catch {
          // Fall through to offline-first local state
        }
      }
      this.authChecked = true;
      this.emit();
      return;
    }

    let fallbackCfg: CachedSupabaseAuthConfig | null = cachedCfg;
    try {
      const res = await fetchWithTimeout(
        (input, init) => fetch(input, init),
        apiUrl('/api/auth/config'),
        {
          cache: 'no-store',
          credentials: apiCredentials(),
        },
        this.authConfigTimeoutMs,
      );
      if (res.ok) {
        const cfg = (await res.json()) as {
          configured?: boolean;
          url?: string;
          publishableKey?: string;
        };
        if (cfg.configured === false) {
          // Backend explicitly confirmed cloud auth is disabled in this environment.
          writeCachedAuthConfig(null);
          this.authDiscoveryFailed = false;
          return;
        }
        if (cfg.configured && cfg.url && cfg.publishableKey) {
          const validCfg: CachedSupabaseAuthConfig = {
            configured: true,
            url: cfg.url.trim(),
            publishableKey: cfg.publishableKey.trim(),
          };
          writeCachedAuthConfig(validCfg);
          await this.activateSupabaseConfig(validCfg);
          return;
        }
      } else {
        this.authDiscoveryFailed = true;
      }
    } catch {
      // `/api/auth/config` timed out or failed (e.g. ISP edge timeout to pages.dev).
      this.authDiscoveryFailed = true;
    } finally {
      if (!this.supabaseConfigured && fallbackCfg && this.authDiscoveryFailed) {
        try {
          await this.activateSupabaseConfig(fallbackCfg);
        } catch {
          // Remain offline-first if cached client bootstrap fails
        }
      }
      if (!this.supabaseConfigured && this.authDiscoveryFailed && this.transport instanceof DefaultSyncTransport) {
        // Do not probe `/api/sync` when `/api/auth/config` itself could not be reached.
        this.localOnly = true;
      }
      if (!this.authChecked) {
        this.authChecked = true;
        this.emit();
      }
    }
  }

  private async handleOnlineRecovery(): Promise<void> {
    if (this.authAttempted && !this.supabaseConfigured && this.authDiscoveryFailed) {
      await this.initSupabaseAuth();
    }
    if (this.currentSession) {
      void this.renewVideoSession();
    }
    if (this.canSyncNow()) {
      void this.syncNow();
    }
  }

  private stopVideoRenewalTimer(): void {
    if (this.videoRenewalTimer) {
      clearInterval(this.videoRenewalTimer);
      this.videoRenewalTimer = null;
    }
  }

  private startVideoRenewalTimer(): void {
    this.stopVideoRenewalTimer();
    if (typeof setInterval === 'undefined') return;
    this.videoRenewalTimer = setInterval(() => {
      if (this.isOnline && this.currentSession?.access_token) {
        void this.renewVideoSession();
      }
    }, VIDEO_SESSION_RENEWAL_MS);
  }

  async renewVideoSession(): Promise<boolean> {
    if (!this.isOnline || !this.currentSession?.access_token) return this.videoSessionReady;
    let activeSession: Session | null = this.currentSession;
    if (this.supabaseClient) {
      try {
        const { data } = await this.supabaseClient.auth.getSession();
        if (data.session?.access_token) {
          activeSession = data.session;
          this.currentSession = data.session;
        }
      } catch {
        // Keep current in-memory token on transient Supabase read errors
      }
    }
    await this.syncVideoSessionCookie(activeSession);
    return this.videoSessionReady;
  }

  async preparePlaybackTicket(videoId: string, force = false): Promise<string | null> {
    if (
      typeof fetch === 'undefined' ||
      !this.isOnline ||
      !videoId ||
      !/^[A-Za-z0-9._-]{1,120}$/.test(videoId) ||
      !this.currentSession?.access_token
    ) {
      return null;
    }
    const now = Math.floor(Date.now() / 1000);
    const cached = this.playbackTickets.get(videoId);
    if (!force && cached && cached.expiresAt > now + 60) {
      return cached.ticket;
    }
    const inflight = this.playbackTicketRequests.get(videoId);
    if (!force && inflight) return inflight;

    const epoch = this.sessionEpoch;
    const token = this.currentSession.access_token;
    const req: Promise<string | null> = (async (): Promise<string | null> => {
      try {
        const res = await fetch(apiUrl('/api/auth/session'), {
          method: 'POST',
          credentials: apiCredentials(),
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ accessToken: token, videoId }),
        });
        if (epoch !== this.sessionEpoch) return null;
        if (res.status === 401 || res.status === 403) {
          this.videoSessionReady = false;
          this.playbackTickets.clear();
          this.emit();
          return null;
        }
        if (!res.ok) return null;
        const data = (await res.json().catch(() => null)) as {
          ticket?: string;
          ticketExpiresAt?: number;
        } | null;
        if (!data?.ticket || !Number.isFinite(data.ticketExpiresAt)) return null;
        this.playbackTickets.set(videoId, {
          ticket: data.ticket,
          expiresAt: Number(data.ticketExpiresAt),
        });
        this.videoSessionReady = true;
        this.emit();
        return data.ticket;
      } catch {
        return null;
      }
    })();

    this.playbackTicketRequests.set(videoId, req);
    void req.finally(() => {
      if (this.playbackTicketRequests.get(videoId) === req) {
        this.playbackTicketRequests.delete(videoId);
      }
    });
    return req;
  }

  private async syncVideoSessionCookie(session: Session | null): Promise<void> {
    if (typeof fetch === 'undefined' || !this.isOnline) return;
    const epoch = this.sessionEpoch;
    const clearing = !session?.access_token;
    try {
      const res = await fetch(apiUrl('/api/auth/session'), {
        method: 'POST',
        credentials: apiCredentials(),
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          session?.access_token ? { accessToken: session.access_token } : { clear: true },
        ),
      });
      if (epoch !== this.sessionEpoch) return;
      if (clearing) {
        this.videoSessionReady = false;
        this.playbackTickets.clear();
      } else if (res.ok) {
        this.videoSessionReady = true;
      } else if (res.status === 401 || res.status === 403) {
        this.videoSessionReady = false;
        this.playbackTickets.clear();
      }
      // Transient 5xx/429 responses leave an existing active videoSessionReady intact
      // so playback is not interrupted during temporary service degradation.
      this.emit();
    } catch {
      if (epoch !== this.sessionEpoch) return;
      if (clearing) {
        this.videoSessionReady = false;
        this.playbackTickets.clear();
        this.emit();
      }
    }
  }

  private async applySession(session: Session | null): Promise<void> {
    this.currentSession = session;
    const nextEmail = session?.user?.email ?? null;
    const nextAccountId = deriveAccountId(session);
    const accountChanged =
      nextEmail !== this.accountEmail || nextAccountId !== this.accountId;

    if (accountChanged) {
      this.sessionEpoch += 1;
      this.playbackTickets.clear();
      this.playbackTicketRequests.clear();
      if (this.debounceTimer) {
        clearTimeout(this.debounceTimer);
        this.debounceTimer = null;
      }
      this.syncing = false;
      this.lastError = null;
      this.accountEmail = nextEmail;
      this.accountId = nextAccountId;
      this.checkpoint = emptyCheckpoint(nextEmail, nextAccountId);
    } else if (!session && this.supabaseConfigured) {
      // Ensure guest never inherits any non-account checkpoint when cloud auth is enabled.
      this.checkpoint = emptyCheckpoint(null, null);
    }

    if (!session) {
      this.videoSessionReady = false;
      this.playbackTickets.clear();
      this.stopVideoRenewalTimer();
    } else {
      this.startVideoRenewalTimer();
    }
    if (this.transport instanceof DefaultSyncTransport) {
      this.transport.setSupabase(this.supabaseClient, session);
    }

    const epoch = this.sessionEpoch;
    if (session && nextAccountId && nextEmail) {
      this.localOnly = false;
      if (typeof indexedDB !== 'undefined') {
        const saved = await loadMeta<SyncCheckpoint>(
          accountCheckpointKey(nextAccountId),
        ).catch(() => null);
        if (epoch !== this.sessionEpoch) return;
        if (
          saved &&
          Array.isArray(saved.syncedEventIds) &&
          (saved.accountEmail ?? '').toLowerCase() === nextEmail.toLowerCase() &&
          (!saved.accountId || saved.accountId === nextAccountId)
        ) {
          this.checkpoint = {
            ...saved,
            accountEmail: nextEmail,
            accountId: nextAccountId,
          };
        }
      }
      this.emit();
      if (this.isOnline) {
        void this.syncVideoSessionCookie(session);
        void this.syncNow();
      }
    } else {
      this.localOnly = this.supabaseConfigured;
      this.emit();
      if (this.isOnline) {
        void this.syncVideoSessionCookie(null);
      }
    }
  }

  async signIn(email: string, password: string): Promise<{ error?: string }> {
    if (!this.supabaseClient) return { error: 'Cloud account service is not configured.' };
    const { data, error } = await this.supabaseClient.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error) return { error: error.message };
    await this.applySession(data.session ?? null);
    return {};
  }

  async signUp(
    email: string,
    password: string,
  ): Promise<{ error?: string; confirmationRequired?: boolean }> {
    if (!this.supabaseClient) return { error: 'Cloud account service is not configured.' };
    const trimmedEmail = email.trim();
    if (!trimmedEmail) return { error: 'Enter a valid email address.' };
    if (password.length < 8) {
      return { error: 'Password must be at least 8 characters long.' };
    }
    const { data, error } = await this.supabaseClient.auth.signUp({
      email: trimmedEmail,
      password,
      options:
        typeof window !== 'undefined' ? { emailRedirectTo: window.location.origin } : undefined,
    });
    if (error) return { error: error.message };
    if (data.session) {
      await this.applySession(data.session);
      return { confirmationRequired: false };
    }
    return { confirmationRequired: true };
  }

  async signOut(): Promise<void> {
    if (!this.supabaseClient) return;
    await this.supabaseClient.auth.signOut({ scope: 'local' });
    await this.applySession(null);
  }

  /**
   * Apply a test/authenticated account session directly (preserves per-account checkpoint isolation).
   */
  async setAccountSession(
    session: { email: string; id?: string } | null,
    opts: { supabaseConfigured?: boolean; autoSync?: boolean } = {},
  ): Promise<void> {
    this.authChecked = true;
    if (opts.supabaseConfigured !== undefined) {
      this.supabaseConfigured = opts.supabaseConfigured;
    }
    const fakeSession = session
      ? ({
          user: {
            id: session.id ?? session.email.toLowerCase(),
            email: session.email,
          },
        } as unknown as Session)
      : null;

    const nextEmail = fakeSession?.user?.email ?? null;
    const nextAccountId = deriveAccountId(fakeSession);
    this.sessionEpoch += 1;
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.syncing = false;
    this.lastError = null;
    this.accountEmail = nextEmail;
    this.accountId = nextAccountId;
    this.checkpoint = emptyCheckpoint(nextEmail, nextAccountId);

    const epoch = this.sessionEpoch;
    if (nextAccountId && nextEmail) {
      this.localOnly = false;
      if (typeof indexedDB !== 'undefined') {
        const saved = await loadMeta<SyncCheckpoint>(
          accountCheckpointKey(nextAccountId),
        ).catch(() => null);
        if (epoch !== this.sessionEpoch) return;
        if (
          saved &&
          Array.isArray(saved.syncedEventIds) &&
          (saved.accountEmail ?? '').toLowerCase() === nextEmail.toLowerCase() &&
          (!saved.accountId || saved.accountId === nextAccountId)
        ) {
          this.checkpoint = {
            ...saved,
            accountEmail: nextEmail,
            accountId: nextAccountId,
          };
        }
      }
      this.emit();
      if (opts.autoSync !== false && this.isOnline) {
        await this.syncNow();
      }
    } else {
      this.videoSessionReady = false;
      this.localOnly = this.supabaseConfigured;
      this.emit();
    }
  }

  /**
   * Queue one or more study events in IndexedDB, merge via `study-core` WASM `mergeLogs()`,
   * and trigger a debounced delta sync if online.
   */
  async recordEvents(newEvents: StudyEvent[]): Promise<StudyEvent[]> {
    if (newEvents.length === 0) return this.eventLog;
    // Merge via Rust/WASM CRDT merge
    this.eventLog = mergeLogs(this.eventLog, newEvents);
    if (typeof indexedDB !== 'undefined') {
      await saveEvents(newEvents).catch(() => {});
    }
    this.lastError = null;
    this.emit();

    if (this.isOnline && this.canSyncNow()) {
      this.scheduleDebouncedSync();
    }
    return this.eventLog;
  }

  /** Merge an external/already-persisted log snapshot through WASM CRDT merge. */
  async adoptMergedLog(externalLog: StudyEvent[]): Promise<StudyEvent[]> {
    const merged = mergeLogs(this.eventLog, externalLog);
    const existingIds = new Set(this.eventLog.map((e) => e.id));
    const added = merged.filter((e) => !existingIds.has(e.id));
    this.eventLog = merged;
    if (added.length > 0 && typeof indexedDB !== 'undefined') {
      await saveEvents(added).catch(() => {});
    }
    this.lastError = null;
    this.emit();
    if (this.isOnline && this.canSyncNow() && this.getPendingEvents().length > 0) {
      this.scheduleDebouncedSync();
    }
    return this.eventLog;
  }

  private scheduleDebouncedSync(delayMs = 250): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.syncNow();
    }, delayMs);
  }

  /** Set online state explicitly (useful for tests & Capacitor network hooks). */
  setOnline(online: boolean): void {
    const wasOffline = !this.isOnline;
    this.isOnline = online;
    if (online) {
      this.lastError = null;
      if (!this.supabaseConfigured && !this.authDiscoveryFailed) {
        this.localOnly = false;
      }
    }
    this.emit();
    if (online) {
      if (this.authAttempted && !this.supabaseConfigured && this.authDiscoveryFailed) {
        void this.handleOnlineRecovery();
        return;
      }
      if (this.canSyncNow() && (wasOffline || this.getPendingEvents().length > 0)) {
        void this.syncNow();
      }
    }
  }

  /**
   * Push unsynced deltas to Supabase / `/api/sync` and merge any remote events
   * via `study-core` WASM `mergeLogs()`, with up to 3 CAS conflict retries.
   */
  async syncNow(): Promise<{ synced: boolean; mergedCount: number; pushedCount: number }> {
    if (!this.isOnline || this.syncing) {
      return { synced: false, mergedCount: 0, pushedCount: 0 };
    }
    if (this.authAttempted && !this.supabaseConfigured && this.authDiscoveryFailed) {
      await this.initSupabaseAuth();
    }
    if (!this.isOnline || this.syncing || !this.canSyncNow()) {
      return { synced: false, mergedCount: 0, pushedCount: 0 };
    }

    const epoch = this.sessionEpoch;
    const syncAccountEmail = this.accountEmail;
    const syncAccountId = this.accountId;

    this.syncing = true;
    this.lastError = null;
    this.emit();

    let pushedCount = 0;
    let mergedCount = 0;

    try {
      for (let attempt = 0; attempt < 4; attempt++) {
        const deltaEvents = this.getPendingEvents();
        const res = await this.transport.pullAndPush({
          deviceId: this.deviceId,
          baseVersion: this.checkpoint.version,
          deltaEvents,
          fullMergedLog: this.eventLog,
          buildV2Envelope: (merged, existingRemoteData) =>
            buildSupabaseProgressEnvelope(merged, this.deviceId, existingRemoteData),
        });

        // Account signed out or switched while request was in flight — do not apply stale status.
        if (epoch !== this.sessionEpoch) {
          return { synced: false, mergedCount: 0, pushedCount: 0 };
        }

        if (res.unconfigured) {
          this.localOnly = true;
          this.syncing = false;
          this.emit();
          return { synced: false, mergedCount: 0, pushedCount: 0 };
        }

        // Always merge any remote events we received via study-core WASM mergeLogs()
        if (res.remoteEvents.length > 0) {
          const beforeIds = new Set(this.eventLog.map((e) => e.id));
          this.eventLog = mergeLogs(this.eventLog, res.remoteEvents);
          const newlyPulled = this.eventLog.filter((e) => !beforeIds.has(e.id));
          mergedCount += newlyPulled.length;
          if (newlyPulled.length > 0 && typeof indexedDB !== 'undefined') {
            await saveEvents(newlyPulled).catch(() => {});
          }
        }

        if (epoch !== this.sessionEpoch) {
          return { synced: false, mergedCount: 0, pushedCount: 0 };
        }

        if (res.ok) {
          pushedCount = deltaEvents.length;
          this.localOnly = false;
          this.checkpoint = {
            version: res.version,
            lastSyncedAt: Date.now(),
            syncedEventIds: this.eventLog.map((e) => e.id),
            accountEmail: syncAccountEmail,
            accountId: syncAccountId,
          };
          if (typeof indexedDB !== 'undefined') {
            const storageKey = syncAccountId
              ? accountCheckpointKey(syncAccountId)
              : META_CHECKPOINT;
            await saveMeta(storageKey, this.checkpoint).catch(() => {});
          }
          this.syncing = false;
          this.emit();
          return { synced: true, mergedCount, pushedCount };
        }

        if (res.conflict && attempt < 3) {
          this.checkpoint = { ...this.checkpoint, version: res.version };
          continue;
        }

        this.lastError = formatSyncErrorMessage(res.error);
        this.syncing = false;
        this.emit();
        return { synced: false, mergedCount, pushedCount: 0 };
      }
    } catch (err) {
      if (epoch !== this.sessionEpoch) {
        return { synced: false, mergedCount: 0, pushedCount: 0 };
      }
      this.lastError = formatSyncErrorMessage(err);
    }

    if (epoch === this.sessionEpoch) {
      this.syncing = false;
      this.emit();
    }
    return { synced: false, mergedCount, pushedCount };
  }

  destroy(): void {
    this.stopVideoRenewalTimer();
    if (this.authSubscription) {
      this.authSubscription.unsubscribe();
      this.authSubscription = null;
    }
    this.playbackTickets.clear();
    this.playbackTicketRequests.clear();
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    if (typeof window !== 'undefined') {
      if (this.onlineHandler) window.removeEventListener('online', this.onlineHandler);
      if (this.offlineHandler) window.removeEventListener('offline', this.offlineHandler);
    }
    this.listeners.clear();
  }
}
