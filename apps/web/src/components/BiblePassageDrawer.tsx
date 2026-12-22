import { useEffect, useRef, useState } from 'react';
import {
  fetchBiblePassage,
  type BiblePassageResult,
  type BibleTranslation,
} from '../lib/bibleClient';

export interface BiblePassageDrawerProps {
  reference: string | null;
  isOnline?: boolean;
  onClose: () => void;
  onPassageCached?: () => void;
  onAskTutor?: (prompt: string) => void;
}

const TRANSLATIONS: BibleTranslation[] = ['ASV', 'NKJV', 'ESV'];

export default function BiblePassageDrawer({
  reference,
  isOnline,
  onClose,
  onPassageCached,
  onAskTutor,
}: BiblePassageDrawerProps) {
  const [translation, setTranslation] = useState<BibleTranslation>('ASV');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<BiblePassageResult | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!reference) return;
    closeBtnRef.current?.focus();
  }, [reference]);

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
      if (res.source === 'network' && res.translation !== 'ESV' && res.text) {
        onPassageCached?.();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [reference, translation, isOnline, onPassageCached]);

  if (!reference) return null;

  return (
    <div
      className="fixed inset-0 z-[60] flex justify-end bg-[#14100D]/55 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bible-drawer-title"
      data-testid="bible-passage-drawer"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="animate-sheet-in flex h-full w-full max-w-md flex-col border-l border-hairline bg-card shadow-paper-lg">
        {/* Fine-print Folio Header */}
        <header className="relative border-b border-hairline px-6 pb-5 pt-6">
          <span
            className="pointer-events-none absolute left-6 top-0 h-5 w-3.5 rounded-b-sm bg-brass"
            aria-hidden="true"
          />
          <div className="flex items-start justify-between gap-3 pt-1">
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
              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-hairline bg-inset text-sm text-ink-secondary transition-colors hover:border-edge hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            >
              ✕
            </button>
          </div>
        </header>

        {/* Translation Segmented Bar */}
        <div className="flex items-center justify-between border-b border-hairline bg-inset/80 px-6 py-3">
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
                  onClick={() => setTranslation(t)}
                  aria-pressed={active}
                  className={`rounded-full px-3 py-1 font-mono text-[11px] font-semibold transition-colors ${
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
                  ? 'Live'
                  : 'Offline'}
            </span>
          )}
        </div>

        {/* Fine-Print Bible Page Body */}
        <div className="editorial-scroll flex-1 overflow-y-auto px-6 py-7 sm:px-8">
          {loading ? (
            <div className="space-y-3.5" aria-busy="true">
              <div className="h-4 w-1/3 animate-pulse rounded bg-subtle" />
              <div className="h-4 w-full animate-pulse rounded bg-subtle" />
              <div className="h-4 w-11/12 animate-pulse rounded bg-subtle" />
              <div className="h-4 w-4/5 animate-pulse rounded bg-subtle" />
            </div>
          ) : result?.text ? (
            <article className="space-y-6">
              {/* Ornamental top rule */}
              <div className="flex items-center gap-3 text-brass-text" aria-hidden="true">
                <span className="h-px flex-1 bg-hairline" />
                <span className="font-serif text-xs italic">§ {translation}</span>
                <span className="h-px flex-1 bg-hairline" />
              </div>

              <blockquote className="font-serif text-[19px] leading-[1.8] tracking-[0.005em] text-ink">
                {result.text}
              </blockquote>

              {/* Colophon */}
              <div className="space-y-1.5 border-t border-hairline pt-4 text-xs leading-relaxed text-ink-muted">
                {result.copyright && <p>{result.copyright}</p>}
                {result.translation === 'ESV' && (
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
        <footer className="flex items-center justify-between gap-2.5 border-t border-hairline bg-inset/60 px-6 py-4">
          {onAskTutor && (
            <button
              type="button"
              onClick={() => {
                onAskTutor(`How do our lessons teach ${reference}?`);
                onClose();
              }}
              className="rounded-full bg-brand px-4 py-2 text-xs font-semibold text-white shadow-seal transition-colors hover:bg-brand-dark"
            >
              Ask Companion about {reference}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="ml-auto rounded-full border border-edge bg-card px-4 py-2 text-xs font-semibold text-ink-secondary transition-colors hover:text-ink"
          >
            Done
          </button>
        </footer>
      </aside>
    </div>
  );
}
