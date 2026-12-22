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
}

export interface SyncCheckpoint {
  version: number;
  lastSyncedAt: number | null;
  syncedEventIds: string[];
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
    buildV2Envelope: (merged: StudyEvent[]) => Record<string, unknown>;
  }): Promise<SyncTransportResult>;
}

const META_DEVICE_ID = 'sync_device_id';
const META_CHECKPOINT = 'sync_checkpoint';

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

/**
 * Build a Supabase `user_progress` snapshot compatible with the existing v1 RPC validator
 * (`p_data ->> 'schemaVersion' = '2'`) while carrying the v2 CRDT `v2EventLog`.
 */
export function buildSupabaseProgressEnvelope(
  mergedLog: StudyEvent[],
  deviceId: string,
): Record<string, unknown> {
  const state = reduceLog(mergedLog);
  const progressByDeck: Record<string, { cards: Record<string, unknown>; best: null }> = {};

  for (const [cardId, card] of Object.entries(state.cards)) {
    // Store under a stable v2 bucket while preserving individual card FSRS metrics
    const bucket = 'v2-fsrs';
    if (!progressByDeck[bucket]) progressByDeck[bucket] = { cards: {}, best: null };
    progressByDeck[bucket].cards[cardId] = {
      attempts: card.attempts,
      misses: Math.max(0, card.attempts - card.correct),
      lastSeen: card.last_review_ms ?? card.last_answer_ms ?? 0,
      dueAt: card.due_at_ms ?? 0,
      stability: card.stability ?? null,
      difficulty: card.difficulty ?? null,
    };
  }

  const lastStreakDate =
    state.streak_days.length > 0 ? state.streak_days[state.streak_days.length - 1] : null;

  return {
    schemaVersion: 2,
    progress: progressByDeck,
    completedToday: {},
    streak: { lastStreakDate },
    deviceCounters: { [deviceId]: { events: mergedLog.length } },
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

  constructor(opts: { fetcher?: typeof fetch; syncEndpoint?: string } = {}) {
    this.fetcher = opts.fetcher ?? ((input, init) => globalThis.fetch(input, init));
    this.syncEndpoint = opts.syncEndpoint ?? '/api/sync';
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
    buildV2Envelope: (merged: StudyEvent[]) => Record<string, unknown>;
  }): Promise<SyncTransportResult> {
    // Path 1: Authenticated Supabase RPC with optimistic CAS
    if (this.supabase && this.session) {
      const readRes = await this.supabase.rpc('get_user_progress');
      if (readRes.error) {
        return {
          ok: false,
          version: params.baseVersion,
          remoteEvents: [],
          error: readRes.error.message,
        };
      }
      const remoteDoc = (readRes.data as { version?: number; data?: unknown } | null) ?? {
        version: 0,
        data: null,
      };
      const remoteVersion = Number.isInteger(remoteDoc.version) ? Number(remoteDoc.version) : 0;
      const remoteEvents = extractRemoteEvents(remoteDoc.data);
      const merged = mergeLogs(params.fullMergedLog, remoteEvents);
      const envelope = params.buildV2Envelope(merged);

      const writeRes = await this.supabase.rpc('sync_user_progress', {
        p_expected_version: remoteVersion,
        p_data: envelope,
      });
      if (writeRes.error) {
        return {
          ok: false,
          version: remoteVersion,
          remoteEvents,
          error: writeRes.error.message,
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
      const res = await this.fetcher(this.syncEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({
          schemaVersion: 2,
          deviceId: params.deviceId,
          baseVersion: params.baseVersion,
          deltaEvents: params.deltaEvents,
        }),
      });
      if (res.status === 404 || res.status === 405 || res.status === 501) {
        return {
          ok: false,
          version: params.baseVersion,
          remoteEvents: [],
          unconfigured: true,
        };
      }
      const json = (await res.json().catch(() => ({}))) as {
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
          error: json.error || `Sync failed (${res.status})`,
        };
      }
      return {
        ok: true,
        version: Number(json.version ?? params.baseVersion + 1),
        remoteEvents: Array.isArray(json.remoteEvents) ? json.remoteEvents : [],
      };
    } catch (err) {
      return {
        ok: false,
        version: params.baseVersion,
        remoteEvents: [],
        error: err instanceof Error ? err.message : 'Network error during sync',
      };
    }
  }
}

export class OfflineSyncController {
  private deviceId = 'web-local';
  private checkpoint: SyncCheckpoint = { version: 0, lastSyncedAt: null, syncedEventIds: [] };
  private eventLog: StudyEvent[] = [];
  private isOnline: boolean;
  private syncing = false;
  private localOnly = false;
  private lastError: string | null = null;
  private supabaseClient: SupabaseClient | null = null;
  private accountEmail: string | null = null;
  private supabaseConfigured = false;
  private videoSessionReady = false;
  private transport: SyncTransport;
  private listeners = new Set<(status: SyncStatusSnapshot, log: StudyEvent[]) => void>();
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private onlineHandler: (() => void) | null = null;
  private offlineHandler: (() => void) | null = null;

  constructor(opts: { transport?: SyncTransport; isOnline?: boolean } = {}) {
    this.transport = opts.transport ?? new DefaultSyncTransport();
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
        this.localOnly = false;
        this.emit();
        void this.syncNow();
      };
      this.offlineHandler = () => {
        this.isOnline = false;
        this.emit();
      };
      window.addEventListener('online', this.onlineHandler);
      window.addEventListener('offline', this.offlineHandler);
    }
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
    const pendingCount = this.getPendingEvents().length;
    let state: SyncStateKind;
    if (!this.isOnline) {
      state = 'offline';
    } else if (this.syncing) {
      state = 'syncing';
    } else if (this.lastError) {
      state = 'error';
    } else if (this.localOnly && !this.accountEmail) {
      state = 'local-only';
    } else if (pendingCount > 0) {
      state = 'pending';
    } else {
      state = 'synced';
    }
    return {
      state,
      isOnline: this.isOnline,
      pendingCount,
      totalEvents: this.eventLog.length,
      lastSyncedAt: this.checkpoint.lastSyncedAt,
      serverVersion: this.checkpoint.version,
      deviceId: this.deviceId,
      accountEmail: this.accountEmail,
      supabaseConfigured: this.supabaseConfigured,
      videoSessionReady: this.videoSessionReady,
      lastError: this.lastError,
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
      if (savedCp && Array.isArray(savedCp.syncedEventIds)) {
        this.checkpoint = savedCp;
      }

      const persisted = await loadEvents().catch(() => []);
      this.eventLog = canonicalizeLog(persisted);
    } else {
      this.deviceId = generateDeviceId();
    }

    if (opts.initSupabase !== false) {
      void this.initSupabaseAuth();
    }

    this.emit();

    if (this.isOnline && this.getPendingEvents().length > 0) {
      void this.syncNow();
    }

    return this.eventLog;
  }

  private async initSupabaseAuth(): Promise<void> {
    if (!this.isOnline || typeof fetch === 'undefined') return;
    try {
      const res = await fetch('/api/auth/config', { cache: 'no-store' });
      if (!res.ok) return;
      const cfg = (await res.json()) as {
        configured?: boolean;
        url?: string;
        publishableKey?: string;
      };
      if (!cfg.configured || !cfg.url || !cfg.publishableKey) return;
      this.supabaseConfigured = true;
      this.supabaseClient = createClient(cfg.url, cfg.publishableKey, {
        auth: { autoRefreshToken: true, persistSession: true, detectSessionInUrl: true },
      });
      const { data } = await this.supabaseClient.auth.getSession();
      this.applySession(data.session ?? null);
      this.supabaseClient.auth.onAuthStateChange((_ev, session) => {
        this.applySession(session ?? null);
      });
      this.emit();
    } catch {
      // Auth endpoint unavailable or offline — remain offline-first.
    }
  }

  private async syncVideoSessionCookie(session: Session | null): Promise<void> {
    if (typeof fetch === 'undefined' || !this.isOnline) return;
    try {
      const res = await fetch('/api/auth/session', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          session?.access_token ? { accessToken: session.access_token } : { clear: true },
        ),
      });
      this.videoSessionReady = Boolean(session?.access_token && res.ok);
      this.emit();
    } catch {
      this.videoSessionReady = false;
      this.emit();
    }
  }

  private applySession(session: Session | null): void {
    this.accountEmail = session?.user?.email ?? null;
    if (!session) {
      this.videoSessionReady = false;
    }
    if (this.transport instanceof DefaultSyncTransport) {
      this.transport.setSupabase(this.supabaseClient, session);
    }
    if (session) {
      this.localOnly = false;
      this.emit();
      if (this.isOnline) {
        void this.syncVideoSessionCookie(session);
        void this.syncNow();
      }
    } else {
      this.emit();
      if (this.isOnline) {
        void this.syncVideoSessionCookie(null);
      }
    }
  }

  async signIn(email: string, password: string): Promise<{ error?: string }> {
    if (!this.supabaseClient) return { error: 'Cloud account service is not configured.' };
    const { data, error } = await this.supabaseClient.auth.signInWithPassword({ email, password });
    if (error) return { error: error.message };
    this.applySession(data.session ?? null);
    return {};
  }

  async signOut(): Promise<void> {
    if (!this.supabaseClient) return;
    await this.supabaseClient.auth.signOut({ scope: 'local' });
    this.applySession(null);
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

    if (this.isOnline) {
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
    if (this.isOnline && this.getPendingEvents().length > 0) {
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
      this.localOnly = false;
    }
    this.emit();
    if (online && (wasOffline || this.getPendingEvents().length > 0)) {
      void this.syncNow();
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
          buildV2Envelope: (merged) => buildSupabaseProgressEnvelope(merged, this.deviceId),
        });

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

        if (res.ok) {
          pushedCount = deltaEvents.length;
          this.localOnly = false;
          this.checkpoint = {
            version: res.version,
            lastSyncedAt: Date.now(),
            syncedEventIds: this.eventLog.map((e) => e.id),
          };
          if (typeof indexedDB !== 'undefined') {
            await saveMeta(META_CHECKPOINT, this.checkpoint).catch(() => {});
          }
          this.syncing = false;
          this.emit();
          return { synced: true, mergedCount, pushedCount };
        }

        if (res.conflict && attempt < 3) {
          this.checkpoint = { ...this.checkpoint, version: res.version };
          continue;
        }

        this.lastError = res.error ?? 'Unable to sync right now.';
        this.syncing = false;
        this.emit();
        return { synced: false, mergedCount, pushedCount: 0 };
      }
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : 'Sync failed';
    }

    this.syncing = false;
    this.emit();
    return { synced: false, mergedCount, pushedCount };
  }

  destroy(): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    if (typeof window !== 'undefined') {
      if (this.onlineHandler) window.removeEventListener('online', this.onlineHandler);
      if (this.offlineHandler) window.removeEventListener('offline', this.offlineHandler);
    }
    this.listeners.clear();
  }
}
