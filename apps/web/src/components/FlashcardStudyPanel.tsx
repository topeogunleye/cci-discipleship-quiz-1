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
import { computeWeakCardIds, shuffleItems } from '../lib/studyPreferences';
import type { DeckQuestion } from '../lib/tutorClient';

export interface FlashcardStudyPanelProps {
  deck: DeckSummary;
  questions: DeckQuestion[];
  eventLog: StudyEvent[];
  deviceId: string;
  initialWeakOnly?: boolean;
  decks?: DeckSummary[];
  lessonVideos?: LessonVideoEntry[];
  curricula?: Record<string, CurriculumPayload['curriculum']>;
  transcriptIndex?: TranscriptIndexEntry[];
  onRecordEvents: (events: StudyEvent[]) => Promise<void>;
  onOpenBibleRef: (reference: string) => void;
  onAskTutor: (prompt: string) => void;
  onJumpToTimestamp?: (target: LessonJumpTarget) => void;
  onClose: () => void;
}

export default function FlashcardStudyPanel({
  deck,
  questions,
  eventLog,
  deviceId,
  initialWeakOnly = false,
  decks = [],
  lessonVideos = [],
  curricula = {},
  transcriptIndex = [],
  onRecordEvents,
  onOpenBibleRef,
  onAskTutor,
  onJumpToTimestamp,
  onClose,
}: FlashcardStudyPanelProps) {
  const weakIds = useMemo(() => computeWeakCardIds(questions, eventLog), [questions, eventLog]);
  const [weakOnly, setWeakOnly] = useState<boolean>(() => initialWeakOnly && weakIds.length > 0);
  const [shuffled, setShuffled] = useState(false);
  const [roundSeed, setRoundSeed] = useState(0);
  const [customSubsetIds, setCustomSubsetIds] = useState<string[] | null>(null);

  const cards = useMemo(() => {
    let base = questions;
    if (customSubsetIds && customSubsetIds.length > 0) {
      const set = new Set(customSubsetIds);
      base = questions.filter((q) => set.has(q.id));
    } else if (weakOnly && weakIds.length > 0) {
      const weakOrder = new Map(weakIds.map((id, idx) => [id, idx]));
      base = questions
        .filter((q) => weakOrder.has(q.id))
        .sort((a, b) => (weakOrder.get(a.id) ?? 0) - (weakOrder.get(b.id) ?? 0));
    }
    return shuffled ? shuffleItems(base) : base;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [questions, weakOnly, weakIds, shuffled, customSubsetIds, roundSeed]);

  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [outcomes, setOutcomes] = useState<Record<string, 'known' | 'learning'>>({});
  const [finished, setFinished] = useState(false);
  const flipBtnRef = useRef<HTMLButtonElement | null>(null);

  const card = cards[index] ?? null;

  const resetRun = useCallback((nextSubset: string[] | null = null) => {
    setCustomSubsetIds(nextSubset);
    setIndex(0);
    setFlipped(false);
    setOutcomes({});
    setFinished(false);
    setRoundSeed((n) => n + 1);
  }, []);

  const handleToggleFlip = useCallback(() => {
    setFlipped((prev) => !prev);
  }, []);

  const handleRate = useCallback(
    async (known: boolean) => {
      if (!card) return;
      const now = Date.now();
      const rand = Math.random().toString(36).slice(2, 6);
      const ansEvent = makeStudyEvent({
        id: `fc_ans_${card.id}_${now}_${rand}`,
        kind: 'answer_submitted',
        ts_ms: now,
        device_id: deviceId,
        card_id: card.id,
        lesson_id: deck.id,
        correct: known,
      });
      const rateEvent = makeStudyEvent({
        id: `fc_rev_${card.id}_${now + 1}_${rand}`,
        kind: 'review_rated',
        ts_ms: now + 1,
        device_id: deviceId,
        card_id: card.id,
        lesson_id: deck.id,
        grade: known ? 3 : 1,
      });
      setOutcomes((prev) => ({ ...prev, [card.id]: known ? 'known' : 'learning' }));
      void onRecordEvents([ansEvent, rateEvent]);

      if (index + 1 >= cards.length) {
        setFinished(true);
      } else {
        setIndex((i) => i + 1);
        setFlipped(false);
        requestAnimationFrame(() => flipBtnRef.current?.focus({ preventScroll: true }));
      }
    },
    [card, cards.length, deck.id, deviceId, index, onRecordEvents],
  );

  // Keyboard shortcuts: Space flips card while keeping focus on a real control; Left/Right navigate; 1/2 rate when flipped
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (finished || !card) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('dialog, [role="dialog"]')) return;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
      ) {
        return;
      }
      if (e.code === 'Space' && target?.tagName !== 'BUTTON') {
        e.preventDefault();
        handleToggleFlip();
        flipBtnRef.current?.focus({ preventScroll: true });
      } else if (e.key === 'ArrowRight' && index + 1 < cards.length) {
        e.preventDefault();
        setIndex((i) => i + 1);
        setFlipped(false);
      } else if (e.key === 'ArrowLeft' && index > 0) {
        e.preventDefault();
        setIndex((i) => i - 1);
        setFlipped(false);
      } else if (flipped && e.key === '1') {
        e.preventDefault();
        void handleRate(false);
      } else if (flipped && e.key === '2') {
        e.preventDefault();
        void handleRate(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [finished, card, flipped, index, cards.length, handleToggleFlip, handleRate]);

  const knownCount = Object.values(outcomes).filter((v) => v === 'known').length;
  const learningIds = Object.entries(outcomes)
    .filter(([, v]) => v === 'learning')
    .map(([id]) => id);

  if (finished || !card) {
    return (
      <section
        aria-label="Flashcard session complete"
        data-testid="flashcard-study-panel"
        className="index-card-surface mx-auto max-w-2xl rounded-3xl p-6 text-center sm:p-10"
      >
        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-olive-text">
          Flashcards Complete
        </p>
        <h2 className="mt-2 font-serif text-2xl font-medium text-ink sm:text-3xl">
          {deck.title}
        </h2>
        <p className="mt-2 text-sm text-ink-secondary">
          <strong className="font-mono font-semibold text-olive-text">{knownCount}</strong> got it ·{' '}
          <strong className="font-mono font-semibold text-crimson-text">{learningIds.length}</strong>{' '}
          still learning
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
          {learningIds.length > 0 && (
            <button
              type="button"
              data-testid="flashcard-review-missed"
              onClick={() => resetRun(learningIds)}
              className="min-h-11 rounded-full bg-brand px-5 py-2 text-xs font-semibold text-white shadow-seal hover:bg-brand-dark"
            >
              Review still learning ({learningIds.length})
            </button>
          )}
          <button
            type="button"
            onClick={() => resetRun(null)}
            className="min-h-11 rounded-full border border-edge bg-inset px-5 py-2 text-xs font-semibold text-ink hover:border-brand"
          >
            Study full deck again
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 rounded-full border border-hairline bg-card px-5 py-2 text-xs font-semibold text-ink-secondary hover:text-ink"
          >
            Back
          </button>
        </div>
      </section>
    );
  }

  const answerOpt = card.options.find((o) => o.letter === card.answer);
  const bibleRefs = extractBibleReferences(`${card.bible} ${card.explanation}`);
  const parsedLessonRef = card.ref
    ? resolveLessonRefLinks(card.ref, {
        deckId: deck.id,
        decks,
        lessonVideos,
        curricula,
        transcriptIndex,
      })
    : null;

  return (
    <div className="mx-auto max-w-3xl overflow-x-clip">
      <section
        aria-label="Flashcard study session"
        data-testid="flashcard-study-panel"
        className="index-card-surface relative min-w-0 rounded-3xl p-4 [overflow-wrap:anywhere] sm:p-8"
      >
        {/* Top Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-hairline pb-4">
          <div className="min-w-0 max-w-full">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-[0.18em] text-brass-text">
                Flashcards
              </span>
              {weakOnly && (
                <span className="rounded-full bg-brass-soft px-2 py-0.5 text-[10px] font-semibold text-brass-text">
                  Weak spots
                </span>
              )}
            </div>
            <h2 className="mt-0.5 text-sm font-semibold text-ink-secondary">{deck.title}</h2>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span
              data-testid="flashcard-counter"
              className="rounded-full border border-hairline bg-inset px-3 py-1 font-mono text-xs font-semibold text-ink"
            >
              {String(index + 1).padStart(2, '0')} / {String(cards.length).padStart(2, '0')}
            </span>
            <button
              type="button"
              aria-pressed={shuffled}
              onClick={() => {
                setShuffled((s) => !s);
                setIndex(0);
                setFlipped(false);
              }}
              className={`min-h-11 rounded-full border px-3 text-xs font-semibold transition-colors ${
                shuffled
                  ? 'border-brand/40 bg-crimson-soft text-crimson-text'
                  : 'border-edge bg-card text-ink-secondary hover:text-ink'
              }`}
            >
              Shuffle
            </button>
            {weakIds.length > 0 && !customSubsetIds && (
              <button
                type="button"
                aria-pressed={weakOnly}
                onClick={() => {
                  setWeakOnly((w) => !w);
                  setIndex(0);
                  setFlipped(false);
                }}
                className={`min-h-11 rounded-full border px-3 text-xs font-semibold transition-colors ${
                  weakOnly
                    ? 'border-brass bg-brass-soft text-brass-text'
                    : 'border-edge bg-card text-ink-secondary hover:text-ink'
                }`}
              >
                Weak ({weakIds.length})
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="min-h-11 rounded-full px-3 text-xs font-semibold text-crimson-text hover:bg-crimson-soft"
            >
              Exit
            </button>
          </div>
        </div>

        {/* Progress Ribbon */}
        <div className="mt-4 h-1 w-full overflow-hidden rounded-full bg-subtle">
          <div
            className="h-full rounded-full bg-brass transition-all duration-300"
            style={{ width: `${Math.round(((index + (flipped ? 0.5 : 0)) / Math.max(1, cards.length)) * 100)}%` }}
          />
        </div>

        {/* Interactive Flashcard Face */}
        <div className="mt-5 rounded-2xl border border-edge bg-inset/75 p-5 sm:p-7">
          <div className="flex items-center justify-between gap-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-ink-muted">
            <span>{flipped ? 'Answer & Explanation' : 'Question Prompt'}</span>
            <button
              ref={flipBtnRef}
              type="button"
              data-testid="flashcard-flip-btn"
              onClick={handleToggleFlip}
              className="inline-flex min-h-11 items-center rounded-full border border-edge bg-card px-3.5 text-xs font-semibold normal-case tracking-normal text-ink transition-colors hover:border-brand hover:text-crimson-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            >
              {flipped ? 'Show question' : 'Flip card'}
            </button>
          </div>

          <h3 className="mt-3 font-serif text-xl font-medium leading-[1.38] text-ink sm:text-2xl">
            {card.question}
          </h3>

          {!flipped ? (
            <div className="mt-6 flex flex-col items-start gap-2 border-t border-hairline pt-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-ink-muted">
                Recall the answer in your own words, then flip to check.
              </p>
              <button
                type="button"
                onClick={handleToggleFlip}
                className="min-h-11 w-full rounded-full bg-brand px-5 text-xs font-semibold text-white shadow-seal transition-colors hover:bg-brand-dark sm:w-auto"
              >
                Reveal answer
              </button>
            </div>
          ) : (
            <div
              data-testid="flashcard-answer-face"
              className="animate-card-reveal mt-5 space-y-4 border-t border-hairline pt-4"
            >
              <div className="rounded-xl border border-olive/40 bg-olive-soft px-4 py-3">
                <p className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.16em] text-olive-text">
                  Answer {card.answer}
                </p>
                <p className="mt-1 text-sm font-medium leading-relaxed text-ink">
                  {answerOpt?.text || card.answer}
                </p>
              </div>

              {card.explanation && (
                <p className="text-sm leading-relaxed text-ink-secondary">{card.explanation}</p>
              )}

              {parsedLessonRef && parsedLessonRef.links.length > 0 && onJumpToTimestamp && (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-mono text-[11px] text-ink-muted">Lesson ref</span>
                  {parsedLessonRef.links.map((link) => (
                    <button
                      key={link.key}
                      type="button"
                      aria-label={link.ariaLabel}
                      onClick={() => onJumpToTimestamp(link.target)}
                      className="inline-flex min-h-11 items-center rounded-full border border-brand/30 bg-crimson-soft px-3 py-1 font-mono text-[11px] font-semibold text-crimson-text hover:bg-brand hover:text-white"
                    >
                      {link.target.label}
                    </button>
                  ))}
                </div>
              )}

              {bibleRefs.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[10.5px] font-semibold uppercase tracking-[0.16em] text-ink-muted">
                    Scripture
                  </span>
                  {bibleRefs.map((ref) => (
                    <button
                      key={ref}
                      type="button"
                      onClick={() => onOpenBibleRef(ref)}
                      className="inline-flex min-h-11 items-center gap-1 rounded-full border border-brass/35 bg-brass-soft px-3 py-1 text-xs font-semibold text-brass-text hover:bg-brass hover:text-white"
                    >
                      <span aria-hidden="true">§</span>
                      <span>{ref}</span>
                    </button>
                  ))}
                </div>
              )}

              {/* Self-Assessment Buttons (syncs to CRDT / FSRS) */}
              <div className="grid grid-cols-2 gap-2.5 border-t border-hairline pt-4">
                <button
                  type="button"
                  data-testid="flashcard-still-learning"
                  onClick={() => void handleRate(false)}
                  className="min-h-12 rounded-2xl border border-brand/35 bg-crimson-soft px-4 py-2.5 text-xs font-semibold text-crimson-text transition-colors hover:bg-brand hover:text-white"
                >
                  Still learning
                </button>
                <button
                  type="button"
                  data-testid="flashcard-got-it"
                  onClick={() => void handleRate(true)}
                  className="min-h-12 rounded-2xl border border-olive/40 bg-olive-soft px-4 py-2.5 text-xs font-semibold text-olive-text transition-colors hover:bg-olive hover:text-white"
                >
                  Got it
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Footer Browse Controls */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={index === 0}
              onClick={() => {
                setIndex((i) => Math.max(0, i - 1));
                setFlipped(false);
              }}
              className="min-h-11 rounded-full border border-edge bg-card px-4 font-semibold text-ink-secondary hover:text-ink disabled:opacity-40"
            >
              ← Previous
            </button>
            <button
              type="button"
              onClick={() => {
                if (index + 1 >= cards.length) setFinished(true);
                else {
                  setIndex((i) => i + 1);
                  setFlipped(false);
                }
              }}
              className="min-h-11 rounded-full border border-edge bg-card px-4 font-semibold text-ink-secondary hover:text-ink"
            >
              {index + 1 >= cards.length ? 'Finish' : 'Next →'}
            </button>
          </div>
          <button
            type="button"
            onClick={() => onAskTutor(`Explain this study question: "${card.question}"`)}
            className="min-h-11 px-1 font-semibold text-crimson-text hover:underline"
          >
            Ask Study Companion →
          </button>
        </div>
      </section>
    </div>
  );
}
