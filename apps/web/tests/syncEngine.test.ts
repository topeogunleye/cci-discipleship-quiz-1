import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { readFile } from 'node:fs/promises';
import 'fake-indexeddb/auto';
import {
  deleteDb,
  initStudyCore,
  loadEvents,
  makeStudyEvent,
  reduceLog,
  saveMeta,
  type StudyEvent,
} from '../src/lib/studyCore';
import {
  AUTH_CONFIG_CACHE_KEY,
  buildSupabaseProgressEnvelope,
  DefaultSyncTransport,
  formatSyncErrorMessage,
  OfflineSyncController,
  type SyncTransport,
} from '../src/lib/syncEngine';
import { describeSyncStatus } from '../src/lib/syncStatusModel';
import { extractBibleReferences } from '../src/lib/bibleClient';

beforeAll(async () => {
  const wasmBytes = await readFile(
    new URL('../src/wasm/study_core_pkg/study_core_bg.wasm', import.meta.url),
  );
  await initStudyCore(wasmBytes);
});

beforeEach(async () => {
  await deleteDb();
  if (typeof localStorage !== 'undefined') {
    localStorage.clear();
  }
});

describe('OfflineSyncController (IndexedDB + WASM CRDT merge + Supabase delta sync)', () => {
  it('queues study events in IndexedDB while offline and merges remote deltas on reconnect', async () => {
    const remoteEvents: StudyEvent[] = [
      makeStudyEvent({
        id: 'remote_rev_1',
        kind: 'review_rated',
        ts_ms: 1_700_000_000_000,
        device_id: 'ios-device-99',
        card_id: 'q_remote_card',
        lesson_id: 'deck_remote',
        grade: 4,
      }),
    ];
    const pushedBatches: StudyEvent[][] = [];
    let serverVersion = 3;

    const transport: SyncTransport = {
      async pullAndPush({ deltaEvents, baseVersion }) {
        pushedBatches.push(deltaEvents);
        // Simulate a 1-time CAS conflict on first push, then succeed
        if (baseVersion === 0) {
          return {
            ok: false,
            conflict: true,
            version: serverVersion,
            remoteEvents,
          };
        }
        serverVersion += 1;
        return {
          ok: true,
          version: serverVersion,
          remoteEvents: [...remoteEvents, ...deltaEvents],
        };
      },
    };

    // Start offline
    const controller = new OfflineSyncController({ transport, isOnline: false });
    await controller.init({ initSupabase: false });

    const localAnswer = makeStudyEvent({
      id: 'local_ans_1',
      kind: 'answer_submitted',
      ts_ms: 1_700_000_050_000,
      device_id: controller.getDeviceId(),
      card_id: 'q_local_card',
      lesson_id: 'deck_1',
      correct: true,
    });
    const localReview = makeStudyEvent({
      id: 'local_rev_1',
      kind: 'review_rated',
      ts_ms: 1_700_000_050_001,
      device_id: controller.getDeviceId(),
      card_id: 'q_local_card',
      lesson_id: 'deck_1',
      grade: 3,
    });

    await controller.recordEvents([localAnswer, localReview]);

    // Still offline: events are persisted in IndexedDB and pending count is 2
    const offlineStatus = controller.getStatus();
    expect(offlineStatus.state).toBe('offline');
    expect(offlineStatus.pendingCount).toBe(2);
    expect(pushedBatches.length).toBe(0);

    const persistedOffline = await loadEvents();
    expect(persistedOffline.map((e) => e.id).sort()).toEqual(['local_ans_1', 'local_rev_1']);

    // Reconnect and sync
    controller.setOnline(true);
    // Allow triggered syncNow() to complete
    await new Promise((r) => setTimeout(r, 40));

    const syncedStatus = controller.getStatus();
    expect(syncedStatus.state).toBe('synced');
    expect(syncedStatus.pendingCount).toBe(0);
    expect(syncedStatus.serverVersion).toBe(4);
    expect(syncedStatus.totalEvents).toBe(3); // 2 local + 1 remote merged via WASM

    // Both local & remote cards exist in reduced FSRS state and IndexedDB
    const reduced = reduceLog(controller.getEventLog());
    expect(reduced.cards['q_local_card']?.due_at_ms).toBeGreaterThan(1_700_000_050_001);
    expect(reduced.cards['q_remote_card']?.due_at_ms).toBeGreaterThan(1_700_000_000_000);

    const persistedAfterSync = await loadEvents();
    expect(persistedAfterSync.length).toBe(3);

    controller.destroy();
  });

  it('builds a schemaVersion 2 Supabase progress envelope containing CRDT v2EventLog', () => {
    const ev = makeStudyEvent({
      id: 'ev_env_1',
      kind: 'review_rated',
      ts_ms: 1_700_000_100_000,
      device_id: 'web-test',
      card_id: 'q_test_1',
      grade: 3,
    });
    const envelope = buildSupabaseProgressEnvelope([ev], 'web-test');
    expect(envelope.schemaVersion).toBe(2);
    expect(Array.isArray(envelope.v2EventLog)).toBe(true);
    expect((envelope.v2EventLog as StudyEvent[]).length).toBe(1);
  });

  it('preserves existing v1 legacy deck progress, streaks, completedToday, and extra fields when syncing v2', () => {
    const legacyRemote = {
      schemaVersion: 2,
      progress: {
        'd-discipleship-experience-section-1-soteriology': {
          cards: { 'c-1': { attempts: 4, misses: 1, lastSeen: 1_700_000_000_000 } },
          best: { pct: 92, date: 1_700_000_000_000 },
        },
      },
      completedToday: { '2026-12-20': true },
      streak: { lastStreakDate: '2026-12-25', current: 5 },
      deviceCounters: { 'legacy-phone-1': { progress: {} } },
      watchHistory: { 'section-01-justification': { positionSec: 185 } },
    };

    const ev = makeStudyEvent({
      id: 'ev_v2_preserve_1',
      kind: 'review_rated',
      ts_ms: Date.UTC(2026, 11, 27, 12, 0, 0),
      device_id: 'web-v2-device',
      card_id: 'q_v2_card',
      grade: 4,
    });

    const mergedEnvelope = buildSupabaseProgressEnvelope([ev], 'web-v2-device', legacyRemote);
    const progress = mergedEnvelope.progress as Record<string, unknown>;
    expect(progress['d-discipleship-experience-section-1-soteriology']).toEqual(
      legacyRemote.progress['d-discipleship-experience-section-1-soteriology'],
    );
    expect(progress['v2-fsrs']).toBeTruthy();
    expect((mergedEnvelope.completedToday as Record<string, unknown>)['2026-12-20']).toBe(true);
    expect((mergedEnvelope.streak as { lastStreakDate: string; current?: number }).lastStreakDate).toBe(
      '2026-12-27',
    );
    expect((mergedEnvelope.streak as { current?: number }).current).toBe(5);
    expect((mergedEnvelope.deviceCounters as Record<string, unknown>)['legacy-phone-1']).toEqual({
      progress: {},
    });
    expect(mergedEnvelope.watchHistory).toEqual(legacyRemote.watchHistory);
    expect((mergedEnvelope.v2EventLog as StudyEvent[]).map((e) => e.id)).toEqual([
      'ev_v2_preserve_1',
    ]);
  });

  it('never shows Waiting to sync row for a signed-out guest with local study events', () => {
    const view = describeSyncStatus({
      state: 'local-only',
      isOnline: true,
      pendingCount: 4,
      totalEvents: 4,
      lastSyncedAt: null,
      serverVersion: 0,
      deviceId: 'web-guest',
      accountEmail: null,
      supabaseConfigured: true,
      videoSessionReady: false,
      lastError: null,
      hasSyncedBefore: false,
      canSync: false,
    });
    expect(view.showWaitingRow).toBe(false);
    expect(view.badgeLabel).toBe('Saved on device');
  });

  it('DefaultSyncTransport rejects HTML SPA 200 OK fallbacks and unauthenticated network fetch failures as unconfigured', async () => {
    const htmlTransport = new DefaultSyncTransport({
      syncEndpoint: 'https://example.invalid/api/sync',
      fetcher: async () =>
        new Response('<!doctype html><html><body>SPA fallback</body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        }),
    });

    const htmlRes = await htmlTransport.pullAndPush({
      deviceId: 'web-html-test',
      baseVersion: 0,
      deltaEvents: [],
      fullMergedLog: [],
      buildV2Envelope: (merged) => buildSupabaseProgressEnvelope(merged, 'web-html-test'),
    });
    expect(htmlRes.ok).toBe(false);
    expect(htmlRes.unconfigured).toBe(true);

    const netErrTransport = new DefaultSyncTransport({
      syncEndpoint: 'https://example.invalid/api/sync',
      fetcher: async () => {
        throw new TypeError('Failed to fetch');
      },
    });
    const netRes = await netErrTransport.pullAndPush({
      deviceId: 'web-net-test',
      baseVersion: 0,
      deltaEvents: [],
      fullMergedLog: [],
      buildV2Envelope: (merged) => buildSupabaseProgressEnvelope(merged, 'web-net-test'),
    });
    expect(netRes.ok).toBe(false);
    expect(netRes.unconfigured).toBe(true);
    expect(netRes.error).toBeUndefined();
  });

  it('bounds hung HTTP sync requests with AbortController instead of hanging in Syncing…', async () => {
    const hungTransport = new DefaultSyncTransport({
      syncEndpoint: 'https://example.invalid/api/sync',
      timeoutMs: 40,
      fetcher: async (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const abortErr = new Error('The operation was aborted.');
            abortErr.name = 'AbortError';
            reject(abortErr);
          });
        }),
    });

    const started = Date.now();
    const res = await hungTransport.pullAndPush({
      deviceId: 'web-timeout-test',
      baseVersion: 0,
      deltaEvents: [],
      fullMergedLog: [],
      buildV2Envelope: (merged) => buildSupabaseProgressEnvelope(merged, 'web-timeout-test'),
    });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(res.ok).toBe(false);
    expect(res.unconfigured).toBe(true);
  });

  it('falls back to cached /api/auth/config when boot fetch fails with Failed to fetch and purges bogus device checkpoints', async () => {
    const memStore = new Map<string, string>();
    const prevStorage = globalThis.localStorage;
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => memStore.get(k) ?? null,
        setItem: (k: string, v: string) => {
          memStore.set(k, String(v));
        },
        removeItem: (k: string) => {
          memStore.delete(k);
        },
        clear: () => {
          memStore.clear();
        },
      },
    });
    memStore.set(
      AUTH_CONFIG_CACHE_KEY,
      JSON.stringify({
        configured: true,
        url: 'https://uswlgvyswebuhzhvfleh.supabase.co',
        publishableKey: 'sb_publishable_testcachedkey12345',
      }),
    );

    // Seed a bogus legacy unauthenticated META_CHECKPOINT + 2 pending events (reproduces video state)
    await saveMeta('sync_checkpoint', {
      version: 1,
      lastSyncedAt: 1_750_000_000_000,
      syncedEventIds: [],
      accountEmail: null,
      accountId: null,
    });

    const prevFetch = globalThis.fetch;
    let syncEndpointCalls = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/api/auth/config')) {
        throw new TypeError('Failed to fetch');
      }
      if (url.includes('/api/sync')) {
        syncEndpointCalls += 1;
        throw new TypeError('Failed to fetch');
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    try {
      const controller = new OfflineSyncController({ isOnline: true, authConfigTimeoutMs: 50 });
      await controller.init({ initSupabase: true });
      await controller.recordEvents([
        makeStudyEvent({
          id: 'ev_video_repro_1',
          kind: 'answer_submitted',
          ts_ms: 1_750_000_050_000,
          device_id: controller.getDeviceId(),
          card_id: 'q_psalm_25_1',
          correct: true,
        }),
      ]);

      const snap = controller.getStatus();
      expect(snap.supabaseConfigured).toBe(true);
      expect(snap.state).toBe('local-only');
      expect(snap.lastError).toBeNull();
      expect(snap.hasSyncedBefore).toBe(false);
      expect(snap.lastSyncedAt).toBeNull();
      expect(syncEndpointCalls).toBe(0);

      const view = describeSyncStatus(snap);
      expect(view.accountBadge).toBe('Guest');
      expect(view.badgeLabel).toBe('Saved on device');
      expect(view.showSyncAction).toBe(false);

      controller.destroy();
    } finally {
      globalThis.fetch = prevFetch;
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: prevStorage,
      });
    }
  });

  it('stays cleanly in Saved on device (never Sync failed · Failed to fetch) even with no cached auth config when /api/auth/config fails', async () => {
    const prevFetch = globalThis.fetch;
    let authCalls = 0;
    let syncCalls = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/api/auth/config')) {
        authCalls += 1;
        throw new TypeError('Failed to fetch');
      }
      if (url.includes('/api/sync')) {
        syncCalls += 1;
        throw new TypeError('Failed to fetch');
      }
      return new Response('{}', { status: 503 });
    }) as typeof fetch;

    try {
      const controller = new OfflineSyncController({ isOnline: true, authConfigTimeoutMs: 50 });
      await controller.init({ initSupabase: true });
      await controller.recordEvents([
        makeStudyEvent({
          id: 'ev_cold_boot_1',
          kind: 'review_rated',
          ts_ms: 1_750_000_060_000,
          device_id: controller.getDeviceId(),
          card_id: 'q_cold_1',
          grade: 3,
        }),
      ]);

      const snap = controller.getStatus();
      expect(authCalls).toBe(1);
      expect(syncCalls).toBe(0);
      expect(snap.state).toBe('local-only');
      expect(snap.lastError).toBeNull();
      const view = describeSyncStatus(snap);
      expect(view.badgeLabel).toBe('Saved on device');
      expect(view.showWaitingRow).toBe(false);

      controller.destroy();
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('translates raw browser Failed to fetch errors into friendly copy on authenticated sync errors', () => {
    expect(formatSyncErrorMessage(new TypeError('Failed to fetch'))).toBe(
      'Could not reach cloud backup right now. Your study records remain saved on this device.',
    );
    expect(formatSyncErrorMessage('Temporary gateway error (503)')).toBe(
      'Temporary gateway error (503)',
    );
  });
});

describe('extractBibleReferences', () => {
  it('extracts normalized scripture references from explanations and transcripts', () => {
    const refs = extractBibleReferences(
      'Also cited: Romans 8:33-34, John 3:18–19, and 2 Corinthians 1:13 (cf. Romans 8:33–34).',
    );
    expect(refs).toEqual(['Romans 8:33–34', 'John 3:18–19', '2 Corinthians 1:13']);
  });
});
