import { useEffect, useRef, useState } from 'react';
import ModalDrawer from './ModalDrawer';
import {
  fetchBiblePassage,
  readPreferredBibleTranslation,
  savePreferredBibleTranslation,
  type BiblePassageResult,
  type BibleTranslation,
} from '../lib/bibleClient';

export interface BiblePassageDrawerProps {
  reference: string | null;
  isOnline?: boolean;
  returnToQuiz?: boolean;
  onClose: () => void;
  onPassageCached?: () => void;
  onAskTutor?: (prompt: string) => void;
}

const TRANSLATIONS: BibleTranslation[] = ['ASV', 'NKJV', 'ESV'];

export default function BiblePassageDrawer({
  reference,
  isOnline,
  returnToQuiz = false,
  onClose,
  onPassageCached,
  onAskTutor,
}: BiblePassageDrawerProps) {
  const [translation, setTranslation] = useState<BibleTranslation>(readPreferredBibleTranslation);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<BiblePassageResult | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  function selectTranslation(next: BibleTranslation) {
    setTranslation(next);
    savePreferredBibleTranslation(next);
  }

  useEffect(() => {
    if (!reference) {
      setResult(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void fetchBiblePassage(reference, translation, { isOnline }).then((res) => {
      if (cancelled) return;
      setResult(res);
      setLoading(false);
      if (res.source === 'network' && res.translation !== 'ESV' && res.text && !res.fallback) {
        onPassageCached?.();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [reference, translation, isOnline, onPassageCached]);

  if (!reference) return null;

  const displayedEdition = result?.translation || translation;
  const substitutedFrom =
    result?.text && result.requestedTranslation && result.translation !== result.requestedTranslation
      ? result.requestedTranslation
      : null;

  return (
    <ModalDrawer
      initialFocus={closeBtnRef}
      onClose={onClose}
      aria-labelledby="bible-drawer-title"
      data-testid="bible-passage-drawer"
    >
      <aside className="animate-sheet-in flex h-full w-full max-w-md flex-col border-l border-hairline bg-card shadow-paper-lg">
        {/* Fine-print Folio Header */}
        <header className="relative border-b border-hairline px-4 pb-4 pt-5 sm:px-6 sm:pb-5 sm:pt-6">
          <span
            className="pointer-events-none absolute inset-y-3 left-0 w-1 rounded-r-full bg-brass sm:inset-y-4"
            aria-hidden="true"
          />
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-brass-text">
                Scripture Reading Sheet
              </p>
              <h2
                id="bible-drawer-title"
                className="mt-1 font-serif text-2xl font-medium tracking-tight text-ink"
              >
                {reference}
              </h2>
            </div>
            <button
              ref={closeBtnRef}
              type="button"
              onClick={onClose}
              aria-label="Close Bible passage drawer"
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-hairline bg-inset text-sm text-ink-secondary transition-colors hover:border-edge hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            >
              ✕
            </button>
          </div>
        </header>

        {/* Translation Segmented Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline bg-inset/80 px-4 py-2.5 sm:px-6 sm:py-3">
          <div
            className="inline-flex items-center gap-1 rounded-full border border-hairline bg-card p-0.5"
            role="group"
            aria-label="Bible translation"
          >
            {TRANSLATIONS.map((t) => {
              const active = t === translation;
              return (
                <button
                  key={t}
                  type="button"
                  onClick={() => selectTranslation(t)}
                  aria-pressed={active}
                  className={`min-h-[36px] rounded-full px-3.5 py-1 font-mono text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
                    active
                      ? 'bg-ink text-canvas shadow-sm'
                      : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  {t}
                </button>
              );
            })}
          </div>
          {result && (
            <span className="rounded-full border border-hairline bg-card px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
              {result.source === 'cache'
                ? result.translation === 'ESV'
                  ? 'Session cache'
                  : 'Cached offline'
                : result.source === 'network'
                  ? `Live · ${displayedEdition}`
                  : 'Offline'}
            </span>
          )}
        </div>

        {/* Fine-Print Bible Page Body */}
        <div
          tabIndex={0}
          aria-label="Passage"
          role="region"
          className="editorial-scroll flex-1 overflow-y-auto px-4 py-6 sm:px-8 sm:py-7"
        >
          {loading ? (
            <div className="space-y-3.5" aria-busy="true">
              <div className="h-4 w-1/3 animate-pulse rounded bg-subtle" />
              <div className="h-4 w-full animate-pulse rounded bg-subtle" />
              <div className="h-4 w-11/12 animate-pulse rounded bg-subtle" />
              <div className="h-4 w-4/5 animate-pulse rounded bg-subtle" />
            </div>
          ) : result?.text ? (
            <article className="space-y-5">
              {substitutedFrom && (
                <div
                  role="status"
                  data-testid="bible-edition-fallback-notice"
                  className="rounded-xl border border-brass/35 bg-brass-soft px-3.5 py-2.5 text-xs text-brass-text"
                >
                  <strong className="font-semibold">{substitutedFrom} unavailable</strong> — showing
                  verified <strong className="font-mono font-semibold">{displayedEdition}</strong>{' '}
                  text below.
                </div>
              )}

              {/* Ornamental top rule bound strictly to verified returned edition */}
              <div className="flex items-center gap-3 text-brass-text">
                <span className="h-px flex-1 bg-hairline" aria-hidden="true" />
                <span
                  data-testid="bible-passage-edition"
                  className="font-serif text-xs italic"
                >
                  § {displayedEdition}
                </span>
                <span className="h-px flex-1 bg-hairline" aria-hidden="true" />
              </div>

              <blockquote className="font-serif text-[19px] leading-[1.8] tracking-[0.005em] text-ink">
                {result.text}
              </blockquote>

              {/* Colophon */}
              <div className="space-y-1.5 border-t border-hairline pt-4 text-xs leading-relaxed text-ink-muted">
                {result.copyright && <p>{result.copyright}</p>}
                {displayedEdition === 'ESV' && (
                  <p>ESV text is kept in session memory only per Crossway licensing terms.</p>
                )}
              </div>
            </article>
          ) : (
            <div className="rounded-2xl border border-brass/35 bg-brass-soft p-5 text-sm text-ink">
              <p className="font-serif text-base font-medium text-brass-text">
                Passage preview unavailable
              </p>
              <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">
                {result?.error ||
                  'Connect online to load this passage, or switch to a cached translation.'}
              </p>
            </div>
          )}
        </div>

        {/* Sheet Footer */}
        <footer className="flex flex-wrap items-center justify-between gap-2.5 border-t border-hairline bg-inset/60 px-4 py-3.5 sm:px-6 sm:py-4">
          {onAskTutor && (
            <button
              type="button"
              onClick={() => {
                onAskTutor(`How do our lessons teach ${reference}?`);
                onClose();
              }}
              className="min-h-[40px] rounded-full bg-brand px-4 py-2 text-xs font-semibold text-white shadow-seal transition-colors hover:bg-brand-dark"
            >
              Ask Companion about {reference}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="ml-auto min-h-[40px] rounded-full border border-edge bg-card px-4 py-2 text-xs font-semibold text-ink-secondary transition-colors hover:text-ink"
          >
            {returnToQuiz ? 'Back to question' : 'Done'}
          </button>
        </footer>
      </aside>
    </ModalDrawer>
  );
}
