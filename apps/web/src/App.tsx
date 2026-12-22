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

const NAV_TABS: Array<{ id: PrimaryView; label: string; shortLabel: string }> = [
  { id: 'today', label: "Today's Review", shortLabel: 'Today' },
  { id: 'decks', label: 'Decks & Lessons', shortLabel: 'Decks' },
  { id: 'cohort', label: 'Live Cohort', shortLabel: 'Cohort' },
];

export default function App() {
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
    <div className="min-h-screen bg-surface pb-20 text-slate-900 md:pb-8">
      {/* Skip Link for Keyboard / Screen Reader Accessibility */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-brand focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white focus:shadow-lg"
      >
        Skip to main content
      </a>

      {/* Fixed-height sticky header (prevents layout shift) */}
      <header className="sticky top-0 z-30 h-16 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-full max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-6">
            <button
              type="button"
              onClick={() => {
                setActiveQuiz(null);
                setActiveView('today');
              }}
              className="flex items-center gap-2 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            >
              <span
                className="flex h-8 w-8 items-center justify-center rounded-xl bg-brand text-sm font-black text-white"
                aria-hidden="true"
              >
                D
              </span>
              <span className="text-lg font-extrabold tracking-tight text-slate-900">
                DiscipleOS
              </span>
            </button>

            {/* Desktop Primary Navigation */}
            <nav aria-label="Primary" className="hidden md:flex md:items-center md:gap-1">
              <div
                role="tablist"
                aria-label="Study workspace views"
                className="flex gap-1"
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
                      className={`rounded-full px-4 py-1.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
                        selected
                          ? 'bg-brand text-white'
                          : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </nav>
          </div>

          <div className="flex items-center gap-2.5">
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
            <button
              type="button"
              data-testid="open-tutor-btn"
              onClick={() => setTutorOpen(true)}
              aria-keyshortcuts="Control+/"
              className="inline-flex items-center gap-1.5 rounded-full bg-brand px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-brand-dark transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 sm:px-4 sm:py-2 sm:text-sm"
            >
              <span>AI Tutor</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main id="main-content" className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        {error && (
          <div
            role="alert"
            className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900"
          >
            {error}
          </div>
        )}
        {quizError && (
          <div
            role="alert"
            className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900"
          >
            {quizError}
          </div>
        )}

        {!manifest && !error ? (
          /* Fixed-dimension skeleton prevents CLS while manifest loads */
          <div className="space-y-4" aria-busy="true" aria-label="Loading study content">
            <div className="h-56 animate-pulse rounded-3xl bg-white border border-slate-200" />
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="h-44 animate-pulse rounded-2xl bg-white border border-slate-200" />
              <div className="h-44 animate-pulse rounded-2xl bg-white border border-slate-200" />
              <div className="h-44 animate-pulse rounded-2xl bg-white border border-slate-200" />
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

      {/* Mobile Bottom Navigation (Capacitor iOS/Android & small viewports) */}
      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur md:hidden"
      >
        <div className="grid h-16 grid-cols-3">
          {NAV_TABS.map((tab) => {
            const selected = activeView === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveView(tab.id)}
                aria-current={selected ? 'page' : undefined}
                className={`flex flex-col items-center justify-center text-xs font-semibold transition-colors ${
                  selected ? 'text-brand' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span>{tab.shortLabel}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Citation-Locked AI Study Tutor Side Drawer */}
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

      {/* Bible Passage Slide-Over Drawer */}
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
