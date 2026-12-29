import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CurriculumPayload,
  DeckSummary,
  LessonVideoEntry,
  TranscriptIndexEntry,
} from '../content';
import { extractBibleReferences } from '../lib/bibleClient';
import type { LessonJumpTarget } from '../lib/deckNavigation';
import { resolveLessonRefLinks } from '../lib/lessonRefs';
import { makeStudyEvent, type StudyEvent } from '../lib/studyCore';
import { shuffleItems } from '../lib/studyPreferences';
import type { DeckQuestion } from '../lib/tutorClient';

export interface TimedExamPanelProps {
  deck: DeckSummary;
  questions: DeckQuestion[];
  deviceId: string;
  decks?: DeckSummary[];
  lessonVideos?: LessonVideoEntry[];
  curricula?: Record<string, CurriculumPayload['curriculum']>;
  transcriptIndex?: TranscriptIndexEntry[];
  onRecordEvents: (events: StudyEvent[]) => Promise<void>;
  onOpenBibleRef: (reference: string) => void;
  onJumpToTimestamp?: (target: LessonJumpTarget) => void;
  onDrillMissed?: (deck: DeckSummary, missedIds: string[]) => void;
  onClose: () => void;
}

type ExamPhase = 'setup' | 'active' | 'results';

function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export default function TimedExamPanel({
  deck,
  questions,
  deviceId,
  decks = [],
  lessonVideos = [],
  curricula = {},
  transcriptIndex = [],
  onRecordEvents,
  onOpenBibleRef,
  onJumpToTimestamp,
  onDrillMissed,
  onClose,
}: TimedExamPanelProps) {
  const maxAvailable = Math.min(40, questions.length);
  const countChoices = useMemo(() => {
    const raw = [10, 20, maxAvailable].filter((n) => n > 0 && n <= maxAvailable);
    return Array.from(new Set(raw)).sort((a, b) => a - b);
  }, [maxAvailable]);

  const [phase, setPhase] = useState<ExamPhase>('setup');
  const [questionCount, setQuestionCount] = useState<number>(() =>
    Math.min(10, Math.max(1, maxAvailable)),
  );
  const [timeLimitMinutes, setTimeLimitMinutes] = useState<number>(10); // 0 = untimed
  const [shuffleOrder, setShuffleOrder] = useState(true);

  const [examQuestions, setExamQuestions] = useState<DeckQuestion[]>([]);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, 'A' | 'B' | 'C' | 'D'>>({});
  const [startedAtMs, setStartedAtMs] = useState<number>(0);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(0);
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);
  const [reviewFilter, setReviewFilter] = useState<'all' | 'missed'>('all');
  const [confirmIncomplete, setConfirmIncomplete] = useState(false);
  const submittedRef = useRef(false);

  const submitExam = useCallback(
    (finalAnswers: Record<string, 'A' | 'B' | 'C' | 'D'>, qs: DeckQuestion[]) => {
      if (submittedRef.current) return;
      submittedRef.current = true;
      setConfirmIncomplete(false);
      const now = Date.now();
      setElapsedSeconds(Math.max(1, Math.round((now - startedAtMs) / 1000)));
      setPhase('results');

      // Record every answered question into the unified CRDT / FSRS study log
      const events: StudyEvent[] = [];
      let offset = 0;
      for (const q of qs) {
        const picked = finalAnswers[q.id];
        if (!picked) continue;
        const correct = picked === q.answer;
        const rand = Math.random().toString(36).slice(2, 6);
        events.push(
          makeStudyEvent({
            id: `exam_ans_${q.id}_${now + offset}_${rand}`,
            kind: 'answer_submitted',
            ts_ms: now + offset,
            device_id: deviceId,
            card_id: q.id,
            lesson_id: deck.id,
            correct,
          }),
          makeStudyEvent({
            id: `exam_rev_${q.id}_${now + offset + 1}_${rand}`,
            kind: 'review_rated',
            ts_ms: now + offset + 1,
            device_id: deviceId,
            card_id: q.id,
            lesson_id: deck.id,
            grade: correct ? 3 : 1,
          }),
        );
        offset += 2;
      }
      if (events.length > 0) {
        void onRecordEvents(events);
      }
    },
    [deck.id, deviceId, onRecordEvents, startedAtMs],
  );

  // Countdown tick during active timed exam
  useEffect(() => {
    if (phase !== 'active' || timeLimitMinutes <= 0) return;
    const totalSecs = timeLimitMinutes * 60;
    const tick = () => {
      const elapsed = Math.floor((Date.now() - startedAtMs) / 1000);
      const left = Math.max(0, totalSecs - elapsed);
      setRemainingSeconds(left);
      if (left === 0) {
        submitExam(answers, examQuestions);
      }
    };
    tick();
    const id = window.setInterval(tick, 500);
    return () => window.clearInterval(id);
  }, [phase, timeLimitMinutes, startedAtMs, answers, examQuestions, submitExam]);

  // Keyboard selection A-D / 1-4 during active exam
  useEffect(() => {
    if (phase !== 'active') return;
    const activeQ = examQuestions[currentIdx];
    if (!activeQ) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('dialog, [role="dialog"]')) return;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
      ) {
        return;
      }
      const key = e.key.toUpperCase();
      const map: Record<string, 'A' | 'B' | 'C' | 'D'> = {
        A: 'A',
        B: 'B',
        C: 'C',
        D: 'D',
        '1': 'A',
        '2': 'B',
        '3': 'C',
        '4': 'D',
      };
      const letter = map[key];
      if (letter && activeQ.options.some((o) => o.letter === letter)) {
        e.preventDefault();
        setAnswers((prev) => ({ ...prev, [activeQ.id]: letter }));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase, examQuestions, currentIdx]);

  function startExam() {
    const pool = shuffleOrder ? shuffleItems(questions) : [...questions];
    const selected = pool.slice(0, Math.max(1, Math.min(questionCount, pool.length)));
    submittedRef.current = false;
    setExamQuestions(selected);
    setAnswers({});
    setCurrentIdx(0);
    setReviewFilter('all');
    setConfirmIncomplete(false);
    const now = Date.now();
    setStartedAtMs(now);
    setRemainingSeconds(timeLimitMinutes * 60);
    setPhase('active');
  }

  if (phase === 'setup') {
    return (
      <section
        aria-label="Timed exam setup"
        data-testid="timed-exam-panel"
        className="index-card-surface mx-auto max-w-2xl rounded-3xl p-5 sm:p-8"
      >
        <div className="flex items-start justify-between gap-3 border-b border-hairline pb-4">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-crimson-text">
              Timed Exam
            </p>
            <h2 className="mt-1 font-serif text-2xl font-medium text-ink">{deck.title}</h2>
            <p className="mt-1 text-xs text-ink-secondary">
              Answers stay hidden until you submit—great for honest exam prep.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 shrink-0 rounded-full px-3 text-xs font-semibold text-crimson-text hover:bg-crimson-soft"
          >
            Exit
          </button>
        </div>

        <div className="mt-5 space-y-5">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-ink-muted">
              Questions
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {countChoices.map((count) => (
                <button
                  key={count}
                  type="button"
                  aria-pressed={questionCount === count}
                  onClick={() => setQuestionCount(count)}
                  className={`min-h-11 rounded-full border px-4 text-xs font-semibold transition-colors ${
                    questionCount === count
                      ? 'border-transparent bg-ink text-canvas'
                      : 'border-hairline bg-inset text-ink-secondary hover:border-edge'
                  }`}
                >
                  {count} {count === 1 ? 'question' : 'questions'}
                </button>
              ))}
            </div>
          </div>

          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-ink-muted">
              Time limit
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {[5, 10, 20, 0].map((mins) => (
                <button
                  key={mins}
                  type="button"
                  aria-pressed={timeLimitMinutes === mins}
                  onClick={() => setTimeLimitMinutes(mins)}
                  className={`min-h-11 rounded-full border px-4 text-xs font-semibold transition-colors ${
                    timeLimitMinutes === mins
                      ? 'border-transparent bg-ink text-canvas'
                      : 'border-hairline bg-inset text-ink-secondary hover:border-edge'
                  }`}
                >
                  {mins === 0 ? 'Untimed' : `${mins} min`}
                </button>
              ))}
            </div>
          </div>

          <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm text-ink">
            <input
              type="checkbox"
              checked={shuffleOrder}
              onChange={(e) => setShuffleOrder(e.target.checked)}
              className="h-4 w-4 rounded border-edge accent-brand"
            />
            <span>Shuffle question order</span>
          </label>

          <button
            type="button"
            data-testid="timed-exam-start-btn"
            onClick={startExam}
            className="min-h-12 w-full rounded-full bg-brand px-6 py-2.5 text-sm font-semibold text-white shadow-seal transition-colors hover:bg-brand-dark sm:w-auto"
          >
            Start Timed Exam →
          </button>
        </div>
      </section>
    );
  }

  if (phase === 'active') {
    const q = examQuestions[currentIdx];
    const answeredCount = Object.keys(answers).length;
    const unansweredCount = examQuestions.length - answeredCount;
    const picked = q ? answers[q.id] ?? null : null;

    return (
      <div className="mx-auto max-w-3xl overflow-x-clip">
        <section
          aria-label="Active timed exam"
          data-testid="timed-exam-active"
          className="index-card-surface min-w-0 rounded-3xl p-4 [overflow-wrap:anywhere] sm:p-8"
        >
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-hairline pb-4">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-crimson-text">
                Timed Exam · Answers Hidden Until Submit
              </p>
              <h2 className="mt-0.5 text-sm font-semibold text-ink-secondary">{deck.title}</h2>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {timeLimitMinutes > 0 && (
                <span
                  data-testid="timed-exam-timer"
                  className={`rounded-full border px-3 py-1 font-mono text-xs font-bold ${
                    remainingSeconds <= 60
                      ? 'border-brand/40 bg-crimson-soft text-crimson-text'
                      : 'border-hairline bg-inset text-ink'
                  }`}
                >
                  {formatClock(remainingSeconds)}
                </span>
              )}
              <span className="rounded-full border border-hairline bg-inset px-3 py-1 font-mono text-xs font-semibold text-ink-secondary">
                {answeredCount} / {examQuestions.length} answered
              </span>
              <button
                type="button"
                onClick={onClose}
                className="min-h-11 rounded-full px-3 text-xs font-semibold text-crimson-text hover:bg-crimson-soft"
              >
                Exit
              </button>
            </div>
          </div>

          {/* Question Navigator Strip */}
          <div className="mt-3.5 flex flex-wrap gap-1.5" aria-label="Exam question navigator">
            {examQuestions.map((item, i) => {
              const isCurrent = i === currentIdx;
              const isAnswered = Boolean(answers[item.id]);
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-label={`Question ${i + 1}${isAnswered ? ' (answered)' : ''}`}
                  aria-current={isCurrent ? 'step' : undefined}
                  onClick={() => setCurrentIdx(i)}
                  className={`inline-flex h-9 w-9 items-center justify-center rounded-full font-mono text-xs font-semibold transition-colors ${
                    isCurrent
                      ? 'bg-ink text-canvas'
                      : isAnswered
                        ? 'border border-olive/40 bg-olive-soft text-olive-text'
                        : 'border border-hairline bg-inset text-ink-muted hover:text-ink'
                  }`}
                >
                  {i + 1}
                </button>
              );
            })}
          </div>

          {q && (
            <div className="mt-5">
              <p className="font-mono text-xs font-semibold text-ink-muted">
                Question {String(currentIdx + 1).padStart(2, '0')} of{' '}
                {String(examQuestions.length).padStart(2, '0')}
              </p>
              <h3 className="mt-1.5 font-serif text-xl font-medium leading-[1.38] text-ink sm:text-2xl">
                {q.question}
              </h3>

              <div className="mt-4 space-y-2.5">
                {q.options.map((opt) => {
                  const selected = picked === opt.letter;
                  return (
                    <button
                      key={opt.letter}
                      type="button"
                      data-testid={`exam-option-${opt.letter}`}
                      aria-pressed={selected}
                      onClick={() => setAnswers((prev) => ({ ...prev, [q.id]: opt.letter }))}
                      className={`flex min-h-12 w-full max-w-full min-w-0 items-start gap-2.5 rounded-2xl border px-3.5 py-3 text-left text-sm transition-colors ${
                        selected
                          ? 'border-brand bg-crimson-soft font-medium text-ink shadow-sm'
                          : 'border-hairline bg-inset/60 text-ink hover:border-edge hover:bg-card'
                      }`}
                    >
                      <span
                        className={`mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border font-mono text-xs font-bold ${
                          selected
                            ? 'border-brand bg-brand text-white'
                            : 'border-edge bg-card text-ink-secondary'
                        }`}
                      >
                        {opt.letter}
                      </span>
                      <span className="min-w-0 flex-1 break-words [overflow-wrap:anywhere] leading-relaxed">
                        {opt.text}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="mt-6 flex flex-wrap items-center justify-between gap-2.5 border-t border-hairline pt-4">
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={currentIdx === 0}
                onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
                className="min-h-11 rounded-full border border-edge bg-card px-4 text-xs font-semibold text-ink-secondary hover:text-ink disabled:opacity-40"
              >
                ← Previous
              </button>
              <button
                type="button"
                disabled={currentIdx + 1 >= examQuestions.length}
                onClick={() => setCurrentIdx((i) => Math.min(examQuestions.length - 1, i + 1))}
                className="min-h-11 rounded-full border border-edge bg-card px-4 text-xs font-semibold text-ink-secondary hover:text-ink disabled:opacity-40"
              >
                Next →
              </button>
            </div>

            <button
              type="button"
              data-testid="timed-exam-submit"
              onClick={() => {
                if (unansweredCount > 0) {
                  setConfirmIncomplete(true);
                  return;
                }
                submitExam(answers, examQuestions);
              }}
              className="min-h-11 rounded-full bg-brand px-5 text-xs font-semibold text-white shadow-seal hover:bg-brand-dark"
            >
              Submit exam ({answeredCount}/{examQuestions.length})
            </button>
          </div>

          {confirmIncomplete && unansweredCount > 0 && (
            <div
              role="alert"
              data-testid="timed-exam-incomplete-confirm"
              className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-brand/35 bg-crimson-soft/70 px-4 py-3 text-sm text-ink"
            >
              <p className="font-medium">
                Submit with {unansweredCount} unanswered?
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="timed-exam-keep-working"
                  onClick={() => setConfirmIncomplete(false)}
                  className="min-h-11 rounded-full border border-edge bg-card px-4 text-xs font-semibold text-ink hover:bg-subtle"
                >
                  Keep working
                </button>
                <button
                  type="button"
                  data-testid="timed-exam-confirm-submit"
                  onClick={() => submitExam(answers, examQuestions)}
                  className="min-h-11 rounded-full bg-brand px-4 text-xs font-semibold text-white shadow-seal hover:bg-brand-dark"
                >
                  Submit anyway
                </button>
              </div>
            </div>
          )}
        </section>
      </div>
    );
  }

  // Results phase
  const correctCount = examQuestions.filter((q) => answers[q.id] === q.answer).length;
  const missedQuestions = examQuestions.filter((q) => answers[q.id] !== q.answer);
  const pct = Math.round((correctCount / Math.max(1, examQuestions.length)) * 100);
  const shown = reviewFilter === 'missed' ? missedQuestions : examQuestions;

  return (
    <div className="mx-auto max-w-3xl overflow-x-clip">
      <section
        aria-label="Timed exam results"
        data-testid="timed-exam-results"
        className="index-card-surface min-w-0 space-y-5 rounded-3xl p-4 [overflow-wrap:anywhere] sm:p-8"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-hairline pb-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-olive-text">
              Exam Results
            </p>
            <h2 className="mt-1 font-serif text-2xl font-medium text-ink sm:text-3xl">
              {pct}% · {correctCount} of {examQuestions.length} correct
            </h2>
            <p className="mt-1 font-mono text-xs text-ink-muted">
              Completed in {formatClock(elapsedSeconds)} · Saved to your study schedule
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {missedQuestions.length > 0 && onDrillMissed && (
              <button
                type="button"
                data-testid="timed-exam-drill-missed"
                onClick={() =>
                  onDrillMissed(
                    deck,
                    missedQuestions.map((q) => q.id),
                  )
                }
                className="min-h-11 rounded-full bg-brand px-4 text-xs font-semibold text-white shadow-seal hover:bg-brand-dark"
              >
                Drill {missedQuestions.length} missed{' '}
                {missedQuestions.length === 1 ? 'card' : 'cards'} →
              </button>
            )}
            <button
              type="button"
              onClick={() => setPhase('setup')}
              className="min-h-11 rounded-full border border-edge bg-inset px-4 text-xs font-semibold text-ink"
            >
              New exam
            </button>
            <button
              type="button"
              onClick={onClose}
              className="min-h-11 rounded-full border border-hairline bg-card px-4 text-xs font-semibold text-ink-secondary hover:text-ink"
            >
              Back
            </button>
          </div>
        </div>

        {missedQuestions.length > 0 && (
          <div role="group" aria-label="Filter exam review" className="flex flex-wrap gap-2">
            <button
              type="button"
              aria-pressed={reviewFilter === 'all'}
              onClick={() => setReviewFilter('all')}
              className={`min-h-11 rounded-full px-3.5 text-xs font-semibold ${
                reviewFilter === 'all'
                  ? 'bg-ink text-canvas'
                  : 'border border-hairline bg-inset text-ink-secondary'
              }`}
            >
              All ({examQuestions.length})
            </button>
            <button
              type="button"
              aria-pressed={reviewFilter === 'missed'}
              onClick={() => setReviewFilter('missed')}
              className={`min-h-11 rounded-full px-3.5 text-xs font-semibold ${
                reviewFilter === 'missed'
                  ? 'bg-brand text-white'
                  : 'border border-brand/30 bg-crimson-soft text-crimson-text'
              }`}
            >
              Missed ({missedQuestions.length})
            </button>
          </div>
        )}

        <div className="space-y-3">
          {shown.map((q) => {
            const picked = answers[q.id];
            const ok = picked === q.answer;
            const correctOpt = q.options.find((o) => o.letter === q.answer);
            const pickedOpt = picked ? q.options.find((o) => o.letter === picked) : null;
            const bibleRefs = extractBibleReferences(`${q.bible} ${q.explanation}`);
            const parsedLessonRef = q.ref
              ? resolveLessonRefLinks(q.ref, {
                  deckId: deck.id,
                  decks,
                  lessonVideos,
                  curricula,
                  transcriptIndex,
                })
              : null;

            return (
              <article
                key={q.id}
                className={`rounded-2xl border p-4 text-sm ${
                  ok ? 'border-olive/35 bg-olive-soft/35' : 'border-brand/30 bg-crimson-soft/30'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      ok
                        ? 'bg-olive-soft text-olive-text'
                        : 'bg-crimson-soft text-crimson-text'
                    }`}
                  >
                    {ok ? 'Correct' : picked ? `You chose ${picked}` : 'Unanswered'}
                  </span>
                  <span className="font-mono text-xs font-semibold text-olive-text">
                    Answer {q.answer}
                  </span>
                </div>
                <h3 className="mt-2 font-serif text-base font-medium text-ink">{q.question}</h3>
                {!ok && pickedOpt && (
                  <p className="mt-1.5 text-xs text-crimson-text">
                    Your answer ({picked}): {pickedOpt.text}
                  </p>
                )}
                <p className="mt-1.5 text-xs font-medium text-ink">
                  Correct ({q.answer}): {correctOpt?.text}
                </p>
                {q.explanation && (
                  <p className="mt-2 text-xs leading-relaxed text-ink-secondary">{q.explanation}</p>
                )}
                {(parsedLessonRef?.links.length || bibleRefs.length > 0) && (
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {parsedLessonRef?.links.map((link) =>
                      onJumpToTimestamp ? (
                        <button
                          key={link.key}
                          type="button"
                          aria-label={link.ariaLabel}
                          onClick={() => onJumpToTimestamp(link.target)}
                          className="inline-flex min-h-10 items-center rounded-full border border-brand/30 bg-card px-3 text-[11px] font-mono font-semibold text-crimson-text hover:bg-brand hover:text-white"
                        >
                          {link.target.label}
                        </button>
                      ) : null,
                    )}
                    {bibleRefs.map((ref) => (
                      <button
                        key={ref}
                        type="button"
                        onClick={() => onOpenBibleRef(ref)}
                        className="inline-flex min-h-10 items-center gap-1 rounded-full border border-brass/35 bg-brass-soft px-3 text-[11px] font-semibold text-brass-text hover:bg-brass hover:text-white"
                      >
                        <span aria-hidden="true">§</span>
                        <span>{ref}</span>
                      </button>
                    ))}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
