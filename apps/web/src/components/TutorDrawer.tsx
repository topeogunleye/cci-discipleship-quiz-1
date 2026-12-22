import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  askStudyTutor,
  formatTimestamp,
  parseAnswerSegments,
  type CachedBiblePassage,
  type LessonCitation,
  type LessonSuggestion,
  type QuizDeckSuggestion,
  type ResolvedCitation,
  type ScriptureCitation,
  type TutorMode,
  type TutorSearchDoc,
} from '../lib/tutorClient';

export interface TutorDrawerProps {
  open: boolean;
  onClose: () => void;
  activeDeckId?: string | null;
  activeDeckTitle?: string | null;
  initialPrompt?: string | null;
  onClearInitialPrompt?: () => void;
  offlineDocs: TutorSearchDoc[];
  cachedPassages?: CachedBiblePassage[];
  endpoint?: string;
  onJumpToTimestamp: (target: {
    deckId: string;
    lessonId: string;
    lessonNumber: number;
    lessonTitle: string;
    timestampStart: number;
    label: string;
  }) => void;
  onOpenBibleRef?: (reference: string) => void;
  onStartQuiz: (deck: QuizDeckSuggestion) => void;
}

interface TutorTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  streaming?: boolean;
  mode?: TutorMode;
  grounded?: boolean;
  citations?: ResolvedCitation[];
  suggestedLessons?: LessonSuggestion[];
  quizDecks?: QuizDeckSuggestion[];
  ungroundedQuotesBlocked?: number;
  error?: string;
}

const STARTER_PROMPTS = [
  'How does the lesson use the criminal on the cross to explain justification?',
  'What does Isaiah 32:17 teach about assurance of salvation?',
  'Why are Nicodemus and Cornelius discussed in the Born Again lesson?',
  'How should believers apply hermeneutics when interpreting scripture?',
];

export default function TutorDrawer({
  open,
  onClose,
  activeDeckId = null,
  activeDeckTitle = null,
  initialPrompt = null,
  onClearInitialPrompt,
  offlineDocs,
  cachedPassages = [],
  endpoint = '/api/tutor',
  onJumpToTimestamp,
  onOpenBibleRef,
  onStartQuiz,
}: TutorDrawerProps) {
  const [turns, setTurns] = useState<TutorTurn[]>([]);
  const [input, setInput] = useState('');
  const [scopeToDeck, setScopeToDeck] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  );
  const [selectedScripture, setSelectedScripture] = useState<ScriptureCitation | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => inputRef.current?.focus(), 40);
    return () => {
      window.clearTimeout(timer);
    };
  }, [open]);

  useEffect(() => {
    if (open && initialPrompt && !isStreaming) {
      const prompt = initialPrompt;
      onClearInitialPrompt?.();
      void submitQuestion(prompt);
    }
  }, [open, initialPrompt]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [turns]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  if (!open) return null;

  async function submitQuestion(rawQuery: string) {
    const query = rawQuery.trim();
    if (!query || isStreaming) return;

    const userTurnId = `u_${Date.now()}`;
    const assistantTurnId = `a_${Date.now() + 1}`;

    setInput('');
    setSelectedScripture(null);
    setTurns((prev) => [
      ...prev,
      { id: userTurnId, role: 'user', text: query },
      {
        id: assistantTurnId,
        role: 'assistant',
        text: '',
        streaming: true,
        mode: isOnline ? 'online-hybrid' : 'offline-wasm-bm25',
      },
    ]);

    const controller = new AbortController();
    abortRef.current = controller;
    setIsStreaming(true);

    try {
      const result = await askStudyTutor({
        query,
        deckId: scopeToDeck && activeDeckId ? activeDeckId : null,
        endpoint,
        offlineDocs,
        cachedPassages,
        isOnline,
        signal: controller.signal,
        onMetadata: (meta) => {
          setTurns((prev) =>
            prev.map((t) =>
              t.id === assistantTurnId
                ? {
                    ...t,
                    mode: meta.mode,
                    grounded: meta.grounded,
                    citations: meta.citations,
                    suggestedLessons: meta.suggestedLessons,
                    quizDecks: meta.quizDecks,
                  }
                : t,
            ),
          );
        },
        onToken: (_delta, accumulated) => {
          setTurns((prev) =>
            prev.map((t) =>
              t.id === assistantTurnId ? { ...t, text: accumulated } : t,
            ),
          );
        },
        onCorrection: (correctedAnswer) => {
          setTurns((prev) =>
            prev.map((t) =>
              t.id === assistantTurnId ? { ...t, text: correctedAnswer } : t,
            ),
          );
        },
      });

      setTurns((prev) =>
        prev.map((t) =>
          t.id === assistantTurnId
            ? {
                ...t,
                text: result.answer,
                streaming: false,
                mode: result.mode,
                grounded: result.grounded,
                citations: result.citations,
                suggestedLessons: result.suggestedLessons,
                quizDecks: result.quizDecks,
                ungroundedQuotesBlocked: result.ungroundedQuotesBlocked,
              }
            : t,
        ),
      );
    } catch (err) {
      const aborted = controller.signal.aborted;
      setTurns((prev) =>
        prev.map((t) =>
          t.id === assistantTurnId
            ? {
                ...t,
                streaming: false,
                error: aborted
                  ? 'Response cancelled.'
                  : err instanceof Error
                    ? err.message
                    : 'Unable to reach study tutor.',
              }
            : t,
        ),
      );
    } finally {
      setIsStreaming(false);
      abortRef.current = null;
    }
  }

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    void submitQuestion(input);
  }

  function renderAnswerBody(turn: TutorTurn) {
    const segments = parseAnswerSegments(turn.text, turn.citations ?? []);
    return (
      <div className="whitespace-pre-wrap text-sm leading-relaxed text-slate-800">
        {segments.map((seg, idx) => {
          if (seg.kind === 'text') {
            return <span key={idx}>{seg.text}</span>;
          }
          if (seg.kind === 'lesson-citation') {
            const c: LessonCitation = seg.citation;
            return (
              <button
                key={idx}
                type="button"
                data-testid="tutor-lesson-citation"
                onClick={() =>
                  onJumpToTimestamp({
                    deckId: c.deckId,
                    lessonId: c.lessonId,
                    lessonNumber: c.lessonNumber,
                    lessonTitle: c.lessonTitle,
                    timestampStart: c.timestampStart,
                    label: c.label,
                  })
                }
                title={`Jump to ${c.lessonTitle} at ${c.timestampLabel}`}
                className="mx-0.5 inline-flex items-center rounded-md bg-brand/10 px-1.5 py-0.5 text-xs font-semibold text-brand hover:bg-brand hover:text-white transition-colors"
              >
                {c.label}
              </button>
            );
          }
          const s: ScriptureCitation = seg.citation;
          return (
            <button
              key={idx}
              type="button"
              data-testid="tutor-scripture-citation"
              onClick={() => {
                setSelectedScripture(s);
                onOpenBibleRef?.(s.reference);
              }}
              title={
                s.cachedText
                  ? `View cached ${s.reference} (${s.translation})`
                  : `Open ${s.reference} in Bible Drawer`
              }
              className="mx-0.5 inline-flex items-center rounded-md bg-indigo-50 px-1.5 py-0.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-700 hover:text-white transition-colors"
            >
              {s.label}
            </button>
          );
        })}
        {turn.streaming && (
          <span className="ml-1 inline-block h-3.5 w-1.5 animate-pulse bg-brand align-middle" />
        )}
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="Citation-Locked AI Study Tutor"
    >
      <aside className="flex h-full w-full max-w-lg flex-col bg-white shadow-2xl">
        {/* Header */}
        <header className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">AI Study Tutor</h2>
            <div className="mt-1 flex items-center gap-2 text-xs">
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium ${
                  isOnline
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-amber-50 text-amber-800'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    isOnline ? 'bg-emerald-500' : 'bg-amber-500'
                  }`}
                />
                {isOnline
                  ? 'Online · Hybrid Vector + BM25'
                  : 'Offline · Local Rust/WASM BM25'}
              </span>
              <span className="text-slate-600">Citation-locked</span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Study Tutor"
            className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 hover:text-slate-800"
          >
            ✕
          </button>
        </header>

        {/* Optional deck scope toggle */}
        {activeDeckId && (
          <div className="flex items-center justify-between border-b border-slate-100 bg-surface px-5 py-2 text-xs">
            <span className="truncate text-slate-600">
              Scope: {scopeToDeck ? activeDeckTitle || activeDeckId : 'All lessons & decks'}
            </span>
            <button
              type="button"
              onClick={() => setScopeToDeck((s) => !s)}
              className="ml-3 shrink-0 font-semibold text-brand hover:underline"
            >
              {scopeToDeck ? 'Search all lessons' : 'Only current deck'}
            </button>
          </div>
        )}

        {/* Grounded scripture inspector (never fabricates verse text) */}
        {selectedScripture && (
          <div className="border-b border-indigo-100 bg-indigo-50/70 px-5 py-3 text-xs text-slate-800">
            <div className="flex items-center justify-between">
              <span className="font-bold text-indigo-900">
                {selectedScripture.reference}
                {selectedScripture.translation ? ` (${selectedScripture.translation})` : ''}
              </span>
              <button
                type="button"
                onClick={() => setSelectedScripture(null)}
                className="text-indigo-700 hover:underline"
              >
                Dismiss
              </button>
            </div>
            {selectedScripture.cachedText ? (
              <>
                <p className="mt-1.5 leading-relaxed text-slate-800">
                  “{selectedScripture.cachedText}”
                </p>
                {selectedScripture.copyright && (
                  <p className="mt-1 text-[11px] text-slate-600">
                    {selectedScripture.copyright}
                  </p>
                )}
              </>
            ) : (
              <p className="mt-1 text-slate-600">
                Cited directly in the retrieved lesson. Verbatim passage text is not in the local
                Bible cache, so the tutor does not quote it from memory.
              </p>
            )}
          </div>
        )}

        {/* Message thread */}
        <div ref={scrollRef} className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {turns.length === 0 ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-slate-200 bg-surface p-4 text-sm text-slate-700">
                <p className="font-semibold text-slate-900">
                  Grounded strictly in your CCI lessons & cached Scripture
                </p>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  Every substantive claim carries clickable{' '}
                  <span className="font-semibold text-brand">[Lesson X · MM:SS]</span> timestamp
                  links and <span className="font-semibold text-indigo-700">[Book Ch:V]</span>{' '}
                  references. If you go offline, answers switch automatically to local Rust/WASM
                  BM25 excerpts.
                </p>
              </div>
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                  Try asking
                </p>
                {STARTER_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => void submitQuestion(prompt)}
                    className="block w-full rounded-lg border border-slate-200 px-3 py-2 text-left text-xs text-slate-700 hover:border-brand/40 hover:bg-brand/5"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            turns.map((turn) => (
              <div
                key={turn.id}
                className={turn.role === 'user' ? 'flex justify-end' : 'space-y-2'}
              >
                {turn.role === 'user' ? (
                  <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-brand px-4 py-2.5 text-sm text-white">
                    {turn.text}
                  </div>
                ) : (
                  <div className="rounded-2xl rounded-bl-sm border border-slate-200 bg-surface p-4">
                    <div className="mb-2 flex flex-wrap items-center gap-2 text-[11px] font-medium text-slate-600">
                      <span>
                        {turn.mode === 'offline-wasm-bm25'
                          ? 'Offline Rust/WASM BM25'
                          : 'Hybrid Vector + BM25'}
                      </span>
                      {turn.grounded === false && (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-amber-800">
                          Not covered in transcripts
                        </span>
                      )}
                      {turn.ungroundedQuotesBlocked ? (
                        <span className="rounded bg-rose-100 px-1.5 py-0.5 text-rose-800">
                          {turn.ungroundedQuotesBlocked} ungrounded quote blocked
                        </span>
                      ) : null}
                    </div>

                    {turn.error ? (
                      <p className="text-sm text-red-700">{turn.error}</p>
                    ) : (
                      renderAnswerBody(turn)
                    )}

                    {/* Closest related lessons for out-of-scope queries */}
                    {turn.grounded === false &&
                      turn.suggestedLessons &&
                      turn.suggestedLessons.length > 0 && (
                        <div className="mt-3 border-t border-slate-200 pt-2.5">
                          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                            Closest related lessons
                          </p>
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {turn.suggestedLessons.map((lesson) => (
                              <button
                                key={`${lesson.deckId}:${lesson.lessonNumber}`}
                                type="button"
                                onClick={() =>
                                  onJumpToTimestamp({
                                    deckId: lesson.deckId,
                                    lessonId: lesson.lessonId,
                                    lessonNumber: lesson.lessonNumber,
                                    lessonTitle: lesson.lessonTitle,
                                    timestampStart: lesson.timestampStart,
                                    label: lesson.citation,
                                  })
                                }
                                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-brand hover:text-brand"
                              >
                                {lesson.lessonTitle} · {formatTimestamp(lesson.timestampStart)}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                    {/* "Quiz me on this" FSRS follow-up buttons */}
                    {!turn.streaming && turn.quizDecks && turn.quizDecks.length > 0 && (
                      <div className="mt-3 border-t border-slate-200 pt-2.5">
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                          Practice with FSRS spaced repetition
                        </p>
                        <div className="mt-1.5 flex flex-wrap gap-2">
                          {turn.quizDecks.map((deck) => (
                            <button
                              key={deck.deckId}
                              type="button"
                              onClick={() => onStartQuiz(deck)}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-brand-dark transition-colors"
                            >
                              <span>Quiz me on this:</span>
                              <span className="max-w-[180px] truncate">{deck.lessonTitle}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))
          )}
        </div>

        {/* Input bar */}
        <form
          onSubmit={handleFormSubmit}
          className="border-t border-slate-200 bg-white px-4 py-3"
        >
          <div className="flex gap-2">
            <input
              ref={inputRef}
              type="text"
              data-testid="tutor-input"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={
                isOnline
                  ? 'Ask about any lesson, doctrine, or scripture…'
                  : 'Search offline transcripts (Rust/WASM BM25)…'
              }
              disabled={isStreaming}
              className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-600 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
            />
            {isStreaming ? (
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                Stop
              </button>
            ) : (
              <button
                type="submit"
                data-testid="tutor-submit"
                disabled={!input.trim()}
                className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-dark disabled:opacity-40"
              >
                Ask
              </button>
            )}
          </div>
        </form>
      </aside>
    </div>
  );
}
