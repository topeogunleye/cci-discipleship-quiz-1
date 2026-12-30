import { useEffect, useMemo, useRef, useState } from 'react';
import { loadDeckArtifact, type DeckSummary } from '../content';
import {
  retrievability,
  summarizeLog,
  type CardSummary,
  type StudyEvent,
} from '../lib/studyCore';
import {
  computeTodayStudyMetrics,
  formatRelativeReviewDue,
} from '../lib/studyMetrics';
import type { QuizLaunchOrigin, TutorSearchDoc } from '../lib/tutorClient';
import type { WatchHistoryEntry } from '../lib/watchHistory';
import { formatTimestamp } from '../lib/tutorClient';
import FirstStepsCard from './FirstStepsCard';
import type { FirstStepId, FirstStepsProgress } from '../lib/onboardingState';

const GRADE_LABELS: Record<number, string> = {
  1: 'Again',
  2: 'Hard',
  3: 'Good',
  4: 'Easy',
};

type ScheduleFilter = 'all' | 'due' | 'weak';

function gradeBadgeClasses(grade: number): string {
  if (grade === 1) {
    return 'border-brand/25 bg-crimson-soft text-crimson-text';
  }
  if (grade === 2) {
    return 'border-brass/35 bg-brass-soft text-brass-text';
  }
  return 'border-olive/25 bg-olive-soft text-olive-text';
}

function extractQuestionStem(rawText: string): string {
  const stem = rawText.split(/\s+A\.\s+/)[0]?.trim() ?? '';
  return stem || rawText.slice(0, 140).trim();
}

function cleanLessonLabel(rawTitle?: string): string {
  if (!rawTitle) return '';
  return rawTitle
    .split(/\s*[—–]\s*\[/)[0]
    .replace(/\s*\(approximate[^)]*\)/gi, '')
    .trim();
}

export interface TodayReviewViewProps {
  decks: DeckSummary[];
  eventLog: StudyEvent[];
  wasmReady: boolean;
  offlineDocs?: TutorSearchDoc[];
  continueWatching?: WatchHistoryEntry | null;
  onResumeLesson?: (entry: WatchHistoryEntry) => void;
  onDismissContinueWatching?: (entry: WatchHistoryEntry) => void;
  onStartDeckReview: (deck: DeckSummary) => void;
  onStartFocusedReview?: (
    deck: DeckSummary,
    focusQuestionIds: string[],
    lessonTitle?: string,
    origin?: QuizLaunchOrigin,
  ) => void;
  onBrowseDecks: () => void;
  onOpenTutor: () => void;
  onOpenCohort: () => void;
  onOpenBibleRef?: (reference: string) => void;
  firstStepsProgress?: FirstStepsProgress;
  onStartTour?: () => void;
  onDismissFirstSteps?: () => void;
  onOpenSync?: () => void;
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

function formatCompactDeckTitle(title: string): { shortTitle: string; sectionMeta: string | null } {
  const m = /^Discipleship Experience\s*\((Section\s+\d+)\)\s+(.+)$/i.exec(title.trim());
  if (m) {
    return { shortTitle: m[2].trim(), sectionMeta: m[1] };
  }
  return { shortTitle: title, sectionMeta: null };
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
  offlineDocs = [],
  continueWatching = null,
  onResumeLesson,
  onDismissContinueWatching,
  onStartDeckReview,
  onStartFocusedReview,
  onBrowseDecks,
  onOpenTutor,
  onOpenCohort,
  onOpenBibleRef,
  firstStepsProgress,
  onStartTour,
  onDismissFirstSteps,
  onOpenSync,
}: TodayReviewViewProps) {
  const [scheduleFilter, setScheduleFilter] = useState<ScheduleFilter>('all');
  const [showAllScheduled, setShowAllScheduled] = useState(false);
  const [deckQuestionMeta, setDeckQuestionMeta] = useState<
    Record<string, { stem: string; lessonTitle: string; deckId: string; scriptureRef: string | null }>
  >({});
  const requestedDecksRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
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

  const deckById = useMemo(() => {
    const map = new Map<string, DeckSummary>();
    for (const d of decks) {
      map.set(d.id, d);
      if (d.legacyDeckId) map.set(d.legacyDeckId, d);
    }
    return map;
  }, [decks]);

  const questionMetaById = useMemo(() => {
    const map = new Map<
      string,
      { stem: string; lessonTitle: string; deckId: string; scriptureRef: string | null }
    >();
    for (const doc of offlineDocs) {
      if (doc.chunk_kind !== 'quiz-question' || !doc.question_id) continue;
      if (map.has(doc.question_id)) continue;
      map.set(doc.question_id, {
        stem: extractQuestionStem(doc.text),
        lessonTitle: cleanLessonLabel(doc.lesson_title || doc.title),
        deckId: doc.deck_id ?? '',
        scriptureRef: doc.scripture_refs?.[0] ?? null,
      });
    }
    return map;
  }, [offlineDocs]);

  const cardDeckFromEvents = useMemo(() => {
    const map = new Map<string, string>();
    for (const ev of eventLog) {
      if (ev.card_id && ev.lesson_id) {
        map.set(ev.card_id, ev.lesson_id);
      }
    }
    return map;
  }, [eventLog]);

  // Fall back to loading individual deck artifacts if any scheduled card is missing from tutor-search-docs.json
  useEffect(() => {
    const missingDeckIds = new Set<string>();
    for (const item of metrics.scheduledItems) {
      if (questionMetaById.has(item.cardId) || deckQuestionMeta[item.cardId]) continue;
      const rawDeckId = cardDeckFromEvents.get(item.cardId);
      const deck = rawDeckId ? deckById.get(rawDeckId) : undefined;
      if (deck && !requestedDecksRef.current.has(deck.id)) {
        missingDeckIds.add(deck.id);
      }
    }
    if (missingDeckIds.size === 0) return;

    for (const deckId of missingDeckIds) {
      requestedDecksRef.current.add(deckId);
      void loadDeckArtifact(deckId)
        .then((payload) => {
          if (!mountedRef.current) return;
          const entries: Record<
            string,
            { stem: string; lessonTitle: string; deckId: string; scriptureRef: string | null }
          > = {};
          for (const q of payload.deck.questions ?? []) {
            if (!q.id || !q.question) continue;
            entries[q.id] = {
              stem: q.question.trim(),
              lessonTitle: '',
              deckId: payload.deck.id,
              scriptureRef: null,
            };
          }
          if (Object.keys(entries).length > 0) {
            setDeckQuestionMeta((prev) => ({ ...prev, ...entries }));
          }
        })
        .catch(() => {
          requestedDecksRef.current.delete(deckId);
        });
    }
  }, [metrics.scheduledItems, questionMetaById, deckQuestionMeta, cardDeckFromEvents, deckById]);

  const enrichedSchedule = useMemo(() => {
    return metrics.scheduledItems.map((item) => {
      const qMeta = questionMetaById.get(item.cardId) ?? deckQuestionMeta[item.cardId];
      const rawDeckId = qMeta?.deckId || cardDeckFromEvents.get(item.cardId) || null;
      const deck = rawDeckId ? deckById.get(rawDeckId) ?? null : null;
      const dueInfo = formatRelativeReviewDue(item.dueAtMs, nowMs);
      const subtitleParts: string[] = [];
      if (qMeta?.lessonTitle) subtitleParts.push(qMeta.lessonTitle);
      if (deck?.title && deck.title !== qMeta?.lessonTitle) {
        subtitleParts.push(deck.title);
      }
      return {
        ...item,
        questionStem: qMeta?.stem || null,
        lessonTitle: qMeta?.lessonTitle || null,
        scriptureRef: qMeta?.scriptureRef || null,
        deck,
        dueLabel: dueInfo.label,
        isDueNow: dueInfo.isDue,
        subtitle: subtitleParts.join(' · '),
      };
    });
  }, [metrics.scheduledItems, questionMetaById, deckQuestionMeta, cardDeckFromEvents, deckById, nowMs]);

  const dueNowItems = useMemo(
    () => enrichedSchedule.filter((item) => item.isDueNow),
    [enrichedSchedule],
  );
  const weakItems = useMemo(
    () => enrichedSchedule.filter((item) => item.lastGrade <= 2),
    [enrichedSchedule],
  );

  const bestDueGroup = useMemo(() => {
    const byDeck = new Map<string, { deck: DeckSummary; ids: string[] }>();
    for (const item of dueNowItems) {
      if (!item.deck) continue;
      const entry = byDeck.get(item.deck.id) ?? { deck: item.deck, ids: [] };
      entry.ids.push(item.cardId);
      byDeck.set(item.deck.id, entry);
    }
    let best: { deck: DeckSummary; ids: string[] } | null = null;
    for (const entry of byDeck.values()) {
      if (!best || entry.ids.length > best.ids.length) best = entry;
    }
    return best;
  }, [dueNowItems]);

  const bestWeakGroup = useMemo(() => {
    const againItems = enrichedSchedule.filter((item) => item.lastGrade === 1 && item.deck);
    const source = againItems.length > 0 ? againItems : weakItems.filter((item) => item.deck);
    const byDeck = new Map<string, { deck: DeckSummary; ids: string[] }>();
    for (const item of source) {
      if (!item.deck) continue;
      const entry = byDeck.get(item.deck.id) ?? { deck: item.deck, ids: [] };
      entry.ids.push(item.cardId);
      byDeck.set(item.deck.id, entry);
    }
    let best: { deck: DeckSummary; ids: string[] } | null = null;
    for (const entry of byDeck.values()) {
      if (!best || entry.ids.length > best.ids.length) best = entry;
    }
    return best;
  }, [enrichedSchedule, weakItems]);

  const activeFilter: ScheduleFilter =
    scheduleFilter === 'due' && dueNowItems.length === 0
      ? 'all'
      : scheduleFilter === 'weak' && weakItems.length === 0
        ? 'all'
        : scheduleFilter;

  const filteredSchedule =
    activeFilter === 'due'
      ? dueNowItems
      : activeFilter === 'weak'
        ? weakItems
        : enrichedSchedule;

  const visibleSchedule = showAllScheduled
    ? filteredSchedule.slice(0, 18)
    : filteredSchedule.slice(0, 6);

  const maxForecastCount = useMemo(
    () => Math.max(1, ...metrics.forecastDays.map((d) => d.count)),
    [metrics.forecastDays],
  );

  function triggerFocusedPractice(
    deck: DeckSummary,
    cardIds: string[],
    label?: string,
    origin: QuizLaunchOrigin = 'due',
  ) {
    if (onStartFocusedReview) {
      onStartFocusedReview(deck, cardIds, label, origin);
    } else {
      onStartDeckReview(deck);
    }
  }

  const dailyNewQuota = Math.max(0, 10 - metrics.reviewedTodayCount);
  const isFirstVisit = metrics.retentionSamples === 0 && metrics.reviewedTodayCount === 0;
  const isDayComplete = metrics.reviewedTodayCount >= 10 && metrics.overdueOrDueCount === 0;
  const firstSessionCount = primaryDeck ? Math.min(10, primaryDeck.questions) : 10;
  const showOnboardingStrip = Boolean(firstStepsProgress?.shouldShowCard && onStartTour);
  const nextScheduledItem = enrichedSchedule.find((item) => !item.isDueNow) ?? null;
  const primaryDeckDisplay = primaryDeck
    ? formatCompactDeckTitle(primaryDeck.title)
    : { shortTitle: '', sectionMeta: null };

  const heroCtaLabel = isFirstVisit
    ? `Start your first ${firstSessionCount} cards`
    : isDayComplete
      ? 'Study more cards'
      : bestDueGroup
        ? `Review ${bestDueGroup.ids.length} due ${bestDueGroup.ids.length === 1 ? 'card' : 'cards'}`
        : 'Start Adaptive Session';

  function handlePrimaryHeroAction() {
    if (bestDueGroup) {
      triggerFocusedPractice(bestDueGroup.deck, bestDueGroup.ids, bestDueGroup.deck.title, 'due');
      return;
    }
    if (primaryDeck) {
      onStartDeckReview(primaryDeck);
    }
  }

  const upcomingReviewsSection =
    enrichedSchedule.length > 0 ? (
      <section
        aria-label="Upcoming scheduled reviews"
        data-testid="fsrs-schedule-list"
        className="index-card-surface rounded-3xl p-4 sm:p-6"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-hairline pb-4">
          <div className="min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-olive-text">
              Spaced Review Plan
            </p>
            <h3 className="mt-0.5 font-serif text-xl font-medium text-ink">
              Upcoming Reviews
            </h3>
            <p className="mt-0.5 font-mono text-xs text-ink-muted">
              {metrics.scheduledFutureCount} scheduled ahead · {metrics.overdueOrDueCount} due now
            </p>
          </div>

          {(bestDueGroup || bestWeakGroup) && (
            <div className="flex flex-wrap items-center gap-2">
              {bestDueGroup && (
                <button
                  type="button"
                  data-testid="review-due-now-btn"
                  onClick={() =>
                    triggerFocusedPractice(
                      bestDueGroup.deck,
                      bestDueGroup.ids,
                      bestDueGroup.deck.title,
                      'due',
                    )
                  }
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-brand px-4 py-2 text-xs font-semibold text-white shadow-seal transition-colors hover:bg-brand-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                >
                  <span>
                    Review {bestDueGroup.ids.length} due now
                  </span>
                  <span aria-hidden="true">→</span>
                </button>
              )}
              {bestWeakGroup && (
                <button
                  type="button"
                  data-testid="drill-weak-cards-btn"
                  onClick={() =>
                    triggerFocusedPractice(
                      bestWeakGroup.deck,
                      bestWeakGroup.ids,
                      bestWeakGroup.deck.title,
                      'weak',
                    )
                  }
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-brass/45 bg-brass-soft px-3.5 py-2 text-xs font-semibold text-brass-text transition-colors hover:border-brass focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                >
                  <span>
                    Drill {bestWeakGroup.ids.length} weak{' '}
                    {bestWeakGroup.ids.length === 1 ? 'card' : 'cards'}
                  </span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* 7-Day Review Workload Forecast Strip */}
        <div
          data-testid="review-forecast-strip"
          aria-label="7-day review workload forecast"
          className="mt-4 rounded-2xl border border-hairline bg-inset/70 px-2.5 py-3 sm:px-4"
        >
          <div className="mb-2 flex items-center justify-between text-[11px]">
            <span className="font-semibold uppercase tracking-[0.14em] text-ink-muted">
              7-Day Forecast
            </span>
            <span className="font-mono text-ink-secondary">
              {enrichedSchedule.length}{' '}
              {enrichedSchedule.length === 1 ? 'card' : 'cards'} tracked
            </span>
          </div>
          <div className="grid grid-cols-7 gap-1 sm:gap-2">
            {metrics.forecastDays.map((day) => {
              const barHeightPct =
                day.count > 0 ? Math.max(22, Math.round((day.count / maxForecastCount) * 100)) : 10;
              return (
                <div
                  key={day.iso}
                  className="flex min-w-0 flex-col items-center gap-1"
                  title={`${day.iso}: ${day.count} ${day.count === 1 ? 'review' : 'reviews'}`}
                >
                  <span
                    className={`font-mono text-[11px] font-semibold ${
                      day.count === 0
                        ? 'text-ink-muted/60'
                        : day.isToday
                          ? 'text-crimson-text'
                          : 'text-ink'
                    }`}
                  >
                    {day.count}
                  </span>
                  <div className="flex h-8 w-full max-w-[28px] items-end justify-center rounded-md bg-subtle/80 p-0.5">
                    <div
                      className={`w-full rounded-sm transition-all duration-300 ${
                        day.count === 0
                          ? 'bg-hairline'
                          : day.isToday
                            ? 'bg-brand'
                            : 'bg-olive'
                      }`}
                      style={{ height: `${barHeightPct}%` }}
                    />
                  </div>
                  <span
                    className={`truncate text-[10px] font-semibold ${
                      day.isToday ? 'text-crimson-text' : 'text-ink-muted'
                    }`}
                  >
                    {day.label}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Filter Pills with accessible >=44px touch targets and verified contrast */}
        {(dueNowItems.length > 0 || weakItems.length > 0) && (
          <div
            role="group"
            aria-label="Filter scheduled reviews"
            className="mt-3.5 flex flex-wrap items-center gap-2"
          >
            <button
              type="button"
              aria-pressed={activeFilter === 'all'}
              onClick={() => setScheduleFilter('all')}
              className={`min-h-11 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                activeFilter === 'all'
                  ? 'bg-ink text-canvas shadow-sm'
                  : 'border border-hairline bg-inset text-ink-secondary hover:text-ink'
              }`}
            >
              All ({enrichedSchedule.length})
            </button>
            {dueNowItems.length > 0 && (
              <button
                type="button"
                aria-pressed={activeFilter === 'due'}
                onClick={() => setScheduleFilter('due')}
                className={`min-h-11 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                  activeFilter === 'due'
                    ? 'bg-brand text-white shadow-seal'
                    : 'border border-brand/25 bg-crimson-soft text-crimson-text hover:bg-brand hover:text-white'
                }`}
              >
                Due now ({dueNowItems.length})
              </button>
            )}
            {weakItems.length > 0 && (
              <button
                type="button"
                aria-pressed={activeFilter === 'weak'}
                onClick={() => setScheduleFilter('weak')}
                className={`min-h-11 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                  activeFilter === 'weak'
                    ? 'border-2 border-brass bg-brass-soft text-brass-text shadow-sm'
                    : 'border border-brass/35 bg-inset text-brass-text hover:bg-brass-soft'
                }`}
              >
                Needs practice ({weakItems.length})
              </button>
            )}
          </div>
        )}

        {/* Chronological Question Cards */}
        <div className="mt-3.5 grid gap-2.5 sm:grid-cols-2">
          {visibleSchedule.map((item) => {
            const ratingLabel = GRADE_LABELS[item.lastGrade] ?? `Rating ${item.lastGrade}`;
            const displayTitle =
              item.questionStem || (item.deck ? item.deck.title : 'Scheduled review card');
            const displaySubtitle = item.questionStem
              ? item.subtitle || (item.scriptureRef ? item.scriptureRef : 'Saved review card')
              : item.deck
                ? 'Scheduled review card'
                : 'Loading question…';
            const duePillClass = item.isDueNow
              ? 'bg-crimson-soft text-crimson-text border border-brand/25'
              : 'bg-olive-soft text-olive-text border border-olive/20';

            const cardInner = (
              <>
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span
                    className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${gradeBadgeClasses(
                      item.lastGrade,
                    )}`}
                  >
                    Rated {ratingLabel}
                  </span>
                  <span
                    className={`shrink-0 rounded-full px-2.5 py-0.5 font-mono text-[10.5px] font-semibold ${duePillClass}`}
                  >
                    {item.dueLabel}
                  </span>
                </div>

                <p className="mt-2 line-clamp-2 text-[13px] font-medium leading-snug text-ink">
                  {displayTitle}
                </p>

                <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-ink-muted">
                  <span className="min-w-0 truncate">{displaySubtitle}</span>
                  {item.deck && (
                    <span className="shrink-0 font-semibold text-crimson-text">
                      Practice →
                    </span>
                  )}
                </div>
              </>
            );

            if (item.deck) {
              const targetDeck = item.deck;
              const itemOrigin: QuizLaunchOrigin = item.isDueNow
                ? 'due'
                : item.lastGrade <= 2
                  ? 'weak'
                  : 'due';
              return (
                <button
                  key={item.cardId}
                  type="button"
                  onClick={() =>
                    triggerFocusedPractice(
                      targetDeck,
                      [item.cardId],
                      item.lessonTitle || targetDeck.title,
                      itemOrigin,
                    )
                  }
                  className="flex min-h-[44px] w-full min-w-0 flex-col justify-between rounded-2xl border border-hairline bg-inset p-3.5 text-left text-xs transition-all hover:-translate-y-0.5 hover:border-brand/40 hover:bg-card hover:shadow-paper focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                >
                  {cardInner}
                </button>
              );
            }

            return (
              <div
                key={item.cardId}
                className="flex min-w-0 flex-col justify-between rounded-2xl border border-hairline bg-inset p-3.5 text-xs"
              >
                {cardInner}
              </div>
            );
          })}
        </div>

        {filteredSchedule.length > 6 && (
          <div className="mt-3.5 flex justify-center">
            <button
              type="button"
              onClick={() => setShowAllScheduled((s) => !s)}
              className="inline-flex min-h-11 items-center rounded-full border border-edge bg-inset px-4 py-1.5 text-xs font-semibold text-ink-secondary transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            >
              {showAllScheduled
                ? 'Show fewer'
                : `Show ${Math.min(18, filteredSchedule.length) - 6} more upcoming`}
            </button>
          </div>
        )}

        <details
          data-testid="schedule-technical-details"
          className="mt-4 border-t border-hairline pt-3 text-xs text-ink-secondary"
        >
          <summary className="cursor-pointer select-none rounded-lg py-1 font-semibold text-ink-muted transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand">
            Scheduler diagnostics
          </summary>
          <ul className="mt-2 space-y-1 rounded-xl border border-hairline bg-inset p-3 font-mono text-[11px] text-ink-secondary">
            {visibleSchedule.map((item) => (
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
    ) : null;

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
    <div className="space-y-6 sm:space-y-8" data-testid="today-review-view">
      {/* Asymmetric Editorial Broadsheet Bento */}
      <section
        aria-label="Today's study review summary"
        className="grid gap-5 sm:gap-6 lg:grid-cols-12"
      >
        {/* Left Broadsheet Hero — compact above-the-fold CTA on 320px phones, rich editorial card on sm+ */}
        <div className="index-card-surface relative min-w-0 overflow-hidden rounded-3xl p-4 sm:p-8 lg:col-span-8">
          <span
            className="pointer-events-none absolute right-6 top-0 hidden h-7 w-5 rounded-b-sm bg-brand shadow-seal sm:block"
            aria-hidden="true"
          />

          <div className="flex flex-wrap items-center gap-2 text-[10.5px] font-semibold uppercase tracking-[0.16em] text-ink-muted sm:gap-2.5 sm:text-[11px] sm:tracking-[0.18em]">
            <span className="text-crimson-text">{salutation}</span>
            <span aria-hidden="true">·</span>
            <span>{editorialDate}</span>
          </div>

          <h1 className="mt-1 font-serif text-2xl font-medium tracking-tight text-ink sm:mt-2.5 sm:text-[42px] sm:leading-[1.1]">
            Today&apos;s Study
          </h1>
          <p className="mt-1.5 max-w-xl text-[13px] leading-snug text-ink-secondary sm:mt-2 sm:text-sm sm:leading-relaxed">
            {isDayComplete ? (
              <>
                <strong className="font-semibold text-ink">
                  You reviewed {metrics.reviewedTodayCount} cards today.
                </strong>{' '}
                {nextScheduledItem
                  ? `Next scheduled review: ${nextScheduledItem.dueLabel.toLowerCase()}.`
                  : 'All due reviews are caught up for today.'}
              </>
            ) : metrics.overdueOrDueCount > 0 ? (
              <>
                <strong className="font-semibold text-ink">
                  {metrics.overdueOrDueCount} {metrics.overdueOrDueCount === 1 ? 'card' : 'cards'} due now
                </strong>
                {dailyNewQuota > 0 ? ` · ${dailyNewQuota} new ready.` : '.'}{' '}
                <span className="hidden sm:inline">
                  Each rating schedules your next review on this device and backs up when you sign in.
                </span>
              </>
            ) : isFirstVisit ? (
              <>
                <strong className="font-semibold text-ink">
                  {firstSessionCount} new cards ready
                </strong>{' '}
                to begin your study rhythm.{' '}
                <span className="hidden sm:inline">
                  Works offline and adapts to what you remember best.
                </span>
              </>
            ) : (
              <>
                <strong className="font-semibold text-ink">
                  {dailyNewQuota} new {dailyNewQuota === 1 ? 'card' : 'cards'} ready
                </strong>{' '}
                for today&apos;s session.
              </>
            )}
          </p>

          {/* Above-the-fold onboarding entry strip — visible immediately on first visit, hides once complete or dismissed */}
          {showOnboardingStrip && firstStepsProgress && onStartTour && (
            <div
              data-testid="hero-onboarding-strip"
              className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-brand/25 bg-crimson-soft px-3 py-2 sm:mt-4 sm:px-4 sm:py-2.5"
            >
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                <span className="font-semibold text-crimson-text">New here?</span>
                <span className="font-mono text-[11px] font-semibold text-brass-text">
                  {firstStepsProgress.completedCount}/{firstStepsProgress.totalCount} first steps
                </span>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  data-testid="hero-scroll-first-steps-btn"
                  onClick={() => {
                    const el = document.getElementById('first-steps-guide');
                    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    el?.focus({ preventScroll: true });
                  }}
                  className="inline-flex min-h-[44px] items-center rounded-full border border-edge bg-card px-3 text-xs font-semibold text-ink-secondary transition-colors hover:border-ink/30 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                >
                  Steps ↓
                </button>
                <button
                  type="button"
                  data-testid="hero-start-tour-btn"
                  onClick={onStartTour}
                  className="inline-flex min-h-[44px] items-center rounded-full border border-brand/40 bg-card px-3.5 text-xs font-semibold text-crimson-text transition-colors hover:bg-brand hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                >
                  Take 30s tour
                </button>
              </div>
            </div>
          )}

          {/* Primary Session Card — clears floating mobile dock at 320×568 */}
          {primaryDeck && (
            <div className={`relative sm:pb-3 sm:pt-1 ${showOnboardingStrip ? 'mt-2.5 sm:mt-4' : 'mt-3.5 sm:mt-7'}`}>
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-4 bottom-0 top-4 hidden rounded-2xl border border-hairline bg-subtle/80 sm:block"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-2 bottom-1.5 top-2 hidden rounded-2xl border border-hairline bg-inset shadow-sm sm:block"
              />

              <div className="relative rounded-2xl border border-edge bg-card p-3.5 shadow-paper sm:p-6">
                <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between md:gap-4">
                  <div className="w-full min-w-0 md:flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                          isDayComplete
                            ? 'bg-olive-soft text-olive-text'
                            : 'bg-crimson-soft text-crimson-text'
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            isDayComplete ? 'bg-olive' : 'bg-brand'
                          }`}
                          aria-hidden="true"
                        />
                        {isFirstVisit
                          ? 'Your First Session'
                          : isDayComplete
                            ? 'Daily Goal Complete'
                            : bestDueGroup
                              ? 'Due Review Queue'
                              : 'Next Study Stack'}
                      </span>
                      <span className="font-mono text-[11px] font-medium text-ink-muted">
                        {primaryDeckDisplay.sectionMeta
                          ? `${primaryDeckDisplay.sectionMeta} · `
                          : ''}
                        {bestDueGroup
                          ? `${bestDueGroup.deck.questions} cards in deck`
                          : `${primaryDeck.questions} cards in deck`}
                      </span>
                    </div>
                    <h2 className="mt-1.5 break-words font-serif text-lg font-medium leading-snug text-ink sm:mt-2 sm:text-xl">
                      <span className="sm:hidden">
                        {bestDueGroup
                          ? formatCompactDeckTitle(bestDueGroup.deck.title).shortTitle
                          : primaryDeckDisplay.shortTitle}
                      </span>
                      <span className="hidden sm:inline">
                        {bestDueGroup ? bestDueGroup.deck.title : primaryDeck.title}
                      </span>
                    </h2>
                    <p className="mt-1 hidden text-xs text-ink-muted sm:block">
                      Spaced review cards with keyboard support &amp; inline Scripture lookups
                    </p>
                  </div>

                  <button
                    type="button"
                    data-testid="start-adaptive-review-btn"
                    onClick={handlePrimaryHeroAction}
                    className={`inline-flex min-h-12 w-full shrink-0 items-center justify-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 focus-visible:ring-offset-card md:w-auto ${
                      isDayComplete
                        ? 'border border-edge bg-inset text-ink hover:border-brand hover:text-crimson-text'
                        : 'bg-brand text-white shadow-seal hover:bg-brand-dark'
                    }`}
                  >
                    <span>{heroCtaLabel}</span>
                    <span aria-hidden="true">→</span>
                  </button>
                </div>

                {isFirstVisit && (
                  <p className="mt-2 text-[11.5px] text-ink-muted">
                    Your first scheduled review date appears right after you rate a card.
                  </p>
                )}

                {/* Secondary actions */}
                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-hairline pt-3 sm:mt-4 sm:gap-2.5 sm:pt-3.5">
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

      {/* First Steps Onboarding Checklist — dismissible, auto-hides once complete */}
      {firstStepsProgress && onStartTour && onDismissFirstSteps && (
        <FirstStepsCard
          progress={firstStepsProgress}
          onStartTour={onStartTour}
          onDismiss={onDismissFirstSteps}
          onSelectStep={(stepId: FirstStepId) => {
            if (stepId === 'rate_card') handlePrimaryHeroAction();
            else if (stepId === 'explore_decks') onBrowseDecks();
            else if (stepId === 'ask_tutor') onOpenTutor();
            else if (stepId === 'sync_backup') onOpenSync?.();
          }}
        />
      )}

      {/* Upcoming Review Plan — immediately below hero when scheduled cards exist */}
      {upcomingReviewsSection}

      {/* Continue Watching — appears only when the learner has an unfinished lesson */}
      {continueWatching && onResumeLesson && (
        <section
          aria-label="Continue watching lesson"
          data-testid="continue-watching-card"
          className="relative overflow-hidden rounded-2xl border border-brand/25 bg-card px-4 py-3.5 shadow-paper sm:px-6 sm:py-4"
        >
          <span
            aria-hidden="true"
            className="absolute inset-y-0 left-0 w-1 bg-brand"
          />
          <div className="flex flex-wrap items-center justify-between gap-3 pl-2">
            <div className="min-w-0 flex-1">
              <p className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.16em] text-crimson-text">
                Continue Watching · {formatTimestamp(continueWatching.positionSec)}
                {continueWatching.durationSec
                  ? ` / ${formatTimestamp(continueWatching.durationSec)}`
                  : ''}
              </p>
              <p className="mt-0.5 truncate font-serif text-base font-medium text-ink sm:text-lg">
                {continueWatching.lessonTitle || continueWatching.deckTitle}
              </p>
              {continueWatching.lessonTitle && continueWatching.deckTitle && (
                <p className="truncate text-xs text-ink-muted">{continueWatching.deckTitle}</p>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                data-testid="continue-watching-resume-btn"
                onClick={() => onResumeLesson(continueWatching)}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-brand px-4 py-2 text-xs font-semibold text-white shadow-seal transition-colors hover:bg-brand-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              >
                <span>Resume</span>
                <span aria-hidden="true">→</span>
              </button>
              {onDismissContinueWatching && (
                <button
                  type="button"
                  aria-label="Dismiss continue watching"
                  data-testid="continue-watching-dismiss-btn"
                  onClick={() => onDismissContinueWatching(continueWatching)}
                  className="inline-flex size-11 items-center justify-center rounded-full border border-hairline bg-inset text-sm text-ink-muted transition-colors hover:border-edge hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                >
                  ×
                </button>
              )}
            </div>
          </div>
        </section>
      )}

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
            Today&apos;s Plan
          </p>
          <p
            data-testid="fsrs-due-count"
            className="mt-2 font-mono text-2xl font-semibold tracking-tight text-ink sm:text-3xl"
          >
            {metrics.totalDueToday}
          </p>
          <p className="mt-1 text-[11px] text-ink-muted">
            {metrics.overdueOrDueCount > 0
              ? `${metrics.overdueOrDueCount} due · ${dailyNewQuota} new`
              : `${dailyNewQuota} new ready`}
          </p>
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
            const dueCount = prog ? prog.due : 0;
            const pct = Math.min(
              100,
              Math.round((reviewedCount / Math.max(1, deck.questions)) * 100),
            );
            const deckBadgeText =
              reviewedCount === 0
                ? 'New deck'
                : dueCount > 0
                  ? `${dueCount} due`
                  : 'Up to date';
            const deckBadgeClass =
              reviewedCount === 0
                ? 'border border-hairline bg-inset text-ink-secondary'
                : dueCount > 0
                  ? 'bg-crimson-soft text-crimson-text'
                  : 'bg-olive-soft text-olive-text';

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
                    <span
                      className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold ${deckBadgeClass}`}
                    >
                      {deckBadgeText}
                    </span>
                  </div>

                  <h4 className="mt-3 break-words font-serif text-lg font-medium leading-snug text-ink">
                    {deck.title}
                  </h4>

                  <div className="mt-4">
                    <div className="flex justify-between font-mono text-[11px] text-ink-muted">
                      <span>Cards studied</span>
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
