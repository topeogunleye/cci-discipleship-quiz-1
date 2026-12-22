import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { registerNativeLifecycle } from './lib/nativeBridge';
import type {
  CachedBiblePassage,
  DeckQuestion,
  QuizDeckSuggestion,
  TutorSearchDoc,
} from './lib/tutorClient';
import SyncStatusPill from './components/SyncStatusPill';
import TodayReviewView from './components/TodayReviewView';
import DeckLessonBrowser, { type LessonJumpTarget } from './components/DeckLessonBrowser';
import LiveCohortView from './components/LiveCohortView';
import FsrsQuizPanel from './components/FsrsQuizPanel';
import TutorDrawer from './components/TutorDrawer';
import BiblePassageDrawer from './components/BiblePassageDrawer';

type PrimaryView = 'today' | 'decks' | 'cohort';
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
  const [activeView, setActiveView] = useState<PrimaryView>('today');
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
    state: typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'synced',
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
  });

  // Drawers & cross-view handoffs
  const [tutorOpen, setTutorOpen] = useState(false);
  const [tutorInitialPrompt, setTutorInitialPrompt] = useState<string | null>(null);
  const [bibleRef, setBibleRef] = useState<string | null>(null);
  const [jumpTarget, setJumpTarget] = useState<LessonJumpTarget | null>(null);
  const [hostCohortDeck, setHostCohortDeck] = useState<DeckSummary | null>(null);
  const [activeQuiz, setActiveQuiz] = useState<{
    suggestion: QuizDeckSuggestion;
    questions: DeckQuestion[];
  } | null>(null);
  const [quizError, setQuizError] = useState<string | null>(null);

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
        setError(e instanceof Error ? e.message : 'Failed to initialize study-core WASM.');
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
        if (bibleRef) {
          setBibleRef(null);
          return true;
        }
        if (tutorOpen) {
          setTutorOpen(false);
          return true;
        }
        if (activeQuiz) {
          setActiveQuiz(null);
          return true;
        }
        if (activeView !== 'today') {
          setActiveView('today');
          return true;
        }
        return false;
      },
      onResume: () => {
        void syncControllerRef.current?.syncNow();
      },
    });
  }, [bibleRef, tutorOpen, activeQuiz, activeView]);

  // Global keyboard shortcuts: Cmd/Ctrl + / toggles AI Study Tutor; Escape closes topmost drawer
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === '/') {
        e.preventDefault();
        setTutorOpen((open) => !open);
        return;
      }
      if (e.key === 'Escape') {
        if (bibleRef) {
          e.preventDefault();
          setBibleRef(null);
        } else if (tutorOpen) {
          e.preventDefault();
          setTutorOpen(false);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [bibleRef, tutorOpen]);

  const bookmarks = useMemo(() => {
    if (!wasmReady) return {} as Record<string, boolean>;
    return reduceLog(eventLog).bookmarks;
  }, [wasmReady, eventLog]);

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
    setQuizError(null);
    try {
      const artifact = await loadDeckArtifact(deck.deckId);
      setActiveQuiz({
        suggestion: {
          ...deck,
          deckTitle: artifact.deck.title || deck.deckTitle,
        },
        questions: artifact.deck.questions,
      });
      setTutorOpen(false);
      setActiveView('today');
    } catch (err) {
      setQuizError(
        err instanceof Error ? err.message : `Could not load FSRS deck ${deck.deckId}.`,
      );
    }
  }, []);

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
      });
    },
    [handleStartQuizSuggestion],
  );

  const handleJumpToTimestamp = useCallback((target: LessonJumpTarget) => {
    setJumpTarget(target);
    setTutorOpen(false);
    setActiveQuiz(null);
    setActiveView('decks');
  }, []);

  const handleAskTutor = useCallback((prompt: string) => {
    setTutorInitialPrompt(prompt);
    setTutorOpen(true);
  }, []);

  const handleCloseTutor = useCallback(() => setTutorOpen(false), []);
  const handleCloseBible = useCallback(() => setBibleRef(null), []);

  const refreshCachedPassages = useCallback(() => {
    void loadCachedBiblePassages().then(setCachedPassages);
  }, []);

  const decks = manifest?.decks ?? [];

  return (
    <div className="relative min-h-screen bg-canvas pb-24 text-ink md:pb-12">
      {/* Subtle tactile paper grain overlay */}
      <div className="paper-grain" aria-hidden="true" />

      {/* Skip Link for Keyboard / Screen Reader Accessibility */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-full focus:bg-brand focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white focus:shadow-lg"
      >
        Skip to main content
      </a>

      {/* Fixed-height sticky editorial header with floating glassmorphic pill navigation */}
      <header className="study-glass sticky top-0 z-30 h-[72px] border-b border-hairline">
        <div className="mx-auto flex h-full max-w-6xl items-center justify-between gap-3 px-5 sm:px-8">
          {/* Brand Wax Seal & Wordmark */}
          <button
            type="button"
            onClick={() => {
              setActiveQuiz(null);
              setActiveView('today');
            }}
            className="group flex items-center gap-3 rounded-xl py-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            <span
              className="relative flex h-9 w-9 items-center justify-center rounded-full bg-brand font-serif text-lg font-medium italic text-white shadow-seal transition-transform duration-200 group-hover:scale-[1.03]"
              aria-hidden="true"
            >
              <span className="pointer-events-none absolute inset-[3px] rounded-full border border-white/25" />
              D
            </span>
            <span className="flex flex-col leading-none">
              <span className="font-serif text-[19px] font-medium tracking-tight text-ink">
                DiscipleOS
              </span>
              <span className="mt-0.5 hidden text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-muted sm:block">
                Study Sanctuary
              </span>
            </span>
          </button>

          {/* Center Floating Glassmorphic Pill Navigation (Desktop) */}
          <nav aria-label="Primary" className="hidden md:flex md:items-center">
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
                    aria-selected={selected}
                    aria-controls={`panel-${tab.id}`}
                    data-testid={`nav-${tab.id}`}
                    onClick={() => setActiveView(tab.id)}
                    className={`relative rounded-full px-4 py-1.5 text-[13px] font-semibold tracking-tight transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
                      selected
                        ? 'bg-ink text-canvas shadow-sm'
                        : 'text-ink-secondary hover:bg-subtle/70 hover:text-ink'
                    }`}
                  >
                    {selected && (
                      <span
                        className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-brand align-middle"
                        aria-hidden="true"
                      />
                    )}
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </nav>

          {/* Right Utility Cluster: Sync Capsule + Theme Toggle + AI Study Companion */}
          <div className="flex items-center gap-2">
            <SyncStatusPill
              status={syncStatus}
              onSyncNow={() => void syncControllerRef.current?.syncNow()}
              onSignIn={(email, password) =>
                syncControllerRef.current
                  ? syncControllerRef.current.signIn(email, password)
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
              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-hairline bg-card/80 text-ink-secondary shadow-pill transition-colors hover:border-edge hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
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
              aria-keyshortcuts="Control+/"
              className="inline-flex items-center gap-2 rounded-full bg-brand px-3.5 py-1.5 text-xs font-semibold text-white shadow-seal transition-colors duration-200 hover:bg-brand-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 focus-visible:ring-offset-canvas sm:px-4 sm:py-2"
            >
              <svg
                className="h-3.5 w-3.5 opacity-90"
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
              <span>AI Tutor</span>
              <span className="hidden rounded bg-white/15 px-1.5 py-0.5 font-mono text-[10px] font-medium text-white/90 lg:inline">
                ⌘/
              </span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content — generous editorial breathing room */}
      <main id="main-content" className="relative z-10 mx-auto max-w-6xl px-5 py-7 sm:px-8 sm:py-9">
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

        {!manifest && !error ? (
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
                {activeQuiz ? (
                  <FsrsQuizPanel
                    deckSuggestion={activeQuiz.suggestion}
                    questions={activeQuiz.questions}
                    eventLog={eventLog}
                    deviceId={syncStatus.deviceId}
                    onRecordEvents={handleRecordEvents}
                    onOpenBibleRef={(ref) => setBibleRef(ref)}
                    onAskTutor={handleAskTutor}
                    onClose={() => setActiveQuiz(null)}
                  />
                ) : (
                  <TodayReviewView
                    decks={decks}
                    eventLog={eventLog}
                    wasmReady={wasmReady}
                    onStartDeckReview={handleStartDeckReview}
                    onBrowseDecks={() => setActiveView('decks')}
                    onOpenTutor={() => setTutorOpen(true)}
                    onOpenCohort={() => setActiveView('cohort')}
                    onOpenBibleRef={(ref) => setBibleRef(ref)}
                  />
                )}
              </div>
            )}

            {activeView === 'decks' && (
              <div id="panel-decks" role="tabpanel" aria-labelledby="tab-decks">
                <DeckLessonBrowser
                  decks={decks}
                  lessonVideos={lessonVideos}
                  curricula={curricula}
                  transcriptIndex={transcriptIndex}
                  bookmarks={bookmarks}
                  accountEmail={syncStatus.accountEmail}
                  videoSessionReady={syncStatus.videoSessionReady}
                  jumpTarget={jumpTarget}
                  onClearJumpTarget={() => setJumpTarget(null)}
                  onToggleBookmark={handleToggleBookmark}
                  onStartQuiz={handleStartDeckReview}
                  onHostCohort={(deck) => {
                    setHostCohortDeck(deck);
                    setActiveView('cohort');
                  }}
                  onOpenBibleRef={(ref) => setBibleRef(ref)}
                  onAskTutor={(prompt) => handleAskTutor(prompt)}
                />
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
        className="fixed inset-x-4 bottom-3 z-30 md:hidden"
      >
        <div className="study-pill-dock mx-auto grid h-14 max-w-sm grid-cols-3 rounded-full p-1.5">
          {NAV_TABS.map((tab) => {
            const selected = activeView === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveView(tab.id)}
                aria-current={selected ? 'page' : undefined}
                className={`flex items-center justify-center gap-1.5 rounded-full text-xs font-semibold transition-colors ${
                  selected
                    ? 'bg-ink text-canvas shadow-sm'
                    : 'text-ink-secondary hover:text-ink'
                }`}
              >
                {selected && (
                  <span className="h-1.5 w-1.5 rounded-full bg-brand" aria-hidden="true" />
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
        activeDeckId={jumpTarget?.deckId ?? activeQuiz?.suggestion.deckId ?? null}
        activeDeckTitle={jumpTarget?.lessonTitle ?? activeQuiz?.suggestion.deckTitle ?? null}
        initialPrompt={tutorInitialPrompt}
        onClearInitialPrompt={() => setTutorInitialPrompt(null)}
        offlineDocs={offlineDocs}
        cachedPassages={cachedPassages}
        onJumpToTimestamp={handleJumpToTimestamp}
        onOpenBibleRef={(ref) => setBibleRef(ref)}
        onStartQuiz={(deck) => void handleStartQuizSuggestion(deck)}
      />

      {/* Fine-Print Bible Reading Sheet */}
      <BiblePassageDrawer
        reference={bibleRef}
        isOnline={syncStatus.isOnline}
        onClose={handleCloseBible}
        onPassageCached={refreshCachedPassages}
        onAskTutor={handleAskTutor}
      />
    </div>
  );
}
