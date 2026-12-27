import { useEffect, useState } from 'react';

export type PrimaryView = 'today' | 'decks' | 'cohort';

export interface LessonJumpTarget {
  deckId: string;
  lessonId: string;
  lessonNumber: number;
  lessonTitle: string;
  timestampStart: number;
  label: string;
}

export const curriculaLabels = {
  core: 'CCI Discipleship',
  'plug-podcast': 'Plug Podcast',
  'discipleship-nationals': 'Nationals',
  triumph30: 'Triumph30',
} as const;

export function curriculumName(id: string | null) {
  return id ? curriculaLabels[id as keyof typeof curriculaLabels] ?? id : curriculaLabels.core;
}

export interface LibraryState {
  filter: 'all' | 'bookmarked' | keyof typeof curriculaLabels;
  search: string;
  book: string;
  chapter: string;
  lastDeck?: string;
  lastLesson?: string;
  scrollY?: number;
}

export const emptyLibrary: LibraryState = { filter: 'all', search: '', book: '', chapter: '' };

export interface StudioLocation {
  deckId: string;
  lessonId?: string;
  timestampStart?: number;
  citation?: LessonJumpTarget;
}

interface LocationState {
  view: PrimaryView;
  library: LibraryState;
  studio?: StudioLocation;
  fromLibrary?: boolean;
  practice?: boolean;
  quizId?: string;
}

function readLocation(quizId?: string): LocationState {
  const saved = history.state?.discipleLibrary as LocationState | undefined;
  // A completed, exited or replaced quiz no longer owns its history entry.
  if (saved?.practice && (!quizId || saved.quizId !== quizId)) {
    return { ...saved, view: 'decks', practice: false, quizId: undefined, fromLibrary: false };
  }
  if (saved) return saved;
  const params = new URLSearchParams(location.search);
  const deckId = params.get('deck');
  if (!deckId) return { view: 'today', library: emptyLibrary };
  const seconds = Number(params.get('t'));
  return {
    view: 'decks',
    library: emptyLibrary,
    studio: {
      deckId,
      lessonId: params.get('lesson') || undefined,
      timestampStart: Number.isFinite(seconds) && seconds > 0 ? seconds : 0,
    },
  };
}

function writeLocation(state: LocationState, push = false) {
  const url = new URL(location.href);
  const studio = state.view === 'decks' && state.studio;
  for (const key of ['deck', 'lesson', 't']) url.searchParams.delete(key);
  if (studio) {
    url.searchParams.set('deck', studio.deckId);
    if (studio.lessonId) url.searchParams.set('lesson', studio.lessonId);
    if (studio.timestampStart) url.searchParams.set('t', String(studio.timestampStart));
  }
  const data = { ...history.state, discipleLibrary: state };
  if (push) history.pushState(data, '', url);
  else history.replaceState(data, '', url);
}

// Store only navigation in browser history. Progress stays in the study event log.
export function useDeckNavigation(onRestore: () => void, quizId?: string) {
  const [current, setCurrent] = useState(() => readLocation(quizId));
  const { studio } = current;

  useEffect(() => {
    const previous = history.scrollRestoration;
    history.scrollRestoration = 'manual';
    const restore = () => {
      onRestore();
      const next = readLocation(quizId);
      // The learner may have picked another lesson after pushing the studio entry.
      if (studio && !next.studio && next.library.lastDeck === studio.deckId) {
        next.library = { ...next.library, lastLesson: studio.lessonId };
        writeLocation(next);
      }
      setCurrent(next);
    };
    window.addEventListener('popstate', restore);
    return () => {
      history.scrollRestoration = previous;
      window.removeEventListener('popstate', restore);
    };
  }, [onRestore, studio, quizId]);

  function navigate(next: LocationState, push = false) {
    writeLocation(next, push);
    setCurrent(next);
  }

  function rememberLibrary(deckId?: string) {
    if (current.view !== 'decks' || current.studio) return current;
    return {
      ...current,
      library: {
        ...current.library,
        lastDeck: deckId ?? current.library.lastDeck,
        lastLesson: deckId && deckId !== current.library.lastDeck ? undefined : current.library.lastLesson,
        scrollY: window.scrollY,
      },
    };
  }

  function setActiveView(view: PrimaryView) {
    if (view === current.view && !current.quizId) return;
    if (current.practice && view === 'decks') {
      history.back();
      return;
    }
    if (current.practice) onRestore();
    const next = {
      ...rememberLibrary(),
      view,
      quizId: undefined,
      practice: false,
      fromLibrary: current.fromLibrary && !current.practice,
    };
    navigate(next);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function openStudio(studio: StudioLocation) {
    const origin = rememberLibrary(studio.deckId);
    const push = current.view !== 'decks' || !current.studio;
    if (push) writeLocation(origin);
    navigate({
      ...origin, view: 'decks', studio, practice: false, quizId: undefined,
      fromLibrary: push ? current.view === 'decks' : current.fromLibrary,
    }, push);
  }

  function backToLibrary() {
    if (current.fromLibrary) history.back();
    else navigate({ view: 'decks', library: current.library });
  }

  function beginPractice(deckId: string, quizId: string) {
    const origin = rememberLibrary(deckId);
    const push = current.view === 'decks';
    if (push) writeLocation(origin);
    navigate({ ...origin, view: 'today', practice: push || current.practice, quizId }, push);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function updateLibrary(library: LibraryState) {
    navigate({ ...current, library }, false);
  }

  return {
    ...current, setActiveView, openStudio, backToLibrary, beginPractice,
    updateLibrary,
    updateStudio: (studio: StudioLocation) => navigate({ ...current, studio }),
  };
}
