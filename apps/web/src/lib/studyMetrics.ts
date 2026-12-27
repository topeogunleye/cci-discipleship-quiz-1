import type { CardSummary } from './studyCore';

export interface RecentScheduleItem {
  cardId: string;
  dueAtMs: number;
  stability: number;
  difficulty: number;
  lastReviewMs: number;
  lastGrade: number;
}

export interface ReviewForecastDay {
  iso: string;
  label: string;
  isToday: boolean;
  count: number;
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
  weakCardCount: number;
  forecastDays: ReviewForecastDay[];
  scheduledItems: RecentScheduleItem[];
  recentReschedules: RecentScheduleItem[];
}

export function formatRelativeReviewDue(
  dueAtMs: number,
  nowMs: number,
): { label: string; isDue: boolean } {
  const diffMs = dueAtMs - nowMs;
  if (diffMs <= 5 * 60_000) {
    return { label: 'Due now', isDue: true };
  }
  const hours = diffMs / 3_600_000;
  const dueDateObj = new Date(dueAtMs);
  const nowDateObj = new Date(nowMs);
  const shortDate = dueDateObj.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
  const sameDay =
    dueDateObj.getFullYear() === nowDateObj.getFullYear() &&
    dueDateObj.getMonth() === nowDateObj.getMonth() &&
    dueDateObj.getDate() === nowDateObj.getDate();

  if (hours < 24) {
    const roundedHours = Math.max(1, Math.round(hours));
    return {
      label: sameDay ? `In ${roundedHours}h` : `Tomorrow · ${roundedHours}h`,
      isDue: false,
    };
  }

  const startOfToday = new Date(
    nowDateObj.getFullYear(),
    nowDateObj.getMonth(),
    nowDateObj.getDate(),
  ).getTime();
  const startOfDueDay = new Date(
    dueDateObj.getFullYear(),
    dueDateObj.getMonth(),
    dueDateObj.getDate(),
  ).getTime();
  const calendarDays = Math.round((startOfDueDay - startOfToday) / 86_400_000);

  if (calendarDays <= 1) {
    return { label: `Tomorrow · ${shortDate}`, isDue: false };
  }
  return { label: `In ${calendarDays}d · ${shortDate}`, isDue: false };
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

  recentReschedules.sort(
    (a, b) =>
      a.dueAtMs - b.dueAtMs ||
      a.lastGrade - b.lastGrade ||
      b.lastReviewMs - a.lastReviewMs,
  );

  const weakCardCount = recentReschedules.filter((item) => item.lastGrade === 1).length;

  // Build 7-day workload forecast starting from todayIso (UTC calendar days).
  const forecastDays: ReviewForecastDay[] = [];
  for (let i = 0; i < 7; i++) {
    const dayStart = todayStartMs + i * 86_400_000;
    const dayEnd = dayStart + 86_400_000;
    const d = new Date(dayStart + 12 * 3_600_000);
    const iso = d.toISOString().slice(0, 10);
    const label =
      i === 0
        ? 'Today'
        : d.toLocaleDateString(undefined, { weekday: 'short' }).slice(0, 2);
    const count = recentReschedules.filter((item) =>
      i === 0 ? item.dueAtMs < dayEnd : item.dueAtMs >= dayStart && item.dueAtMs < dayEnd,
    ).length;
    forecastDays.push({
      iso,
      label,
      isToday: i === 0,
      count,
    });
  }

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
    weakCardCount,
    forecastDays,
    scheduledItems: recentReschedules,
    recentReschedules: recentReschedules.slice(0, 6),
  };
}
