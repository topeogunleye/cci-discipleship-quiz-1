import { useEffect, useState } from 'react';
import {
  loadDeckArtifact,
  loadManifest,
  loadTutorSearchCorpus,
  type PipelineManifest,
} from './content';
import { initStudyCore, loadEvents, type StudyEvent } from './lib/studyCore';
import {
  formatTimestamp,
  type DeckQuestion,
  type QuizDeckSuggestion,
  type TutorSearchDoc,
} from './lib/tutorClient';
import TutorDrawer from './components/TutorDrawer';
import FsrsQuizPanel from './components/FsrsQuizPanel';

interface LessonJumpTarget {
  deckId: string;
  lessonId: string;
  lessonNumber: number;
  lessonTitle: string;
  timestampStart: number;
  label: string;
}

const DEVICE_ID = 'web-tutor-client';

export default function App() {
  const [manifest, setManifest] = useState<PipelineManifest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tutorOpen, setTutorOpen] = useState(false);
  const [offlineDocs, setOfflineDocs] = useState<TutorSearchDoc[]>([]);
  const [eventLog, setEventLog] = useState<StudyEvent[]>([]);
  const [activeJump, setActiveJump] = useState<LessonJumpTarget | null>(null);
  const [activeQuiz, setActiveQuiz] = useState<{
    suggestion: QuizDeckSuggestion;
    questions: DeckQuestion[];
  } | null>(null);
  const [quizError, setQuizError] = useState<string | null>(null);

  useEffect(() => {
    void initStudyCore()
      .then(() => (typeof indexedDB !== 'undefined' ? loadEvents().catch(() => []) : []))
      .then(setEventLog)
      .catch(() => {});

    loadManifest()
      .then(setManifest)
      .catch((e: Error) => setError(e.message));

    loadTutorSearchCorpus()
      .then(setOfflineDocs)
      .catch(() => {});
  }, []);

  async function handleStartQuiz(deck: QuizDeckSuggestion) {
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
    } catch (err) {
      setQuizError(
        err instanceof Error ? err.message : `Could not load FSRS deck ${deck.deckId}.`,
      );
    }
  }

  return (
    <main className="min-h-screen bg-surface text-slate-900 p-6">
      <div className="mx-auto max-w-4xl">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-brand">DiscipleOS</h1>
            {manifest && (
              <p className="mt-1 text-sm text-slate-600">
                Loaded {manifest.counts.decks} decks · {manifest.counts.questions} questions ·{' '}
                {offlineDocs.length > 0
                  ? `${offlineDocs.length} offline chunks ready`
                  : 'initializing offline search'}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => setTutorOpen(true)}
            className="inline-flex items-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-brand-dark transition-colors"
          >
            Ask AI Study Tutor
          </button>
        </header>

        {error && <p className="mt-4 text-sm text-red-700">{error}</p>}
        {!manifest && !error && <p className="mt-4 text-sm text-slate-600">Loading content…</p>}
        {quizError && <p className="mt-4 text-sm text-red-700">{quizError}</p>}

        {/* Active lesson jump target from clickable [Lesson X · MM:SS] citation */}
        {activeJump && (
          <section
            aria-label="Active lesson timestamp"
            className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-brand/25 bg-white p-4 shadow-sm"
          >
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-brand">
                Jumped to {activeJump.label}
              </p>
              <h2 className="text-base font-bold text-slate-900">
                Lesson {activeJump.lessonNumber}: {activeJump.lessonTitle}
              </h2>
              <p className="text-xs text-slate-500">
                Deck ID: <code>{activeJump.deckId}</code> · Timestamp:{' '}
                <strong>{formatTimestamp(activeJump.timestampStart)}</strong> ({activeJump.timestampStart}s)
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                void handleStartQuiz({
                  deckId: activeJump.deckId,
                  legacyDeckId: null,
                  deckTitle: activeJump.lessonTitle,
                  lessonTitle: activeJump.lessonTitle,
                  lessonNumber: activeJump.lessonNumber,
                  timestampStart: activeJump.timestampStart,
                  focusQuestionIds: [],
                })
              }
              className="rounded-lg bg-brand px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-dark"
            >
              Quiz me on this lesson
            </button>
          </section>
        )}

        {/* Active FSRS Quiz Panel launched from Tutor "Quiz me on this" */}
        {activeQuiz && (
          <FsrsQuizPanel
            deckSuggestion={activeQuiz.suggestion}
            questions={activeQuiz.questions}
            eventLog={eventLog}
            deviceId={DEVICE_ID}
            onLogUpdated={setEventLog}
            onClose={() => setActiveQuiz(null)}
          />
        )}
      </div>

      <TutorDrawer
        open={tutorOpen}
        onClose={() => setTutorOpen(false)}
        activeDeckId={activeJump?.deckId ?? activeQuiz?.suggestion.deckId ?? null}
        activeDeckTitle={activeJump?.lessonTitle ?? activeQuiz?.suggestion.deckTitle ?? null}
        offlineDocs={offlineDocs}
        onJumpToTimestamp={(target) => {
          setActiveJump(target);
        }}
        onStartQuiz={(deck) => void handleStartQuiz(deck)}
      />
    </main>
  );
}
