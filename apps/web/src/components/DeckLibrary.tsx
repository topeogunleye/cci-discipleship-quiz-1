import { useLayoutEffect, useMemo, useRef } from 'react';
import type { DeckSummary } from '../content';
import { curriculaLabels, curriculumName, emptyLibrary, type LibraryState } from '../lib/deckNavigation';

interface Props {
  decks: DeckSummary[];
  library: LibraryState;
  onChange: (state: LibraryState) => void;
  bookmarks: Record<string, boolean>;
  advancedModes?: boolean;
  onToggleAdvancedModes?: (enabled: boolean) => void;
  onOpen: (deck: DeckSummary) => void;
  onToggleBookmark: (id: string, saved: boolean) => void;
  onStartQuiz: (deck: DeckSummary) => void;
  onStartFlashcards?: (deck: DeckSummary) => void;
  onStartTimedExam?: (deck: DeckSummary) => void;
  onStartWeakDrill?: (deck: DeckSummary) => void;
  onHostCohort: (deck: DeckSummary) => void;
}

function titleOf(deck: DeckSummary) {
  return deck.title.replace(/^(?:Discipleship Experience )?\(Section \d+\)\s*/i, '');
}

// The manifest names each session by book and chapter, including ranges like 1 Samuel 5–6 or Psalm 28 & 29.
function passage(deck: DeckSummary) {
  if (deck.curriculum !== 'triumph30') return null;
  const match = titleOf(deck).match(/^(.+?)\s+(\d+)(?:\s*(?:[–-]|&|and)\s*(\d+))?\s*·/i);
  if (!match) return null;
  return { book: match[1], first: Number(match[2]), last: Number(match[3] ?? match[2]) };
}

const filters: [LibraryState['filter'], string][] = [
  ['all', 'All'],
  ...Object.entries(curriculaLabels) as [keyof typeof curriculaLabels, string][],
  ['bookmarked', 'Saved'],
];
const field = 'min-h-11 min-w-0 w-full rounded-xl border border-edge bg-card px-3 text-sm text-ink focus-visible:outline-brand';

export default function DeckLibrary({
  decks,
  library,
  onChange,
  bookmarks,
  advancedModes = false,
  onToggleAdvancedModes,
  onOpen,
  onToggleBookmark,
  onStartQuiz,
  onStartFlashcards,
  onStartTimedExam,
  onStartWeakDrill,
  onHostCohort,
}: Props) {
  const { filter, book, chapter, search } = library;
  const returned = useRef<HTMLButtonElement>(null);
  const entries = useMemo(() => decks.map(deck => ({ deck, ref: passage(deck) })), [decks]);
  const books = new Map<string, Set<number>>();
  for (const { ref } of entries) {
    if (!ref) continue;
    const chapters = books.get(ref.book) ?? new Set<number>();
    for (let n = ref.first; n <= ref.last; n++) chapters.add(n);
    books.set(ref.book, chapters);
  }

  function matches(deck: DeckSummary, id: LibraryState['filter']) {
    if (id === 'all') return true;
    if (id === 'bookmarked') return Boolean(bookmarks[deck.id]);
    return (deck.curriculum ?? 'core') === id;
  }

  const query = search.trim().toLowerCase().replace(/\s+/g, ' ').replace(/^psalms\b/, 'psalm');
  const reference = query.match(/^(.+) (\d+)$/);
  const results = entries.filter(({ deck, ref }) => {
    if (!matches(deck, filter)) return false;
    if (book && ref?.book !== book) return false;
    if (chapter && (!ref || +chapter < ref.first || +chapter > ref.last)) return false;
    if (!query) return true;
    // A complete reference should match a chapter range, but never a longer number.
    if (ref && reference && ref.book.toLowerCase() === reference[1]) {
      const number = Number(reference[2]);
      return number >= ref.first && number <= ref.last;
    }
    return (deck.title + ' ' + curriculumName(deck.curriculum)).toLowerCase().includes(query);
  });

  // Restore the card on return, even if the number of columns changed in the studio.
  useLayoutEffect(() => {
    window.scrollTo({ top: library.scrollY ?? 0, behavior: 'instant' });
    const target = returned.current;
    if (!target) return;
    target.focus({ preventScroll: true });
    const bounds = target.getBoundingClientRect();
    if (bounds.top < 72 || bounds.bottom > window.innerHeight - 80) {
      target.scrollIntoView({ block: 'center', behavior: 'instant' });
    }
  }, []);

  function change(fields: Partial<LibraryState>) {
    onChange({ ...library, ...fields, scrollY: 0, lastDeck: undefined, lastLesson: undefined });
  }

  return (
    <section aria-label="Deck catalog" className="space-y-3.5 sm:space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3 sm:gap-4">
        <div>
          <p className="text-[10.5px] font-semibold uppercase tracking-[0.16em] text-crimson-text sm:text-[11px] sm:tracking-[0.18em]">
            Study library
          </p>
          <h1 className="mt-0.5 font-serif text-2xl font-medium text-ink sm:mt-1 sm:text-4xl">
            Decks &amp; lessons
          </h1>
        </div>
        <label className="w-full sm:w-72">
          <span className="sr-only">Search decks</span>
          <input type="search" className={field + ' placeholder:text-ink-muted'} placeholder="Search by title, book or chapter"
            value={search} onChange={e => change({ search: e.target.value })} />
        </label>
      </div>
      <div className="flex flex-wrap gap-1.5 sm:gap-2" role="group" aria-label="Curriculum filter">
        {filters.map(([id, label]) => (
          <button type="button" key={id} aria-pressed={filter === id} aria-label={label}
            onClick={() => { if (filter !== id) onChange({ ...emptyLibrary, filter: id, search }); }}
            className={`min-h-11 rounded-full border px-3 text-xs font-semibold focus-visible:outline-brand sm:px-3.5 ${filter === id
              ? 'border-transparent bg-ink text-canvas'
              : 'border-hairline bg-card text-ink-secondary hover:border-edge'}`}>
            {label}
            <span className="ml-1.5 font-mono text-[11px] opacity-80" aria-hidden="true">
              {decks.filter(d => matches(d, id)).length}
            </span>
          </button>
        ))}
      </div>
      {filter === 'triumph30' && (
        <div className="grid grid-cols-2 gap-3 sm:max-w-lg">
          <label className="min-w-0 text-xs font-semibold text-ink-secondary">
            Book
            <select className={field + ' mt-1'} value={book}
              onChange={e => change({ book: e.target.value, chapter: '' })}>
              <option value="">All books</option>
              {[...books.keys()].map(title => <option key={title}>{title}</option>)}
            </select>
          </label>
          <label className="min-w-0 text-xs font-semibold text-ink-secondary">
            Chapter
            <select className={field + ' mt-1 disabled:opacity-60'} disabled={!book}
              value={chapter} onChange={e => change({ chapter: e.target.value })}>
              <option value="">All chapters</option>
              {[...(books.get(book) ?? [])].sort((a, b) => a - b).map(n => <option key={n}>{n}</option>)}
            </select>
          </label>
        </div>
      )}
      <div className="flex min-h-11 items-center justify-between gap-3 border-t border-hairline pt-2 text-sm">
        <p role="status" className="text-ink-secondary">
          {results.length} {results.length === 1 ? 'deck' : 'decks'}
        </p>
        {(filter !== 'all' || search) && (
          <button type="button" onClick={() => onChange(emptyLibrary)}
            className="min-h-11 font-semibold text-crimson-text hover:underline">Reset filters</button>
        )}
      </div>
      {results.length === 0 ? (
        <p className="index-card-surface rounded-2xl p-6 text-sm text-ink-secondary">
          {filter === 'bookmarked' && !query ? 'Save a deck using the star on its card to find it here.'
            : 'No decks match. Try a different title or reset your filters.'}
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
          {results.map(({ deck }) => {
            const saved = Boolean(bookmarks[deck.id]);
            const last = library.lastDeck === deck.id;
            return (
              <article key={deck.id} data-deck-id={deck.id}
                className={`index-card-surface flex min-w-0 flex-col justify-between rounded-2xl p-3.5 sm:p-5 ${last ? 'ring-1 ring-brand' : ''}`}>
                <div className="flex items-start justify-between gap-2">
                  <button type="button" onClick={() => onOpen(deck)}
                    ref={last ? returned : undefined}
                    className="min-w-0 rounded text-left focus-visible:outline-brand">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                      {curriculumName(deck.curriculum)} · {deck.questions} questions
                    </span>
                    <span className="mt-1 block font-serif text-lg font-medium leading-snug text-ink sm:mt-2 sm:text-xl">
                      {titleOf(deck)}
                    </span>
                  </button>
                  <button type="button" onClick={() => onToggleBookmark(deck.id, !saved)}
                    aria-pressed={saved} aria-label={`${saved ? 'Remove bookmark for' : 'Bookmark'} ${deck.title}`}
                    className="h-11 w-11 shrink-0 rounded-full border border-edge bg-inset text-xl text-ink-secondary">
                    {saved ? '★' : '☆'}
                  </button>
                </div>
                <div className="mt-3.5 flex flex-wrap items-center gap-2 border-t border-hairline pt-2.5 text-xs font-semibold sm:mt-5 sm:pt-3">
                  <button type="button" onClick={() => onOpen(deck)}
                    className="min-h-11 rounded-full bg-brand px-4 text-white hover:bg-brand-dark">
                    Open lesson
                  </button>
                  <button type="button" onClick={() => onStartQuiz(deck)}
                    className="min-h-11 rounded-full border border-edge px-3 text-ink">Quiz</button>
                  <button type="button" onClick={() => onHostCohort(deck)}
                    className="ml-auto min-h-11 text-crimson-text hover:underline">Cohort →</button>
                </div>
                {advancedModes && (onStartFlashcards || onStartTimedExam || onStartWeakDrill) && (
                  <div
                    data-testid="deck-advanced-modes-row"
                    className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-hairline/70 pt-2.5 text-[11.5px] font-semibold"
                  >
                    {onStartFlashcards && (
                      <button
                        type="button"
                        onClick={() => onStartFlashcards(deck)}
                        className="min-h-11 rounded-full border border-brass/35 bg-brass-soft px-3 text-brass-text transition-colors hover:border-brass"
                      >
                        Flashcards
                      </button>
                    )}
                    {onStartTimedExam && (
                      <button
                        type="button"
                        onClick={() => onStartTimedExam(deck)}
                        className="min-h-11 rounded-full border border-hairline bg-inset px-3 text-ink-secondary transition-colors hover:border-edge hover:text-ink"
                      >
                        Timed Exam
                      </button>
                    )}
                    {onStartWeakDrill && (
                      <button
                        type="button"
                        onClick={() => onStartWeakDrill(deck)}
                        className="min-h-11 rounded-full border border-brand/25 bg-crimson-soft px-3 text-crimson-text transition-colors hover:bg-brand hover:text-white"
                      >
                        Weak Spots
                      </button>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {onToggleAdvancedModes && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-hairline bg-inset/70 px-4 py-3 text-xs text-ink-secondary">
          <span>
            {advancedModes
              ? 'Advanced Study Modes active (Flashcards, Timed Exam & Weak Spots).'
              : 'Want Flashcards, Timed Exams, or Weak Spots drills?'}
          </span>
          <button
            type="button"
            data-testid="library-advanced-modes-toggle"
            onClick={() => onToggleAdvancedModes(!advancedModes)}
            className="min-h-11 shrink-0 font-semibold text-crimson-text hover:underline"
          >
            {advancedModes ? 'Return to Simple mode' : 'Enable Advanced Modes'}
          </button>
        </div>
      )}
    </section>
  );
}
