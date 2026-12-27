import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  makeStudyEvent,
  scheduleReview,
  type FsrsResult,
  type StudyEvent,
} from '../lib/studyCore';
import {
  buildFsrsQuizQueue,
  type DeckQuestion,
  type QuizDeckSuggestion,
} from '../lib/tutorClient';
import { extractBibleReferences } from '../lib/bibleClient';

export interface FsrsQuizPanelProps {
  deckSuggestion: QuizDeckSuggestion;
  questions: DeckQuestion[];
  eventLog: StudyEvent[];
  deviceId: string;
  onRecordEvents: (newEvents: StudyEvent[]) => Promise<void> | void;
  onOpenBibleRef?: (reference: string) => void;
  onAskTutor?: (prompt: string) => void;
  onClose: () => void;
  limit?: number;
}

const FSRS_GRADES: Array<{
  grade: 1 | 2 | 3 | 4;
  label: string;
  keyHint: string;
  subHint?: string;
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
    subHint: 'Space',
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
  deckSuggestion,
  questions,
  eventLog,
  deviceId,
  onRecordEvents,
  onOpenBibleRef,
  onAskTutor,
  onClose,
  limit = 10,
}: FsrsQuizPanelProps) {
  // Snapshot the queue once when the session starts so cards do not jump mid-session
  const [sessionQueue] = useState(() =>
    buildFsrsQuizQueue(questions, eventLog, {
      focusQuestionIds: deckSuggestion.focusQuestionIds,
      limit,
    }),
  );

  const [index, setIndex] = useState(0);
  const [selectedOption, setSelectedOption] = useState<'A' | 'B' | 'C' | 'D' | null>(null);
  const [lastSchedule, setLastSchedule] = useState<{
    question: string;
    result: FsrsResult;
    gradeLabel: string;
  } | null>(null);
  const [completedSchedules, setCompletedSchedules] = useState<
    Array<{ questionId: string; question: string; grade: number; schedule: FsrsResult }>
  >([]);
  const [grading, setGrading] = useState(false);

  const card = sessionQueue[index];
  const revealed = selectedOption !== null;
  const isCorrect = card ? selectedOption === card.question.answer : false;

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

  const handleGrade = useCallback(
    async (grade: 1 | 2 | 3 | 4) => {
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

        const gradeInfo = FSRS_GRADES.find((g) => g.grade === grade);
        setLastSchedule({
          question: card.question.question,
          result: schedule,
          gradeLabel: gradeInfo?.label ?? String(grade),
        });
        setCompletedSchedules((prev) => [
          ...prev,
          {
            questionId: card.question.id,
            question: card.question.question,
            grade,
            schedule,
          },
        ]);
        setSelectedOption(null);
        setIndex((i) => i + 1);
      } finally {
        setGrading(false);
      }
    },
    [card, revealed, grading, deviceId, deckSuggestion.deckId, isCorrect, onRecordEvents],
  );

  // Full keyboard navigation for quiz answers (A-D or 1-4) and FSRS grades (1-4 or Space for Good)
  useEffect(() => {
    if (!card) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      const key = e.key.toLowerCase();
      if (!revealed) {
        if (key === 'a' || key === '1') setSelectedOption('A');
        else if (key === 'b' || key === '2') setSelectedOption('B');
        else if (key === 'c' || key === '3') setSelectedOption('C');
        else if (key === 'd' || key === '4') setSelectedOption('D');
      } else {
        if (key === '1') void handleGrade(1);
        else if (key === '2') void handleGrade(2);
        else if (key === '3') void handleGrade(3);
        else if (key === '4') void handleGrade(4);
        else if (e.code === 'Space' && target?.tagName !== 'BUTTON') {
          e.preventDefault();
          void handleGrade(3);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [card, revealed, handleGrade]);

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
            <h2 className="mt-1 font-serif text-2xl font-medium text-ink sm:text-3xl">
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
          Reviewed <strong className="font-semibold text-ink">{completedSchedules.length}</strong>{' '}
          index card{completedSchedules.length === 1 ? '' : 's'}. All answers and FSRS intervals
          were committed to IndexedDB and merged via Rust/WASM CRDT.
        </p>

        {completedSchedules.length > 0 && (
          <ul className="mt-5 divide-y divide-hairline overflow-hidden rounded-2xl border border-hairline bg-inset">
            {completedSchedules.map((item) => (
              <li
                key={item.questionId}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs"
              >
                <span className="min-w-0 max-w-md font-medium text-ink">{item.question}</span>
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

  return (
    <div className="mx-auto max-w-3xl">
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
          data-testid="fsrs-quiz-panel"
          className="index-card-surface relative min-w-0 rounded-3xl p-6 [overflow-wrap:anywhere] sm:p-8"
        >
          {/* Top Index Card Header Rule */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline pb-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-[0.18em] text-crimson-text">
                  Adaptive FSRS Card
                </span>
                {card.isFocusCard && (
                  <span className="rounded-full bg-crimson-soft px-2 py-0.5 text-[10px] font-semibold text-crimson-text">
                    Cited by Tutor
                  </span>
                )}
              </div>
              <h2 className="mt-0.5 text-sm font-semibold text-ink-secondary">
                {deckSuggestion.deckTitle}
              </h2>
            </div>

            <div className="flex items-center gap-2.5">
              <span className="rounded-full border border-hairline bg-inset px-3 py-1 font-mono text-xs font-semibold text-ink">
                {String(index + 1).padStart(2, '0')} / {String(sessionQueue.length).padStart(2, '0')}
              </span>
              <button
                type="button"
                onClick={onClose}
                className="rounded-full border border-edge bg-card px-3.5 py-1 text-xs font-semibold text-ink-secondary transition-colors hover:bg-subtle hover:text-ink"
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
                FSRS rescheduled ({lastSchedule.gradeLabel}): next review in{' '}
                <strong className="font-mono font-semibold">
                  {lastSchedule.result.interval_days.toFixed(1)} days
                </strong>
              </span>
              <span className="font-mono text-[11px] opacity-85">
                S {lastSchedule.result.stability.toFixed(2)} · D{' '}
                {lastSchedule.result.difficulty.toFixed(2)}
              </span>
            </div>
          )}

          {/* Editorial Serif Prompt */}
          <div className="mt-6">
            <p className="font-serif text-xl font-medium leading-[1.38] text-ink sm:text-2xl">
              {q.question}
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px] text-ink-muted">
              <span>Select</span>
              <kbd className="keycap">A</kbd>
              <span>–</span>
              <kbd className="keycap">D</kbd>
              <span>or</span>
              <kbd className="keycap">1</kbd>
              <span>–</span>
              <kbd className="keycap">4</kbd>
              {revealed && (
                <>
                  <span className="mx-0.5" aria-hidden="true">·</span>
                  <kbd className="keycap">Space</kbd>
                  <span>Good</span>
                </>
              )}
            </div>
          </div>

          {/* Tactile Letterpress Choice Tiles */}
          <div className="mt-6 space-y-2.5">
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
                  keycapClasses = 'border-olive bg-olive text-white';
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
                  onClick={() => setSelectedOption(opt.letter)}
                  className={`group flex w-full items-start gap-3.5 rounded-2xl border px-4 py-3.5 text-left text-sm transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${optionClasses}`}
                >
                  <span
                    className={`mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border font-mono text-xs font-semibold transition-colors ${keycapClasses}`}
                  >
                    {opt.letter}
                  </span>
                  <span className="min-w-0 flex-1 leading-relaxed">{opt.text}</span>
                  {!revealed && (
                    <span className="mt-0.5 hidden font-mono text-[11px] text-ink-muted opacity-60 group-hover:opacity-100 sm:inline">
                      {optIdx + 1}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Smooth Reveal & FSRS Rating Chips */}
          {revealed && (
            <div
              aria-live="polite"
              className="animate-card-reveal mt-6 rounded-2xl border border-hairline bg-inset p-5 text-sm"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p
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
                  {isCorrect ? 'Correct Recall' : `Correct Answer: ${q.answer}`}
                </p>
                {onAskTutor && (
                  <button
                    type="button"
                    onClick={() => onAskTutor(`Explain this question: ${q.question}`)}
                    className="text-xs font-semibold text-crimson-text hover:underline"
                  >
                    Ask Study Companion →
                  </button>
                )}
              </div>

              {q.explanation && (
                <p className="mt-2.5 leading-relaxed text-ink-secondary">{q.explanation}</p>
              )}
              {q.ref && (
                <p className="mt-2 font-mono text-[11px] text-ink-muted">Lesson ref · {q.ref}</p>
              )}

              {bibleRefs.length > 0 && (
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                    Scripture
                  </span>
                  {bibleRefs.map((ref) => (
                    <button
                      key={ref}
                      type="button"
                      onClick={() => onOpenBibleRef?.(ref)}
                      className="rounded-full border border-brass/35 bg-brass-soft px-2.5 py-0.5 text-xs font-semibold text-brass-text transition-colors hover:bg-brass hover:text-white"
                    >
                      {ref}
                    </button>
                  ))}
                </div>
              )}

              <div className="mt-5 border-t border-hairline pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-ink-secondary">
                    Rate recall to schedule next FSRS interval
                  </p>
                  <span className="hidden items-center gap-1.5 text-[11px] text-ink-muted sm:inline-flex">
                    Keys <kbd className="keycap">1</kbd>–<kbd className="keycap">4</kbd> or{' '}
                    <kbd className="keycap">Space</kbd>
                  </span>
                </div>

                <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  {FSRS_GRADES.map((g) => {
                    const preview = gradePreviews[g.grade];
                    return (
                      <button
                        key={g.grade}
                        type="button"
                        data-testid={`fsrs-grade-${g.grade}`}
                        disabled={grading}
                        onClick={() => void handleGrade(g.grade)}
                        className={`flex flex-col items-center justify-center rounded-2xl border px-3 py-2.5 transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 focus-visible:ring-offset-inset disabled:opacity-45 ${g.chipClass}`}
                      >
                        <span className="flex items-center gap-1.5 text-xs font-bold">
                          <span
                            className={`inline-flex h-4 w-4 items-center justify-center rounded font-mono text-[10px] ${g.badgeClass}`}
                          >
                            {g.keyHint}
                          </span>
                          <span>{g.label}</span>
                        </span>
                        {preview && (
                          <span className="mt-1 font-mono text-[11px] font-semibold opacity-90">
                            {formatInterval(preview.interval_days)}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
