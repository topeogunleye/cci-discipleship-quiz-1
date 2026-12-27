import { useMemo } from 'react';
import type { DeckSummary } from '../content';
import {
  retrievability,
  summarizeLog,
  type CardSummary,
  type StudyEvent,
} from '../lib/studyCore';
import { computeTodayStudyMetrics } from '../lib/studyMetrics';

const GRADE_LABELS: Record<number, string> = {
  1: 'Again',
  2: 'Hard',
  3: 'Good',
  4: 'Easy',
};

export interface TodayReviewViewProps {
  decks: DeckSummary[];
  eventLog: StudyEvent[];
  wasmReady: boolean;
  onStartDeckReview: (deck: DeckSummary) => void;
  onBrowseDecks: () => void;
  onOpenTutor: () => void;
  onOpenCohort: () => void;
  onOpenBibleRef?: (reference: string) => void;
}

const DAILY_SCRIPTURE_FOCUS: Array<{
  reference: string;
  theme: string;
  prompt: string;
}> = [
  {
    reference: '2 Timothy 2:15',
    theme: 'Rightly Dividing the Word',
    prompt: 'Give diligence to present thyself approved unto God, handling aright the word of truth.',
  },
  {
    reference: 'Colossians 3:16',
    theme: 'Dwelling Richly in Scripture',
    prompt: 'Let the word of Christ dwell in you richly; in all wisdom teaching and admonishing one another.',
  },
  {
    reference: 'Psalm 119:105',
    theme: 'Lamp Unto Our Feet',
    prompt: 'Thy word is a lamp unto my feet, and light unto my path.',
  },
  {
    reference: 'Romans 12:2',
    theme: 'Renewing the Mind',
    prompt: 'Be ye transformed by the renewing of your mind, that ye may prove what is the good and acceptable will of God.',
  },
  {
    reference: 'Joshua 1:8',
    theme: 'Day & Night Meditation',
    prompt: 'This book of the law shall not depart out of thy mouth, but thou shalt meditate thereon day and night.',
  },
  {
    reference: 'Hebrews 4:12',
    theme: 'Living & Active Word',
    prompt: 'For the word of God is living, and active, and sharper than any two-edged sword.',
  },
  {
    reference: 'John 8:31-32',
    theme: 'Abiding in Truth',
    prompt: 'If ye abide in my word, then are ye truly my disciples; and ye shall know the truth.',
  },
];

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

function formatEditorialDate(): string {
  return new Date().toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
}

function getEditorialSalutation(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Morning Study';
  if (hour < 17) return 'Afternoon Study';
  return 'Evening Study';
}

export default function TodayReviewView({
  decks,
  eventLog,
  wasmReady,
  onStartDeckReview,
  onBrowseDecks,
  onOpenTutor,
  onOpenCohort,
  onOpenBibleRef,
}: TodayReviewViewProps) {
  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const editorialDate = useMemo(() => formatEditorialDate(), []);
  const salutation = useMemo(() => getEditorialSalutation(), []);
  const nowMs = Date.now();

  const dailyFocus = useMemo(() => {
    const dayIdx = new Date().getDay();
    return DAILY_SCRIPTURE_FOCUS[dayIdx % DAILY_SCRIPTURE_FOCUS.length];
  }, []);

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

  const metrics = useMemo(
    () =>
      computeTodayStudyMetrics({
        cards: summary.cards,
        todayIso,
        nowMs,
        wasmReady,
        getRetrievability: retrievability,
      }),
    [summary.cards, todayIso, nowMs, wasmReady],
  );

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

  // Concentric SVG mastery & daily progress rings
  const outerRadius = 54;
  const outerCirc = 2 * Math.PI * outerRadius;
  const outerFillRatio = metrics.avgRetentionPct !== null ? metrics.avgRetentionPct / 100 : 0;
  const outerDashOffset = outerCirc * (1 - outerFillRatio);

  const innerRadius = 42;
  const innerCirc = 2 * Math.PI * innerRadius;
  const innerFillRatio = metrics.dailyGoalPct > 0 ? Math.max(0.06, metrics.dailyGoalPct / 100) : 0;
  const innerDashOffset = innerCirc * (1 - innerFillRatio);

  const retentionCaption =
    metrics.avgRetentionPct !== null
      ? `Based on ${metrics.retentionSamples} reviewed ${metrics.retentionSamples === 1 ? 'card' : 'cards'}`
      : 'Review cards to estimate';

  const ringAriaLabel =
    metrics.avgRetentionPct !== null
      ? `Estimated retention ${metrics.avgRetentionPct} percent based on ${metrics.retentionSamples} reviewed ${metrics.retentionSamples === 1 ? 'card' : 'cards'}, daily goal ${metrics.dailyGoalPct} percent`
      : `Estimated retention not yet available, review cards to estimate, daily goal ${metrics.dailyGoalPct} percent`;

  return (
    <div className="space-y-8" data-testid="today-review-view">
      {/* Asymmetric Editorial Broadsheet Bento */}
      <section
        aria-label="Today's study review summary"
        className="grid gap-6 lg:grid-cols-12"
      >
        {/* Left Broadsheet Hero + Tactile Layered Index Deck Stack (8 cols) */}
        <div className="index-card-surface relative min-w-0 overflow-hidden rounded-3xl p-5 sm:p-8 lg:col-span-8">
          {/* Subtle top crimson bookmark ribbon accent */}
          <span
            className="pointer-events-none absolute right-8 top-0 h-7 w-5 rounded-b-sm bg-brand shadow-seal"
            aria-hidden="true"
          />

          <div className="flex flex-wrap items-center gap-2.5 text-[11px] font-semibold uppercase tracking-[0.18em] text-ink-muted">
            <span className="text-crimson-text">{salutation}</span>
            <span aria-hidden="true">·</span>
            <span>{editorialDate}</span>
          </div>

          <h1 className="mt-2.5 font-serif text-3xl font-medium tracking-tight text-ink sm:text-[42px] sm:leading-[1.1]">
            Today&apos;s Study
          </h1>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-ink-secondary">
            {metrics.overdueOrDueCount > 0 ? (
              <>
                <strong className="font-semibold text-ink">
                  {metrics.overdueOrDueCount} {metrics.overdueOrDueCount === 1 ? 'card' : 'cards'} due for review
                </strong>{' '}
                alongside {Math.max(0, 10 - metrics.reviewedTodayCount)} new cards. Each rating
                schedules your next review on this device and backs up when you sign in.
              </>
            ) : (
              <>
                <strong className="font-semibold text-ink">
                  {metrics.totalDueToday} {metrics.totalDueToday === 1 ? 'card' : 'cards'} ready
                </strong>{' '}
                for today&apos;s unhurried review. Works offline and adapts to what you remember
                best.
              </>
            )}
          </p>

          {/* Tactile Layered "Start Adaptive Session" Deck Stack */}
          {primaryDeck && (
            <div className="relative mt-7 pb-3 pt-1">
              {/* Back layer card 2 */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-4 bottom-0 top-4 rounded-2xl border border-hairline bg-subtle/80 transition-transform duration-300"
              />
              {/* Back layer card 1 */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-2 bottom-1.5 top-2 rounded-2xl border border-hairline bg-inset shadow-sm"
              />

              {/* Front cotton index card */}
              <div className="relative rounded-2xl border border-edge bg-card p-4 shadow-paper transition-transform duration-200 hover:-translate-y-0.5 sm:p-6">
                <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
                  <div className="w-full min-w-0 md:flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-crimson-soft px-2.5 py-0.5 text-[11px] font-semibold text-crimson-text">
                        <span className="h-1.5 w-1.5 rounded-full bg-brand" aria-hidden="true" />
                        Next Adaptive Stack
                      </span>
                      <span className="font-mono text-[11px] font-medium text-ink-muted">
                        {primaryDeck.questions} index cards
                      </span>
                    </div>
                    <h2 className="mt-2 break-words font-serif text-xl font-medium leading-snug text-ink">
                      {primaryDeck.title}
                    </h2>
                    <p className="mt-1 text-xs text-ink-muted">
                      Spaced review cards with keyboard support &amp; inline Scripture lookups
                    </p>
                  </div>

                  <button
                    type="button"
                    data-testid="start-adaptive-review-btn"
                    onClick={() => onStartDeckReview(primaryDeck)}
                    className="inline-flex min-h-[44px] w-full shrink-0 items-center justify-center gap-2 rounded-full bg-brand px-5 py-2.5 text-sm font-semibold text-white shadow-seal transition-colors hover:bg-brand-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 focus-visible:ring-offset-card md:w-auto"
                  >
                    <span>Start Adaptive Session</span>
                    <span aria-hidden="true">→</span>
                  </button>
                </div>

                {/* Subtle ruled card footer */}
                <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-hairline pt-3.5 sm:gap-2.5">
                  <button
                    type="button"
                    onClick={onBrowseDecks}
                    className="min-h-[44px] rounded-full border border-edge bg-inset px-3.5 py-1.5 text-xs font-semibold text-ink-secondary transition-colors hover:border-ink/30 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  >
                    Browse Decks &amp; Lessons
                  </button>
                  <button
                    type="button"
                    onClick={onOpenCohort}
                    className="min-h-[44px] rounded-full border border-edge bg-inset px-3.5 py-1.5 text-xs font-semibold text-ink-secondary transition-colors hover:border-ink/30 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  >
                    Join Live Cohort
                  </button>
                  <button
                    type="button"
                    onClick={onOpenTutor}
                    className="min-h-[44px] text-xs font-semibold text-crimson-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand sm:ml-auto"
                  >
                    Ask Study Companion →
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Right Animated Circular Mastery & Streak Sanctuary Card (4 cols) */}
        <aside
          aria-label="Mastery and study streak"
          className="index-card-surface flex flex-col justify-between rounded-3xl p-6 lg:col-span-4"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-ink-muted">
              Mastery &amp; Rhythm
            </span>
            <span className="rounded-full bg-brass-soft px-2.5 py-0.5 font-mono text-[11px] font-semibold text-brass-text">
              Best {summary.longest_streak}d
            </span>
          </div>

          {/* Animated Dual Concentric SVG Ring */}
          <div className="my-4 flex items-center justify-center gap-5 sm:gap-6 lg:flex-col lg:gap-4">
            <div className="relative flex h-32 w-32 shrink-0 items-center justify-center">
              <svg
                className="h-32 w-32 -rotate-90"
                viewBox="0 0 128 128"
                role="img"
                aria-label={ringAriaLabel}
              >
                {/* Outer track (Mastery / Retention) */}
                <circle
                  cx="64"
                  cy="64"
                  r={outerRadius}
                  fill="none"
                  stroke="var(--border-hairline)"
                  strokeWidth="6"
                />
                <circle
                  cx="64"
                  cy="64"
                  r={outerRadius}
                  fill="none"
                  stroke="var(--olive-fill)"
                  strokeWidth="6"
                  strokeLinecap="round"
                  strokeDasharray={outerCirc}
                  strokeDashoffset={outerDashOffset}
                  className="transition-[stroke-dashoffset] duration-700 ease-out"
                />
                {/* Inner track (Daily streak rhythm in antique brass) */}
                <circle
                  cx="64"
                  cy="64"
                  r={innerRadius}
                  fill="none"
                  stroke="var(--border-hairline)"
                  strokeWidth="4.5"
                />
                <circle
                  cx="64"
                  cy="64"
                  r={innerRadius}
                  fill="none"
                  stroke="var(--brass-fill)"
                  strokeWidth="4.5"
                  strokeLinecap="round"
                  strokeDasharray={innerCirc}
                  strokeDashoffset={innerDashOffset}
                  className="transition-[stroke-dashoffset] duration-700 ease-out"
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center px-3 text-center">
                <span
                  data-testid="retention-ring-value"
                  className="font-mono text-xl font-bold tracking-tight text-ink"
                >
                  {metrics.avgRetentionPct !== null ? `${metrics.avgRetentionPct}%` : '—'}
                </span>
                <span
                  className={
                    metrics.avgRetentionPct !== null
                      ? 'text-[10px] font-semibold uppercase tracking-[0.14em] text-olive-text'
                      : 'mt-0.5 max-w-[68px] text-[9px] font-semibold uppercase leading-tight tracking-[0.08em] text-ink-muted'
                  }
                >
                  {metrics.avgRetentionPct !== null ? 'Retention' : 'Needs reviews'}
                </span>
              </div>
            </div>

            <div className="text-left lg:text-center">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-muted">
                Current Streak
              </p>
              <p
                data-testid="current-streak-value"
                className="mt-0.5 font-serif text-3xl font-medium tracking-tight text-ink"
              >
                {summary.current_streak}{' '}
                <span className="font-sans text-sm font-semibold text-brass-text">
                  {summary.current_streak === 1 ? 'day' : 'days'}
                </span>
              </p>
            </div>
          </div>

          {/* 7-day woven streak strip */}
          <div className="border-t border-hairline pt-4">
            <div
              className="grid grid-cols-7 gap-1.5"
              aria-label="Past 7 days study streak"
            >
              {last7Days.map((day) => {
                const active = streakDaySet.has(day.iso);
                return (
                  <div key={day.iso} className="flex flex-col items-center gap-1">
                    <span
                      className={`flex h-7 w-7 items-center justify-center rounded-full font-mono text-[11px] font-semibold transition-colors ${
                        active
                          ? 'bg-brand text-white shadow-seal'
                          : 'border border-hairline bg-inset text-ink-muted'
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
        </aside>
      </section>

      {/* Calm Scripture Focus Strip */}
      <section
        aria-label="Daily Scripture focus"
        className="relative overflow-hidden rounded-2xl border border-hairline bg-card/85 px-5 py-4 shadow-paper sm:px-6 sm:py-5"
      >
        <div
          className="absolute inset-y-0 left-0 w-1 bg-brass"
          aria-hidden="true"
        />
        <div className="flex flex-col items-start gap-3.5 pl-2 sm:flex-row sm:items-center sm:justify-between sm:gap-5">
          <div className="w-full min-w-0 sm:flex-1">
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-brass-text sm:tracking-[0.18em]">
              Scripture Focus · {dailyFocus.theme}
            </p>
            <p
              data-testid="scripture-focus-quote"
              className="mt-1.5 font-serif text-base italic leading-relaxed text-ink sm:text-lg"
            >
              “{dailyFocus.prompt}”
            </p>
          </div>
          {onOpenBibleRef ? (
            <button
              type="button"
              data-testid="scripture-focus-action"
              onClick={() => onOpenBibleRef(dailyFocus.reference)}
              className="inline-flex min-h-[44px] shrink-0 items-center gap-2 rounded-full border border-brass/35 bg-brass-soft px-4 py-2 text-xs font-semibold text-brass-text transition-colors hover:bg-brass hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 focus-visible:ring-offset-card"
            >
              <span>Read {dailyFocus.reference}</span>
              <span aria-hidden="true">↗</span>
            </button>
          ) : (
            <span className="shrink-0 font-mono text-xs font-semibold text-brass-text">
              {dailyFocus.reference}
            </span>
          )}
        </div>
      </section>

      {/* Editorial Ledger Metrics Row */}
      <section aria-label="Study metrics" className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <div className="index-card-surface rounded-2xl p-4 sm:p-5">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-muted">
            Due Today
          </p>
          <p
            data-testid="fsrs-due-count"
            className="mt-2 font-mono text-2xl font-semibold tracking-tight text-ink sm:text-3xl"
          >
            {metrics.totalDueToday}
          </p>
          <p className="mt-1 text-[11px] text-ink-muted">Adaptive daily queue</p>
        </div>

        <div className="index-card-surface rounded-2xl p-4 sm:p-5">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-muted">
            Reviewed Today
          </p>
          <p
            data-testid="fsrs-reviewed-today"
            className="mt-2 font-mono text-2xl font-semibold tracking-tight text-olive-text sm:text-3xl"
          >
            {metrics.reviewedTodayCount}
          </p>
          <p className="mt-1 text-[11px] text-ink-muted">Saved on this device</p>
        </div>

        <div className="index-card-surface rounded-2xl p-4 sm:p-5">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-muted">
            Scheduled Ahead
          </p>
          <p
            data-testid="fsrs-scheduled-ahead"
            className="mt-2 font-mono text-2xl font-semibold tracking-tight text-brass-text sm:text-3xl"
          >
            {metrics.scheduledFutureCount}
          </p>
          <p className="mt-1 text-[11px] text-ink-muted">Spaced future reviews</p>
        </div>

        <div className="index-card-surface rounded-2xl p-4 sm:p-5">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-muted">
            Est. Retention
          </p>
          <p
            data-testid="fsrs-retention-value"
            className="mt-2 font-mono text-2xl font-semibold tracking-tight text-ink sm:text-3xl"
          >
            {metrics.avgRetentionPct !== null ? `${metrics.avgRetentionPct}%` : '—'}
          </p>
          <p data-testid="fsrs-retention-caption" className="mt-1 text-[11px] text-ink-muted">
            {retentionCaption}
          </p>
        </div>
      </section>

      {/* Upcoming Review Plan (shows reschedules immediately after reviews) */}
      {metrics.recentReschedules.length > 0 && (
        <section
          aria-label="Upcoming scheduled reviews"
          data-testid="fsrs-schedule-list"
          className="index-card-surface rounded-3xl p-6"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-hairline pb-3.5">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-olive-text">
                Spaced Review Plan
              </p>
              <h3 className="mt-0.5 font-serif text-lg font-medium text-ink">
                Upcoming Reviews
              </h3>
            </div>
            <span className="font-mono text-xs text-ink-muted">
              {metrics.scheduledFutureCount} scheduled · {metrics.overdueOrDueCount} due now
            </span>
          </div>
          <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
            {metrics.recentReschedules.map((item) => {
              const daysUntil = Math.max(0, (item.dueAtMs - nowMs) / 86_400_000);
              const dueDate = new Date(item.dueAtMs).toLocaleDateString(undefined, {
                month: 'short',
                day: 'numeric',
              });
              const ratingLabel = GRADE_LABELS[item.lastGrade] ?? `Rating ${item.lastGrade}`;
              return (
                <div
                  key={item.cardId}
                  className="flex items-center justify-between rounded-xl border border-hairline bg-inset px-4 py-3 text-xs"
                >
                  <div className="min-w-0">
                    <p className="truncate font-mono text-[11px] font-semibold text-ink">
                      {item.cardId}
                    </p>
                    <p className="mt-0.5 text-[11px] text-ink-muted">
                      Last rated {ratingLabel}
                    </p>
                  </div>
                  <span className="ml-3 shrink-0 rounded-full bg-olive-soft px-2.5 py-1 font-mono text-[11px] font-semibold text-olive-text">
                    {daysUntil < 0.05 ? 'Due now' : `In ${daysUntil.toFixed(1)}d (${dueDate})`}
                  </span>
                </div>
              );
            })}
          </div>
          <details
            data-testid="schedule-technical-details"
            className="mt-4 border-t border-hairline pt-3 text-xs text-ink-secondary"
          >
            <summary className="cursor-pointer select-none rounded-lg py-1 font-semibold text-ink-muted transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand">
              Scheduler diagnostics
            </summary>
            <ul className="mt-2 space-y-1 rounded-xl border border-hairline bg-inset p-3 font-mono text-[11px] text-ink-secondary">
              {metrics.recentReschedules.map((item) => (
                <li key={item.cardId} className="flex flex-wrap items-center justify-between gap-2">
                  <span className="truncate text-ink">{item.cardId}</span>
                  <span>
                    FSRS S={item.stability.toFixed(2)} · D={item.difficulty.toFixed(2)} · G
                    {item.lastGrade}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        </section>
      )}

      {/* Priority Study Decks — Physical Index Card Grid */}
      <section aria-label="Priority study decks">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-ink-muted">
              Curriculum Archive
            </p>
            <h3 className="mt-0.5 font-serif text-2xl font-medium text-ink">
              Priority Study Decks
            </h3>
          </div>
          <button
            type="button"
            onClick={onBrowseDecks}
            className="inline-flex min-h-[44px] items-center px-1 text-xs font-semibold text-crimson-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            View full library →
          </button>
        </div>

        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {featuredDecks.map((deck, idx) => {
            const prog = deckProgressMap.get(deck.id);
            const reviewedCount = prog ? prog.reviewed.size : 0;
            const dueCount = prog ? prog.due : Math.min(10, deck.questions);
            const pct = Math.min(
              100,
              Math.round((reviewedCount / Math.max(1, deck.questions)) * 100),
            );

            return (
              <article
                key={deck.id}
                className="index-card-surface group flex min-w-0 flex-col justify-between rounded-2xl p-5 transition-all duration-200 hover:-translate-y-0.5 hover:border-edge hover:shadow-paper-lg"
              >
                <div className="min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-semibold text-ink-muted">
                      NO. {String(idx + 1).padStart(2, '0')}
                    </span>
                    <span className="rounded-full bg-crimson-soft px-2.5 py-0.5 font-mono text-[11px] font-semibold text-crimson-text">
                      {dueCount} due
                    </span>
                  </div>

                  <h4 className="mt-3 break-words font-serif text-lg font-medium leading-snug text-ink">
                    {deck.title}
                  </h4>

                  <div className="mt-4">
                    <div className="flex justify-between font-mono text-[11px] text-ink-muted">
                      <span>Mastery</span>
                      <span>
                        {reviewedCount}/{deck.questions} ({pct}%)
                      </span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-subtle">
                      <div
                        className="h-full rounded-full bg-olive transition-all duration-300"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onStartDeckReview(deck)}
                  className="mt-5 flex w-full items-center justify-between rounded-xl border border-edge bg-inset px-4 py-2.5 text-xs font-semibold text-ink transition-colors group-hover:border-brand group-hover:bg-brand group-hover:text-white"
                >
                  <span>Review Deck</span>
                  <span className="font-mono text-[11px] opacity-80">
                    {deck.questions} cards →
                  </span>
                </button>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
