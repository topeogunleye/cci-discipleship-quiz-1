import { useEffect, useMemo, useRef, useState } from 'react';
import {
  loadDeckArtifact,
  loadLessonTranscriptMap,
  loadTranscriptArtifact,
  type CurriculumPayload,
  type DeckSummary,
  type LessonVideoEntry,
  type TranscriptCue,
  type TranscriptIndexEntry,
} from '../content';
import { extractBibleReferences } from '../lib/bibleClient';
import { apiCredentials, apiUrl, withPlaybackTicket } from '../lib/apiBase';
import { isNativePlatform } from '../lib/nativeBridge';
import { formatTimestamp, type DeckQuestion, type QuizLaunchOrigin } from '../lib/tutorClient';
import {
  clearLessonWatchPosition,
  filterQuestionIdsForLesson,
  getLessonWatchPosition,
  saveLessonWatchPosition,
} from '../lib/watchHistory';
import DeckLibrary from './DeckLibrary';
import { curriculumName, type LibraryState, type StudioLocation } from '../lib/deckNavigation';

export interface DeckLessonBrowserProps {
  decks: DeckSummary[];
  lessonVideos: LessonVideoEntry[];
  curricula: Record<string, CurriculumPayload['curriculum']>;
  transcriptIndex: TranscriptIndexEntry[];
  bookmarks: Record<string, boolean>;
  advancedModes?: boolean;
  onToggleAdvancedModes?: (enabled: boolean) => void;
  accountEmail?: string | null;
  videoSessionReady?: boolean;
  library: LibraryState;
  studio?: StudioLocation;
  onLibraryChange: (library: LibraryState) => void;
  onOpenStudio: (location: StudioLocation) => void;
  onUpdateStudio: (location: StudioLocation) => void;
  onBack: () => void;
  onToggleBookmark: (deckId: string, nextValue: boolean) => void;
  onStartQuiz: (deck: DeckSummary) => void;
  onStartFocusedReview?: (
    deck: DeckSummary,
    focusQuestionIds: string[],
    lessonTitle?: string,
    origin?: QuizLaunchOrigin,
  ) => void;
  onStartFlashcards?: (deck: DeckSummary) => void;
  onStartTimedExam?: (deck: DeckSummary) => void;
  onStartWeakDrill?: (deck: DeckSummary) => void;
  onHostCohort: (deck: DeckSummary) => void;
  onOpenBibleRef: (reference: string) => void;
  onOpenAccount?: () => void;
  onAskTutor: (prompt: string, deckId?: string) => void;
  onWatchHistoryChange?: () => void;
  pausedQuizDeckId?: string | null;
  onResumePausedQuiz?: () => void;
  onPreparePlaybackTicket?: (videoId: string, force?: boolean) => Promise<string | null>;
}

function normalizeKey(s: string): string {
  return s
    .replace(/^Lesson\s+\d+\s*:\s*/i, '')
    .split(/[-– ]Celebration[- ]Church|[—–]\s*\[|\bapprox\.?\s+\d+:/i)[0]
    .replace(/\.mp4$/i, '')
    .replace(/[^a-z0-9]+/gi, ' ')
    .trim()
    .toLowerCase();
}

export default function DeckLessonBrowser(props: DeckLessonBrowserProps) {
  const { studio, decks, library, onLibraryChange, onOpenStudio, onBack } = props;
  const selected = studio && decks.find(d => d.id === studio.deckId || d.legacyDeckId === studio.deckId);

  return (
    <div className="min-w-0 space-y-2 [overflow-wrap:anywhere] sm:space-y-5" data-testid="deck-lesson-browser">
      {studio ? (
        <>
          <div className="flex items-center justify-between gap-2 sm:block">
            <button type="button" onClick={onBack}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-edge bg-card px-3 text-xs font-semibold text-crimson-text hover:bg-subtle sm:gap-2 sm:px-4 sm:text-sm">
              <span aria-hidden="true">←</span> Back to library
            </button>
          </div>
          {selected ? (
            <LessonStudio {...props} selectedDeck={selected} studio={studio}
              key={JSON.stringify([selected.id, studio.citation?.lessonId ?? studio.lessonId, studio.timestampStart])} />
          ) : (
            <p role="alert" className="text-ink">This lesson is unavailable. Choose another deck from the library.</p>
          )}
        </>
      ) : (
        <DeckLibrary {...props} library={library} onChange={onLibraryChange}
          onOpen={deck => onOpenStudio({
            deckId: deck.id,
            lessonId: library.lastDeck === deck.id ? library.lastLesson : undefined,
          })} />
      )}
    </div>
  );
}

function LessonStudio({
  decks, selectedDeck, studio, lessonVideos, curricula, transcriptIndex, bookmarks,
  advancedModes = false, accountEmail, videoSessionReady, onUpdateStudio, onToggleBookmark,
  onStartQuiz, onStartFocusedReview, onStartFlashcards, onStartTimedExam, onStartWeakDrill,
  onHostCohort, onOpenBibleRef, onOpenAccount, onAskTutor, onWatchHistoryChange,
  pausedQuizDeckId, onResumePausedQuiz, onPreparePlaybackTicket,
}: DeckLessonBrowserProps & { selectedDeck: DeckSummary; studio: StudioLocation }) {
  const jumpTarget = studio.citation;
  const [showCitation, setShowCitation] = useState(true);
  const startMs = Math.max(0, Math.floor((studio.timestampStart ?? 0) * 1000));

  // Local clock for the native player and the offline transcript.
  const [currentTimeMs, setCurrentTimeMs] = useState(startMs);
  const [resumedFromSec, setResumedFromSec] = useState<number | null>(null);
  const [deckQuestions, setDeckQuestions] = useState<DeckQuestion[]>([]);
  const [isPlaying, setIsPlaying] = useState(false);
  const [mediaDurationMs, setMediaDurationMs] = useState<number | null>(null);
  const [mediaStatus, setMediaStatus] = useState<'idle' | 'ready' | 'auth' | 'offline'>('idle');
  const [captionMap, setCaptionMap] = useState<Record<string, string>>({});
  const lastSavedSecRef = useRef<number>(-1);
  const latestProgressRef = useRef<{
    lessonId: string;
    lessonTitle: string;
    positionSec: number;
    durationSec: number | null;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    void loadLessonTranscriptMap().then((map) => {
      if (!cancelled) setCaptionMap(map);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  const [cues, setCues] = useState<TranscriptCue[]>([]);
  const [transcriptLoading, setTranscriptLoading] = useState(false);
  const [transcriptQuery, setTranscriptQuery] = useState('');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const activeCueRef = useRef<HTMLDivElement | null>(null);
  const transcriptRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (jumpTarget && stageRef.current) {
      const scrollToStage = () => {
        stageRef.current?.scrollIntoView({ behavior: 'instant', block: 'start' });
      };
      scrollToStage();
      const raf = window.requestAnimationFrame(scrollToStage);
      return () => window.cancelAnimationFrame(raf);
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [selectedDeck.id, jumpTarget]);

  // Build lesson list for the selected deck (LMS videos or YouTube curriculum episodes)
  const deckLessons = useMemo(() => {
    const scopedTranscripts = transcriptIndex.filter(t => t.legacyDeckId === selectedDeck.legacyDeckId);

    // Prefer caption-sized cues over long paragraphs for the same recording.
    const lmsVideos = lessonVideos
      .filter((v) => !selectedDeck.curriculum && v.deckId === selectedDeck.legacyDeckId)
      .map((v, idx) => {
        const transcript =
          scopedTranscripts.find(t => t.videoId === v.id && t.format === 'srt') ??
          scopedTranscripts.find(t => t.videoId === v.id);
        return {
          key: v.id,
          index: idx + 1,
          title: v.title,
          kind: 'lms' as const,
          videoId: v.id,
          objectKey: v.objectKey || null,
          youtubeId: null as string | null,
          transcriptId: transcript?.id ?? null,
        };
      });

    if (lmsVideos.length > 0) return lmsVideos;

    // Each external curriculum owns its episode list. Nationals shares an edition video.
    if (selectedDeck.curriculum) {
      const cur = curricula[selectedDeck.curriculum];
      if (cur?.id !== selectedDeck.curriculum) return [];
      const deckPos = cur.decks.indexOf(selectedDeck.id);
      if (deckPos < 0) return [];
      const episode = cur.episodes[deckPos] ?? cur.edition;
      if (!episode?.videoId) return [];
      const partEntries =
        'meta' in episode && episode.meta?.parts ? Object.entries(episode.meta.parts) : [];
      if (partEntries.length > 1) {
        return partEntries.map(([partLabel, partVideoId], idx) => ({
          key: partVideoId,
          index: idx + 1,
          title: `${episode.title} (${partLabel})`,
          kind: 'youtube' as const,
          videoId: partVideoId,
          objectKey: null,
          youtubeId: partVideoId,
          transcriptId: null,
        }));
      }
      return [{
        key: episode.videoId,
        index: deckPos + 1,
        title: episode.title,
        kind: 'youtube' as const,
        videoId: episode.videoId,
        objectKey: null,
        youtubeId: episode.videoId,
        transcriptId: null,
      }];
    }

    // Offline catalog fallback. Keep the original video identity for lesson links.
    const matchingTranscripts = scopedTranscripts
      .filter((t, i) => !t.videoId || scopedTranscripts.findIndex(s => s.videoId === t.videoId) === i)
      .map((t, idx) => ({
        key: t.videoId ?? t.id,
        index: idx + 1,
        title: t.title.split(/ – Celebration Church|[- ]Celebration[- ]Church/i)[0].replace(/-/g, ' '),
        kind: 'lms' as const,
        videoId: t.videoId ?? t.id,
        objectKey: null as string | null,
        youtubeId: null as string | null,
        transcriptId: t.id,
      }));
    return matchingTranscripts;
  }, [selectedDeck, lessonVideos, curricula, transcriptIndex]);

  const activeLesson = useMemo(() => {
    if (!studio.lessonId) return deckLessons[0];
    const exact = deckLessons.find(lesson => lesson.key === studio.lessonId);
    if (exact) return exact;
    // Quiz citations use the deck ID as the lesson ID. Only match titles within this deck.
    const deckReference = studio.lessonId === selectedDeck.id || studio.lessonId === selectedDeck.legacyDeckId;
    if (selectedDeck.curriculum && deckReference) return deckLessons[0];
    if (!jumpTarget) return undefined;
    const title = normalizeKey(jumpTarget.lessonTitle);
    return deckLessons.find(lesson => normalizeKey(lesson.title) === title);
  }, [deckLessons, studio.lessonId, jumpTarget, selectedDeck]);

  // Persist the resolved recording so a shared URL works without the tutor response.
  useEffect(() => {
    const lessonId = studio.lessonId && activeLesson ? activeLesson.key : studio.lessonId;
    if (studio.deckId !== selectedDeck.id || lessonId !== studio.lessonId) {
      onUpdateStudio({ ...studio, deckId: selectedDeck.id, lessonId });
    }
  }, [studio, selectedDeck.id, activeLesson, onUpdateStudio]);

  // Load deck artifact questions only for multi-lesson decks (video-scoped quizzing).
  useEffect(() => {
    if (deckLessons.length <= 1) {
      setDeckQuestions([]);
      return;
    }
    let cancelled = false;
    setDeckQuestions([]);
    void loadDeckArtifact(selectedDeck.id)
      .then((payload) => {
        if (!cancelled) setDeckQuestions(payload.deck.questions ?? []);
      })
      .catch(() => {
        if (!cancelled) setDeckQuestions([]);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedDeck.id, deckLessons.length]);

  // Load synchronized transcript cues when activeLesson changes
  useEffect(() => {
    setCues([]);
    if (!activeLesson?.transcriptId) {
      setTranscriptLoading(false);
      return;
    }
    let cancelled = false;
    setTranscriptLoading(true);
    void loadTranscriptArtifact(activeLesson.transcriptId)
      .then((payload) => {
        if (cancelled) return;
        setCues(payload.transcript.cues ?? []);
      })
      .catch(() => {
        if (cancelled) return;
        setCues([]);
      })
      .finally(() => {
        if (!cancelled) setTranscriptLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeLesson?.transcriptId, activeLesson?.title]);

  const [nativeTicket, setNativeTicket] = useState<string | null>(null);
  const [ticketReloadCount, setTicketReloadCount] = useState(0);

  useEffect(() => {
    setNativeTicket(null);
    if (
      !isNativePlatform() ||
      activeLesson?.kind !== 'lms' ||
      !activeLesson.videoId ||
      !videoSessionReady ||
      !onPreparePlaybackTicket
    ) {
      return;
    }
    let cancelled = false;
    void onPreparePlaybackTicket(activeLesson.videoId, ticketReloadCount > 0).then((ticket) => {
      if (!cancelled) setNativeTicket(ticket);
    });
    return () => {
      cancelled = true;
    };
  }, [activeLesson?.kind, activeLesson?.videoId, videoSessionReady, onPreparePlaybackTicket, ticketReloadCount]);

  const videoSrc = useMemo(() => {
    if (activeLesson?.kind !== 'lms' || !activeLesson.objectKey) return null;
    const base = apiUrl(`/api/videos?key=${encodeURIComponent(activeLesson.objectKey)}`);
    return isNativePlatform() ? withPlaybackTicket(base, nativeTicket) : base;
  }, [activeLesson?.kind, activeLesson?.objectKey, nativeTicket]);

  const captionsSrc = useMemo(() => {
    if (activeLesson?.kind !== 'lms' || !activeLesson.videoId) return null;
    const base = captionMap[activeLesson.videoId] ?? null;
    if (!base) return null;
    return isNativePlatform() ? withPlaybackTicket(base, nativeTicket) : base;
  }, [activeLesson?.kind, activeLesson?.videoId, captionMap, nativeTicket]);

  const useRealVideo = Boolean(videoSrc && mediaStatus !== 'auth' && mediaStatus !== 'offline');

  // Reset media state when lesson or auth cookie changes
  useEffect(() => {
    setMediaDurationMs(null);
    if (!videoSrc) {
      setMediaStatus('offline');
      return;
    }
    setMediaStatus('idle');
  }, [videoSrc, videoSessionReady, accountEmail]);

  const totalDurationMs = useMemo(() => {
    if (mediaDurationMs && mediaDurationMs > 0) return mediaDurationMs;
    if (cues.length === 0) return 600_000;
    return Math.max(60_000, cues[cues.length - 1].endMs);
  }, [cues, mediaDurationMs]);

  const scopedLessonQuestionIds = useMemo(() => {
    if (!activeLesson || deckLessons.length <= 1 || deckQuestions.length === 0) return [];
    return filterQuestionIdsForLesson(deckQuestions, activeLesson.key, {
      deckId: selectedDeck.id,
      decks,
      lessonVideos,
      curricula,
      transcriptIndex,
    });
  }, [activeLesson, deckLessons.length, deckQuestions, selectedDeck.id, decks, lessonVideos, curricula, transcriptIndex]);

  function startLessonOrDeckQuiz() {
    if (scopedLessonQuestionIds.length > 0 && onStartFocusedReview && activeLesson) {
      onStartFocusedReview(selectedDeck, scopedLessonQuestionIds, activeLesson.title, 'lesson');
      return;
    }
    onStartQuiz(selectedDeck);
  }

  // Restore saved watch position when reopening a lesson without an explicit timestamp jump.
  useEffect(() => {
    if (!activeLesson || jumpTarget || (studio.timestampStart ?? 0) > 0) {
      setResumedFromSec(null);
      return;
    }
    const saved = getLessonWatchPosition(selectedDeck.id, activeLesson.key);
    if (saved && saved.positionSec >= 5) {
      setCurrentTimeMs(saved.positionSec * 1000);
      setResumedFromSec(saved.positionSec);
      lastSavedSecRef.current = saved.positionSec;
    } else {
      setResumedFromSec(null);
    }
  }, [selectedDeck.id, activeLesson?.key, jumpTarget, studio.timestampStart]);

  // Track latest lesson watch position for throttled & unmount persistence.
  useEffect(() => {
    if (!activeLesson) {
      latestProgressRef.current = null;
      return;
    }
    latestProgressRef.current = {
      lessonId: activeLesson.key,
      lessonTitle: activeLesson.title,
      positionSec: Math.floor(currentTimeMs / 1000),
      durationSec: mediaDurationMs && mediaDurationMs > 0
        ? Math.floor(mediaDurationMs / 1000)
        : cues.length > 0
          ? Math.floor(totalDurationMs / 1000)
          : null,
    };
  }, [activeLesson?.key, activeLesson?.title, currentTimeMs, mediaDurationMs, cues.length, totalDurationMs]);

  function persistWatchPositionNow(force = false) {
    const snap = latestProgressRef.current;
    if (!snap) return;
    if (!force && Math.abs(snap.positionSec - lastSavedSecRef.current) < 5) return;
    if (!force && snap.positionSec < 5) return;
    saveLessonWatchPosition({
      deckId: selectedDeck.id,
      legacyDeckId: selectedDeck.legacyDeckId,
      deckTitle: selectedDeck.title,
      lessonId: snap.lessonId,
      lessonTitle: snap.lessonTitle,
      positionSec: snap.positionSec,
      durationSec: snap.durationSec,
    });
    lastSavedSecRef.current = snap.positionSec;
    onWatchHistoryChange?.();
  }

  useEffect(() => {
    const snap = latestProgressRef.current;
    if (!snap || snap.positionSec < 5) return;
    if (Math.abs(snap.positionSec - lastSavedSecRef.current) >= 5) {
      saveLessonWatchPosition({
        deckId: selectedDeck.id,
        legacyDeckId: selectedDeck.legacyDeckId,
        deckTitle: selectedDeck.title,
        lessonId: snap.lessonId,
        lessonTitle: snap.lessonTitle,
        positionSec: snap.positionSec,
        durationSec: snap.durationSec,
      });
      lastSavedSecRef.current = snap.positionSec;
      onWatchHistoryChange?.();
    }
  }, [currentTimeMs, selectedDeck.id, selectedDeck.legacyDeckId, selectedDeck.title, onWatchHistoryChange]);

  useEffect(() => {
    return () => {
      const snap = latestProgressRef.current;
      if (snap && snap.positionSec >= 5) {
        saveLessonWatchPosition({
          deckId: selectedDeck.id,
          legacyDeckId: selectedDeck.legacyDeckId,
          deckTitle: selectedDeck.title,
          lessonId: snap.lessonId,
          lessonTitle: snap.lessonTitle,
          positionSec: snap.positionSec,
          durationSec: snap.durationSec,
        });
        onWatchHistoryChange?.();
      }
    };
  }, [selectedDeck.id, selectedDeck.legacyDeckId, selectedDeck.title, onWatchHistoryChange]);

  // Advance the reading position offline when the recording cannot play.
  useEffect(() => {
    if (!isPlaying || useRealVideo) return;
    const id = window.setInterval(() => {
      setCurrentTimeMs((prev) => {
        if (prev + 500 >= totalDurationMs) {
          setIsPlaying(false);
          return totalDurationMs;
        }
        return prev + 500;
      });
    }, 500);
    return () => window.clearInterval(id);
  }, [isPlaying, totalDurationMs, useRealVideo]);

  function handleTogglePlay() {
    const el = videoRef.current;
    if (useRealVideo && el) {
      if (el.paused) {
        el.muted = false;
        void el.play().catch(() => setIsPlaying(false));
      } else {
        el.pause();
      }
      return;
    }
    setIsPlaying((p) => !p);
  }

  async function handleVideoError() {
    if (!videoSrc) {
      setMediaStatus('offline');
      return;
    }
    try {
      const probe = await fetch(videoSrc, { method: 'HEAD', credentials: apiCredentials() });
      if (probe.status === 401 || probe.status === 403) {
        setMediaStatus('auth');
        setIsPlaying(false);
        return;
      }
    } catch {
      // Network unreachable
    }
    setMediaStatus('offline');
    setIsPlaying(false);
  }

  const activeCueIndex = useMemo(() => {
    if (cues.length === 0) return -1;
    const exact = cues.findIndex(
      (c) => currentTimeMs >= c.startMs && currentTimeMs < Math.max(c.endMs, c.startMs + 1000),
    );
    if (exact >= 0) return exact;
    let best = 0;
    for (let i = 0; i < cues.length; i++) {
      if (cues[i].startMs <= currentTimeMs) best = i;
      else break;
    }
    return best;
  }, [cues, currentTimeMs]);

  useEffect(() => {
    if (activeCueIndex >= 0 && activeCueRef.current) {
      const reducedMotion =
        typeof window !== 'undefined' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const list = transcriptRef.current;
      if (!list) return;
      const cue = activeCueRef.current.getBoundingClientRect();
      const bounds = list.getBoundingClientRect();
      if (cue.top < bounds.top || cue.bottom > bounds.bottom) {
        list.scrollBy({ top: cue.top - bounds.top, behavior: reducedMotion ? 'auto' : 'smooth' });
      }
    }
  }, [activeCueIndex]);

  function seekToMs(ms: number) {
    const clamped = Math.max(0, Math.min(ms, totalDurationMs));
    setCurrentTimeMs(clamped);
    if (videoRef.current && Number.isFinite(videoRef.current.duration)) {
      videoRef.current.currentTime = clamped / 1000;
    }
    if (activeLesson) {
      const sec = Math.floor(clamped / 1000);
      if (sec < 5) {
        clearLessonWatchPosition(selectedDeck.id, activeLesson.key);
        setResumedFromSec(null);
        lastSavedSecRef.current = 0;
        onWatchHistoryChange?.();
      } else {
        saveLessonWatchPosition({
          deckId: selectedDeck.id,
          legacyDeckId: selectedDeck.legacyDeckId,
          deckTitle: selectedDeck.title,
          lessonId: activeLesson.key,
          lessonTitle: activeLesson.title,
          positionSec: sec,
          durationSec: Math.floor(totalDurationMs / 1000),
        });
        lastSavedSecRef.current = sec;
        onWatchHistoryChange?.();
      }
    }
  }

  const visibleCues = useMemo(() => {
    const q = transcriptQuery.trim().toLowerCase();
    return cues.filter(cue => !q || cue.text.toLowerCase().includes(q));
  }, [cues, transcriptQuery]);

  const selectedDeckBookmarked = Boolean(bookmarks[selectedDeck.id]);
  const embedded = activeLesson?.kind === 'youtube' && activeLesson.youtubeId;

  return (
    <>
      {/* Cinema + Editorial Split Stage */}
      <section
          aria-label="Lesson video and synchronized transcript"
          className="index-card-surface min-w-0 rounded-2xl p-2 sm:rounded-3xl sm:p-7"
        >
          {/* Studio Top Editorial Header */}
          <div className="flex flex-col gap-1.5 border-b border-hairline pb-1.5 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between sm:gap-4 sm:pb-5">
            <div className="flex items-start justify-between gap-2 sm:min-w-0 sm:flex-auto sm:basis-60">
              <div className="min-w-0">
                <div className="hidden flex-wrap items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-ink-muted sm:flex">
                  <span className="text-crimson-text">Lesson Studio</span>
                  <span aria-hidden="true">·</span>
                  <span>{curriculumName(selectedDeck.curriculum)}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">{selectedDeck.questions} cards</span>
                </div>
                <h2 className="font-serif text-base font-medium leading-snug text-ink sm:mt-1.5 sm:text-3xl sm:leading-tight">
                  {selectedDeck.title}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onToggleBookmark(selectedDeck.id, !selectedDeckBookmarked)}
                aria-pressed={selectedDeckBookmarked}
                aria-label={
                  selectedDeckBookmarked
                    ? `Remove bookmark for ${selectedDeck.title}`
                    : `Bookmark ${selectedDeck.title}`
                }
                className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border text-base transition-colors sm:hidden ${
                  selectedDeckBookmarked
                    ? 'border-brass/40 bg-brass-soft text-brass-text'
                    : 'border-edge bg-inset text-ink-secondary hover:text-ink'
                }`}
              >
                {selectedDeckBookmarked ? '★' : '☆'}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={() => onToggleBookmark(selectedDeck.id, !selectedDeckBookmarked)}
                aria-pressed={selectedDeckBookmarked}
                aria-label={
                  selectedDeckBookmarked
                    ? `Remove bookmark for ${selectedDeck.title}`
                    : `Bookmark ${selectedDeck.title}`
                }
                className={`hidden min-h-11 rounded-full border px-3.5 py-2 text-xs font-semibold transition-colors sm:inline-flex sm:items-center ${
                  selectedDeckBookmarked
                    ? 'border-brass/40 bg-brass-soft text-brass-text'
                    : 'border-edge bg-inset text-ink-secondary hover:text-ink'
                }`}
              >
                {selectedDeckBookmarked ? '★ Saved' : '☆ Save'}
              </button>
              <button
                type="button"
                onClick={() => onStartQuiz(selectedDeck)}
                className="min-h-11 rounded-full bg-brand px-2.5 py-1 text-[11px] font-semibold text-white shadow-seal transition-colors hover:bg-brand-dark sm:px-4 sm:py-2 sm:text-xs"
              >
                Start quiz ({selectedDeck.questions})
              </button>
              {scopedLessonQuestionIds.length > 0 && onStartFocusedReview && (
                <button
                  type="button"
                  data-testid="studio-lesson-quiz-btn"
                  onClick={startLessonOrDeckQuiz}
                  className="min-h-11 rounded-full border border-brand/35 bg-crimson-soft px-2.5 py-1 text-[11px] font-semibold text-crimson-text transition-colors hover:bg-brand hover:text-white sm:px-4 sm:py-2 sm:text-xs"
                >
                  <span className="sm:hidden">Quiz lesson ({scopedLessonQuestionIds.length})</span>
                  <span className="hidden sm:inline">Quiz this lesson ({scopedLessonQuestionIds.length})</span>
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  onAskTutor(
                    `Summarize the key teachings in ${selectedDeck.title}`,
                    selectedDeck.id,
                  )
                }
                className="min-h-11 rounded-full border border-edge bg-inset px-2.5 py-1 text-[11px] font-semibold text-ink-secondary transition-colors hover:border-ink/30 hover:text-ink sm:px-4 sm:py-2 sm:text-xs"
              >
                <span className="sm:hidden">Tutor</span>
                <span className="hidden sm:inline">Ask Tutor</span>
              </button>
              {advancedModes && onStartFlashcards && (
                <button
                  type="button"
                  onClick={() => onStartFlashcards(selectedDeck)}
                  className="min-h-11 rounded-full border border-brass/35 bg-brass-soft px-3.5 py-1.5 text-xs font-semibold text-brass-text transition-colors hover:border-brass"
                >
                  Flashcards
                </button>
              )}
              {advancedModes && onStartTimedExam && (
                <button
                  type="button"
                  onClick={() => onStartTimedExam(selectedDeck)}
                  className="min-h-11 rounded-full border border-edge bg-inset px-3.5 py-1.5 text-xs font-semibold text-ink-secondary transition-colors hover:text-ink"
                >
                  Timed Exam
                </button>
              )}
              {advancedModes && onStartWeakDrill && (
                <button
                  type="button"
                  onClick={() => onStartWeakDrill(selectedDeck)}
                  className="min-h-11 rounded-full border border-brand/25 bg-crimson-soft px-3.5 py-1.5 text-xs font-semibold text-crimson-text transition-colors hover:bg-brand hover:text-white"
                >
                  Weak Spots
                </button>
              )}
            </div>
          </div>

          {/* Lesson Picker — compact dropdown on mobile (< sm) to bring transcript into view, pill strip on sm+ */}
          {deckLessons.length > 1 && (
            <div className="mt-2 sm:mt-4">
              <label className="block sm:hidden">
                <span className="sr-only">Choose lesson</span>
                <select
                  data-testid="mobile-lesson-select"
                  aria-label="Choose lesson"
                  value={activeLesson?.key ?? deckLessons[0].key}
                  onChange={(e) => {
                    onUpdateStudio({ deckId: selectedDeck.id, lessonId: e.target.value });
                  }}
                  className="min-h-11 w-full min-w-0 rounded-xl border border-edge bg-inset px-2.5 text-xs font-semibold text-ink focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
                >
                  {deckLessons.map((lesson) => (
                    <option key={lesson.key} value={lesson.key}>
                      Lesson {lesson.index} of {deckLessons.length} · {lesson.title}
                    </option>
                  ))}
                </select>
              </label>

              <div
                className="hidden flex-wrap gap-1.5 sm:flex"
                role="group"
                aria-label="Lessons in deck"
              >
                {deckLessons.map((lesson) => {
                  const active = activeLesson?.key === lesson.key;
                  return (
                    <button
                      key={lesson.key}
                      type="button"
                      onClick={() => {
                        onUpdateStudio({ deckId: selectedDeck.id, lessonId: lesson.key });
                      }}
                      aria-pressed={active}
                      className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${
                        active
                          ? 'bg-ink text-canvas shadow-sm'
                          : 'border border-hairline bg-inset text-ink-secondary hover:border-edge hover:text-ink'
                      }`}
                    >
                      <span className="mr-1 font-mono text-[11px] opacity-75">
                        {String(lesson.index).padStart(2, '0')}
                      </span>
                      {lesson.title}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Slim Continue Watching resume chip (shown only when reopening a saved position) */}
          {resumedFromSec !== null && !jumpTarget && (
            <div
              data-testid="lesson-resume-chip"
              className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-olive/30 bg-olive-soft/75 px-3 py-1.5 text-xs text-olive-text sm:mt-3"
            >
              <span>
                Resumed from <strong className="font-mono font-semibold">{formatTimestamp(resumedFromSec)}</strong>
              </span>
              <button
                type="button"
                data-testid="lesson-start-over-btn"
                onClick={() => seekToMs(0)}
                className="min-h-11 px-1 font-semibold underline-offset-2 hover:underline"
              >
                Start over
              </button>
            </div>
          )}

          {/* Direct Citation Jump Target + Video & Transcript Stage */}
          <div ref={stageRef} className="scroll-mt-20">
            {jumpTarget && showCitation && activeLesson && (
              <section
                aria-label="Active lesson timestamp jump"
                data-testid="lesson-jump-banner"
                className="animate-card-reveal relative mt-3 overflow-hidden rounded-2xl border border-brand/30 bg-crimson-soft/35 px-3.5 py-2.5 sm:mt-4 sm:px-4 sm:py-3"
              >
                <span className="absolute inset-y-0 left-0 w-1 bg-brand" aria-hidden="true" />
                <div className="flex flex-wrap items-center justify-between gap-2.5 pl-2 sm:gap-3">
                  <div className="min-w-0">
                    <p className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.16em] text-crimson-text">
                      Jumped to {jumpTarget.label}
                    </p>
                    <p className="mt-0.5 text-sm font-medium text-ink">
                      Lesson {jumpTarget.lessonNumber}: {jumpTarget.lessonTitle}{' '}
                      <span className="font-mono text-xs text-ink-secondary">
                        · {formatTimestamp(jumpTarget.timestampStart)}
                      </span>
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {!embedded && (
                      <button
                        type="button"
                        onClick={() => {
                          seekToMs(startMs);
                          if (useRealVideo) {
                            if (!isPlaying) handleTogglePlay();
                          } else {
                            transcriptRef.current?.scrollIntoView({
                              behavior: 'smooth',
                              block: 'nearest',
                            });
                          }
                        }}
                        className="inline-flex min-h-11 items-center rounded-full bg-brand px-3.5 py-1.5 text-xs font-semibold text-white shadow-seal transition-colors hover:bg-brand-dark"
                      >
                        {useRealVideo
                          ? `Play at ${formatTimestamp(jumpTarget.timestampStart)}`
                          : `Read at ${formatTimestamp(jumpTarget.timestampStart)}`}
                      </button>
                    )}
                    {pausedQuizDeckId === selectedDeck.id && onResumePausedQuiz ? (
                      <button
                        type="button"
                        onClick={onResumePausedQuiz}
                        className="inline-flex min-h-11 items-center rounded-full border border-brand/35 bg-card px-3.5 py-1.5 text-xs font-semibold text-crimson-text transition-colors hover:bg-brand hover:text-white"
                      >
                        Resume quiz
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={startLessonOrDeckQuiz}
                        className="inline-flex min-h-11 items-center rounded-full border border-brand/35 bg-card px-3.5 py-1.5 text-xs font-semibold text-crimson-text transition-colors hover:bg-brand hover:text-white"
                      >
                        {scopedLessonQuestionIds.length > 0
                          ? `Quiz me on this lesson (${scopedLessonQuestionIds.length})`
                          : 'Quiz me on this lesson'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowCitation(false)}
                      className="inline-flex min-h-11 items-center rounded-full border border-edge bg-card px-3 py-1.5 text-xs font-semibold text-ink-secondary transition-colors hover:text-ink"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              </section>
            )}
          </div>

          {/* Side-by-Side Split: 16:9 Cinema Stage (7 cols) + Transcript Column (5 cols) */}
          <div className="mt-2 grid min-w-0 grid-cols-1 items-start gap-2 sm:mt-5 sm:gap-5 lg:grid-cols-12">
            {/* Cinema Theater Stage */}
            <div className="min-w-0 lg:col-span-7">
              <div className="relative">
                {/* Ambient warm cinema backdrop glow */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -inset-3 rounded-3xl opacity-45 blur-2xl dark:opacity-55"
                  style={{
                    background:
                      'radial-gradient(60% 60% at 30% 25%, rgba(181, 23, 58, 0.24), transparent 70%), radial-gradient(50% 50% at 80% 80%, rgba(184, 147, 74, 0.22), transparent 70%)',
                  }}
                />

                {/* Let fallback messages grow to fit the available width. */}
                <div className="relative overflow-hidden rounded-2xl border border-black/20 bg-[#120F0D] shadow-paper-lg dark:border-white/10">
                  <div className={`relative w-full ${embedded || useRealVideo ? 'aspect-video' : ''}`}>
                    {embedded ? (
                      <iframe
                        title={activeLesson.title}
                        src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(
                          embedded,
                        )}?start=${Math.floor(startMs / 1000)}`}
                        className="block h-full w-full min-w-0 border-0"
                        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                        allowFullScreen
                      />
                    ) : useRealVideo && videoSrc ? (
                      <video
                        key={`${videoSrc}:${videoSessionReady ? '1' : '0'}`}
                        ref={videoRef}
                        src={videoSrc}
                        controls
                        playsInline
                        preload="metadata"
                        aria-label={activeLesson?.title || selectedDeck.title}
                        className="block h-full w-full min-w-0 bg-black object-contain"
                        onLoadedMetadata={(e) => {
                          const dur = e.currentTarget.duration;
                          if (Number.isFinite(dur) && dur > 0) {
                            setMediaDurationMs(Math.floor(dur * 1000));
                          }
                          if (currentTimeMs > 0) {
                            e.currentTarget.currentTime = currentTimeMs / 1000;
                          }
                          setMediaStatus('ready');
                        }}
                        onTimeUpdate={(e) =>
                          setCurrentTimeMs(Math.floor(e.currentTarget.currentTime * 1000))
                        }
                        onPlay={() => setIsPlaying(true)}
                        onPause={() => {
                          setIsPlaying(false);
                          persistWatchPositionNow(true);
                        }}
                        onEnded={() => {
                          setIsPlaying(false);
                          if (activeLesson) {
                            clearLessonWatchPosition(selectedDeck.id, activeLesson.key);
                            setResumedFromSec(null);
                            onWatchHistoryChange?.();
                          }
                        }}
                        crossOrigin="use-credentials"
                        onError={() => {
                          void handleVideoError();
                        }}
                      >
                        {captionsSrc && (
                          <track
                            kind="captions"
                            src={captionsSrc}
                            srcLang="en"
                            label="English"
                            default
                          />
                        )}
                      </video>
                    ) : (
                      <div
                        data-testid="lesson-video-fallback-bar"
                        className="flex w-full flex-row items-center justify-between gap-2 px-2.5 py-1.5 text-left text-[#F3EDE4] sm:gap-3 sm:p-5"
                        style={{
                          background:
                            'linear-gradient(135deg, rgba(181, 23, 58, 0.22) 0%, rgba(28, 22, 19, 0.96) 55%, #120F0D 100%)',
                        }}
                      >
                        <div className="min-w-0 flex-1 space-y-0.5 sm:space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            {!(mediaStatus === 'auth' && onOpenAccount) && (
                              <span className="rounded-full border border-white/15 bg-white/10 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#E6C67D]">
                                {mediaStatus === 'auth'
                                  ? 'Members only'
                                  : cues.length
                                    ? 'Transcript available'
                                    : 'Video unavailable'}
                              </span>
                            )}
                            {cues.length > 0 ? (
                              <span
                                data-testid={useRealVideo ? undefined : 'lesson-video-time'}
                                className="font-mono text-[11px] font-semibold text-white/85 sm:text-xs"
                              >
                                {formatTimestamp(Math.floor(currentTimeMs / 1000))} /{' '}
                                {formatTimestamp(Math.floor(totalDurationMs / 1000))}
                              </span>
                            ) : (
                              mediaStatus === 'auth' && onOpenAccount && (
                                <span className="text-[11px] font-medium text-white/80 sm:hidden">
                                  Lesson video
                                </span>
                              )
                            )}
                          </div>
                          <h3 className="hidden font-serif text-lg font-medium leading-snug text-[#F3EDE4] sm:block">
                            {activeLesson?.title || selectedDeck.title}
                          </h3>
                          <p className="hidden text-xs leading-snug text-[#CBC1B6] sm:block">
                            {mediaStatus === 'auth'
                              ? cues.length
                                ? 'Sign in with your CCI account for video, or read the synced transcript below.'
                                : 'Sign in with your CCI account to watch this lesson video.'
                              : cues.length
                                ? 'Read along with the synced transcript below.'
                                : 'You can still practice all questions in this deck.'}
                          </p>
                        </div>

                        {mediaStatus === 'auth' && onOpenAccount && (
                          <button
                            type="button"
                            data-testid="lesson-signin-to-watch-btn"
                            onClick={onOpenAccount}
                            className="inline-flex min-h-11 shrink-0 items-center rounded-full bg-brand px-3 py-1.5 text-[11.5px] font-semibold text-white shadow-seal transition-colors hover:bg-brand-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white sm:px-4 sm:text-xs"
                          >
                            Sign in to watch
                          </button>
                        )}
                        {mediaStatus === 'offline' && Boolean(videoSrc) && (
                          <button
                            type="button"
                            onClick={() => {
                              setTicketReloadCount((n) => n + 1);
                              setMediaStatus('idle');
                            }}
                            className="inline-flex min-h-11 shrink-0 items-center rounded-full border border-white/25 bg-white/10 px-3 py-1.5 text-[11.5px] font-semibold text-white transition-colors hover:bg-white/20 sm:px-3.5 sm:text-xs"
                          >
                            Retry Video Stream
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* YouTube provides native controls. Hide duplicate offline transport on < sm when video cannot play. */}
                  {!embedded && (useRealVideo || cues.length > 0) && (
                    <div
                      className={`${
                        useRealVideo ? 'flex' : 'hidden sm:flex'
                      } flex-wrap items-center gap-1.5 border-t border-white/10 bg-[#191513] px-2.5 py-1.5 text-xs text-[#F3EDE4] sm:gap-2.5 sm:px-4 sm:py-3`}
                    >
                    <button
                      type="button"
                      onClick={handleTogglePlay}
                      className="inline-flex min-h-9 items-center rounded-full bg-brand px-3 py-1 font-semibold text-white shadow-seal transition-colors hover:bg-brand-dark sm:min-h-[40px] sm:px-4 sm:py-2"
                    >
                      {isPlaying ? 'Pause' : 'Play'}
                    </button>
                    <button
                      type="button"
                      onClick={() => seekToMs(currentTimeMs - 15_000)}
                      className="inline-flex min-h-9 min-w-[40px] items-center justify-center rounded-full border border-white/15 bg-white/5 px-2.5 py-1 font-mono text-[11px] font-semibold text-[#E5DDD3] transition-colors hover:bg-white/10 sm:min-h-[40px] sm:min-w-[44px] sm:px-3 sm:py-2"
                    >
                      -15s
                    </button>
                    <button
                      type="button"
                      onClick={() => seekToMs(currentTimeMs + 15_000)}
                      className="inline-flex min-h-9 min-w-[40px] items-center justify-center rounded-full border border-white/15 bg-white/5 px-2.5 py-1 font-mono text-[11px] font-semibold text-[#E5DDD3] transition-colors hover:bg-white/10 sm:min-h-[40px] sm:min-w-[44px] sm:px-3 sm:py-2"
                    >
                      +15s
                    </button>
                    <label className="hidden min-w-0 grow basis-40 items-center gap-2 sm:flex">
                      <span className="sr-only">Lesson timeline</span>
                      <input
                        type="range"
                        min={0}
                        max={totalDurationMs}
                        step={1000}
                        value={Math.min(currentTimeMs, totalDurationMs)}
                        onChange={(e) => seekToMs(Number(e.target.value))}
                        className="h-1.5 min-w-0 w-full cursor-pointer accent-brand"
                      />
                    </label>
                    <span
                      data-testid={useRealVideo ? 'lesson-video-time' : undefined}
                      className="ml-auto font-mono text-[11px] font-medium text-[#CBC1B6] sm:ml-0"
                    >
                      {formatTimestamp(Math.floor(currentTimeMs / 1000))} /{' '}
                      {formatTimestamp(Math.floor(totalDurationMs / 1000))}
                    </span>
                  </div>
                  )}
                </div>
              </div>

              {/* Quiet below-cinema deck action bar */}
              <div className="mt-2.5 hidden flex-wrap items-center justify-between gap-3 rounded-2xl border border-hairline bg-inset px-4 py-3 text-xs sm:mt-4 sm:flex">
                <span className="text-ink-secondary">
                  Ready to study this lesson with your small group?
                </span>
                <button
                  type="button"
                  onClick={() => onHostCohort(selectedDeck)}
                  className="inline-flex min-h-[40px] items-center font-semibold text-crimson-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                >
                  Host Live Cohort Room →
                </button>
              </div>
            </div>

            {/* Magazine-Style Synchronized Transcript Column (Side-by-side on desktop) */}
            <div className="flex min-w-0 flex-col rounded-2xl border border-hairline bg-inset/75 p-2 sm:p-5 lg:col-span-5 lg:max-h-[560px]">
              <div className="flex items-center justify-between gap-2 border-b border-hairline pb-2 sm:flex-wrap sm:items-start sm:pb-3">
                <div className="min-w-0 shrink-0">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-ink-muted">
                    Transcript
                  </p>
                  <h3 className="mt-0.5 hidden font-serif text-base font-medium text-ink sm:block">
                    {activeLesson?.title || 'Synchronized Reading'}
                  </h3>
                  <p className="font-mono text-[10.5px] text-ink-muted sm:text-[11px]">
                    {cues.length > 0
                      ? `${cues.length} cues`
                      : 'No timed cues'}
                  </p>
                </div>

                {cues.length > 0 && (
                  <input
                    type="search"
                    value={transcriptQuery}
                    onChange={(e) => setTranscriptQuery(e.target.value)}
                    placeholder="Find phrase…"
                    aria-label="Filter transcript cues"
                    className="min-w-0 flex-1 rounded-full border border-edge bg-card px-2.5 py-1 text-xs text-ink placeholder:text-ink-muted focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand sm:w-full sm:flex-none sm:px-3 sm:py-1.5"
                  />
                )}
              </div>

              {transcriptLoading ? (
                <div className="mt-4 space-y-3" aria-busy="true">
                  <div className="h-16 animate-pulse rounded-xl bg-subtle" />
                  <div className="h-16 animate-pulse rounded-xl bg-subtle" />
                  <div className="h-16 animate-pulse rounded-xl bg-subtle" />
                </div>
              ) : visibleCues.length > 0 ? (
                <div
                  ref={transcriptRef}
                  data-testid="transcript-cue-list"
                  className="editorial-scroll mt-2 min-h-0 max-h-96 space-y-2 overflow-y-auto pr-1 sm:mt-3"
                >
                  {visibleCues.map((cue) => {
                    const isActive = cue === cues[activeCueIndex];
                    const refs = extractBibleReferences(cue.text);
                    return (
                      <div
                        key={`${cue.index}-${cue.startMs}`}
                        ref={isActive ? activeCueRef : null}
                        data-testid={isActive ? 'active-transcript-cue' : undefined}
                        aria-current={isActive ? 'true' : undefined}
                        className={`rounded-r-xl border-l-[3px] px-2.5 py-2 transition-all duration-200 sm:px-3.5 sm:py-3 ${
                          isActive
                            ? 'border-l-brand bg-card shadow-paper ring-1 ring-brand/15'
                            : 'border-l-transparent bg-transparent hover:border-l-edge hover:bg-card/65'
                        }`}
                      >
                        <div className="flex flex-row items-start gap-2 sm:gap-2.5">
                          <button
                            type="button"
                            onClick={() => seekToMs(cue.startMs)}
                            className={`mt-0.5 inline-flex min-h-[28px] min-w-[44px] shrink-0 items-center justify-center rounded-full px-2 py-0.5 font-mono text-[10.5px] font-semibold transition-colors sm:min-w-[48px] sm:px-2.5 sm:py-1 sm:text-[11px] ${
                              isActive
                                ? 'bg-brand text-white'
                                : 'border border-hairline bg-card text-ink-muted hover:border-brand hover:text-crimson-text'
                            }`}
                          >
                            {formatTimestamp(Math.floor(cue.startMs / 1000))}
                          </button>
                          <div className="min-w-0 flex-1">
                            {cue.speaker && (
                              <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-ink-muted">
                                {cue.speaker}
                              </p>
                            )}
                            <p
                              className={`text-[13px] leading-[1.52] sm:text-[13.5px] sm:leading-[1.68] ${
                                isActive ? 'text-ink' : 'text-ink-secondary'
                              }`}
                            >
                              {cue.text}
                            </p>
                            {refs.length > 0 && (
                              <div className="mt-2 flex flex-wrap gap-1.5">
                                {refs.map((ref) => (
                                  <button
                                    key={ref}
                                    type="button"
                                    onClick={() => onOpenBibleRef(ref)}
                                    className="inline-flex items-center gap-1 rounded-full border border-brass/35 bg-brass-soft px-2.5 py-0.5 text-[11px] font-semibold text-brass-text transition-colors hover:bg-brass hover:text-white"
                                  >
                                    <span aria-hidden="true">§</span>
                                    <span>{ref}</span>
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="mt-4 flex flex-1 items-center justify-center rounded-xl border border-dashed border-edge p-6 text-center">
                  <p className="max-w-xs text-xs leading-relaxed text-ink-muted">
                    {cues.length ? 'No matching phrases. Try another search.' :
                      'No timed transcript is available for this lesson.'}
                  </p>
                </div>
              )}
            </div>
          </div>
        </section>
    </>
  );
}
