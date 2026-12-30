import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  loadCurricula,
  loadDeckArtifact,
  loadLessonVideos,
  loadManifest,
  loadTranscriptIndex,
  loadTutorSearchCorpus,
  type CurriculumPayload,
  type DeckSummary,
  type LessonVideoEntry,
  type PipelineManifest,
  type TranscriptIndexEntry,
} from './content';
import {
  initStudyCore,
  makeStudyEvent,
  reduceLog,
  type StudyEvent,
} from './lib/studyCore';
import {
  OfflineSyncController,
  type SyncStatusSnapshot,
} from './lib/syncEngine';
import { loadCachedBiblePassages } from './lib/bibleClient';
import { registerNativeLifecycle, syncNativeSystemBars } from './lib/nativeBridge';
import { readQuizSession, saveQuizSession } from './lib/quizSession';
import {
  computeWeakCardIds,
  readAdvancedModesEnabled,
  saveAdvancedModesEnabled,
} from './lib/studyPreferences';
import {
  clearLessonWatchPosition,
  getMostRecentWatchEntry,
  type WatchHistoryEntry,
} from './lib/watchHistory';
import {
  buildFsrsQuizQueue,
  type CachedBiblePassage,
  type DeckQuestion,
  type QuizDeckSuggestion,
  type QuizLaunchOrigin,
  type TutorSearchDoc,
} from './lib/tutorClient';
import SyncStatusPill from './components/SyncStatusPill';
import TodayReviewView from './components/TodayReviewView';
import DeckLessonBrowser from './components/DeckLessonBrowser';
import { useDeckNavigation, type PrimaryView, type LessonJumpTarget } from './lib/deckNavigation';
import LiveCohortView from './components/LiveCohortView';
import FsrsQuizPanel from './components/FsrsQuizPanel';
import FlashcardStudyPanel from './components/FlashcardStudyPanel';
import TimedExamPanel from './components/TimedExamPanel';
import TutorDrawer from './components/TutorDrawer';
import BiblePassageDrawer from './components/BiblePassageDrawer';
import ProductTourOverlay from './components/ProductTourOverlay';
import {
  deriveFirstStepsProgress,
  patchOnboardingState,
  readOnboardingState,
  type OnboardingPersistedState,
} from './lib/onboardingState';

type ThemeMode = 'light' | 'dark';

const NAV_TABS: Array<{ id: PrimaryView; label: string; shortLabel: string }> = [
  { id: 'today', label: "Today's Review", shortLabel: 'Today' },
  { id: 'decks', label: 'Decks & Lessons', shortLabel: 'Decks' },
  { id: 'cohort', label: 'Live Cohort', shortLabel: 'Cohort' },
];

function getInitialTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'light';
  try {
    const stored = window.localStorage.getItem('discipleos-theme');
    if (stored === 'dark' || stored === 'light') return stored;
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export default function App() {
  const [theme, setTheme] = useState<ThemeMode>(getInitialTheme);
  const [manifest, setManifest] = useState<PipelineManifest | null>(null);
  const [lessonVideos, setLessonVideos] = useState<LessonVideoEntry[]>([]);
  const [curricula, setCurricula] = useState<Record<string, CurriculumPayload['curriculum']>>({});
  const [transcriptIndex, setTranscriptIndex] = useState<TranscriptIndexEntry[]>([]);
  const [offlineDocs, setOfflineDocs] = useState<TutorSearchDoc[]>([]);
  const [cachedPassages, setCachedPassages] = useState<CachedBiblePassage[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [wasmReady, setWasmReady] = useState(false);

  // CRDT Event Log & Sync Status
  const syncControllerRef = useRef<OfflineSyncController | null>(null);
  const [eventLog, setEventLog] = useState<StudyEvent[]>([]);
  const [syncStatus, setSyncStatus] = useState<SyncStatusSnapshot>({
    state: typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'local-only',
    isOnline: typeof navigator === 'undefined' ? true : navigator.onLine,
    pendingCount: 0,
    totalEvents: 0,
    lastSyncedAt: null,
    serverVersion: 0,
    deviceId: 'web-init',
    accountEmail: null,
    supabaseConfigured: false,
    videoSessionReady: false,
    lastError: null,
    hasSyncedBefore: false,
    canSync: false,
  });

  // Drawers & cross-view handoffs
  const [tutorOpen, setTutorOpen] = useState(false);
  const [tutorInitialPrompt, setTutorInitialPrompt] = useState<string | null>(null);
  const [tutorAutoScope, setTutorAutoScope] = useState(false);
  const [bibleRef, setBibleRef] = useState<string | null>(null);
  const [accountOpenSignal, setAccountOpenSignal] = useState(0);
  const [advancedModes, setAdvancedModes] = useState<boolean>(readAdvancedModesEnabled);
  const [onboarding, setOnboarding] = useState<OnboardingPersistedState>(readOnboardingState);
  const [tourOpen, setTourOpen] = useState(false);

  const updateOnboarding = useCallback((patch: Partial<OnboardingPersistedState>) => {
    setOnboarding((prev) => patchOnboardingState(prev, patch));
  }, []);
  const [continueWatching, setContinueWatching] = useState<WatchHistoryEntry | null>(
    getMostRecentWatchEntry,
  );
  const refreshWatchHistory = useCallback(() => {
    setContinueWatching(getMostRecentWatchEntry());
  }, []);
  const [extraStudySession, setExtraStudySession] = useState<{
    mode: 'flashcards' | 'exam';
    deck: DeckSummary;
    questions: DeckQuestion[];
  } | null>(null);
  const [hostCohortDeck, setHostCohortDeck] = useState<DeckSummary | null>(null);

  const handleToggleAdvancedModes = useCallback((next: boolean) => {
    setAdvancedModes(next);
    saveAdvancedModesEnabled(next);
    if (!next) setExtraStudySession(null);
  }, []);
  const [quiz, setQuiz] = useState(readQuizSession);
  useLayoutEffect(() => saveQuizSession(quiz), [quiz]);
  const [quizError, setQuizError] = useState<string | null>(null);

  // Ignore a late quiz artifact if the learner has moved on.
  const quizRequest = useRef(0);
  const restoreView = useCallback(() => {
    quizRequest.current++;
    setQuizError(null);
    setTutorOpen(false);
    setBibleRef(null);
  }, []);
  const navigation = useDeckNavigation(restoreView, quiz?.id);
  const { view: activeView, setActiveView, studio, library, beginPractice, openStudio } = navigation;
  const activeQuiz = quiz && navigation.quizId === quiz.id ? quiz : null;
  const pausedQuiz = quiz && !activeQuiz && quiz.completed.length < quiz.queue.length ? quiz : null;
  const resumeButton = useRef<HTMLButtonElement>(null);
  const focusResume = useRef(false);
  useLayoutEffect(() => {
    if (!focusResume.current || !pausedQuiz) return;
    focusResume.current = false;
    resumeButton.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [pausedQuiz]);

  useEffect(() => {
    quizRequest.current++;
    setQuizError(null);
    setExtraStudySession(null);
  }, [activeView, library, studio]);

  function leaveQuiz() {
    if (navigation.practice) history.back();
    else setActiveView('today');
  }

  function pauseQuiz() {
    focusResume.current = !!activeQuiz && activeQuiz.completed.length < activeQuiz.queue.length;
    leaveQuiz();
  }

  function exitQuiz() {
    setQuiz(null);
    leaveQuiz();
  }

  // Persist & apply Papier (light) / Vesper (dark) theme
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
      root.dataset.theme = 'vesper';
    } else {
      root.classList.remove('dark');
      root.dataset.theme = 'papier';
    }
    try {
      window.localStorage.setItem('discipleos-theme', theme);
    } catch {
      // Ignore storage quota errors
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', theme === 'dark' ? '#161311' : '#F7F3EC');
    }
    syncNativeSystemBars(theme);
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  // Boot WASM study-core, IndexedDB CRDT sync loop, and pipeline content artifacts
  useEffect(() => {
    const controller = new OfflineSyncController();
    syncControllerRef.current = controller;
    const unsubscribe = controller.subscribe((nextStatus, nextLog) => {
      setSyncStatus(nextStatus);
      setEventLog(nextLog);
    });

    void initStudyCore()
      .then(async () => {
        setWasmReady(true);
        await controller.init();
        const passages = await loadCachedBiblePassages();
        setCachedPassages(passages);
      })
      .catch((e: unknown) => {
        setError(e instanceof Error ? e.message : 'Failed to initialize the study engine.');
      });

    void loadManifest()
      .then(setManifest)
      .catch((e: Error) => setError(e.message));
    void loadLessonVideos().then(setLessonVideos);
    void loadCurricula().then(setCurricula);
    void loadTranscriptIndex().then(setTranscriptIndex);
    void loadTutorSearchCorpus().then(setOfflineDocs);

    return () => {
      unsubscribe();
      controller.destroy();
    };
  }, []);

  // Capacitor 8 native Android back button & app resume sync trigger
  useEffect(() => {
    return registerNativeLifecycle({
      onBackButton: () => {
        if (tourOpen) {
          setTourOpen(false);
          updateOnboarding({ completedTour: true });
          return true;
        }
        if (bibleRef) {
          setBibleRef(null);
          return true;
        }
        if (tutorOpen) {
          setTutorOpen(false);
          return true;
        }
        if (extraStudySession) {
          setExtraStudySession(null);
          return true;
        }
        if (activeView === 'decks' && studio) {
          navigation.backToLibrary();
          return true;
        }
        if (activeView === 'today' && activeQuiz) {
          pauseQuiz();
          return true;
        }
        if (activeView !== 'today') {
          setActiveView('today');
          return true;
        }
        return false;
      },
      onResume: () => {
        void syncControllerRef.current?.renewVideoSession();
        void syncControllerRef.current?.syncNow();
      },
    });
  }, [tourOpen, updateOnboarding, bibleRef, tutorOpen, extraStudySession, activeQuiz, activeView, studio, library, navigation.practice]);

  // The browser dispatches Escape to the topmost modal's cancel handler.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === '/' && !bibleRef) {
        e.preventDefault();
        setTutorOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [bibleRef]);

  const bookmarks = useMemo(() => {
    if (!wasmReady) return {} as Record<string, boolean>;
    return reduceLog(eventLog).bookmarks;
  }, [wasmReady, eventLog]);

  useEffect(() => {
    if (activeView === 'decks') updateOnboarding({ visitedDecks: true });
  }, [activeView, updateOnboarding]);

  useEffect(() => {
    if (tutorOpen) updateOnboarding({ openedTutor: true });
  }, [tutorOpen, updateOnboarding]);

  const ratedCardsCount = useMemo(
    () => eventLog.reduce((acc, ev) => (ev.kind === 'review_rated' ? acc + 1 : acc), 0),
    [eventLog],
  );

  const firstStepsProgress = useMemo(
    () =>
      deriveFirstStepsProgress(onboarding, {
        ratedCardsCount,
        hasWatchHistory: Boolean(continueWatching),
        isSignedIn: Boolean(syncStatus.accountEmail),
        hasSyncedBefore: syncStatus.hasSyncedBefore,
      }),
    [
      onboarding,
      ratedCardsCount,
      continueWatching,
      syncStatus.accountEmail,
      syncStatus.hasSyncedBefore,
    ],
  );

  const handleStartTour = useCallback(() => {
    setTutorOpen(false);
    setBibleRef(null);
    setExtraStudySession(null);
    setActiveView('today');
    setTourOpen(true);
  }, [setActiveView]);

  const handleCloseTour = useCallback(() => {
    setTourOpen(false);
    updateOnboarding({ completedTour: true });
  }, [updateOnboarding]);

  const handleRecordEvents = useCallback(async (newEvents: StudyEvent[]) => {
    if (!syncControllerRef.current) return;
    await syncControllerRef.current.recordEvents(newEvents);
  }, []);

  const handleToggleBookmark = useCallback(
    (deckId: string, nextValue: boolean) => {
      if (!wasmReady || !syncControllerRef.current) return;
      const ev = makeStudyEvent({
        id: `bm_${deckId}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        kind: 'bookmark_toggled',
        device_id: syncControllerRef.current.getDeviceId(),
        lesson_id: deckId,
        bookmarked: nextValue,
      });
      void syncControllerRef.current.recordEvents([ev]);
    },
    [wasmReady],
  );

  const handleStartQuizSuggestion = useCallback(async (deck: QuizDeckSuggestion) => {
    const request = ++quizRequest.current;
    setQuizError(null);
    try {
      const selected = manifest?.decks.find(d => d.id === deck.deckId || d.legacyDeckId === deck.deckId);
      if (!selected) throw new Error('This quiz is unavailable in the current library.');
      const [artifact] = await Promise.all([loadDeckArtifact(selected.id), initStudyCore()]);
      if (request !== quizRequest.current) return;
      if (artifact.deck.id !== selected.id || artifact.deck.curriculum !== selected.curriculum ||
          artifact.deck.questions.some(q => q.deckId !== selected.id)) {
        throw new Error('The questions do not match this deck. Please reload the library.');
      }
      const id = `${selected.id}-${Date.now()}`;
      const queueLimit =
        deck.exactFocusOnly && deck.focusQuestionIds.length > 0
          ? deck.focusQuestionIds.length
          : 10;
      setQuiz({
        id,
        suggestion: {
          ...deck,
          deckId: selected.id,
          legacyDeckId: selected.legacyDeckId,
          deckTitle: artifact.deck.title || deck.deckTitle,
        },
        queue: buildFsrsQuizQueue(artifact.deck.questions, eventLog, {
          focusQuestionIds: deck.focusQuestionIds,
          exactFocusOnly: deck.exactFocusOnly,
          limit: queueLimit,
        }),
        selectedOption: null,
        completed: [],
      });
      setTutorOpen(false);
      beginPractice(selected.id, id);
    } catch (err) {
      if (request !== quizRequest.current) return;
      setQuizError(
        err instanceof Error ? err.message : `Could not load study deck ${deck.deckId}.`,
      );
    }
  }, [beginPractice, manifest, eventLog]);

  const handleStartDeckReview = useCallback(
    (deck: DeckSummary) => {
      void handleStartQuizSuggestion({
        deckId: deck.id,
        legacyDeckId: deck.legacyDeckId,
        deckTitle: deck.title,
        lessonTitle: deck.title,
        lessonNumber: 1,
        timestampStart: 0,
        focusQuestionIds: [],
        origin: 'deck',
      });
    },
    [handleStartQuizSuggestion],
  );

  const handleStartFocusedReview = useCallback(
    (
      deck: DeckSummary,
      focusQuestionIds: string[],
      lessonTitle?: string,
      origin: QuizLaunchOrigin = 'due',
    ) => {
      void handleStartQuizSuggestion({
        deckId: deck.id,
        legacyDeckId: deck.legacyDeckId,
        deckTitle: deck.title,
        lessonTitle: lessonTitle || deck.title,
        lessonNumber: 1,
        timestampStart: 0,
        focusQuestionIds,
        origin,
        exactFocusOnly: focusQuestionIds.length > 0,
      });
    },
    [handleStartQuizSuggestion],
  );

  const handleStartExtraStudyMode = useCallback(
    async (mode: 'flashcards' | 'exam', deck: DeckSummary) => {
      const request = ++quizRequest.current;
      setQuizError(null);
      try {
        const [artifact] = await Promise.all([loadDeckArtifact(deck.id), initStudyCore()]);
        if (request !== quizRequest.current) return;
        setExtraStudySession({
          mode,
          deck,
          questions: artifact.deck.questions,
        });
        window.scrollTo({ top: 0, behavior: 'instant' });
      } catch (err) {
        if (request !== quizRequest.current) return;
        setQuizError(
          err instanceof Error ? err.message : `Could not load ${deck.title} for study.`,
        );
      }
    },
    [],
  );

  const handleStartWeakSpotsDrill = useCallback(
    async (deck: DeckSummary) => {
      const request = ++quizRequest.current;
      setQuizError(null);
      try {
        const [artifact] = await Promise.all([loadDeckArtifact(deck.id), initStudyCore()]);
        if (request !== quizRequest.current) return;
        const weakIds = computeWeakCardIds(artifact.deck.questions, eventLog);
        if (weakIds.length === 0) {
          setQuizError(
            `No missed or hard cards in "${deck.title}" yet — answer a few cards first to build Weak Spots.`,
          );
          return;
        }
        void handleStartFocusedReview(deck, weakIds, `${deck.title} · Weak Spots`, 'weak');
      } catch (err) {
        if (request !== quizRequest.current) return;
        setQuizError(
          err instanceof Error ? err.message : `Could not load weak cards for ${deck.title}.`,
        );
      }
    },
    [eventLog, handleStartFocusedReview],
  );

  const handleJumpToTimestamp = useCallback((target: LessonJumpTarget) => {
    setTutorOpen(false);
    setExtraStudySession(null);
    openStudio({ deckId: target.deckId, lessonId: target.lessonId,
      timestampStart: target.timestampStart, citation: target });
  }, [openStudio]);

  const handleAskTutor = useCallback((prompt: string, scopeToActiveDeck = false) => {
    setTutorInitialPrompt(prompt);
    setTutorAutoScope(scopeToActiveDeck);
    setTutorOpen(true);
  }, []);

  const handleCloseTutor = useCallback(() => setTutorOpen(false), []);
  const handleCloseBible = useCallback(() => setBibleRef(null), []);

  const refreshCachedPassages = useCallback(() => {
    void loadCachedBiblePassages().then(setCachedPassages);
  }, []);

  const decks = manifest?.decks ?? [];
  const studioDeck = activeView === 'decks' && studio
    ? decks.find(d => d.id === studio.deckId || d.legacyDeckId === studio.deckId)
    : undefined;
  const quizDeck = activeView === 'today' ? activeQuiz?.suggestion : undefined;
  const tutorDeckId = extraStudySession?.deck.id ?? studioDeck?.id ?? quizDeck?.deckId;
  const tutorDeckTitle = extraStudySession?.deck.title ?? studioDeck?.title ?? quizDeck?.deckTitle;

  return (
    <div className={`relative min-h-screen bg-canvas text-ink ${activeQuiz || extraStudySession ? 'quiz-active' : 'pb-24 md:pb-12'}`}>
      {/* Subtle tactile paper grain overlay */}
      <div className="paper-grain" aria-hidden="true" />

      {/* Skip Link for Keyboard / Screen Reader Accessibility */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-[calc(1rem+var(--app-safe-top))] focus:z-50 focus:rounded-full focus:bg-brand focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white focus:shadow-lg"
      >
        Skip to main content
      </a>

      {/* Fixed-height sticky editorial header with floating glassmorphic pill navigation */}
      <header className="study-glass sticky top-0 z-30 border-b border-hairline pt-[var(--app-safe-top)]">
        <div className="mx-auto flex h-[72px] max-w-6xl items-center justify-between gap-1.5 px-2.5 min-[360px]:gap-2 min-[360px]:px-3 sm:px-5 lg:gap-3 lg:px-8">
          {/* Brand Wax Seal & Wordmark */}
          <button
            type="button"
            aria-label="DiscipleOS — Go to Today's Study"
            onClick={() => setActiveView('today')}
            className="group flex min-h-[44px] min-w-[44px] shrink-0 items-center gap-1.5 rounded-xl py-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand min-[360px]:gap-2 sm:gap-2.5 lg:gap-3"
          >
            <span
              className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand font-serif text-base font-medium italic text-white shadow-seal transition-transform duration-200 group-hover:scale-[1.03] sm:h-9 sm:w-9 sm:text-lg"
              aria-hidden="true"
            >
              <span className="pointer-events-none absolute inset-[3px] rounded-full border border-white/25" />
              D
            </span>
            <span className="flex flex-col leading-none">
              <span className="whitespace-nowrap font-serif text-[15px] font-medium tracking-tight text-ink min-[360px]:text-[17px] sm:text-[19px]">
                DiscipleOS
              </span>
              <span className="mt-0.5 hidden whitespace-nowrap text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-muted lg:block">
                Study Sanctuary
              </span>
            </span>
          </button>

          {/* Center Floating Glassmorphic Pill Navigation (Tablet & Desktop) */}
          <nav aria-label="Primary" className="hidden md:flex md:min-w-0 md:items-center">
            <div
              role="tablist"
              aria-label="Study workspace views"
              className="study-pill-dock flex items-center gap-1 rounded-full p-1"
              onKeyDown={(e) => {
                const idx = NAV_TABS.findIndex((t) => t.id === activeView);
                if (e.key === 'ArrowRight') {
                  e.preventDefault();
                  const next = NAV_TABS[(idx + 1) % NAV_TABS.length];
                  setActiveView(next.id);
                  document.getElementById(`tab-${next.id}`)?.focus();
                } else if (e.key === 'ArrowLeft') {
                  e.preventDefault();
                  const prev = NAV_TABS[(idx - 1 + NAV_TABS.length) % NAV_TABS.length];
                  setActiveView(prev.id);
                  document.getElementById(`tab-${prev.id}`)?.focus();
                }
              }}
            >
              {NAV_TABS.map((tab) => {
                const selected = activeView === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    id={`tab-${tab.id}`}
                    tabIndex={selected ? 0 : -1}
                    aria-label={tab.label}
                    aria-selected={selected}
                    aria-controls={`panel-${tab.id}`}
                    data-testid={`nav-${tab.id}`}
                    onClick={() => setActiveView(tab.id)}
                    className={`relative inline-flex min-h-[44px] shrink-0 items-center justify-center whitespace-nowrap rounded-full px-3.5 py-2 text-[13px] font-semibold tracking-tight transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand lg:px-4 lg:py-1.5 ${
                      selected
                        ? 'bg-ink text-canvas shadow-sm'
                        : 'text-ink-secondary hover:bg-subtle/70 hover:text-ink'
                    }`}
                  >
                    {selected && (
                      <span
                        className="mr-1.5 inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-brand"
                        aria-hidden="true"
                      />
                    )}
                    <span className="lg:hidden">{tab.shortLabel}</span>
                    <span className="hidden lg:inline">{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </nav>

          {/* Right Utility Cluster: Sync Capsule + Theme Toggle + AI Study Companion */}
          <div className="flex shrink-0 items-center gap-1 min-[360px]:gap-1.5 sm:gap-2">
            <SyncStatusPill
              modalOpen={tutorOpen || bibleRef !== null || tourOpen}
              openSignal={accountOpenSignal}
              advancedModes={advancedModes}
              onToggleAdvancedModes={handleToggleAdvancedModes}
              onStartTour={handleStartTour}
              onRestoreChecklist={
                onboarding.checklistDismissed && !firstStepsProgress.allCompleted
                  ? () => {
                      updateOnboarding({ checklistDismissed: false });
                      setActiveView('today');
                    }
                  : undefined
              }
              onOpen={() => updateOnboarding({ openedSync: true })}
              status={syncStatus}
              onSyncNow={() => void syncControllerRef.current?.syncNow()}
              onSignIn={(email, password) =>
                syncControllerRef.current
                  ? syncControllerRef.current.signIn(email, password)
                  : Promise.resolve({ error: 'Sync not initialized.' })
              }
              onSignUp={(email, password) =>
                syncControllerRef.current
                  ? syncControllerRef.current.signUp(email, password)
                  : Promise.resolve({ error: 'Sync not initialized.' })
              }
              onSignOut={() =>
                syncControllerRef.current
                  ? syncControllerRef.current.signOut()
                  : Promise.resolve()
              }
            />

            {/* Persistent Papier / Vesper Theme Toggle */}
            <button
              type="button"
              data-testid="theme-toggle"
              onClick={toggleTheme}
              aria-label={
                theme === 'dark'
                  ? 'Switch to Papier light theme'
                  : 'Switch to Vesper dark theme'
              }
              title={theme === 'dark' ? 'Switch to Papier (Light)' : 'Switch to Vesper (Dark)'}
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-hairline bg-card/80 text-ink-secondary shadow-pill transition-colors hover:border-edge hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
            >
              {theme === 'dark' ? (
                <svg
                  className="h-4 w-4 text-brass-text"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <circle cx="12" cy="12" r="4" />
                  <path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
                </svg>
              ) : (
                <svg
                  className="h-4 w-4 text-ink-secondary"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                </svg>
              )}
            </button>

            <button
              type="button"
              data-testid="open-tutor-btn"
              onClick={() => setTutorOpen(true)}
              aria-label="Open AI Tutor"
              aria-keyshortcuts="Control+/"
              className="inline-flex h-11 min-w-[44px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-brand px-3 text-xs font-semibold text-white shadow-seal transition-colors duration-200 hover:bg-brand-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 focus-visible:ring-offset-canvas sm:gap-2 sm:px-4 lg:py-2"
            >
              <svg
                className="h-4 w-4 shrink-0 opacity-90 lg:h-3.5 lg:w-3.5"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z" />
              </svg>
              <span className="sr-only min-[360px]:not-sr-only sm:hidden">Tutor</span>
              <span className="hidden sm:inline">AI Tutor</span>
              <span className="hidden rounded bg-white/15 px-1.5 py-0.5 font-mono text-[10px] font-medium text-white/90 lg:inline">
                ⌘/
              </span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content — generous editorial breathing room */}
      <main id="main-content" className="relative z-10 mx-auto max-w-6xl px-3.5 py-3.5 sm:px-8 sm:py-9">
        {error && (
          <div
            role="alert"
            className="mb-6 rounded-2xl border border-brand/30 bg-crimson-soft px-5 py-3.5 text-sm text-crimson-text"
          >
            {error}
          </div>
        )}
        {quizError && (
          <div
            role="alert"
            className="mb-6 rounded-2xl border border-brand/30 bg-crimson-soft px-5 py-3.5 text-sm text-crimson-text"
          >
            {quizError}
          </div>
        )}

        {pausedQuiz && activeView !== 'cohort' && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-hairline bg-card p-4 text-sm [overflow-wrap:anywhere]">
            <span>Paused · {pausedQuiz.suggestion.deckTitle} · Card {pausedQuiz.completed.length + 1} of {pausedQuiz.queue.length}</span>
            <button
              ref={resumeButton}
              type="button"
              onClick={() => beginPractice(pausedQuiz.suggestion.deckId, pausedQuiz.id)}
              className="min-h-11 rounded-full bg-brand px-5 font-semibold text-white"
            >
              Resume quiz
            </button>
          </div>
        )}

        {(!manifest || (activeQuiz && !wasmReady)) && !error ? (
          /* Fixed-dimension editorial skeleton prevents CLS while manifest loads */
          <div className="space-y-6" aria-busy="true" aria-label="Loading study content">
            <div className="grid gap-6 lg:grid-cols-12">
              <div className="h-[316px] animate-pulse rounded-3xl border border-hairline bg-card lg:col-span-8" />
              <div className="h-[316px] animate-pulse rounded-3xl border border-hairline bg-card lg:col-span-4" />
            </div>
            <div className="grid gap-5 sm:grid-cols-3">
              <div className="h-44 animate-pulse rounded-2xl border border-hairline bg-card" />
              <div className="h-44 animate-pulse rounded-2xl border border-hairline bg-card" />
              <div className="h-44 animate-pulse rounded-2xl border border-hairline bg-card" />
            </div>
          </div>
        ) : (
          <>
            {activeView === 'today' && (
              <div id="panel-today" role="tabpanel" aria-labelledby="tab-today">
                {activeQuiz && wasmReady ? (
                  <FsrsQuizPanel
                    key={activeQuiz.id}
                    session={activeQuiz}
                    onUpdate={next => setQuiz(prev => prev?.id === next.id ? next : prev)}
                    onPause={pauseQuiz}
                    deviceId={syncStatus.deviceId}
                    onRecordEvents={handleRecordEvents}
                    onOpenBibleRef={(ref) => setBibleRef(ref)}
                    onAskTutor={(prompt) => handleAskTutor(prompt, true)}
                    onJumpToTimestamp={handleJumpToTimestamp}
                    decks={decks}
                    lessonVideos={lessonVideos}
                    curricula={curricula}
                    transcriptIndex={transcriptIndex}
                    showFirstRatingTip={firstStepsProgress.shouldShowFsrsTip}
                    onDismissFirstRatingTip={() => updateOnboarding({ seenFsrsTip: true })}
                    onClose={exitQuiz}
                  />
                ) : (
                  <TodayReviewView
                    decks={decks}
                    eventLog={eventLog}
                    wasmReady={wasmReady}
                    offlineDocs={offlineDocs}
                    continueWatching={continueWatching}
                    onResumeLesson={(entry) =>
                      openStudio({
                        deckId: entry.deckId,
                        lessonId: entry.lessonId,
                      })
                    }
                    onDismissContinueWatching={(entry) => {
                      clearLessonWatchPosition(entry.deckId, entry.lessonId);
                      refreshWatchHistory();
                    }}
                    onStartDeckReview={handleStartDeckReview}
                    onStartFocusedReview={handleStartFocusedReview}
                    onBrowseDecks={navigation.backToLibrary}
                    onOpenTutor={() => setTutorOpen(true)}
                    onOpenCohort={() => setActiveView('cohort')}
                    onOpenBibleRef={(ref) => setBibleRef(ref)}
                    firstStepsProgress={firstStepsProgress}
                    onStartTour={handleStartTour}
                    onDismissFirstSteps={() => updateOnboarding({ checklistDismissed: true })}
                    onOpenSync={() => setAccountOpenSignal((n) => n + 1)}
                  />
                )}
              </div>
            )}

            {activeView === 'decks' && (
              <div id="panel-decks" role="tabpanel" aria-labelledby="tab-decks">
                {extraStudySession?.mode === 'flashcards' && wasmReady ? (
                  <FlashcardStudyPanel
                    deck={extraStudySession.deck}
                    questions={extraStudySession.questions}
                    eventLog={eventLog}
                    deviceId={syncStatus.deviceId}
                    decks={decks}
                    lessonVideos={lessonVideos}
                    curricula={curricula}
                    transcriptIndex={transcriptIndex}
                    onRecordEvents={handleRecordEvents}
                    onOpenBibleRef={(ref) => setBibleRef(ref)}
                    onAskTutor={(prompt) => handleAskTutor(prompt, true)}
                    onJumpToTimestamp={handleJumpToTimestamp}
                    onClose={() => setExtraStudySession(null)}
                  />
                ) : extraStudySession?.mode === 'exam' && wasmReady ? (
                  <TimedExamPanel
                    deck={extraStudySession.deck}
                    questions={extraStudySession.questions}
                    deviceId={syncStatus.deviceId}
                    decks={decks}
                    lessonVideos={lessonVideos}
                    curricula={curricula}
                    transcriptIndex={transcriptIndex}
                    onRecordEvents={handleRecordEvents}
                    onOpenBibleRef={(ref) => setBibleRef(ref)}
                    onJumpToTimestamp={handleJumpToTimestamp}
                    onDrillMissed={(deck, missedIds) => {
                      setExtraStudySession(null);
                      handleStartFocusedReview(deck, missedIds, `${deck.title} · Missed`, 'weak');
                    }}
                    onClose={() => setExtraStudySession(null)}
                  />
                ) : (
                  <DeckLessonBrowser
                    decks={decks}
                    lessonVideos={lessonVideos}
                    curricula={curricula}
                    transcriptIndex={transcriptIndex}
                    bookmarks={bookmarks}
                    advancedModes={advancedModes}
                    onToggleAdvancedModes={handleToggleAdvancedModes}
                    accountEmail={syncStatus.accountEmail}
                    videoSessionReady={syncStatus.videoSessionReady}
                    library={library}
                    studio={studio}
                    onLibraryChange={navigation.updateLibrary}
                    onOpenStudio={openStudio}
                    onUpdateStudio={navigation.updateStudio}
                    onBack={navigation.backToLibrary}
                    onToggleBookmark={handleToggleBookmark}
                    onStartQuiz={handleStartDeckReview}
                    onStartFocusedReview={handleStartFocusedReview}
                    onWatchHistoryChange={refreshWatchHistory}
                    onStartFlashcards={(deck) => void handleStartExtraStudyMode('flashcards', deck)}
                    onStartTimedExam={(deck) => void handleStartExtraStudyMode('exam', deck)}
                    onStartWeakDrill={(deck) => void handleStartWeakSpotsDrill(deck)}
                    onHostCohort={(deck) => {
                      setHostCohortDeck(deck);
                      setActiveView('cohort');
                    }}
                    onOpenBibleRef={(ref) => setBibleRef(ref)}
                    onOpenAccount={() => setAccountOpenSignal((n) => n + 1)}
                    onAskTutor={(prompt, deckId) => handleAskTutor(prompt, Boolean(deckId))}
                    pausedQuizDeckId={pausedQuiz?.suggestion.deckId ?? null}
                    onResumePausedQuiz={
                      pausedQuiz
                        ? () => beginPractice(pausedQuiz.suggestion.deckId, pausedQuiz.id)
                        : undefined
                    }
                    onPreparePlaybackTicket={(videoId, force) =>
                      syncControllerRef.current
                        ? syncControllerRef.current.preparePlaybackTicket(videoId, force)
                        : Promise.resolve(null)
                    }
                  />
                )}
              </div>
            )}

            {activeView === 'cohort' && (
              <div id="panel-cohort" role="tabpanel" aria-labelledby="tab-cohort">
                <LiveCohortView
                  decks={decks}
                  initialHostDeck={hostCohortDeck}
                  onClearInitialHostDeck={() => setHostCohortDeck(null)}
                  onOpenBibleRef={(ref) => setBibleRef(ref)}
                />
              </div>
            )}
          </>
        )}
      </main>

      {/* Mobile Floating Glass Pill Dock (Capacitor iOS/Android & small viewports) */}
      <nav
        aria-label="Mobile navigation"
        hidden={Boolean(activeQuiz || extraStudySession)}
        className="fixed inset-x-3 bottom-[max(0.75rem,var(--app-safe-bottom))] z-30 sm:inset-x-4 md:hidden"
      >
        <div className="study-pill-dock mx-auto grid h-14 max-w-sm grid-cols-3 rounded-full p-1.5">
          {NAV_TABS.map((tab) => {
            const selected = activeView === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveView(tab.id)}
                aria-label={tab.label}
                aria-current={selected ? 'page' : undefined}
                data-testid={`mobile-nav-${tab.id}`}
                className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-full text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
                  selected
                    ? 'bg-ink text-canvas shadow-sm'
                    : 'text-ink-secondary hover:text-ink'
                }`}
              >
                {selected && (
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand" aria-hidden="true" />
                )}
                <span>{tab.shortLabel}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Citation-Locked AI Study Companion Side Sheet */}
      <TutorDrawer
        open={tutorOpen}
        onClose={handleCloseTutor}
        key={tutorDeckId ?? library.filter}
        activeDeckId={tutorDeckId ?? null}
        activeDeckTitle={tutorDeckTitle ?? null}
        initialPrompt={tutorInitialPrompt}
        autoScopeToDeck={tutorAutoScope}
        onClearInitialPrompt={() => {
          setTutorInitialPrompt(null);
          setTutorAutoScope(false);
        }}
        offlineDocs={offlineDocs}
        cachedPassages={cachedPassages}
        onJumpToTimestamp={handleJumpToTimestamp}
        onOpenBibleRef={(ref) => setBibleRef(ref)}
        onStartQuiz={(deck) => void handleStartQuizSuggestion({ ...deck, origin: 'tutor' })}
      />

      {/* Fine-Print Bible Reading Sheet */}
      <BiblePassageDrawer
        reference={bibleRef}
        isOnline={syncStatus.isOnline}
        returnToQuiz={Boolean((activeQuiz && activeView === 'today') || extraStudySession)}
        onClose={handleCloseBible}
        onPassageCached={refreshCachedPassages}
        onAskTutor={handleAskTutor}
      />

      {/* Opt-In 4-Step Guided Product Tour */}
      <ProductTourOverlay
        open={tourOpen}
        activeView={activeView}
        onNavigateView={setActiveView}
        onComplete={handleCloseTour}
        onSkip={handleCloseTour}
      />
    </div>
  );
}
