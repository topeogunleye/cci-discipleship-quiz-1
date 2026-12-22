import { useMemo, useState } from 'react';
import type { FsrsResult, StudyEvent } from '../lib/studyCore';
import {
  buildFsrsQuizQueue,
  recordFsrsTutorReview,
  type DeckQuestion,
  type QuizDeckSuggestion,
} from '../lib/tutorClient';

export interface FsrsQuizPanelProps {
  deckSuggestion: QuizDeckSuggestion;
  questions: DeckQuestion[];
  eventLog: StudyEvent[];
  deviceId: string;
  onLogUpdated: (updatedLog: StudyEvent[]) => void;
  onClose: () => void;
}

const FSRS_GRADES: Array<{ grade: 1 | 2 | 3 | 4; label: string; style: string }> = [
  { grade: 1, label: 'Again', style: 'bg-rose-600 hover:bg-rose-700 text-white' },
  { grade: 2, label: 'Hard', style: 'bg-amber-600 hover:bg-amber-700 text-white' },
  { grade: 3, label: 'Good', style: 'bg-emerald-600 hover:bg-emerald-700 text-white' },
  { grade: 4, label: 'Easy', style: 'bg-sky-600 hover:bg-sky-700 text-white' },
];

export default function FsrsQuizPanel({
  deckSuggestion,
  questions,
  eventLog,
  deviceId,
  onLogUpdated,
  onClose,
}: FsrsQuizPanelProps) {
  const queue = useMemo(
    () =>
      buildFsrsQuizQueue(questions, eventLog, {
        focusQuestionIds: deckSuggestion.focusQuestionIds,
        limit: 10,
      }),
    [questions, deckSuggestion.focusQuestionIds, deckSuggestion.deckId],
  );

  const [index, setIndex] = useState(0);
  const [selectedOption, setSelectedOption] = useState<'A' | 'B' | 'C' | 'D' | null>(null);
  const [lastSchedule, setLastSchedule] = useState<FsrsResult | null>(null);
  const [completedCount, setCompletedCount] = useState(0);

  const card = queue[index];

  if (!card) {
    return (
      <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-slate-900">
            FSRS Practice Complete · {deckSuggestion.deckTitle}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="text-sm font-semibold text-brand hover:underline"
          >
            Done
          </button>
        </div>
        <p className="mt-2 text-sm text-slate-600">
          Reviewed {completedCount} card{completedCount === 1 ? '' : 's'} with FSRS spaced
          repetition.
        </p>
      </section>
    );
  }

  const q = card.question;
  const revealed = selectedOption !== null;
  const isCorrect = selectedOption === q.answer;

  async function handleGrade(grade: 1 | 2 | 3 | 4) {
    const res = await recordFsrsTutorReview({
      questionId: q.id,
      lessonId: deckSuggestion.deckId,
      correct: isCorrect,
      grade,
      eventLog,
      deviceId,
    });
    onLogUpdated(res.updatedLog);
    setLastSchedule(res.schedule);
    setCompletedCount((n) => n + 1);
    setSelectedOption(null);
    setIndex((i) => i + 1);
  }

  return (
    <section
      aria-label="FSRS Study Deck"
      className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-brand">
            FSRS Follow-up Deck
          </p>
          <h2 className="text-base font-bold text-slate-900">{deckSuggestion.deckTitle}</h2>
        </div>
        <div className="flex items-center gap-3 text-xs text-slate-500">
          {card.isFocusCard && (
            <span className="rounded-full bg-brand/10 px-2 py-0.5 font-semibold text-brand">
              Cited by Tutor
            </span>
          )}
          <span>
            Card {index + 1} / {queue.length}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded px-2 py-1 font-semibold text-slate-600 hover:bg-slate-100"
          >
            Close
          </button>
        </div>
      </div>

      {lastSchedule && (
        <div className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
          Last card scheduled by FSRS: next review in{' '}
          <strong>{lastSchedule.interval_days.toFixed(1)} days</strong> (stability{' '}
          {lastSchedule.stability.toFixed(2)}, difficulty {lastSchedule.difficulty.toFixed(2)}).
        </div>
      )}

      <p className="mt-4 text-base font-semibold text-slate-900">{q.question}</p>

      <div className="mt-4 space-y-2">
        {q.options.map((opt) => {
          const isChosen = selectedOption === opt.letter;
          const isAnswer = opt.letter === q.answer;
          let optionClasses =
            'border-slate-200 bg-white text-slate-800 hover:border-brand/50 hover:bg-brand/5';
          if (revealed) {
            if (isAnswer) {
              optionClasses = 'border-emerald-500 bg-emerald-50 text-emerald-950 font-semibold';
            } else if (isChosen) {
              optionClasses = 'border-rose-400 bg-rose-50 text-rose-900';
            } else {
              optionClasses = 'border-slate-200 bg-slate-50 text-slate-500';
            }
          }
          return (
            <button
              key={opt.letter}
              type="button"
              disabled={revealed}
              onClick={() => setSelectedOption(opt.letter)}
              className={`flex w-full items-start gap-3 rounded-xl border px-4 py-3 text-left text-sm transition-colors ${optionClasses}`}
            >
              <span className="font-bold">{opt.letter}.</span>
              <span>{opt.text}</span>
            </button>
          );
        })}
      </div>

      {revealed && (
        <div className="mt-4 rounded-xl border border-slate-200 bg-surface p-4 text-sm">
          <p className={`font-bold ${isCorrect ? 'text-emerald-700' : 'text-rose-700'}`}>
            {isCorrect ? 'Correct!' : `Correct answer: ${q.answer}`}
          </p>
          {q.explanation && <p className="mt-1.5 text-slate-700">{q.explanation}</p>}
          {q.ref && <p className="mt-1 text-xs text-slate-500">Lesson ref: {q.ref}</p>}
          {q.bible && <p className="mt-0.5 text-xs text-indigo-700">{q.bible}</p>}

          <div className="mt-4">
            <p className="text-xs font-semibold text-slate-600">
              Rate your recall (FSRS schedule):
            </p>
            <div className="mt-2 grid grid-cols-4 gap-2">
              {FSRS_GRADES.map((g) => (
                <button
                  key={g.grade}
                  type="button"
                  onClick={() => void handleGrade(g.grade)}
                  className={`rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${g.style}`}
                >
                  {g.grade}. {g.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
