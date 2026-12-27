import type { CardSummary } from './studyCore';

export interface RecentScheduleItem {
  cardId: string;
  dueAtMs: number;
  stability: number;
  difficulty: number;
  lastReviewMs: number;
  lastGrade: number;
}

export interface TodayStudyMetrics {
  overdueOrDueCount: number;
  scheduledFutureCount: number;
  reviewedTodayCount: number;
  totalDueToday: number;
  /**
   * Mean predicted recall percentage across cards with a valid scheduler memory
   * state (`reviews > 0`, finite `stability > 0`, finite `last_review_ms`).
   * `null` when no valid reviewed cards exist yet — distinct from a real `0%`.
   */
  avgRetentionPct: number | null;
  retentionSamples: number;
  dailyGoalPct: number;
  recentReschedules: RecentScheduleItem[];
}

export type RetrievabilityFn = (stability: number, elapsedMs: number) => number;

/**
 * Matches the scheduler's validity rules (`crates/study-core/src/fsrs.rs` & `merge.rs`):
 * a card only has a valid retention estimate after at least one rated review
 * produced positive finite stability and a finite review timestamp.
 */
export function hasValidRetentionState(
  card: CardSummary,
): card is CardSummary & { stability: number; last_review_ms: number } {
  return (
    card.reviews > 0 &&
    typeof card.stability === 'number' &&
    Number.isFinite(card.stability) &&
    card.stability > 0 &&
    typeof card.last_review_ms === 'number' &&
    Number.isFinite(card.last_review_ms)
  );
}

export function computeTodayStudyMetrics(params: {
  cards: Record<string, CardSummary>;
  todayIso: string;
  nowMs: number;
  wasmReady: boolean;
  getRetrievability: RetrievabilityFn;
}): TodayStudyMetrics {
  const { cards, todayIso, nowMs, wasmReady, getRetrievability } = params;
  const entries = Object.entries(cards);
  let overdueOrDueCount = 0;
  let scheduledFutureCount = 0;
  let reviewedTodayCount = 0;
  let totalRetrievability = 0;
  let retentionSamples = 0;
  const todayStartMs = new Date(`${todayIso}T00:00:00Z`).getTime();

  const recentReschedules: RecentScheduleItem[] = [];

  for (const [cardId, card] of entries) {
    if (
      typeof card.last_review_ms === 'number' &&
      Number.isFinite(card.last_review_ms) &&
      card.last_review_ms >= todayStartMs
    ) {
      reviewedTodayCount += 1;
    }

    if (typeof card.due_at_ms === 'number' && Number.isFinite(card.due_at_ms)) {
      if (card.due_at_ms <= nowMs) {
        overdueOrDueCount += 1;
      } else {
        scheduledFutureCount += 1;
      }
    }

    if (wasmReady && hasValidRetentionState(card)) {
      const r = getRetrievability(card.stability, Math.max(0, nowMs - card.last_review_ms));
      if (Number.isFinite(r)) {
        totalRetrievability += Math.max(0, Math.min(1, r));
        retentionSamples += 1;
      }
    }

    if (
      typeof card.due_at_ms === 'number' &&
      Number.isFinite(card.due_at_ms) &&
      hasValidRetentionState(card) &&
      typeof card.difficulty === 'number' &&
      Number.isFinite(card.difficulty) &&
      typeof card.last_grade === 'number'
    ) {
      recentReschedules.push({
        cardId,
        dueAtMs: card.due_at_ms,
        stability: card.stability,
        difficulty: card.difficulty,
        lastReviewMs: card.last_review_ms,
        lastGrade: card.last_grade,
      });
    }
  }

  recentReschedules.sort((a, b) => b.lastReviewMs - a.lastReviewMs);

  const dailyNewQuota = Math.max(0, 10 - reviewedTodayCount);
  const totalDueToday = overdueOrDueCount + dailyNewQuota;
  const avgRetentionPct =
    retentionSamples > 0
      ? Math.max(0, Math.min(100, Math.round((totalRetrievability / retentionSamples) * 100)))
      : null;
  const dailyGoalPct = Math.min(100, Math.round((reviewedTodayCount / 10) * 100));

  return {
    overdueOrDueCount,
    scheduledFutureCount,
    reviewedTodayCount,
    totalDueToday,
    avgRetentionPct,
    retentionSamples,
    dailyGoalPct,
    recentReschedules: recentReschedules.slice(0, 6),
  };
}
