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
      className="fixed inset-0 z-[60] flex justify-end bg-slate-900/45 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bible-drawer-title"
      data-testid="bible-passage-drawer"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="flex h-full w-full max-w-md flex-col bg-white shadow-2xl">
        <header className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-indigo-700">
              Scripture Drawer
            </p>
            <h2 id="bible-drawer-title" className="text-lg font-bold text-slate-900">
              {reference}
            </h2>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Close Bible passage drawer"
            className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            ✕
          </button>
        </header>

        <div className="flex items-center justify-between border-b border-slate-100 bg-surface px-5 py-2.5">
          <div className="flex items-center gap-1.5" role="group" aria-label="Bible translation">
            {TRANSLATIONS.map((t) => {
              const active = t === translation;
              return (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTranslation(t)}
                  aria-pressed={active}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-indigo-700 text-white'
                      : 'border border-slate-300 bg-white text-slate-700 hover:border-indigo-400'
                  }`}
                >
                  {t}
                </button>
              );
            })}
          </div>
          {result && (
            <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[11px] font-semibold text-slate-800">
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

        <div className="flex-1 overflow-y-auto px-5 py-5">
          {loading ? (
            <div className="space-y-3" aria-busy="true">
              <div className="h-4 w-3/4 animate-pulse rounded bg-slate-200" />
              <div className="h-4 w-full animate-pulse rounded bg-slate-200" />
              <div className="h-4 w-5/6 animate-pulse rounded bg-slate-200" />
            </div>
          ) : result?.text ? (
            <article className="space-y-4">
              <blockquote className="rounded-xl border border-indigo-100 bg-indigo-50/50 p-4 text-sm leading-relaxed text-slate-900">
                {result.text}
              </blockquote>
              {result.copyright && (
                <p className="text-xs text-slate-600">{result.copyright}</p>
              )}
              {result.translation === 'ESV' && (
                <p className="text-xs text-slate-600">
                  ESV text is kept in session memory only per Crossway licensing terms.
                </p>
              )}
            </article>
          ) : (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
              <p className="font-semibold">Passage preview unavailable</p>
              <p className="mt-1 text-xs leading-relaxed text-amber-900">
                {result?.error ||
                  'Connect online to load this passage, or switch to a cached translation.'}
              </p>
            </div>
          )}
        </div>

        <footer className="flex items-center justify-between gap-2 border-t border-slate-200 px-5 py-3">
          {onAskTutor && (
            <button
              type="button"
              onClick={() => {
                onAskTutor(`How do our lessons teach ${reference}?`);
                onClose();
              }}
              className="rounded-lg bg-brand px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-dark"
            >
              Ask AI Tutor about {reference}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="ml-auto rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            Done
          </button>
        </footer>
      </aside>
    </div>
  );
}
