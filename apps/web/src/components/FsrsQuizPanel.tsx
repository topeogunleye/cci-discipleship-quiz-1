import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  makeStudyEvent,
  scheduleReview,
  type FsrsResult,
  type StudyEvent,
} from '../lib/studyCore';
import type {
  CurriculumPayload,
  DeckSummary,
  LessonVideoEntry,
  TranscriptIndexEntry,
} from '../content';
import type { LessonJumpTarget } from '../lib/deckNavigation';
import type { QuizSession } from '../lib/quizSession';
import { extractBibleReferences } from '../lib/bibleClient';
import { resolveLessonRefLinks } from '../lib/lessonRefs';

export interface FsrsQuizPanelProps {
  session: QuizSession;
  onUpdate: (session: QuizSession) => void;
  onPause: () => void;
  deviceId: string;
  onRecordEvents: (newEvents: StudyEvent[]) => Promise<void> | void;
  onOpenBibleRef?: (reference: string) => void;
  onAskTutor?: (prompt: string) => void;
  onJumpToTimestamp?: (target: LessonJumpTarget) => void;
  decks?: DeckSummary[];
  lessonVideos?: LessonVideoEntry[];
  curricula?: Record<string, CurriculumPayload['curriculum']>;
  transcriptIndex?: TranscriptIndexEntry[];
  showFirstRatingTip?: boolean;
  onDismissFirstRatingTip?: () => void;
  onClose: () => void;
}

const FSRS_GRADES: Array<{
  grade: 1 | 2 | 3 | 4;
  label: string;
  keyHint: string;
  chipClass: string;
  badgeClass: string;
}> = [
  {
    grade: 1,
    label: 'Again',
    keyHint: '1',
    chipClass:
      'border-[#B5173A]/35 bg-[#B5173A]/10 text-[#96112F] hover:bg-[#B5173A] hover:text-white dark:border-[#F37089]/35 dark:bg-[#B5173A]/20 dark:text-[#FCA5B5] dark:hover:bg-[#B5173A] dark:hover:text-white',
    badgeClass: 'bg-[#B5173A]/15 text-current',
  },
  {
    grade: 2,
    label: 'Hard',
    keyHint: '2',
    chipClass:
      'border-[#B8934A]/45 bg-[#B8934A]/15 text-[#78591C] hover:bg-[#99752D] hover:text-white dark:border-[#C8A258]/40 dark:bg-[#C8A258]/18 dark:text-[#E6C67D] dark:hover:bg-[#B8934A] dark:hover:text-[#161311]',
    badgeClass: 'bg-[#B8934A]/20 text-current',
  },
  {
    grade: 3,
    label: 'Good',
    keyHint: '3',
    chipClass:
      'border-[#5B7355]/45 bg-[#5B7355]/15 text-[#374B32] hover:bg-[#4E6848] hover:text-white dark:border-[#6E8D67]/45 dark:bg-[#6E8D67]/20 dark:text-[#B4D6AC] dark:hover:bg-[#5B7355] dark:hover:text-white',
    badgeClass: 'bg-[#5B7355]/20 text-current',
  },
  {
    grade: 4,
    label: 'Easy',
    keyHint: '4',
    chipClass:
      'border-[#3D6A74]/40 bg-[#3D6A74]/12 text-[#295059] hover:bg-[#355F69] hover:text-white dark:border-[#6EA4B0]/40 dark:bg-[#3D6A74]/22 dark:text-[#A8D6DF] dark:hover:bg-[#3D6A74] dark:hover:text-white',
    badgeClass: 'bg-[#3D6A74]/18 text-current',
  },
];

function formatInterval(days: number): string {
  if (days < 1) {
    const hours = Math.max(1, Math.round(days * 24));
    return `${hours}h`;
  }
  return `${days.toFixed(1)}d`;
}

export default function FsrsQuizPanel({
  session,
  onUpdate,
  onPause,
  deviceId,
  onRecordEvents,
  onOpenBibleRef,
  onAskTutor,
  onJumpToTimestamp,
  decks = [],
  lessonVideos = [],
  curricula = {},
  transcriptIndex = [],
  showFirstRatingTip = false,
  onDismissFirstRatingTip,
  onClose,
}: FsrsQuizPanelProps) {
  const { suggestion: deckSuggestion, queue: sessionQueue, selectedOption, completed } = session;
  const index = completed.length;
  const lastSchedule = completed.at(-1);
  const heading = useRef<HTMLHeadingElement>(null);
  const [grading, setGrading] = useState(false);

  const card = sessionQueue[index];
  const revealed = selectedOption !== null;
  const isCorrect = card ? selectedOption === card.question.answer : false;

  useLayoutEffect(() => {
    const target = heading.current;
    if (!target) return;
    target.focus({ preventScroll: true });
    if (!revealed) window.scrollTo({ top: 0, behavior: 'instant' });
    const viewport = window.visualViewport;
    if (revealed || (viewport && viewport.scale > 1) ||
        target.getBoundingClientRect().bottom > window.innerHeight * 0.7) {
      target.scrollIntoView({ block: 'start', inline: 'start', behavior: 'instant' });
    }
  }, [index, revealed]);

  const gradePreviews = useMemo(() => {
    if (!card) return {} as Record<1 | 2 | 3 | 4, FsrsResult>;
    const nowMs = Date.now();
    const prior =
      card.priorStability !== null && card.priorDifficulty !== null
        ? { stability: card.priorStability, difficulty: card.priorDifficulty }
        : null;
    return {
      1: scheduleReview(prior, 1, nowMs, card.lastReviewMs),
      2: scheduleReview(prior, 2, nowMs, card.lastReviewMs),
      3: scheduleReview(prior, 3, nowMs, card.lastReviewMs),
      4: scheduleReview(prior, 4, nowMs, card.lastReviewMs),
    };
  }, [card]);

  async function handleGrade(grade: 1 | 2 | 3 | 4) {
    if (!card || !revealed || grading) return;
    setGrading(true);
    try {
      const nowMs = Date.now();
      const today = new Date(nowMs).toISOString().slice(0, 10);
      const prior =
        card.priorStability !== null && card.priorDifficulty !== null
          ? { stability: card.priorStability, difficulty: card.priorDifficulty }
          : null;
      const schedule = scheduleReview(prior, grade, nowMs, card.lastReviewMs);
      const suffix = Math.random().toString(36).slice(2, 8);
      const answerEvent = makeStudyEvent({
        id: `ans_${card.question.id}_${nowMs}_${suffix}`,
        kind: 'answer_submitted',
        ts_ms: nowMs,
        device_id: deviceId,
        card_id: card.question.id,
        lesson_id: deckSuggestion.deckId,
        correct: isCorrect,
      });
      const reviewEvent = makeStudyEvent({
        id: `rev_${card.question.id}_${nowMs + 1}_${suffix}`,
        kind: 'review_rated',
        ts_ms: nowMs + 1,
        device_id: deviceId,
        card_id: card.question.id,
        lesson_id: deckSuggestion.deckId,
        grade,
      });
      const heartbeatEvent = makeStudyEvent({
        id: `hb_${today}_${deviceId}`,
        kind: 'streak_heartbeat',
        ts_ms: nowMs + 2,
        device_id: deviceId,
        day: today,
      });

      await onRecordEvents([answerEvent, reviewEvent, heartbeatEvent]);

      onUpdate({
        ...session,
        completed: [...completed, { grade, schedule }],
        selectedOption: null,
      });
    } finally {
      setGrading(false);
    }
  }

  // Scope single-key shortcuts to the quiz, leaving dialogs and header controls alone.
  function handleShortcut(event: KeyboardEvent<HTMLElement>) {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
    const key = event.key.toUpperCase();
    if (!revealed) {
      const option = card.question.options.find((opt, i) => opt.letter === key || String(i + 1) === key);
      if (option) onUpdate({ ...session, selectedOption: option.letter });
    } else if (
      key === ' ' &&
      !(event.target instanceof HTMLElement && (event.target.tagName === 'BUTTON' || event.target.tagName === 'SUMMARY'))
    ) {
      event.preventDefault();
      void handleGrade(3);
    } else {
      const rating = FSRS_GRADES.find(g => g.keyHint === key);
      if (rating) void handleGrade(rating.grade);
    }
  }

  if (!card) {
    return (
      <section
        aria-label="FSRS Practice Complete"
        data-testid="fsrs-quiz-complete"
        className="index-card-surface mx-auto min-w-0 max-w-3xl rounded-3xl p-7 [overflow-wrap:anywhere] sm:p-9"
      >
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-hairline pb-5">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-olive-text">
              Session Complete
            </p>
            <h2 ref={heading} tabIndex={-1} className="mt-1 font-serif text-2xl font-medium text-ink sm:text-3xl">
              {deckSuggestion.deckTitle}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full bg-brand px-5 py-2.5 text-xs font-semibold text-white shadow-seal transition-colors hover:bg-brand-dark"
          >
            Back to Queue
          </button>
        </div>

        <p className="mt-4 text-sm leading-relaxed text-ink-secondary">
          Reviewed <strong className="font-semibold text-ink">{completed.length}</strong>{' '}
          index card{completed.length === 1 ? '' : 's'}.
        </p>

        {completed.length > 0 && (
          <ul className="mt-5 divide-y divide-hairline overflow-hidden rounded-2xl border border-hairline bg-inset">
            {completed.map((item, i) => (
              <li
                key={sessionQueue[i].question.id}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs"
              >
                <span className="min-w-0 max-w-md font-medium text-ink">{sessionQueue[i].question.question}</span>
                <span className="font-mono font-semibold text-olive-text">
                  Next in {formatInterval(item.schedule.interval_days)} · S{' '}
                  {item.schedule.stability.toFixed(2)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    );
  }

  const q = card.question;
  const bibleRefs = extractBibleReferences(`${q.bible} ${q.explanation}`);
  const parsedLessonRef = q.ref
    ? resolveLessonRefLinks(q.ref, {
        deckId: deckSuggestion.deckId,
        decks,
        lessonVideos,
        curricula,
        transcriptIndex,
      })
    : null;

  return (
    <div className="mx-auto max-w-3xl overflow-x-clip">
      {/* Subtle stacked cotton index card backdrop */}
      <div className="relative pb-3">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-5 bottom-0 top-5 rounded-3xl border border-hairline bg-subtle/75"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-2.5 bottom-1.5 top-2.5 rounded-3xl border border-hairline bg-inset shadow-sm"
        />

        <section
          aria-label="FSRS Study Deck"
          tabIndex={-1}
          data-testid="fsrs-quiz-panel"
          onKeyDown={handleShortcut}
          onFocus={event => {
            // At pinch zoom, Tab can reveal just the edge of the next column.
            if (event.target instanceof HTMLButtonElement && (window.visualViewport?.scale ?? 1) > 1) {
              event.target.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'instant' });
            }
          }}
          className="index-card-surface relative min-w-0 rounded-3xl p-4 [overflow-wrap:anywhere] sm:p-8"
        >
          {/* Top Index Card Header Rule */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline pb-4">
            <div className="min-w-0 max-w-full">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-[0.18em] text-crimson-text">
                  Adaptive Review Card
                </span>
                {card.isFocusCard && (!deckSuggestion.origin || deckSuggestion.origin === 'tutor') && (
                  <span className="rounded-full bg-crimson-soft px-2 py-0.5 text-[10px] font-semibold text-crimson-text">
                    Cited by Tutor
                  </span>
                )}
                {card.isFocusCard && deckSuggestion.origin === 'due' && (
                  <span className="rounded-full bg-olive-soft px-2 py-0.5 text-[10px] font-semibold text-olive-text">
                    Due for review
                  </span>
                )}
                {card.isFocusCard && deckSuggestion.origin === 'weak' && (
                  <span className="rounded-full bg-brass-soft px-2 py-0.5 text-[10px] font-semibold text-brass-text">
                    Practice focus
                  </span>
                )}
                {card.isFocusCard && deckSuggestion.origin === 'lesson' && (
                  <span className="rounded-full bg-crimson-soft px-2 py-0.5 text-[10px] font-semibold text-crimson-text">
                    This lesson
                  </span>
                )}
              </div>
              <h2 className="mt-0.5 text-sm font-semibold text-ink-secondary">
                {deckSuggestion.deckTitle}
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full border border-hairline bg-inset px-3 py-1 font-mono text-xs font-semibold text-ink">
                {String(index + 1).padStart(2, '0')} / {String(sessionQueue.length).padStart(2, '0')}
              </span>
              <button
                type="button"
                onClick={onPause}
                className="min-h-11 rounded-full border border-edge bg-card px-3 text-xs font-semibold text-ink hover:bg-subtle"
              >
                Pause
              </button>
              <button
                type="button"
                onClick={onClose}
                className="min-h-11 rounded-full px-3 text-xs font-semibold text-crimson-text hover:bg-crimson-soft"
              >
                Exit
              </button>
            </div>
          </div>

          {/* Hairline Olive/Crimson Progress Ribbon */}
          <div className="mt-4 h-1 w-full overflow-hidden rounded-full bg-subtle">
            <div
              className="h-full rounded-full bg-brand transition-all duration-300"
              style={{
                width: `${Math.round((index / Math.max(1, sessionQueue.length)) * 100)}%`,
              }}
            />
          </div>

          {lastSchedule && (
            <div
              role="status"
              aria-live="polite"
              data-testid="fsrs-reschedule-banner"
              className="animate-card-reveal mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-olive/30 bg-olive-soft px-4 py-2.5 text-xs text-olive-text"
            >
              <span>
                Next review scheduled ({FSRS_GRADES[lastSchedule.grade - 1].label}): in{' '}
                <strong className="font-mono font-semibold">
                  {lastSchedule.schedule.interval_days.toFixed(1)} days
                </strong>
              </span>
              <details className="text-[11px] opacity-85">
                <summary className="cursor-pointer select-none font-semibold">
                  Scheduler details
                </summary>
                <span className="mt-1 block font-mono">
                  FSRS S {lastSchedule.schedule.stability.toFixed(2)} · D{' '}
                  {lastSchedule.schedule.difficulty.toFixed(2)}
                </span>
              </details>
            </div>
          )}

          {/* Editorial Serif Prompt */}
          <div className="mt-4 sm:mt-6">
            <h3
              ref={revealed ? null : heading}
              tabIndex={-1}
              className="font-serif text-xl font-medium leading-[1.38] text-ink sm:text-2xl"
            >
              {q.question}
            </h3>
            {!revealed && (
              <div className="quiz-key-hint mt-3 flex flex-wrap items-center gap-2 text-[11px] text-ink-muted">
                <span>Select</span>
                <kbd className="keycap">A</kbd>
                <span>–</span>
                <kbd className="keycap">D</kbd>
                <span>or</span>
                <kbd className="keycap">1</kbd>
                <span>–</span>
                <kbd className="keycap">4</kbd>
              </div>
            )}
          </div>

          {/* Tactile Letterpress Choice Tiles */}
          <div className="mt-4 space-y-2.5 sm:mt-6">
            {q.options.map((opt, optIdx) => {
              const isChosen = selectedOption === opt.letter;
              const isAnswer = opt.letter === q.answer;
              let optionClasses =
                'border-hairline bg-inset/60 text-ink hover:border-brand/45 hover:bg-card hover:shadow-paper';
              let keycapClasses = 'border-edge bg-card text-ink-secondary';

              if (revealed) {
                if (isAnswer) {
                  optionClasses =
                    'border-olive bg-olive-soft text-ink font-medium shadow-sm';
                  keycapClasses = 'border-olive/50 bg-card text-olive-text font-bold';
                } else if (isChosen) {
                  optionClasses = 'border-brand/60 bg-crimson-soft text-ink';
                  keycapClasses = 'border-brand bg-brand text-white';
                } else {
                  optionClasses = 'border-hairline bg-inset/40 text-ink-muted opacity-75';
                }
              }

              return (
                <button
                  key={opt.letter}
                  type="button"
                  data-testid={`quiz-option-${opt.letter}`}
                  disabled={revealed}
                  onClick={() => onUpdate({ ...session, selectedOption: opt.letter })}
                  className={`group flex w-full max-w-full min-w-0 items-start gap-2 rounded-2xl border px-3 py-2.5 text-left text-sm transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand sm:gap-3.5 sm:px-4 sm:py-3.5 ${optionClasses}`}
                >
                  <span
                    className={`mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border font-mono text-xs font-semibold transition-colors ${keycapClasses}`}
                  >
                    {opt.letter}
                  </span>
                  <span className="min-w-0 flex-1 break-words [overflow-wrap:anywhere] leading-relaxed">{opt.text}</span>
                  {!revealed && (
                    <span className="quiz-key-hint mt-0.5 hidden font-mono text-[11px] text-ink-muted opacity-60 group-hover:opacity-100 sm:inline">
                      {optIdx + 1}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Smooth Reveal & FSRS Rating Chips — Rating immediately next to verdict */}
          {revealed && (
            <div
              aria-live="polite"
              className="mt-4 rounded-2xl border border-hairline bg-inset p-3.5 text-sm sm:mt-5 sm:p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3
                  ref={heading}
                  tabIndex={-1}
                  data-testid="quiz-feedback"
                  className={`inline-flex items-center gap-2 font-serif text-base font-medium ${
                    isCorrect ? 'text-olive-text' : 'text-crimson-text'
                  }`}
                >
                  <span
                    className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-xs font-bold text-white ${
                      isCorrect ? 'bg-olive' : 'bg-brand'
                    }`}
                    aria-hidden="true"
                  >
                    {isCorrect ? '✓' : '!'}
                  </span>
                  {isCorrect ? 'Correct Recall' : `Review needed · Answer ${q.answer}`}
                </h3>
                <span className="quiz-key-hint hidden items-center gap-1.5 text-[11px] text-ink-muted sm:inline-flex">
                  Keys <kbd className="keycap">1</kbd>–<kbd className="keycap">4</kbd> or{' '}
                  <kbd className="keycap">Space</kbd> for Good
                </span>
              </div>

              {!isCorrect && (
                <p className="mt-2 rounded-xl border border-olive/30 bg-olive-soft/75 px-3 py-2 text-xs font-medium leading-snug text-ink">
                  <strong className="font-mono text-olive-text">{q.answer}.</strong>{' '}
                  {q.options.find((o) => o.letter === q.answer)?.text}
                </p>
              )}

              {/* Recall scheduling placed right next to the verdict before optional source reading */}
              <div className="mt-3">
                {showFirstRatingTip && (
                  <div
                    data-testid="fsrs-first-rating-tip"
                    className="mb-2.5 flex flex-wrap items-start justify-between gap-2 rounded-xl border border-brass/35 bg-brass-soft/75 px-3 py-2 text-xs leading-snug text-ink"
                  >
                    <p className="min-w-0 flex-1 break-words">
                      <strong className="font-semibold text-brass-text">First time rating?</strong>{' '}
                      Pick how recall felt—<strong>Again</strong> repeats soon;{' '}
                      <strong>Good</strong> or <strong>Easy</strong> schedules days ahead.
                    </p>
                    {onDismissFirstRatingTip && (
                      <button
                        type="button"
                        data-testid="dismiss-fsrs-tip-btn"
                        onClick={onDismissFirstRatingTip}
                        className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold text-brass-text hover:bg-brass/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                      >
                        Got it
                      </button>
                    )}
                  </div>
                )}

                <p className="text-xs font-semibold text-ink-secondary">
                  How well did you remember? Rate to schedule your next review:
                </p>

                <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-2.5">
                  {FSRS_GRADES.map((g) => {
                    const preview = gradePreviews[g.grade];
                    return (
                      <button
                        key={g.grade}
                        type="button"
                        data-testid={`fsrs-grade-${g.grade}`}
                        disabled={grading}
                        onClick={() => void handleGrade(g.grade)}
                        className={`flex min-h-12 flex-col items-center justify-center rounded-2xl border px-3 py-2 transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 focus-visible:ring-offset-inset disabled:opacity-45 ${g.chipClass}`}
                      >
                        <span className="flex items-center gap-1.5 text-xs font-bold">
                          <span
                            className={`quiz-key-hint inline-flex h-4 w-4 items-center justify-center rounded font-mono text-[10px] ${g.badgeClass}`}
                          >
                            {g.keyHint}
                          </span>
                          <span>{g.label}</span>
                        </span>
                        {preview && (
                          <span className="mt-0.5 font-mono text-[11px] font-semibold opacity-90">
                            {formatInterval(preview.interval_days)}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Explanation, Lesson Timestamps, Scripture & Study Companion below ratings */}
              {(q.explanation || q.ref || bibleRefs.length > 0 || onAskTutor) && (
                <div className="mt-4 border-t border-hairline pt-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.15em] text-ink-muted">
                      Why this answer?
                    </p>
                    {onAskTutor && (
                      <button
                        type="button"
                        onClick={() => onAskTutor(`Explain this question: ${q.question}`)}
                        className="inline-flex min-h-11 items-center text-xs font-semibold text-crimson-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                      >
                        Ask Study Companion →
                      </button>
                    )}
                  </div>

                  {q.explanation && (
                    <p className="mt-1.5 leading-relaxed text-ink-secondary">{q.explanation}</p>
                  )}

                  {q.ref && (
                    parsedLessonRef && parsedLessonRef.links.length > 0 && onJumpToTimestamp ? (
                      <div className="mt-3 space-y-1.5" data-testid="quiz-lesson-refs">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                            Lesson
                          </span>
                          {parsedLessonRef.sharedLessonLabel && (
                            <span className="text-xs font-medium text-ink-secondary">
                              {parsedLessonRef.sharedLessonLabel}
                            </span>
                          )}
                          {parsedLessonRef.links.map((link) => (
                            <button
                              key={link.key}
                              type="button"
                              data-testid="quiz-lesson-ref-btn"
                              aria-label={link.ariaLabel}
                              title={`${link.ariaLabel} (3s lead-in)`}
                              onClick={() => onJumpToTimestamp(link.target)}
                              className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-edge bg-card px-3.5 py-1.5 text-xs font-semibold text-ink transition-colors hover:border-brand hover:text-crimson-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                            >
                              <span className="text-[10px] text-crimson-text" aria-hidden="true">
                                ▶
                              </span>
                              {!parsedLessonRef.sharedLessonLabel && (
                                <>
                                  <span>{link.lessonLabel}</span>
                                  <span className="text-ink-muted" aria-hidden="true">
                                    ·
                                  </span>
                                </>
                              )}
                              <span className="font-mono">{link.timeLabel}</span>
                            </button>
                          ))}
                        </div>
                        {parsedLessonRef.fallbackNotes.length > 0 && (
                          <p className="font-mono text-[11px] text-ink-muted">
                            {parsedLessonRef.fallbackNotes.join(' · ')}
                          </p>
                        )}
                      </div>
                    ) : (
                      <p className="mt-2 font-mono text-[11px] text-ink-muted">Lesson ref · {q.ref}</p>
                    )
                  )}

                  {bibleRefs.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                        Scripture
                      </span>
                      {bibleRefs.map((ref) => (
                        <button
                          key={ref}
                          type="button"
                          onClick={() => onOpenBibleRef?.(ref)}
                          className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-brass/35 bg-brass-soft px-3.5 py-1.5 text-xs font-semibold text-brass-text transition-colors hover:bg-brass hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                        >
                          <span className="font-serif italic opacity-85" aria-hidden="true">
                            §
                          </span>
                          <span>{ref}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
