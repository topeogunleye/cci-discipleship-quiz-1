import { useEffect, useRef, useState, type FormEvent } from 'react';
import ModalDrawer from './ModalDrawer';
import { apiUrl } from '../lib/apiBase';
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
  autoScopeToDeck?: boolean;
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

type TutorModePreference = 'online' | 'offline';
const TUTOR_MODE_STORAGE_KEY = 'discipleos-tutor-mode';

function getInitialTutorMode(): TutorModePreference {
  if (typeof window === 'undefined') return 'online';
  try {
    return window.localStorage.getItem(TUTOR_MODE_STORAGE_KEY) === 'offline'
      ? 'offline'
      : 'online';
  } catch {
    return 'online';
  }
}

export default function TutorDrawer({
  open,
  onClose,
  activeDeckId = null,
  activeDeckTitle = null,
  initialPrompt = null,
  autoScopeToDeck = false,
  onClearInitialPrompt,
  offlineDocs,
  cachedPassages = [],
  endpoint = apiUrl('/api/tutor'),
  onJumpToTimestamp,
  onOpenBibleRef,
  onStartQuiz,
}: TutorDrawerProps) {
  const [turns, setTurns] = useState<TutorTurn[]>([]);
  const [input, setInput] = useState('');
  // Default to current-deck scope whenever opened from Lesson Studio or an active Quiz.
  const [scopeToDeck, setScopeToDeck] = useState<boolean>(() => Boolean(activeDeckId));
  const [isStreaming, setIsStreaming] = useState(false);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  );
  const [modePreference, setModePreference] = useState<TutorModePreference>(getInitialTutorMode);
  const [selectedScripture, setSelectedScripture] = useState<ScriptureCitation | null>(null);
  const effectiveOnline = isOnline && modePreference === 'online';

  function selectModePreference(next: TutorModePreference) {
    setModePreference(next);
    try {
      window.localStorage.setItem(TUTOR_MODE_STORAGE_KEY, next);
    } catch {
      // Ignore storage quota errors
    }
  }

  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const stopRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (open && initialPrompt && !isStreaming) {
      const prompt = initialPrompt;
      const shouldScope = Boolean(autoScopeToDeck && activeDeckId);
      if (shouldScope) setScopeToDeck(true);
      onClearInitialPrompt?.();
      void submitQuestion(prompt, { forceDeckScope: shouldScope });
    }
  }, [open, initialPrompt, autoScopeToDeck, activeDeckId]);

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
    if (scrollRef.current && isNearBottomRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [turns]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  if (!open) return null;

  async function submitQuestion(rawQuery: string, options?: { forceDeckScope?: boolean }) {
    const query = rawQuery.trim();
    if (!query || isStreaming) return;
    const useDeckScope = options?.forceDeckScope ?? scopeToDeck;

    // A starter prompt or submit button may disappear during streaming.
    inputRef.current?.focus();
    const userTurnId = `u_${Date.now()}`;
    const assistantTurnId = `a_${Date.now() + 1}`;

    setInput('');
    setSelectedScripture(null);
    isNearBottomRef.current = true;
    setTurns((prev) => [
      ...prev,
      { id: userTurnId, role: 'user', text: query },
      {
        id: assistantTurnId,
        role: 'assistant',
        text: '',
        streaming: true,
        mode: effectiveOnline ? 'online-hybrid' : 'offline-wasm-bm25',
      },
    ]);

    const controller = new AbortController();
    abortRef.current = controller;
    setIsStreaming(true);

    try {
      const result = await askStudyTutor({
        query,
        deckId: useDeckScope && activeDeckId ? activeDeckId : null,
        endpoint,
        offlineDocs,
        cachedPassages,
        isOnline: effectiveOnline,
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
      if (document.activeElement === stopRef.current) inputRef.current?.focus();
      setIsStreaming(false);
      abortRef.current = null;
    }
  }

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    void submitQuestion(input);
  }

function renderInlineMarkdown(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*|\*[^*\n]+\*)/g);
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={i} className="font-semibold text-ink">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return <em key={i}>{part.slice(1, -1)}</em>;
    }
    return <span key={i}>{part}</span>;
  });
}

  function renderRichLine(lineText: string, citations: ResolvedCitation[]) {
    const segments = parseAnswerSegments(lineText, citations);
    return segments.map((seg, idx) => {
      if (seg.kind === 'text') {
        return <span key={idx}>{renderInlineMarkdown(seg.text)}</span>;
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
            className="mx-0.5 inline-flex items-center rounded-full border border-brand/30 bg-crimson-soft px-2.5 py-0.5 font-mono text-[11px] font-semibold not-italic text-crimson-text transition-colors hover:bg-brand hover:text-white"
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
              : `Open ${s.reference} in Scripture Reading Sheet`
          }
          className="mx-0.5 inline-flex items-center rounded-full border border-brass/40 bg-brass-soft px-2.5 py-0.5 font-mono text-[11px] font-semibold not-italic text-brass-text transition-colors hover:bg-brass hover:text-white"
        >
          {s.label}
        </button>
      );
    });
  }

  function renderAnswerBody(turn: TutorTurn) {
    const citations = turn.citations ?? [];
    const lines = turn.text ? turn.text.split(/\r?\n/) : [];
    return (
      <div className="space-y-3">
        <div className="space-y-1.5 text-[14.5px] leading-[1.72] text-ink">
          {lines.map((rawLine, lineIdx) => {
            const trimmed = rawLine.trim();
            if (!trimmed) {
              return <div key={lineIdx} className="h-1" aria-hidden="true" />;
            }
            const quoteMatch = /^\s*>\s?(.*)$/.exec(rawLine);
            if (quoteMatch) {
              return (
                <blockquote
                  key={lineIdx}
                  className="my-1.5 rounded-r-xl border-l-2 border-brass/70 bg-brass-soft/45 py-2 pl-3.5 pr-3 italic leading-[1.68] text-ink-secondary"
                >
                  {renderRichLine(quoteMatch[1], citations)}
                </blockquote>
              );
            }
            const bulletMatch = /^(\s*)(?:[-*•])\s+(.*)$/.exec(rawLine);
            if (bulletMatch) {
              const nested = bulletMatch[1].length >= 2;
              return (
                <div
                  key={lineIdx}
                  className={`flex items-start gap-2 ${nested ? 'pl-5' : 'pl-1'}`}
                >
                  <span
                    className={`mt-[0.65em] h-1.5 w-1.5 shrink-0 rounded-full ${
                      nested ? 'bg-ink-muted/60' : 'bg-brand/70'
                    }`}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    {renderRichLine(bulletMatch[2], citations)}
                  </div>
                </div>
              );
            }
            return (
              <p key={lineIdx}>
                {renderRichLine(rawLine, citations)}
              </p>
            );
          })}
        </div>

        {/* Subtle editorial streaming shimmer */}
        {turn.streaming && (
          <div className="space-y-2 pt-1" aria-label="Streaming response">
            <div className="companion-shimmer h-1.5 w-full rounded-full" />
            {!turn.text && (
              <div className="space-y-2">
                <div className="companion-shimmer h-3 w-5/6 rounded-full opacity-70" />
                <div className="companion-shimmer h-3 w-2/3 rounded-full opacity-50" />
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <ModalDrawer
      initialFocus={inputRef}
      onClose={onClose}
      aria-label="Study Companion — Citation-Locked AI Study Tutor"
    >
      <aside className="animate-sheet-in flex h-full w-full max-w-lg flex-col border-l border-hairline bg-card shadow-paper-lg">
        {/* Serene Margin Sheet Header */}
        <header className="relative border-b border-hairline px-4 pb-3 pt-3.5 sm:px-6 sm:pb-4 sm:pt-5">
          <span
            className="pointer-events-none absolute inset-y-3 left-0 w-1 rounded-r-full bg-brand sm:inset-y-4"
            aria-hidden="true"
          />
          <div className="flex items-start justify-between gap-2.5 sm:gap-3">
            <div className="min-w-0 flex-1">
              <p className="hidden text-[10px] font-semibold uppercase tracking-[0.2em] text-crimson-text sm:block">
                Margin Notes · Citation-Locked
              </p>
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                <h2 className="font-serif text-xl font-medium tracking-tight text-ink sm:mt-0.5 sm:text-2xl">
                  Study Companion
                </h2>
                <span
                  className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${
                    effectiveOnline ? 'text-olive-text' : 'text-brass-text'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${effectiveOnline ? 'bg-olive' : 'bg-brass'}`}
                  />
                  {effectiveOnline
                    ? 'Online · Lesson & Scripture search'
                    : 'Offline · Searching saved lessons'}
                </span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px]">
                <div
                  role="group"
                  aria-label="Study Companion mode"
                  data-testid="tutor-mode-toggle"
                  className="inline-flex items-center rounded-full border border-hairline bg-inset p-0.5 text-[11px]"
                >
                  <button
                    type="button"
                    data-testid="tutor-mode-online"
                    aria-pressed={effectiveOnline}
                    disabled={!isOnline}
                    title={
                      isOnline
                        ? 'Use online AI answers with lesson citations'
                        : 'Available when connected'
                    }
                    onClick={() => selectModePreference('online')}
                    className={`min-h-11 rounded-full px-3 py-1 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:cursor-not-allowed disabled:opacity-45 sm:min-h-[34px] sm:px-2.5 sm:py-0.5 ${
                      effectiveOnline
                        ? 'bg-card text-ink shadow-sm'
                        : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    Online AI
                  </button>
                  <button
                    type="button"
                    data-testid="tutor-mode-offline"
                    aria-pressed={!effectiveOnline}
                    title="Search saved lessons instantly on this device"
                    onClick={() => selectModePreference('offline')}
                    className={`min-h-11 rounded-full px-3 py-1 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand sm:min-h-[34px] sm:px-2.5 sm:py-0.5 ${
                      !effectiveOnline
                        ? 'bg-card text-ink shadow-sm'
                        : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    Instant Offline
                  </button>
                </div>
                <details
                  data-testid="tutor-technical-details"
                  className="text-[11px] text-ink-muted"
                >
                  <summary className="inline-flex min-h-[28px] cursor-pointer select-none items-center font-medium hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand">
                    Search diagnostics
                  </summary>
                  <p className="mt-1 font-mono text-[11px] text-ink-secondary">
                    Engine: {effectiveOnline ? 'Hybrid Vector + BM25' : 'Local Rust/WASM BM25'} ·{' '}
                    {offlineDocs.length} local excerpts indexed
                  </p>
                </details>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Study Tutor"
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-hairline bg-inset text-sm text-ink-secondary transition-colors hover:border-edge hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand sm:h-11 sm:w-11"
            >
              ✕
            </button>
          </div>
        </header>

        {/* Optional deck scope toggle */}
        {activeDeckId && (
          <div
            data-testid="tutor-scope-bar"
            className="flex items-center justify-between border-b border-hairline bg-inset/80 px-4 py-1.5 text-xs sm:px-6 sm:py-2"
          >
            <span className="truncate text-ink-secondary">
              Scope:{' '}
              <strong data-testid="tutor-scope-label" className="font-medium text-ink">
                {scopeToDeck ? activeDeckTitle || activeDeckId : 'All lessons & decks'}
              </strong>
            </span>
            <button
              type="button"
              data-testid="tutor-scope-toggle"
              onClick={() => setScopeToDeck((s) => !s)}
              className="ml-3 min-h-11 shrink-0 px-1 font-semibold text-crimson-text hover:underline sm:min-h-[32px]"
            >
              {scopeToDeck ? 'Search all lessons' : 'Only current deck'}
            </button>
          </div>
        )}

        {/* Grounded scripture folio insert */}
        {selectedScripture && (
          <div className="border-b border-brass/30 bg-brass-soft/60 px-6 py-3.5 text-xs text-ink">
            <div className="flex items-center justify-between">
              <span className="font-serif text-sm font-medium text-brass-text">
                {selectedScripture.reference}
                {selectedScripture.translation ? ` (${selectedScripture.translation})` : ''}
              </span>
              <button
                type="button"
                onClick={() => {
                  setSelectedScripture(null);
                  inputRef.current?.focus();
                }}
                className="font-semibold text-brass-text hover:underline"
              >
                Dismiss
              </button>
            </div>
            {selectedScripture.cachedText ? (
              <>
                <p className="mt-1.5 font-serif text-sm italic leading-relaxed text-ink">
                  “{selectedScripture.cachedText}”
                </p>
                {selectedScripture.copyright && (
                  <p className="mt-1 text-[11px] text-ink-muted">
                    {selectedScripture.copyright}
                  </p>
                )}
              </>
            ) : (
              <p className="mt-1 leading-relaxed text-ink-secondary">
                Cited directly in the retrieved lesson. Verbatim passage text is not in the local
                Bible cache, so the companion does not quote it from memory.
              </p>
            )}
          </div>
        )}

        {/* Editorial Margin Thread — pauses auto-scroll if reader scrolls up while streaming */}
        <div
          ref={scrollRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            isNearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
          }}
          className="editorial-scroll flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:space-y-5 sm:px-6 sm:py-5"
        >
          {turns.length === 0 ? (
            <div className="space-y-4 sm:space-y-5">
              <blockquote className="rounded-r-2xl border-l-[3px] border-l-brand bg-inset px-4 py-3 sm:px-5 sm:py-4">
                <p className="font-serif text-[15px] font-medium text-ink sm:text-base">
                  Grounded in your CCI lessons &amp; Scripture
                </p>
                <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
                  Answers cite clickable lesson timestamps and verses, and fall back to saved
                  lessons when offline.
                </p>
              </blockquote>

              <div className="space-y-2">
                <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-muted">
                  Suggested Inquiries
                </p>
                {STARTER_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => void submitQuestion(prompt)}
                    className="group flex min-h-11 w-full items-center justify-between gap-3 rounded-2xl border border-hairline bg-inset/70 px-3.5 py-2.5 text-left text-xs leading-snug text-ink-secondary transition-all hover:border-brand/40 hover:bg-card hover:text-ink hover:shadow-paper sm:px-4 sm:py-3"
                  >
                    <span>{prompt}</span>
                    <span className="shrink-0 font-mono text-ink-muted transition-transform group-hover:translate-x-0.5 group-hover:text-crimson-text">
                      →
                    </span>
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
                  <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-ink px-4 py-2.5 text-sm leading-relaxed text-canvas shadow-paper">
                    {turn.text}
                  </div>
                ) : (
                  <article className="animate-card-reveal rounded-r-2xl border border-hairline border-l-[3px] border-l-brand bg-inset/80 p-5 shadow-paper">
                    <div className="mb-2.5 flex flex-wrap items-center gap-2 font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-muted">
                      <span>
                        {turn.mode === 'offline-wasm-bm25'
                          ? 'Offline lesson search'
                          : 'Online lesson search'}
                      </span>
                      {turn.grounded === false && (
                        <span className="rounded-full bg-brass-soft px-2 py-0.5 text-brass-text">
                          Not covered in transcripts
                        </span>
                      )}
                      {turn.ungroundedQuotesBlocked ? (
                        <span className="rounded-full bg-crimson-soft px-2 py-0.5 text-crimson-text">
                          {turn.ungroundedQuotesBlocked} ungrounded quote blocked
                        </span>
                      ) : null}
                    </div>

                    {turn.error ? (
                      <p className="text-sm text-crimson-text">{turn.error}</p>
                    ) : (
                      renderAnswerBody(turn)
                    )}

                    {/* Closest related lessons for out-of-scope queries */}
                    {turn.grounded === false &&
                      turn.suggestedLessons &&
                      turn.suggestedLessons.length > 0 && (
                        <div className="mt-4 border-t border-hairline pt-3">
                          <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-ink-muted">
                            Closest related lessons
                          </p>
                          <div className="mt-2 flex flex-wrap gap-1.5">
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
                                className="rounded-full border border-edge bg-card px-3 py-1 text-xs font-medium text-ink-secondary transition-colors hover:border-brand hover:text-crimson-text"
                              >
                                {lesson.lessonTitle} ·{' '}
                                <span className="font-mono">
                                  {formatTimestamp(lesson.timestampStart)}
                                </span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                    {/* "Quiz me on this" FSRS follow-up buttons */}
                    {!turn.streaming && turn.quizDecks && turn.quizDecks.length > 0 && (
                      <div className="mt-4 border-t border-hairline pt-3">
                        <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-ink-muted">
                          Practice with review cards
                        </p>
                        <div className="mt-2 flex flex-wrap gap-2">
                          {turn.quizDecks.map((deck) => (
                            <button
                              key={deck.deckId}
                              type="button"
                              onClick={() => onStartQuiz(deck)}
                              className="inline-flex items-center gap-1.5 rounded-full bg-brand px-3.5 py-1.5 text-xs font-semibold text-white shadow-seal transition-colors hover:bg-brand-dark"
                            >
                              <span>Quiz me on this:</span>
                              <span className="max-w-[170px] truncate">{deck.lessonTitle}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </article>
                )}
              </div>
            ))
          )}
        </div>

        {/* Serene Composer Bar */}
        <form
          onSubmit={handleFormSubmit}
          className="border-t border-hairline bg-inset/70 px-4 py-3 sm:px-5 sm:py-4"
        >
          <div className="flex items-center gap-2">
            <input
              ref={inputRef}
              type="text"
              data-testid="tutor-input"
              aria-label="Ask Study Companion"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={
                effectiveOnline
                  ? 'Ask about a lesson or verse…'
                  : 'Search saved lessons offline…'
              }
              readOnly={isStreaming}
              className="min-w-0 flex-1 rounded-full border border-edge bg-card px-4 py-2.5 text-sm text-ink placeholder:text-ink-muted focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
            />
            {isStreaming ? (
              <button
                ref={stopRef}
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="rounded-full border border-edge bg-card px-4 py-2.5 text-xs font-semibold text-ink-secondary transition-colors hover:text-ink"
              >
                Stop
              </button>
            ) : (
              <button
                type="submit"
                data-testid="tutor-submit"
                disabled={!input.trim()}
                className="rounded-full bg-brand px-5 py-2.5 text-sm font-semibold text-white shadow-seal transition-colors hover:bg-brand-dark disabled:opacity-40"
              >
                Ask
              </button>
            )}
          </div>
        </form>
      </aside>
    </ModalDrawer>
  );
}
