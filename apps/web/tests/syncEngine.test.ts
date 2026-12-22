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
});

describe('extractBibleReferences', () => {
  it('extracts normalized scripture references from explanations and transcripts', () => {
    const refs = extractBibleReferences(
      'Also cited: Romans 8:33-34, John 3:18–19, and 2 Corinthians 1:13 (cf. Romans 8:33–34).',
    );
    expect(refs).toEqual(['Romans 8:33–34', 'John 3:18–19', '2 Corinthians 1:13']);
  });
});
