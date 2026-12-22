import { useMemo } from 'react';
import type { DeckSummary } from '../content';
import {
  retrievability,
  summarizeLog,
  type CardSummary,
  type StudyEvent,
} from '../lib/studyCore';

export interface TodayReviewViewProps {
  decks: DeckSummary[];
  eventLog: StudyEvent[];
  wasmReady: boolean;
  onStartDeckReview: (deck: DeckSummary) => void;
  onBrowseDecks: () => void;
  onOpenTutor: () => void;
  onOpenCohort: () => void;
}

function getLast7Days(todayIso: string): Array<{ iso: string; label: string }> {
  const base = new Date(`${todayIso}T12:00:00Z`);
  const days: Array<{ iso: string; label: string }> = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(base.getTime() - i * 86_400_000);
    const iso = d.toISOString().slice(0, 10);
    const label = d.toLocaleDateString(undefined, { weekday: 'short' }).slice(0, 2);
    days.push({ iso, label });
  }
  return days;
}

export default function TodayReviewView({
  decks,
  eventLog,
  wasmReady,
  onStartDeckReview,
  onBrowseDecks,
  onOpenTutor,
  onOpenCohort,
}: TodayReviewViewProps) {
  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const nowMs = Date.now();

  const summary = useMemo(() => {
    if (!wasmReady) {
      return {
        cards: {} as Record<string, CardSummary>,
        bookmarks: {} as Record<string, boolean>,
        streak_days: [] as string[],
        current_streak: 0,
        longest_streak: 0,
      };
    }
    return summarizeLog(eventLog, todayIso);
  }, [wasmReady, eventLog, todayIso]);

  const metrics = useMemo(() => {
    const entries = Object.entries(summary.cards);
    let overdueOrDueCount = 0;
    let scheduledFutureCount = 0;
    let reviewedTodayCount = 0;
    let totalRetrievability = 0;
    let retrievabilitySamples = 0;
    const todayStartMs = new Date(`${todayIso}T00:00:00Z`).getTime();

    const recentReschedules: Array<{
      cardId: string;
      dueAtMs: number;
      stability: number;
      difficulty: number;
      lastReviewMs: number;
      lastGrade: number;
    }> = [];

    for (const [cardId, card] of entries) {
      if (card.last_review_ms && card.last_review_ms >= todayStartMs) {
        reviewedTodayCount += 1;
      }
      if (card.due_at_ms !== null && card.due_at_ms !== undefined) {
        if (card.due_at_ms <= nowMs) {
          overdueOrDueCount += 1;
        } else {
          scheduledFutureCount += 1;
        }
      }
      if (card.stability && card.last_review_ms && wasmReady) {
        totalRetrievability += retrievability(
          card.stability,
          Math.max(0, nowMs - card.last_review_ms),
        );
        retrievabilitySamples += 1;
      }
      if (
        card.due_at_ms &&
        card.stability &&
        card.difficulty &&
        card.last_review_ms &&
        card.last_grade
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

    // Daily adaptive target: all currently due FSRS cards + up to 10 fresh cards if none due
    const dailyNewQuota = Math.max(0, 10 - reviewedTodayCount);
    const totalDueToday = overdueOrDueCount + dailyNewQuota;
    const avgRetentionPct =
      retrievabilitySamples > 0
        ? Math.round((totalRetrievability / retrievabilitySamples) * 100)
        : 100;

    return {
      overdueOrDueCount,
      scheduledFutureCount,
      reviewedTodayCount,
      totalDueToday,
      avgRetentionPct,
      recentReschedules: recentReschedules.slice(0, 6),
    };
  }, [summary.cards, todayIso, nowMs, wasmReady]);

  // Count reviewed cards per deck via eventLog lesson_id
  const deckProgressMap = useMemo(() => {
    const map = new Map<string, { reviewed: Set<string>; due: number }>();
    for (const ev of eventLog) {
      if (!ev.lesson_id || !ev.card_id) continue;
      if (!map.has(ev.lesson_id)) {
        map.set(ev.lesson_id, { reviewed: new Set(), due: 0 });
      }
      if (ev.kind === 'review_rated') {
        map.get(ev.lesson_id)!.reviewed.add(ev.card_id);
      }
    }
    for (const entry of map.values()) {
      let due = 0;
      for (const cardId of entry.reviewed) {
        const c = summary.cards[cardId];
        if (!c?.due_at_ms || c.due_at_ms <= nowMs) due += 1;
      }
      entry.due = due;
    }
    return map;
  }, [eventLog, summary.cards, nowMs]);

  const featuredDecks = useMemo(() => {
    const coreDecks = decks.filter((d) => d.curriculum === null);
    return (coreDecks.length > 0 ? coreDecks : decks).slice(0, 6);
  }, [decks]);

  const primaryDeck = featuredDecks[0] ?? decks[0] ?? null;
  const streakDaySet = useMemo(() => new Set(summary.streak_days), [summary.streak_days]);
  const last7Days = useMemo(() => getLast7Days(todayIso), [todayIso]);

  return (
    <div className="space-y-6" data-testid="today-review-view">
      {/* Hero adaptive queue & streak banner */}
      <section
        aria-label="Today's adaptive FSRS summary"
        className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm"
      >
        <div className="flex flex-wrap items-start justify-between gap-6">
          <div className="max-w-xl">
            <p className="text-xs font-semibold uppercase tracking-wider text-brand">
              Today&apos;s Adaptive Review Queue
            </p>
            <h2 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
              {metrics.overdueOrDueCount > 0
                ? `${metrics.overdueOrDueCount} due for FSRS recall + ${Math.max(0, 10 - metrics.reviewedTodayCount)} new`
                : `${metrics.totalDueToday} cards ready for today`}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              Powered by Rust/WASM FSRS spaced repetition. Every rating schedules your next
              review offline in IndexedDB and merges cleanly across devices.
            </p>

            <div className="mt-5 flex flex-wrap items-center gap-3">
              {primaryDeck && (
                <button
                  type="button"
                  data-testid="start-adaptive-review-btn"
                  onClick={() => onStartDeckReview(primaryDeck)}
                  className="inline-flex items-center gap-2 rounded-full bg-brand px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-brand-dark transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
                >
                  Start Adaptive Review
                </button>
              )}
              <button
                type="button"
                onClick={onBrowseDecks}
                className="rounded-full border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50 transition-colors"
              >
                Browse Decks &amp; Lessons
              </button>
              <button
                type="button"
                onClick={onOpenCohort}
                className="rounded-full border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50 transition-colors"
              >
                Join Live Cohort
              </button>
            </div>
          </div>

          {/* Streak widget */}
          <div className="w-full rounded-2xl border border-slate-200 bg-surface p-4 sm:w-64">
            <div className="flex items-baseline justify-between">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                Study Streak
              </span>
              <span className="text-xs font-medium text-slate-600">
                Best: {summary.longest_streak}d
              </span>
            </div>
            <p
              data-testid="current-streak-value"
              className="mt-1 text-3xl font-extrabold text-brand"
            >
              {summary.current_streak}{' '}
              <span className="text-sm font-semibold text-slate-700">
                {summary.current_streak === 1 ? 'day' : 'days'}
              </span>
            </p>
            <div
              className="mt-3 grid grid-cols-7 gap-1"
              aria-label="Past 7 days study streak"
            >
              {last7Days.map((day) => {
                const active = streakDaySet.has(day.iso);
                return (
                  <div key={day.iso} className="flex flex-col items-center gap-1">
                    <span
                      className={`flex h-7 w-7 items-center justify-center rounded-full text-[11px] font-bold ${
                        active
                          ? 'bg-brand text-white'
                          : 'border border-slate-300 bg-white text-slate-600'
                      }`}
                      title={`${day.iso}${active ? ' — studied' : ''}`}
                    >
                      {active ? '✓' : day.label}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Stat tiles */}
        <div className="mt-6 grid grid-cols-2 gap-3 border-t border-slate-100 pt-5 sm:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-surface p-3.5">
            <p className="text-xs font-medium text-slate-600">Due Today</p>
            <p data-testid="fsrs-due-count" className="mt-1 text-2xl font-bold text-slate-900">
              {metrics.totalDueToday}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-surface p-3.5">
            <p className="text-xs font-medium text-slate-600">Reviewed Today</p>
            <p
              data-testid="fsrs-reviewed-today"
              className="mt-1 text-2xl font-bold text-emerald-800"
            >
              {metrics.reviewedTodayCount}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-surface p-3.5">
            <p className="text-xs font-medium text-slate-600">Scheduled Ahead</p>
            <p
              data-testid="fsrs-scheduled-ahead"
              className="mt-1 text-2xl font-bold text-indigo-800"
            >
              {metrics.scheduledFutureCount}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-surface p-3.5">
            <p className="text-xs font-medium text-slate-600">Est. Retention</p>
            <p className="mt-1 text-2xl font-bold text-slate-900">{metrics.avgRetentionPct}%</p>
          </div>
        </div>
      </section>

      {/* Active FSRS Schedule Feed (shows reschedules immediately after reviews) */}
      {metrics.recentReschedules.length > 0 && (
        <section
          aria-label="Recent FSRS schedules"
          data-testid="fsrs-schedule-list"
          className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">
              Adaptive FSRS Schedule (Synced CRDT State)
            </h3>
            <span className="text-xs font-medium text-slate-600">
              {metrics.scheduledFutureCount} scheduled · {metrics.overdueOrDueCount} due now
            </span>
          </div>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {metrics.recentReschedules.map((item) => {
              const daysUntil = Math.max(0, (item.dueAtMs - nowMs) / 86_400_000);
              const dueDate = new Date(item.dueAtMs).toLocaleDateString(undefined, {
                month: 'short',
                day: 'numeric',
              });
              return (
                <div
                  key={item.cardId}
                  className="flex items-center justify-between rounded-xl border border-slate-200 bg-surface px-3.5 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <p className="truncate font-mono text-[11px] font-semibold text-slate-800">
                      {item.cardId}
                    </p>
                    <p className="text-slate-600">
                      S={item.stability.toFixed(2)} · D={item.difficulty.toFixed(2)} · Grade{' '}
                      {item.lastGrade}
                    </p>
                  </div>
                  <span className="ml-3 shrink-0 rounded-full bg-emerald-100 px-2.5 py-1 font-semibold text-emerald-900">
                    {daysUntil < 0.05 ? 'Due now' : `In ${daysUntil.toFixed(1)}d (${dueDate})`}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Priority Deck Queue */}
      <section aria-label="Priority study decks">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-slate-900">Priority Study Decks</h3>
          <button
            type="button"
            onClick={onOpenTutor}
            className="text-xs font-semibold text-brand hover:underline"
          >
            Need help? Ask AI Study Tutor →
          </button>
        </div>

        <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {featuredDecks.map((deck) => {
            const prog = deckProgressMap.get(deck.id);
            const reviewedCount = prog ? prog.reviewed.size : 0;
            const dueCount = prog ? prog.due : Math.min(10, deck.questions);
            const pct = Math.min(100, Math.round((reviewedCount / Math.max(1, deck.questions)) * 100));

            return (
              <article
                key={deck.id}
                className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition-shadow hover:shadow-md"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded-full bg-brand/10 px-2.5 py-0.5 text-[11px] font-semibold text-brand">
                      {dueCount} due
                    </span>
                    <span className="text-xs text-slate-600">{deck.questions} cards</span>
                  </div>
                  <h4 className="mt-2.5 text-sm font-bold leading-snug text-slate-900">
                    {deck.title}
                  </h4>
                  <div className="mt-3">
                    <div className="flex justify-between text-[11px] text-slate-600">
                      <span>Reviewed</span>
                      <span>
                        {reviewedCount}/{deck.questions} ({pct}%)
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full rounded-full bg-brand transition-all duration-300"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onStartDeckReview(deck)}
                  className="mt-4 w-full rounded-xl bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-brand transition-colors"
                >
                  Review Deck
                </button>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
