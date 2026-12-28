import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { readFile } from 'node:fs/promises';
import 'fake-indexeddb/auto';
import {
  deleteDb,
  initStudyCore,
  loadEvents,
  makeStudyEvent,
  reduceLog,
  type StudyEvent,
} from '../src/lib/studyCore';
import {
  buildSupabaseProgressEnvelope,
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
});

describe('extractBibleReferences', () => {
  it('extracts normalized scripture references from explanations and transcripts', () => {
    const refs = extractBibleReferences(
      'Also cited: Romans 8:33-34, John 3:18–19, and 2 Corinthians 1:13 (cf. Romans 8:33–34).',
    );
    expect(refs).toEqual(['Romans 8:33–34', 'John 3:18–19', '2 Corinthians 1:13']);
  });
});
