import { useEffect, useMemo, useRef, useState } from 'react';
import {
  loadTranscriptArtifact,
  type CurriculumPayload,
  type DeckSummary,
  type LessonVideoEntry,
  type TranscriptCue,
  type TranscriptIndexEntry,
} from '../content';
import { extractBibleReferences } from '../lib/bibleClient';
import { formatTimestamp } from '../lib/tutorClient';

export interface LessonJumpTarget {
  deckId: string;
  lessonId: string;
  lessonNumber: number;
  lessonTitle: string;
  timestampStart: number;
  label: string;
}

export interface DeckLessonBrowserProps {
  decks: DeckSummary[];
  lessonVideos: LessonVideoEntry[];
  curricula: Record<string, CurriculumPayload['curriculum']>;
  transcriptIndex: TranscriptIndexEntry[];
  bookmarks: Record<string, boolean>;
  accountEmail?: string | null;
  videoSessionReady?: boolean;
  jumpTarget: LessonJumpTarget | null;
  onClearJumpTarget: () => void;
  onToggleBookmark: (deckId: string, nextValue: boolean) => void;
  onStartQuiz: (deck: DeckSummary) => void;
  onHostCohort: (deck: DeckSummary) => void;
  onOpenBibleRef: (reference: string) => void;
  onAskTutor: (prompt: string, deckId?: string) => void;
}

type CurriculumFilter = 'all' | 'core' | 'triumph30' | 'plug-podcast' | 'discipleship-nationals' | 'bookmarked';

function normalizeKey(s: string): string {
  return s
    .replace(/^Lesson\s+\d+\s*:\s*/i, '')
    .replace(/[^a-z0-9]+/gi, ' ')
    .trim()
    .toLowerCase();
}

export default function DeckLessonBrowser({
  decks,
  lessonVideos,
  curricula,
  transcriptIndex,
  bookmarks,
  accountEmail = null,
  videoSessionReady = false,
  jumpTarget,
  onClearJumpTarget,
  onToggleBookmark,
  onStartQuiz,
  onHostCohort,
  onOpenBibleRef,
  onAskTutor,
}: DeckLessonBrowserProps) {
  const [filter, setFilter] = useState<CurriculumFilter>('all');
  const [search, setSearch] = useState('');
  const [selectedDeckId, setSelectedDeckId] = useState<string | null>(null);
  const [selectedLessonKey, setSelectedLessonKey] = useState<string | null>(null);

  // Video + transcript playback clock (works seamlessly both with HTML5/YouTube and offline!)
  const [currentTimeMs, setCurrentTimeMs] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [mediaDurationMs, setMediaDurationMs] = useState<number | null>(null);
  const [mediaStatus, setMediaStatus] = useState<'idle' | 'ready' | 'auth' | 'offline'>('idle');
  const [cues, setCues] = useState<TranscriptCue[]>([]);
  const [transcriptTitle, setTranscriptTitle] = useState<string>('');
  const [transcriptLoading, setTranscriptLoading] = useState(false);
  const [transcriptQuery, setTranscriptQuery] = useState('');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const activeCueRef = useRef<HTMLDivElement | null>(null);

  const selectedDeck = useMemo(
    () => decks.find((d) => d.id === selectedDeckId) ?? decks[0] ?? null,
    [decks, selectedDeckId],
  );

  // Build lesson list for the selected deck (LMS videos or YouTube curriculum episodes)
  const deckLessons = useMemo(() => {
    if (!selectedDeck) return [];

    // 1. Discipleship Experience LMS videos mapped via legacyDeckId
    const lmsVideos = lessonVideos
      .filter((v) => v.deckId === selectedDeck.legacyDeckId)
      .map((v, idx) => {
        const transcript =
          transcriptIndex.find((t) => t.videoId === v.id) ??
          transcriptIndex.find(
            (t) => normalizeKey(t.title).includes(normalizeKey(v.title)),
          ) ??
          null;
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

    // 2. Curriculum YouTube episodes (Triumph30, Plug Podcast, Nationals)
    if (selectedDeck.curriculum && curricula[selectedDeck.curriculum]) {
      const cur = curricula[selectedDeck.curriculum];
      const deckPos = cur.decks.indexOf(selectedDeck.id);
      if (deckPos >= 0 && cur.episodes[deckPos]) {
        const ep = cur.episodes[deckPos];
        return [
          {
            key: ep.videoId,
            index: deckPos + 1,
            title: ep.title,
            kind: 'youtube' as const,
            videoId: ep.videoId,
            objectKey: null as string | null,
            youtubeId: ep.videoId,
            transcriptId: null as string | null,
          },
        ];
      }
      if (cur.edition) {
        return [
          {
            key: cur.edition.videoId,
            index: 1,
            title: cur.edition.title,
            kind: 'youtube' as const,
            videoId: cur.edition.videoId,
            objectKey: null as string | null,
            youtubeId: cur.edition.videoId,
            transcriptId: null as string | null,
          },
        ];
      }
    }

    // 3. Fallback: any transcript matching the deck title
    const matchingTranscripts = transcriptIndex
      .filter((t) => t.legacyDeckId === selectedDeck.legacyDeckId)
      .slice(0, 8)
      .map((t, idx) => ({
        key: t.id,
        index: idx + 1,
        title: t.title,
        kind: 'lms' as const,
        videoId: t.videoId ?? t.id,
        objectKey: null as string | null,
        youtubeId: null as string | null,
        transcriptId: t.id,
      }));
    return matchingTranscripts;
  }, [selectedDeck, lessonVideos, curricula, transcriptIndex]);

  const activeLesson = useMemo(() => {
    if (deckLessons.length === 0) return null;
    return deckLessons.find((l) => l.key === selectedLessonKey) ?? deckLessons[0];
  }, [deckLessons, selectedLessonKey]);

  // Handle Tutor citation jumps ([Lesson X · MM:SS])
  useEffect(() => {
    if (!jumpTarget) return;
    const matchedDeck =
      decks.find((d) => d.id === jumpTarget.deckId) ??
      decks.find((d) => d.legacyDeckId === jumpTarget.deckId) ??
      decks[0];

    if (matchedDeck) {
      setSelectedDeckId(matchedDeck.id);
      setFilter('all');
    }

    // Find best matching lesson/video inside the target deck
    const targetNorm = normalizeKey(jumpTarget.lessonTitle);
    const lmsMatches = lessonVideos.filter(
      (v) => matchedDeck && v.deckId === matchedDeck.legacyDeckId,
    );
    const exactLesson =
      lmsMatches.find((v) => normalizeKey(v.title) === targetNorm) ??
      lmsMatches.find(
        (v) =>
          targetNorm.includes(normalizeKey(v.title)) ||
          normalizeKey(v.title).includes(targetNorm),
      ) ??
      lmsMatches[Math.max(0, jumpTarget.lessonNumber - 1)];

    if (exactLesson) {
      setSelectedLessonKey(exactLesson.id);
    }
    setCurrentTimeMs(Math.max(0, Math.floor(jumpTarget.timestampStart * 1000)));
    setIsPlaying(false);
  }, [jumpTarget, decks, lessonVideos]);

  // Load synchronized transcript cues when activeLesson changes
  useEffect(() => {
    if (!activeLesson?.transcriptId) {
      setCues([]);
      setTranscriptTitle(activeLesson?.title ?? '');
      return;
    }
    let cancelled = false;
    setTranscriptLoading(true);
    void loadTranscriptArtifact(activeLesson.transcriptId)
      .then((payload) => {
        if (cancelled) return;
        setCues(payload.transcript.cues ?? []);
        setTranscriptTitle(payload.transcript.title || activeLesson.title);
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

  const videoSrc = useMemo(() => {
    if (activeLesson?.kind !== 'lms' || !activeLesson.objectKey) return null;
    return `/api/videos?key=${encodeURIComponent(activeLesson.objectKey)}`;
  }, [activeLesson?.kind, activeLesson?.objectKey]);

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

  // Simulated media clock ONLY when no real video stream is playing (offline / transcript-only fallback)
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
        void el.play().catch(() => {
          // If browser blocks or stream isn't ready, fall back cleanly
          setIsPlaying((p) => !p);
        });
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
      const probe = await fetch(videoSrc, { method: 'HEAD', credentials: 'same-origin' });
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
    // Otherwise pick the closest cue at or before currentTimeMs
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
      activeCueRef.current.scrollIntoView({
        block: 'nearest',
        behavior: reducedMotion ? 'auto' : 'smooth',
      });
    }
  }, [activeCueIndex]);

  function seekToMs(ms: number) {
    const clamped = Math.max(0, Math.min(ms, totalDurationMs));
    setCurrentTimeMs(clamped);
    if (videoRef.current && Number.isFinite(videoRef.current.duration)) {
      videoRef.current.currentTime = clamped / 1000;
    }
  }

  const filteredDecks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return decks.filter((d) => {
      if (filter === 'core' && d.curriculum !== null) return false;
      if (filter === 'triumph30' && d.curriculum !== 'triumph30') return false;
      if (filter === 'plug-podcast' && d.curriculum !== 'plug-podcast') return false;
      if (filter === 'discipleship-nationals' && d.curriculum !== 'discipleship-nationals')
        return false;
      if (filter === 'bookmarked' && !bookmarks[d.id]) return false;
      if (q && !d.title.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [decks, filter, search, bookmarks]);

  const visibleCues = useMemo(() => {
    const q = transcriptQuery.trim().toLowerCase();
    if (!q) return cues;
    return cues.filter((c) => c.text.toLowerCase().includes(q));
  }, [cues, transcriptQuery]);

  const filterTabs: Array<{ id: CurriculumFilter; label: string }> = [
    { id: 'all', label: `All (${decks.length})` },
    { id: 'core', label: 'Discipleship' },
    { id: 'triumph30', label: 'Triumph30' },
    { id: 'plug-podcast', label: 'Plug Podcast' },
    { id: 'discipleship-nationals', label: 'Nationals' },
    { id: 'bookmarked', label: 'Saved' },
  ];

  return (
    <div className="space-y-6" data-testid="deck-lesson-browser">
      {/* Citation Jump Banner */}
      {jumpTarget && (
        <section
          aria-label="Active lesson timestamp jump"
          data-testid="lesson-jump-banner"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-brand/30 bg-white p-4 shadow-sm"
        >
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-brand">
              Jumped to {jumpTarget.label}
            </p>
            <h2 className="text-base font-bold text-slate-900">
              Lesson {jumpTarget.lessonNumber}: {jumpTarget.lessonTitle}
            </h2>
            <p className="text-xs text-slate-600">
              Synced transcript &amp; video to{' '}
              <strong>{formatTimestamp(jumpTarget.timestampStart)}</strong> (
              {jumpTarget.timestampStart}s)
            </p>
          </div>
          <div className="flex items-center gap-2">
            {selectedDeck && (
              <button
                type="button"
                onClick={() => onStartQuiz(selectedDeck)}
                className="rounded-lg bg-brand px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-dark"
              >
                Quiz me on this lesson
              </button>
            )}
            <button
              type="button"
              onClick={onClearJumpTarget}
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              Dismiss
            </button>
          </div>
        </section>
      )}

      {/* Search & Curriculum Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Curriculum filter">
          {filterTabs.map((t) => {
            const active = filter === t.id;
            return (
              <button
                key={t.id}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(t.id)}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-brand text-white'
                    : 'bg-surface text-slate-700 hover:bg-slate-200'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>
        <label className="relative w-full sm:w-64">
          <span className="sr-only">Filter decks</span>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search decks or sections…"
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-500 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
          />
        </label>
      </div>

      {/* Split Workspace: Deck Rail + Lesson Video/Transcript Studio */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left column: Deck list */}
        <section
          aria-label="Deck catalog"
          className="space-y-2.5 lg:col-span-4 lg:max-h-[760px] lg:overflow-y-auto lg:pr-1"
        >
          {filteredDecks.length === 0 ? (
            <p className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-600">
              No decks match this filter.
            </p>
          ) : (
            filteredDecks.map((deck) => {
              const isSelected = selectedDeck?.id === deck.id;
              const isBookmarked = Boolean(bookmarks[deck.id]);
              return (
                <article
                  key={deck.id}
                  className={`rounded-2xl border p-4 transition-colors ${
                    isSelected
                      ? 'border-brand bg-white shadow-sm ring-1 ring-brand/20'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedDeckId(deck.id);
                        setSelectedLessonKey(null);
                        setCurrentTimeMs(0);
                        setIsPlaying(false);
                      }}
                      className="text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand rounded"
                    >
                      <h3 className="text-sm font-bold text-slate-900">{deck.title}</h3>
                      <p className="mt-0.5 text-xs text-slate-600">
                        {deck.questions} questions
                        {deck.curriculum ? ` · ${deck.curriculum}` : ' · Core Curriculum'}
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => onToggleBookmark(deck.id, !isBookmarked)}
                      aria-pressed={isBookmarked}
                      aria-label={isBookmarked ? `Remove bookmark for ${deck.title}` : `Bookmark ${deck.title}`}
                      className={`shrink-0 rounded-lg px-2 py-1 text-xs font-semibold transition-colors ${
                        isBookmarked
                          ? 'bg-amber-100 text-amber-900'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {isBookmarked ? '★ Saved' : '☆ Save'}
                    </button>
                  </div>

                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => onStartQuiz(deck)}
                      className="rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark"
                    >
                      FSRS Quiz
                    </button>
                    <button
                      type="button"
                      onClick={() => onHostCohort(deck)}
                      className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      Host Cohort
                    </button>
                  </div>
                </article>
              );
            })
          )}
        </section>

        {/* Right column: Lesson Video + Synced Transcript Studio */}
        <section
          aria-label="Lesson video and synchronized transcript"
          className="space-y-4 lg:col-span-8"
        >
          {selectedDeck && (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-brand">
                    Lesson Studio
                  </p>
                  <h2 className="text-lg font-bold text-slate-900">{selectedDeck.title}</h2>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => onStartQuiz(selectedDeck)}
                    className="rounded-lg bg-brand px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-dark"
                  >
                    Practice FSRS ({selectedDeck.questions})
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onAskTutor(`Summarize the key teachings in ${selectedDeck.title}`, selectedDeck.id)
                    }
                    className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                  >
                    Ask AI Tutor
                  </button>
                </div>
              </div>

              {/* Lesson Picker Pills */}
              {deckLessons.length > 1 && (
                <div className="mt-4 flex flex-wrap gap-1.5" role="group" aria-label="Lessons in deck">
                  {deckLessons.map((lesson) => {
                    const active = activeLesson?.key === lesson.key;
                    return (
                      <button
                        key={lesson.key}
                        type="button"
                        onClick={() => {
                          setSelectedLessonKey(lesson.key);
                          setCurrentTimeMs(0);
                          setIsPlaying(false);
                        }}
                        aria-pressed={active}
                        className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                          active
                            ? 'bg-slate-900 text-white'
                            : 'border border-slate-200 bg-surface text-slate-700 hover:border-brand/50'
                        }`}
                      >
                        {lesson.index}. {lesson.title}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Fixed 16:9 Media Stage (prevents CLS) */}
              <div className="mt-4 overflow-hidden rounded-2xl border border-slate-200 bg-slate-950">
                <div className="relative aspect-video w-full">
                  {activeLesson?.kind === 'youtube' && activeLesson.youtubeId ? (
                    <iframe
                      title={activeLesson.title}
                      src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(
                        activeLesson.youtubeId,
                      )}?start=${Math.floor(currentTimeMs / 1000)}`}
                      className="h-full w-full"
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
                      className="h-full w-full bg-black object-contain"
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
                      onPause={() => setIsPlaying(false)}
                      onEnded={() => setIsPlaying(false)}
                      onError={() => {
                        void handleVideoError();
                      }}
                    />
                  ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-slate-900 via-slate-900 to-brand-dark/70 p-6 text-center text-white">
                      <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-white">
                        {mediaStatus === 'auth'
                          ? 'Sign In Required for Lesson Video'
                          : 'Offline Transcript Player'}
                      </span>
                      <h3 className="mt-3 max-w-lg text-lg font-bold">
                        {activeLesson?.title || selectedDeck.title}
                      </h3>
                      <p className="mt-2 font-mono text-2xl font-bold tracking-tight text-white">
                        {formatTimestamp(Math.floor(currentTimeMs / 1000))} /{' '}
                        {formatTimestamp(Math.floor(totalDurationMs / 1000))}
                      </p>
                      <p className="mt-1 max-w-md text-xs text-slate-200">
                        {mediaStatus === 'auth'
                          ? 'Click the Sync / Account pill in the top bar to sign in with your CCI account and stream this lesson with full audio & video.'
                          : 'Click any transcript cue below to jump immediately, or press Play to follow along offline.'}
                      </p>
                      {mediaStatus === 'auth' && (
                        <button
                          type="button"
                          onClick={() => setMediaStatus('idle')}
                          className="mt-3 rounded-lg bg-white/15 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/25"
                        >
                          Retry Video Stream
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* Accessible Playback Scrubber Bar */}
                <div className="flex flex-wrap items-center gap-3 bg-slate-900 px-4 py-3 text-xs text-white">
                  <button
                    type="button"
                    onClick={handleTogglePlay}
                    className="rounded-lg bg-brand px-3 py-1.5 font-semibold text-white hover:bg-brand-dark"
                  >
                    {isPlaying ? 'Pause' : 'Play'}
                  </button>
                  <button
                    type="button"
                    onClick={() => seekToMs(currentTimeMs - 15_000)}
                    className="rounded-lg bg-slate-800 px-2.5 py-1.5 font-semibold text-slate-100 hover:bg-slate-700"
                  >
                    -15s
                  </button>
                  <button
                    type="button"
                    onClick={() => seekToMs(currentTimeMs + 15_000)}
                    className="rounded-lg bg-slate-800 px-2.5 py-1.5 font-semibold text-slate-100 hover:bg-slate-700"
                  >
                    +15s
                  </button>
                  <label className="flex flex-1 items-center gap-2">
                    <span className="sr-only">Lesson timeline</span>
                    <input
                      type="range"
                      min={0}
                      max={totalDurationMs}
                      step={1000}
                      value={Math.min(currentTimeMs, totalDurationMs)}
                      onChange={(e) => seekToMs(Number(e.target.value))}
                      className="h-1.5 flex-1 accent-brand"
                    />
                  </label>
                  <span data-testid="lesson-video-time" className="font-mono text-xs text-slate-200">
                    {formatTimestamp(Math.floor(currentTimeMs / 1000))} /{' '}
                    {formatTimestamp(Math.floor(totalDurationMs / 1000))}
                  </span>
                </div>
              </div>

              {/* Synchronized Transcript Panel */}
              <div className="mt-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      Synchronized Transcript
                    </h3>
                    <p className="text-xs text-slate-600">
                      {transcriptTitle
                        ? `${transcriptTitle} · ${cues.length} timed cues`
                        : 'Select a lesson with timed transcript cues'}
                    </p>
                  </div>
                  {cues.length > 0 && (
                    <input
                      type="search"
                      value={transcriptQuery}
                      onChange={(e) => setTranscriptQuery(e.target.value)}
                      placeholder="Filter transcript…"
                      aria-label="Filter transcript cues"
                      className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-500 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
                    />
                  )}
                </div>

                {transcriptLoading ? (
                  <div className="mt-3 space-y-2" aria-busy="true">
                    <div className="h-14 animate-pulse rounded-xl bg-slate-100" />
                    <div className="h-14 animate-pulse rounded-xl bg-slate-100" />
                  </div>
                ) : visibleCues.length > 0 ? (
                  <div
                    data-testid="transcript-cue-list"
                    className="mt-3 max-h-80 space-y-2 overflow-y-auto pr-1"
                  >
                    {visibleCues.map((cue) => {
                      const originalIndex = cues.indexOf(cue);
                      const isActive = originalIndex === activeCueIndex;
                      const refs = extractBibleReferences(cue.text);
                      return (
                        <div
                          key={`${cue.index}-${cue.startMs}`}
                          ref={isActive ? activeCueRef : null}
                          data-testid={isActive ? 'active-transcript-cue' : undefined}
                          aria-current={isActive ? 'true' : undefined}
                          className={`rounded-xl border p-3 transition-colors ${
                            isActive
                              ? 'border-brand bg-brand/5 ring-1 ring-brand/20'
                              : 'border-slate-200 bg-surface hover:border-slate-300'
                          }`}
                        >
                          <div className="flex items-start gap-3">
                            <button
                              type="button"
                              onClick={() => seekToMs(cue.startMs)}
                              className={`shrink-0 rounded-md px-2 py-0.5 font-mono text-xs font-semibold transition-colors ${
                                isActive
                                  ? 'bg-brand text-white'
                                  : 'bg-white text-slate-700 border border-slate-300 hover:border-brand hover:text-brand'
                              }`}
                            >
                              {formatTimestamp(Math.floor(cue.startMs / 1000))}
                            </button>
                            <div className="min-w-0 flex-1">
                              {cue.speaker && (
                                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                                  {cue.speaker}
                                </p>
                              )}
                              <p className="text-sm leading-relaxed text-slate-800">{cue.text}</p>
                              {refs.length > 0 && (
                                <div className="mt-2 flex flex-wrap gap-1.5">
                                  {refs.map((ref) => (
                                    <button
                                      key={ref}
                                      type="button"
                                      onClick={() => onOpenBibleRef(ref)}
                                      className="rounded-md bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-700 hover:text-white transition-colors"
                                    >
                                      📖 {ref}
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
                  <p className="mt-3 rounded-xl border border-slate-200 bg-surface p-4 text-xs text-slate-600">
                    No timed transcript cues are linked to this episode yet. You can still watch
                    the video above, practice FSRS flashcards, or ask the AI Study Tutor.
                  </p>
                )}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
