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
  style: string;
}> = [
  {
    grade: 1,
    label: 'Again',
    keyHint: '1',
    style: 'bg-rose-700 hover:bg-rose-800 text-white',
  },
  {
    grade: 2,
    label: 'Hard',
    keyHint: '2',
    style: 'bg-amber-700 hover:bg-amber-800 text-white',
  },
  {
    grade: 3,
    label: 'Good',
    keyHint: '3',
    style: 'bg-emerald-700 hover:bg-emerald-800 text-white',
  },
  {
    grade: 4,
    label: 'Easy',
    keyHint: '4',
    style: 'bg-sky-700 hover:bg-sky-800 text-white',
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

  // Full keyboard navigation for quiz answers (A-D or 1-4) and FSRS grades (1-4)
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
        className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">
              Session Complete
            </p>
            <h2 className="text-lg font-bold text-slate-900">
              FSRS Review Complete · {deckSuggestion.deckTitle}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-dark"
          >
            Back to Queue
          </button>
        </div>

        <p className="mt-2 text-sm text-slate-700">
          Reviewed <strong>{completedSchedules.length}</strong> card
          {completedSchedules.length === 1 ? '' : 's'}. All answers and FSRS intervals were
          saved to IndexedDB and merged via Rust/WASM CRDT.
        </p>

        {completedSchedules.length > 0 && (
          <ul className="mt-4 divide-y divide-slate-100 rounded-xl border border-slate-200 bg-surface">
            {completedSchedules.map((item) => (
              <li
                key={item.questionId}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
              >
                <span className="max-w-md truncate font-medium text-slate-800">
                  {item.question}
                </span>
                <span className="font-semibold text-emerald-800">
                  Next review in {formatInterval(item.schedule.interval_days)} · stability{' '}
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
    <section
      aria-label="FSRS Study Deck"
      data-testid="fsrs-quiz-panel"
      className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-brand">
            Adaptive FSRS Review
          </p>
          <h2 className="text-base font-bold text-slate-900">{deckSuggestion.deckTitle}</h2>
        </div>
        <div className="flex items-center gap-3 text-xs text-slate-600">
          {card.isFocusCard && (
            <span className="rounded-full bg-brand/10 px-2.5 py-0.5 font-semibold text-brand">
              Cited by Tutor
            </span>
          )}
          <span className="font-semibold text-slate-800">
            Card {index + 1} / {sessionQueue.length}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-200 px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-100"
          >
            Exit
          </button>
        </div>
      </div>

      {/* Progress bar */}
      <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
        <div
          className="h-full rounded-full bg-brand transition-all duration-300"
          style={{ width: `${Math.round((index / Math.max(1, sessionQueue.length)) * 100)}%` }}
        />
      </div>

      {lastSchedule && (
        <div
          role="status"
          aria-live="polite"
          data-testid="fsrs-reschedule-banner"
          className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900"
        >
          FSRS rescheduled ({lastSchedule.gradeLabel}): next review in{' '}
          <strong>{lastSchedule.result.interval_days.toFixed(1)} days</strong> (stability{' '}
          {lastSchedule.result.stability.toFixed(2)}, difficulty{' '}
          {lastSchedule.result.difficulty.toFixed(2)}).
        </div>
      )}

      <p className="mt-4 text-base font-semibold leading-snug text-slate-900">{q.question}</p>
      <p className="mt-1 text-xs text-slate-600">
        Keyboard: press <kbd className="rounded bg-slate-100 px-1 py-0.5 font-mono">A</kbd>–
        <kbd className="rounded bg-slate-100 px-1 py-0.5 font-mono">D</kbd> or{' '}
        <kbd className="rounded bg-slate-100 px-1 py-0.5 font-mono">1</kbd>–
        <kbd className="rounded bg-slate-100 px-1 py-0.5 font-mono">4</kbd>
      </p>

      <div className="mt-4 space-y-2.5">
        {q.options.map((opt) => {
          const isChosen = selectedOption === opt.letter;
          const isAnswer = opt.letter === q.answer;
          let optionClasses =
            'border-slate-200 bg-white text-slate-900 hover:border-brand/60 hover:bg-brand/5';
          if (revealed) {
            if (isAnswer) {
              optionClasses =
                'border-emerald-600 bg-emerald-50 text-emerald-950 font-semibold';
            } else if (isChosen) {
              optionClasses = 'border-rose-500 bg-rose-50 text-rose-950';
            } else {
              optionClasses = 'border-slate-200 bg-slate-50 text-slate-600';
            }
          }
          return (
            <button
              key={opt.letter}
              type="button"
              data-testid={`quiz-option-${opt.letter}`}
              disabled={revealed}
              onClick={() => setSelectedOption(opt.letter)}
              className={`flex w-full items-start gap-3 rounded-xl border px-4 py-3 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${optionClasses}`}
            >
              <span className="font-bold">{opt.letter}.</span>
              <span>{opt.text}</span>
            </button>
          );
        })}
      </div>

      {revealed && (
        <div
          aria-live="polite"
          className="mt-4 rounded-xl border border-slate-200 bg-surface p-4 text-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className={`font-bold ${isCorrect ? 'text-emerald-800' : 'text-rose-800'}`}>
              {isCorrect ? 'Correct!' : `Correct answer: ${q.answer}`}
            </p>
            {onAskTutor && (
              <button
                type="button"
                onClick={() => onAskTutor(`Explain this question: ${q.question}`)}
                className="text-xs font-semibold text-brand hover:underline"
              >
                Ask AI Tutor →
              </button>
            )}
          </div>
          {q.explanation && <p className="mt-1.5 text-slate-800">{q.explanation}</p>}
          {q.ref && <p className="mt-1.5 text-xs text-slate-600">Lesson ref: {q.ref}</p>}

          {bibleRefs.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-medium text-slate-600">Scripture:</span>
              {bibleRefs.map((ref) => (
                <button
                  key={ref}
                  type="button"
                  onClick={() => onOpenBibleRef?.(ref)}
                  className="rounded-md bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-700 hover:text-white transition-colors"
                >
                  {ref}
                </button>
              ))}
            </div>
          )}

          <div className="mt-4">
            <p className="text-xs font-semibold text-slate-700">
              Rate your recall to reschedule with FSRS (keys 1–4):
            </p>
            <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {FSRS_GRADES.map((g) => {
                const preview = gradePreviews[g.grade];
                return (
                  <button
                    key={g.grade}
                    type="button"
                    data-testid={`fsrs-grade-${g.grade}`}
                    disabled={grading}
                    onClick={() => void handleGrade(g.grade)}
                    className={`flex flex-col items-center rounded-xl px-3 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-brand disabled:opacity-50 ${g.style}`}
                  >
                    <span>
                      {g.keyHint}. {g.label}
                    </span>
                    {preview && (
                      <span className="mt-0.5 text-[11px] opacity-90">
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
  );
}
