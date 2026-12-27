import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { readFile } from 'node:fs/promises';
import 'fake-indexeddb/auto';
import {
  deleteDb,
  initStudyCore,
  makeStudyEvent,
  retrievability,
  summarizeLog,
  type CardSummary,
  type StudyEvent,
} from '../src/lib/studyCore';
import {
  OfflineSyncController,
  type SyncStatusSnapshot,
  type SyncTransport,
  type SyncTransportResult,
} from '../src/lib/syncEngine';
import { describeSyncStatus } from '../src/lib/syncStatusModel';
import {
  computeTodayStudyMetrics,
  formatRelativeReviewDue,
  hasValidRetentionState,
} from '../src/lib/studyMetrics';

beforeAll(async () => {
  const wasmBytes = await readFile(
    new URL('../src/wasm/study_core_pkg/study_core_bg.wasm', import.meta.url),
  );
  await initStudyCore(wasmBytes);
});

beforeEach(async () => {
  await deleteDb();
});

function makeSnapshot(overrides: Partial<SyncStatusSnapshot> = {}): SyncStatusSnapshot {
  return {
    state: 'local-only',
    isOnline: true,
    pendingCount: 0,
    totalEvents: 0,
    lastSyncedAt: null,
    serverVersion: 0,
    deviceId: 'web-test1234',
    accountEmail: null,
    supabaseConfigured: true,
    videoSessionReady: false,
    lastError: null,
    hasSyncedBefore: false,
    canSync: false,
    ...overrides,
  };
}

describe('describeSyncStatus (single source of truth for badge, details, timestamp, actions)', () => {
  const NOW = 1_750_000_000_000;
  const FIVE_MIN_AGO = NOW - 5 * 60 * 1000;

  it('fresh guest (cloud auth enabled) shows Saved on device + Not yet synced and hides Sync now', () => {
    const view = describeSyncStatus(makeSnapshot(), NOW);
    expect(view.badgeLabel).toBe('Saved on device');
    expect(view.heading).toBe('Saved on this device');
    expect(view.lastSyncedText).toBe('Not yet synced');
    expect(view.showSyncAction).toBe(false);
    expect(view.syncActionDisabled).toBe(true);
    expect(view.badgeLabel).not.toContain('Synced');
  });

  it('guest with local study records online stays local-only and never claims Synced', () => {
    const view = describeSyncStatus(
      makeSnapshot({ totalEvents: 6, pendingCount: 6 }),
      NOW,
    );
    expect(view.badgeLabel).toBe('Saved on device');
    expect(view.summary).toContain('6 study records');
    expect(view.lastSyncedText).toBe('Not yet synced');
    expect(view.showSyncAction).toBe(false);
  });

  it('guest offline with and without local work stays honest about local storage', () => {
    const emptyOffline = describeSyncStatus(
      makeSnapshot({ state: 'offline', isOnline: false }),
      NOW,
    );
    expect(emptyOffline.badgeLabel).toBe('Offline');
    expect(emptyOffline.lastSyncedText).toBe('Not yet synced');
    expect(emptyOffline.showSyncAction).toBe(false);

    const localOffline = describeSyncStatus(
      makeSnapshot({ state: 'offline', isOnline: false, totalEvents: 3, pendingCount: 3 }),
      NOW,
    );
    expect(localOffline.badgeLabel).toBe('Offline · Local');
    expect(localOffline.summary).toContain('3 study records');
    expect(localOffline.lastSyncedText).toBe('Not yet synced');
  });

  it('signed-in user with no prior sync never claims Synced even with 0 pending', () => {
    const view = describeSyncStatus(
      makeSnapshot({
        state: 'pending',
        accountEmail: 'ada@example.invalid',
        canSync: true,
        hasSyncedBefore: false,
        pendingCount: 0,
      }),
      NOW,
    );
    expect(view.badgeLabel).toBe('Not synced yet');
    expect(view.heading).toBe('Waiting for first sync');
    expect(view.lastSyncedText).toBe('Not yet synced');
    expect(view.showSyncAction).toBe(true);
    expect(view.syncActionLabel).toBe('Sync now');
    expect(view.syncActionDisabled).toBe(false);
  });

  it('refuses to claim Synced if snapshot claims state=synced without verified timestamp evidence', () => {
    const view = describeSyncStatus(
      makeSnapshot({
        state: 'synced',
        accountEmail: 'ada@example.invalid',
        canSync: true,
        hasSyncedBefore: false,
        lastSyncedAt: null,
      }),
      NOW,
    );
    expect(view.badgeLabel).not.toBe('Synced');
    expect(view.lastSyncedText).toBe('Not yet synced');
  });

  it('signed-in pending after an earlier success distinguishes new updates from earlier backup', () => {
    const view = describeSyncStatus(
      makeSnapshot({
        state: 'pending',
        accountEmail: 'ada@example.invalid',
        canSync: true,
        hasSyncedBefore: true,
        lastSyncedAt: FIVE_MIN_AGO,
        serverVersion: 4,
        pendingCount: 2,
        totalEvents: 10,
      }),
      NOW,
    );
    expect(view.badgeLabel).toBe('2 pending');
    expect(view.heading).toBe('Updates waiting to sync');
    expect(view.lastSyncedText).toBe('5m ago');
    expect(view.summary).toContain('2 new updates');
    expect(view.summary).toContain('5m ago');
    expect(view.syncActionDisabled).toBe(false);
  });

  it('signed-in syncing disables action and distinguishes prior backup vs first sync', () => {
    const firstSync = describeSyncStatus(
      makeSnapshot({
        state: 'syncing',
        accountEmail: 'ada@example.invalid',
        canSync: true,
        hasSyncedBefore: false,
        pendingCount: 3,
      }),
      NOW,
    );
    expect(firstSync.badgeLabel).toBe('Syncing…');
    expect(firstSync.lastSyncedText).toBe('Not yet synced');
    expect(firstSync.syncActionDisabled).toBe(true);

    const incrementalSync = describeSyncStatus(
      makeSnapshot({
        state: 'syncing',
        accountEmail: 'ada@example.invalid',
        canSync: true,
        hasSyncedBefore: true,
        lastSyncedAt: FIVE_MIN_AGO,
        pendingCount: 1,
      }),
      NOW,
    );
    expect(incrementalSync.heading).toBe('Syncing new updates…');
    expect(incrementalSync.lastSyncedText).toBe('5m ago');
    expect(incrementalSync.summary).toContain('5m ago');
    expect(incrementalSync.syncActionDisabled).toBe(true);
  });

  it('signed-in synced with evidence shows Synced, timestamp, and enabled Sync now', () => {
    const view = describeSyncStatus(
      makeSnapshot({
        state: 'synced',
        accountEmail: 'ada@example.invalid',
        canSync: true,
        hasSyncedBefore: true,
        lastSyncedAt: NOW - 3000,
        serverVersion: 2,
        pendingCount: 0,
        totalEvents: 5,
      }),
      NOW,
    );
    expect(view.badgeLabel).toBe('Synced');
    expect(view.heading).toBe('All progress synced');
    expect(view.lastSyncedText).toBe('Just now');
    expect(view.syncActionDisabled).toBe(false);
  });

  it('overlapping state: signed-in offline with pending work after earlier success', () => {
    const view = describeSyncStatus(
      makeSnapshot({
        state: 'offline',
        isOnline: false,
        accountEmail: 'ada@example.invalid',
        canSync: true,
        hasSyncedBefore: true,
        lastSyncedAt: FIVE_MIN_AGO,
        serverVersion: 3,
        pendingCount: 4,
        totalEvents: 9,
      }),
      NOW,
    );
    expect(view.badgeLabel).toBe('Offline · 4 queued');
    expect(view.heading).toBe('Offline · 4 updates waiting');
    expect(view.lastSyncedText).toBe('5m ago');
    expect(view.summary).toContain('4 new updates');
    expect(view.summary).toContain('5m ago');
    expect(view.syncActionDisabled).toBe(true);
  });

  it('overlapping state: failed retry after an earlier success preserves previous timestamp and offers Retry sync', () => {
    const view = describeSyncStatus(
      makeSnapshot({
        state: 'error',
        isOnline: true,
        accountEmail: 'ada@example.invalid',
        canSync: true,
        hasSyncedBefore: true,
        lastSyncedAt: FIVE_MIN_AGO,
        serverVersion: 3,
        pendingCount: 2,
        totalEvents: 8,
        lastError: 'Service temporarily unavailable',
      }),
      NOW,
    );
    expect(view.badgeLabel).toBe('Sync failed · 2 waiting');
    expect(view.heading).toBe('Latest sync failed');
    expect(view.lastSyncedText).toBe('5m ago');
    expect(view.summary).toContain('2 new updates');
    expect(view.summary).toContain('5m ago');
    expect(view.syncActionLabel).toBe('Retry sync');
    expect(view.syncActionDisabled).toBe(false);
  });
});

describe('OfflineSyncController account isolation, error recovery, and guest honesty', () => {
  it('never starts a fresh guest in synced state and skips sync when signed out with cloud auth', async () => {
    let transportCalls = 0;
    const transport: SyncTransport = {
      async pullAndPush() {
        transportCalls += 1;
        return { ok: true, version: 1, remoteEvents: [] };
      },
    };

    const controller = new OfflineSyncController({ transport, isOnline: true });
    await controller.init({ initSupabase: false });
    expect(controller.getStatus().state).toBe('local-only');
    expect(controller.getStatus().lastSyncedAt).toBeNull();
    expect(controller.getStatus().hasSyncedBefore).toBe(false);

    // Enable cloud auth while remaining guest (signed out)
    await controller.setAccountSession(null, { supabaseConfigured: true });
    expect(controller.getStatus().state).toBe('local-only');
    expect(controller.getStatus().canSync).toBe(false);

    await controller.recordEvents([
      makeStudyEvent({
        id: 'guest_ev_1',
        kind: 'answer_submitted',
        ts_ms: 1_750_000_000_000,
        device_id: controller.getDeviceId(),
        card_id: 'q1',
        correct: true,
      }),
    ]);
    await controller.syncNow();
    expect(transportCalls).toBe(0);
    expect(controller.getStatus().state).toBe('local-only');
    expect(controller.getStatus().lastSyncedAt).toBeNull();

    controller.destroy();
  });

  it('handles failed retry after earlier success and recovers after reconnect', async () => {
    let mode: 'ok' | 'fail' = 'ok';
    let version = 0;
    const transport: SyncTransport = {
      async pullAndPush({ deltaEvents }): Promise<SyncTransportResult> {
        if (mode === 'fail') {
          return {
            ok: false,
            version,
            remoteEvents: [],
            error: 'Temporary gateway error (503)',
          };
        }
        version += 1;
        return { ok: true, version, remoteEvents: deltaEvents };
      },
    };

    const controller = new OfflineSyncController({ transport, isOnline: true });
    await controller.init({ initSupabase: false });
    await controller.setAccountSession(
      { email: 'alice@example.invalid', id: 'user-alice' },
      { supabaseConfigured: true, autoSync: false },
    );

    // Signed in, online, before first sync -> NOT synced
    expect(controller.getStatus().state).toBe('pending');
    expect(controller.getStatus().hasSyncedBefore).toBe(false);
    expect(controller.getStatus().lastSyncedAt).toBeNull();

    // First successful sync
    const first = await controller.syncNow();
    expect(first.synced).toBe(true);
    const firstSnap = controller.getStatus();
    expect(firstSnap.state).toBe('synced');
    expect(firstSnap.hasSyncedBefore).toBe(true);
    expect(firstSnap.lastSyncedAt).not.toBeNull();
    expect(firstSnap.serverVersion).toBe(1);

    // Offline with new pending work preserves earlier success evidence
    controller.setOnline(false);
    await controller.recordEvents([
      makeStudyEvent({
        id: 'ev_offline_1',
        kind: 'review_rated',
        ts_ms: 1_750_000_100_000,
        device_id: controller.getDeviceId(),
        card_id: 'q1',
        grade: 3,
      }),
    ]);
    const offlineSnap = controller.getStatus();
    expect(offlineSnap.state).toBe('offline');
    expect(offlineSnap.pendingCount).toBe(1);
    expect(offlineSnap.hasSyncedBefore).toBe(true);
    expect(offlineSnap.lastSyncedAt).toBe(firstSnap.lastSyncedAt);

    // Reconnect while transport fails -> overlapping error + earlier success
    mode = 'fail';
    controller.setOnline(true);
    await new Promise((r) => setTimeout(r, 30));
    const errSnap = controller.getStatus();
    expect(errSnap.state).toBe('error');
    expect(errSnap.pendingCount).toBe(1);
    expect(errSnap.lastError).toContain('503');
    expect(errSnap.hasSyncedBefore).toBe(true);
    expect(errSnap.lastSyncedAt).toBe(firstSnap.lastSyncedAt);
    expect(errSnap.serverVersion).toBe(1);

    // Retry succeeds -> recovers to synced with updated version
    mode = 'ok';
    const retry = await controller.syncNow();
    expect(retry.synced).toBe(true);
    const recovered = controller.getStatus();
    expect(recovered.state).toBe('synced');
    expect(recovered.pendingCount).toBe(0);
    expect(recovered.lastError).toBeNull();
    expect(recovered.serverVersion).toBe(2);
    expect(recovered.lastSyncedAt).toBeGreaterThanOrEqual(firstSnap.lastSyncedAt!);

    controller.destroy();
  });

  it('isolates sync status, version, and timestamps across sign-out and account switching', async () => {
    let version = 10;
    const transport: SyncTransport = {
      async pullAndPush() {
        version += 1;
        return { ok: true, version, remoteEvents: [] };
      },
    };

    const controller = new OfflineSyncController({ transport, isOnline: true });
    await controller.init({ initSupabase: false });

    // Account A completes a sync
    await controller.setAccountSession(
      { email: 'alice@example.invalid', id: 'user-alice' },
      { supabaseConfigured: true, autoSync: true },
    );
    const aliceSynced = controller.getStatus();
    expect(aliceSynced.state).toBe('synced');
    expect(aliceSynced.serverVersion).toBe(11);
    expect(aliceSynced.lastSyncedAt).not.toBeNull();

    // Sign out -> Guest must not see Alice's version, timestamp, or email
    await controller.setAccountSession(null, { supabaseConfigured: true });
    const guestAfterSignOut = controller.getStatus();
    expect(guestAfterSignOut.state).toBe('local-only');
    expect(guestAfterSignOut.accountEmail).toBeNull();
    expect(guestAfterSignOut.hasSyncedBefore).toBe(false);
    expect(guestAfterSignOut.lastSyncedAt).toBeNull();
    expect(guestAfterSignOut.serverVersion).toBe(0);

    // Account B signs in -> must not inherit Alice's sync evidence before Bob syncs
    await controller.setAccountSession(
      { email: 'bob@example.invalid', id: 'user-bob' },
      { supabaseConfigured: true, autoSync: false },
    );
    const bobBeforeSync = controller.getStatus();
    expect(bobBeforeSync.accountEmail).toBe('bob@example.invalid');
    expect(bobBeforeSync.state).toBe('pending');
    expect(bobBeforeSync.hasSyncedBefore).toBe(false);
    expect(bobBeforeSync.lastSyncedAt).toBeNull();
    expect(bobBeforeSync.serverVersion).toBe(0);

    // Account A signs back in -> restores Alice's isolated checkpoint
    await controller.setAccountSession(
      { email: 'alice@example.invalid', id: 'user-alice' },
      { supabaseConfigured: true, autoSync: false },
    );
    const aliceRestored = controller.getStatus();
    expect(aliceRestored.state).toBe('synced');
    expect(aliceRestored.serverVersion).toBe(11);
    expect(aliceRestored.lastSyncedAt).toBe(aliceSynced.lastSyncedAt);

    controller.destroy();
  });

  it('discards an in-flight sync result if the user signs out before it completes', async () => {
    let release!: (res: SyncTransportResult) => void;
    const transport: SyncTransport = {
      pullAndPush() {
        return new Promise<SyncTransportResult>((resolve) => {
          release = resolve;
        });
      },
    };

    const controller = new OfflineSyncController({ transport, isOnline: true });
    await controller.init({ initSupabase: false });
    await controller.setAccountSession(
      { email: 'alice@example.invalid', id: 'user-alice' },
      { supabaseConfigured: true, autoSync: false },
    );

    const inflight = controller.syncNow();
    expect(controller.getStatus().state).toBe('syncing');

    // User signs out while Alice's request is still in flight
    await controller.setAccountSession(null, { supabaseConfigured: true });
    release({ ok: true, version: 99, remoteEvents: [] });
    await inflight;

    const snap = controller.getStatus();
    expect(snap.state).toBe('local-only');
    expect(snap.accountEmail).toBeNull();
    expect(snap.lastSyncedAt).toBeNull();
    expect(snap.serverVersion).toBe(0);

    controller.destroy();
  });
});

describe('computeTodayStudyMetrics (scheduler validity rules: unknown vs real 0% retention)', () => {
  const TODAY = '2026-12-27';
  const NOW = new Date(`${TODAY}T12:00:00Z`).getTime();
  const DAY_MS = 86_400_000;

  it('returns avgRetentionPct = null for a fresh guest with 0 events', () => {
    const summary = summarizeLog([], TODAY);
    const metrics = computeTodayStudyMetrics({
      cards: summary.cards,
      todayIso: TODAY,
      nowMs: NOW,
      wasmReady: true,
      getRetrievability: retrievability,
    });
    expect(metrics.avgRetentionPct).toBeNull();
    expect(metrics.retentionSamples).toBe(0);
    expect(metrics.dailyGoalPct).toBe(0);
  });

  it('returns avgRetentionPct = null when only unrated answer_submitted or bookmarks exist', () => {
    const log: StudyEvent[] = [
      makeStudyEvent({
        id: 'ans_only_1',
        kind: 'answer_submitted',
        ts_ms: NOW - 1000,
        device_id: 'd1',
        card_id: 'q1',
        correct: false,
      }),
      makeStudyEvent({
        id: 'bm_1',
        kind: 'bookmark_toggled',
        ts_ms: NOW - 500,
        device_id: 'd1',
        lesson_id: 'deck_1',
        bookmarked: true,
      }),
    ];
    const summary = summarizeLog(log, TODAY);
    const metrics = computeTodayStudyMetrics({
      cards: summary.cards,
      todayIso: TODAY,
      nowMs: NOW,
      wasmReady: true,
      getRetrievability: retrievability,
    });
    expect(metrics.avgRetentionPct).toBeNull();
    expect(metrics.retentionSamples).toBe(0);
  });

  it('ignores cards violating scheduler validity rules (stability <= 0 or NaN or reviews === 0)', () => {
    const invalidCards: Record<string, CardSummary> = {
      zero_stab: { attempts: 1, correct: 0, reviews: 1, stability: 0, last_review_ms: NOW - DAY_MS },
      neg_stab: { attempts: 1, correct: 0, reviews: 1, stability: -2, last_review_ms: NOW - DAY_MS },
      nan_stab: { attempts: 1, correct: 0, reviews: 1, stability: Number.NaN, last_review_ms: NOW },
      no_rev: { attempts: 1, correct: 1, reviews: 0, stability: 3, last_review_ms: NOW },
    };
    for (const card of Object.values(invalidCards)) {
      expect(hasValidRetentionState(card)).toBe(false);
    }
    const metrics = computeTodayStudyMetrics({
      cards: invalidCards,
      todayIso: TODAY,
      nowMs: NOW,
      wasmReady: true,
      getRetrievability: retrievability,
    });
    expect(metrics.avgRetentionPct).toBeNull();
    expect(metrics.retentionSamples).toBe(0);
  });

  it('distinguishes a real 0% retention (decayed reviewed card via WASM FSRS) from missing data', () => {
    // Repeated Again lapses push FSRS stability low; after 25 years elapsed,
    // WASM fsrs_retrievability returns < 0.005 -> rounds to real 0%.
    const twentyFiveYearsAgo = NOW - 25 * 365 * DAY_MS;
    const log: StudyEvent[] = [
      makeStudyEvent({
        id: 'rev_lapse_1',
        kind: 'review_rated',
        ts_ms: twentyFiveYearsAgo - 30 * DAY_MS,
        device_id: 'd1',
        card_id: 'q_lapsed',
        grade: 1,
      }),
      makeStudyEvent({
        id: 'rev_lapse_2',
        kind: 'review_rated',
        ts_ms: twentyFiveYearsAgo,
        device_id: 'd1',
        card_id: 'q_lapsed',
        grade: 1,
      }),
    ];
    const summary = summarizeLog(log, TODAY);
    const card = summary.cards['q_lapsed'];
    expect(hasValidRetentionState(card)).toBe(true);
    expect(retrievability(card.stability!, NOW - card.last_review_ms!)).toBeLessThan(0.005);

    const metrics = computeTodayStudyMetrics({
      cards: summary.cards,
      todayIso: TODAY,
      nowMs: NOW,
      wasmReady: true,
      getRetrievability: retrievability,
    });
    expect(metrics.avgRetentionPct).toBe(0);
    expect(metrics.retentionSamples).toBe(1);
  });

  it('accepts epoch 0 as a valid finite last_review_ms and computes accurate positive retention', () => {
    const log: StudyEvent[] = [
      makeStudyEvent({
        id: 'rev_now',
        kind: 'review_rated',
        ts_ms: NOW,
        device_id: 'd1',
        card_id: 'q_fresh',
        grade: 3,
      }),
    ];
    const summary = summarizeLog(log, TODAY);
    const freshMetrics = computeTodayStudyMetrics({
      cards: summary.cards,
      todayIso: TODAY,
      nowMs: NOW,
      wasmReady: true,
      getRetrievability: retrievability,
    });
    expect(freshMetrics.avgRetentionPct).toBe(100);
    expect(freshMetrics.retentionSamples).toBe(1);

    const epochZeroCard: Record<string, CardSummary> = {
      epoch_card: { attempts: 1, correct: 1, reviews: 1, stability: 5, last_review_ms: 0 },
    };
    const epochMetrics = computeTodayStudyMetrics({
      cards: epochZeroCard,
      todayIso: TODAY,
      nowMs: 0,
      wasmReady: true,
      getRetrievability: retrievability,
    });
    expect(epochMetrics.avgRetentionPct).toBe(100);
    expect(epochMetrics.retentionSamples).toBe(1);
  });

  it('sorts scheduled items soonest-due first, builds a 7-day forecast, and formats relative due labels cleanly', () => {
    const cards: Record<string, CardSummary> = {
      q_later: {
        attempts: 1,
        correct: 1,
        reviews: 1,
        stability: 4,
        difficulty: 5,
        last_grade: 3,
        last_review_ms: NOW - 1000,
        due_at_ms: NOW + 3 * DAY_MS,
      },
      q_overdue: {
        attempts: 2,
        correct: 0,
        reviews: 2,
        stability: 0.6,
        difficulty: 8,
        last_grade: 1,
        last_review_ms: NOW - 2 * DAY_MS,
        due_at_ms: NOW - 60_000,
      },
      q_tomorrow: {
        attempts: 1,
        correct: 0,
        reviews: 1,
        stability: 0.8,
        difficulty: 7,
        last_grade: 1,
        last_review_ms: NOW - 5000,
        due_at_ms: NOW + 14 * 3_600_000,
      },
    };

    const metrics = computeTodayStudyMetrics({
      cards,
      todayIso: TODAY,
      nowMs: NOW,
      wasmReady: true,
      getRetrievability: retrievability,
    });

    expect(metrics.scheduledItems.map((i) => i.cardId)).toEqual([
      'q_overdue',
      'q_tomorrow',
      'q_later',
    ]);
    expect(metrics.weakCardCount).toBe(2);
    expect(metrics.forecastDays).toHaveLength(7);
    expect(metrics.forecastDays[0].isToday).toBe(true);
    expect(metrics.forecastDays.reduce((sum, d) => sum + d.count, 0)).toBeGreaterThanOrEqual(2);

    expect(formatRelativeReviewDue(NOW - 60_000, NOW)).toEqual({ label: 'Due now', isDue: true });
    const fourteenHours = formatRelativeReviewDue(NOW + 14 * 3_600_000, NOW);
    expect(fourteenHours.isDue).toBe(false);
    expect(fourteenHours.label).not.toMatch(/0\.\d+d/);
    const threeDays = formatRelativeReviewDue(NOW + 3 * DAY_MS, NOW);
    expect(threeDays.label).toMatch(/^In [234]d · /);
  });
});
