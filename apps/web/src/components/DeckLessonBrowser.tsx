import { useEffect, useMemo, useRef, useState } from 'react';
import {
  loadLessonTranscriptMap,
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

type CurriculumFilter =
  | 'all'
  | 'core'
  | 'triumph30'
  | 'plug-podcast'
  | 'discipleship-nationals'
  | 'bookmarked';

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
  const [captionMap, setCaptionMap] = useState<Record<string, string>>({});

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
  const [transcriptTitle, setTranscriptTitle] = useState<string>('');
  const [transcriptLoading, setTranscriptLoading] = useState(false);
  const [transcriptQuery, setTranscriptQuery] = useState('');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const activeCueRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLElement | null>(null);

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
          transcriptIndex.find((t) => normalizeKey(t.title).includes(normalizeKey(v.title))) ??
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

  const captionsSrc = useMemo(() => {
    if (activeLesson?.kind !== 'lms' || !activeLesson.videoId) return null;
    return captionMap[activeLesson.videoId] ?? null;
  }, [activeLesson?.kind, activeLesson?.videoId, captionMap]);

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

  function handleSelectDeck(deck: DeckSummary) {
    setSelectedDeckId(deck.id);
    setSelectedLessonKey(null);
    setCurrentTimeMs(0);
    setIsPlaying(false);
    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    stageRef.current?.scrollIntoView({
      block: 'start',
      behavior: reducedMotion ? 'auto' : 'smooth',
    });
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

  const selectedDeckBookmarked = selectedDeck ? Boolean(bookmarks[selectedDeck.id]) : false;

  return (
    <div className="space-y-8" data-testid="deck-lesson-browser">
      {/* Citation Jump Banner */}
      {jumpTarget && (
        <section
          aria-label="Active lesson timestamp jump"
          data-testid="lesson-jump-banner"
          className="animate-card-reveal relative overflow-hidden rounded-2xl border border-brand/30 bg-card p-5 shadow-paper"
        >
          <span className="absolute inset-y-0 left-0 w-1 bg-brand" aria-hidden="true" />
          <div className="flex flex-wrap items-center justify-between gap-4 pl-2">
            <div>
              <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-crimson-text">
                Jumped to {jumpTarget.label}
              </p>
              <h2 className="mt-0.5 font-serif text-xl font-medium text-ink">
                Lesson {jumpTarget.lessonNumber}: {jumpTarget.lessonTitle}
              </h2>
              <p className="mt-0.5 text-xs text-ink-secondary">
                Synced video &amp; transcript to{' '}
                <strong className="font-mono text-ink">
                  {formatTimestamp(jumpTarget.timestampStart)}
                </strong>{' '}
                ({jumpTarget.timestampStart}s)
              </p>
            </div>
            <div className="flex items-center gap-2">
              {selectedDeck && (
                <button
                  type="button"
                  onClick={() => onStartQuiz(selectedDeck)}
                  className="rounded-full bg-brand px-4 py-2 text-xs font-semibold text-white shadow-seal transition-colors hover:bg-brand-dark"
                >
                  Quiz me on this lesson
                </button>
              )}
              <button
                type="button"
                onClick={onClearJumpTarget}
                className="rounded-full border border-edge bg-inset px-3.5 py-2 text-xs font-semibold text-ink-secondary transition-colors hover:text-ink"
              >
                Dismiss
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Cinema + Editorial Split Stage */}
      {selectedDeck && (
        <section
          ref={stageRef}
          aria-label="Lesson video and synchronized transcript"
          className="index-card-surface scroll-mt-24 rounded-3xl p-5 sm:p-7"
        >
          {/* Studio Top Editorial Header */}
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-hairline pb-5">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-ink-muted">
                <span className="text-crimson-text">Lesson Studio</span>
                <span aria-hidden="true">·</span>
                <span>{selectedDeck.curriculum ? selectedDeck.curriculum : 'Core Curriculum'}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono">{selectedDeck.questions} cards</span>
              </div>
              <h2 className="mt-1.5 font-serif text-2xl font-medium leading-tight text-ink sm:text-3xl">
                {selectedDeck.title}
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onToggleBookmark(selectedDeck.id, !selectedDeckBookmarked)}
                aria-pressed={selectedDeckBookmarked}
                aria-label={
                  selectedDeckBookmarked
                    ? `Remove bookmark for ${selectedDeck.title}`
                    : `Bookmark ${selectedDeck.title}`
                }
                className={`rounded-full border px-3.5 py-2 text-xs font-semibold transition-colors ${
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
                className="rounded-full bg-brand px-4 py-2 text-xs font-semibold text-white shadow-seal transition-colors hover:bg-brand-dark"
              >
                Practice FSRS ({selectedDeck.questions})
              </button>
              <button
                type="button"
                onClick={() =>
                  onAskTutor(
                    `Summarize the key teachings in ${selectedDeck.title}`,
                    selectedDeck.id,
                  )
                }
                className="rounded-full border border-edge bg-inset px-4 py-2 text-xs font-semibold text-ink-secondary transition-colors hover:border-ink/30 hover:text-ink"
              >
                Ask Study Companion
              </button>
            </div>
          </div>

          {/* Lesson Picker Strip */}
          {deckLessons.length > 1 && (
            <div
              className="mt-4 flex flex-wrap gap-1.5"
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
                      setSelectedLessonKey(lesson.key);
                      setCurrentTimeMs(0);
                      setIsPlaying(false);
                    }}
                    aria-pressed={active}
                    className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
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
          )}

          {/* Side-by-Side Split: 16:9 Cinema Stage (7 cols) + Editorial Transcript Column (5 cols) */}
          <div className="mt-5 grid items-start gap-6 lg:grid-cols-12">
            {/* Cinema Theater Stage */}
            <div className="lg:col-span-7">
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

                {/* Fixed 16:9 Theater Frame (CLS = 0) */}
                <div className="relative overflow-hidden rounded-2xl border border-black/20 bg-[#120F0D] shadow-paper-lg dark:border-white/10">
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
                        className="flex h-full w-full flex-col items-center justify-center p-6 text-center text-[#F3EDE4]"
                        style={{
                          background:
                            'radial-gradient(85% 95% at 50% 15%, rgba(181, 23, 58, 0.28) 0%, rgba(28, 22, 19, 0.96) 62%, #120F0D 100%)',
                        }}
                      >
                        <span className="rounded-full border border-white/15 bg-white/10 px-3 py-1 font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-[#E6C67D]">
                          {mediaStatus === 'auth'
                            ? 'Sign In Required for Lesson Video'
                            : 'Offline Transcript Theater'}
                        </span>
                        <h3 className="mt-3 max-w-md font-serif text-xl font-medium leading-snug text-[#F3EDE4] sm:text-2xl">
                          {activeLesson?.title || selectedDeck.title}
                        </h3>
                        <p className="mt-3 font-mono text-2xl font-semibold tracking-tight text-white">
                          {formatTimestamp(Math.floor(currentTimeMs / 1000))}{' '}
                          <span className="text-white/40">/</span>{' '}
                          <span className="text-white/75">
                            {formatTimestamp(Math.floor(totalDurationMs / 1000))}
                          </span>
                        </p>
                        <p className="mt-2 max-w-sm text-xs leading-relaxed text-[#CBC1B6]">
                          {mediaStatus === 'auth'
                            ? 'Open the Sync / Account capsule in the header to sign in with your CCI account and stream full video.'
                            : 'Select any cue in the editorial transcript column to jump instantly, or press Play to follow along offline.'}
                        </p>
                        {mediaStatus === 'auth' && (
                          <button
                            type="button"
                            onClick={() => setMediaStatus('idle')}
                            className="mt-4 rounded-full border border-white/25 bg-white/10 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-white/20"
                          >
                            Retry Video Stream
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Matte Cinema Transport Scrubber */}
                  <div className="flex flex-wrap items-center gap-2.5 border-t border-white/10 bg-[#191513] px-4 py-3 text-xs text-[#F3EDE4]">
                    <button
                      type="button"
                      onClick={handleTogglePlay}
                      className="rounded-full bg-brand px-4 py-1.5 font-semibold text-white shadow-seal transition-colors hover:bg-brand-dark"
                    >
                      {isPlaying ? 'Pause' : 'Play'}
                    </button>
                    <button
                      type="button"
                      onClick={() => seekToMs(currentTimeMs - 15_000)}
                      className="rounded-full border border-white/15 bg-white/5 px-2.5 py-1.5 font-mono text-[11px] font-semibold text-[#E5DDD3] transition-colors hover:bg-white/10"
                    >
                      -15s
                    </button>
                    <button
                      type="button"
                      onClick={() => seekToMs(currentTimeMs + 15_000)}
                      className="rounded-full border border-white/15 bg-white/5 px-2.5 py-1.5 font-mono text-[11px] font-semibold text-[#E5DDD3] transition-colors hover:bg-white/10"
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
                        className="h-1.5 flex-1 cursor-pointer accent-brand"
                      />
                    </label>
                    <span
                      data-testid="lesson-video-time"
                      className="font-mono text-[11px] font-medium text-[#CBC1B6]"
                    >
                      {formatTimestamp(Math.floor(currentTimeMs / 1000))} /{' '}
                      {formatTimestamp(Math.floor(totalDurationMs / 1000))}
                    </span>
                  </div>
                </div>
              </div>

              {/* Quiet below-cinema deck action bar */}
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-hairline bg-inset px-4 py-3 text-xs">
                <span className="text-ink-secondary">
                  Ready to study this lesson with your small group?
                </span>
                <button
                  type="button"
                  onClick={() => onHostCohort(selectedDeck)}
                  className="font-semibold text-crimson-text hover:underline"
                >
                  Host Live Cohort Room →
                </button>
              </div>
            </div>

            {/* Magazine-Style Synchronized Transcript Column (Side-by-side on desktop) */}
            <div className="flex flex-col rounded-2xl border border-hairline bg-inset/75 p-4 sm:p-5 lg:col-span-5 lg:h-[472px]">
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-hairline pb-3">
                <div className="min-w-0">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-muted">
                    Editorial Transcript
                  </p>
                  <h3 className="mt-0.5 truncate font-serif text-base font-medium text-ink">
                    {transcriptTitle || 'Synchronized Reading'}
                  </h3>
                  <p className="font-mono text-[11px] text-ink-muted">
                    {cues.length > 0
                      ? `${cues.length} timed cues`
                      : 'No timed cues linked yet'}
                  </p>
                </div>

                {cues.length > 0 && (
                  <input
                    type="search"
                    value={transcriptQuery}
                    onChange={(e) => setTranscriptQuery(e.target.value)}
                    placeholder="Find phrase…"
                    aria-label="Filter transcript cues"
                    className="w-36 rounded-full border border-edge bg-card px-3 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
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
                  data-testid="transcript-cue-list"
                  className="editorial-scroll mt-3 max-h-96 flex-1 space-y-2 overflow-y-auto pr-1 lg:max-h-none"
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
                        className={`rounded-r-xl border-l-[3px] px-3.5 py-3 transition-all duration-200 ${
                          isActive
                            ? 'border-l-brand bg-card shadow-paper ring-1 ring-brand/15'
                            : 'border-l-transparent bg-transparent hover:border-l-edge hover:bg-card/65'
                        }`}
                      >
                        <div className="flex items-start gap-2.5">
                          <button
                            type="button"
                            onClick={() => seekToMs(cue.startMs)}
                            className={`mt-0.5 shrink-0 rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold transition-colors ${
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
                              className={`text-[13.5px] leading-[1.68] ${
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
                    No timed transcript cues are linked to this episode yet. Watch the lesson
                    stage, practice FSRS flashcards, or consult the Study Companion.
                  </p>
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Editorial Curriculum Library */}
      <section aria-label="Deck catalog" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-ink-muted">
              Complete Catalog
            </p>
            <h3 className="mt-0.5 font-serif text-2xl font-medium text-ink">
              Study Decks &amp; Series
            </h3>
          </div>
          <label className="relative w-full sm:w-72">
            <span className="sr-only">Filter decks</span>
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search decks, doctrines, or series…"
              className="w-full rounded-full border border-edge bg-card px-4 py-2 text-sm text-ink placeholder:text-ink-muted shadow-pill focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
            />
          </label>
        </div>

        {/* Curriculum Filter Pills */}
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Curriculum filter">
          {filterTabs.map((t) => {
            const active = filter === t.id;
            return (
              <button
                key={t.id}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(t.id)}
                className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-ink text-canvas shadow-sm'
                    : 'border border-hairline bg-card/85 text-ink-secondary hover:border-edge hover:text-ink'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        {/* Deck Index Card Grid */}
        {filteredDecks.length === 0 ? (
          <p className="index-card-surface rounded-2xl p-6 text-sm text-ink-muted">
            No decks match this filter.
          </p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filteredDecks.map((deck) => {
              const isSelected = selectedDeck?.id === deck.id;
              const isBookmarked = Boolean(bookmarks[deck.id]);
              return (
                <article
                  key={deck.id}
                  className={`index-card-surface relative flex flex-col justify-between rounded-2xl p-5 transition-all duration-200 ${
                    isSelected
                      ? 'border-brand/60 ring-1 ring-brand/25'
                      : 'hover:-translate-y-0.5 hover:border-edge hover:shadow-paper-lg'
                  }`}
                >
                  {isSelected && (
                    <span
                      className="absolute inset-y-4 left-0 w-[3px] rounded-r-full bg-brand"
                      aria-hidden="true"
                    />
                  )}
                  <div className="flex items-start justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => handleSelectDeck(deck)}
                      className="rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                    >
                      <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-muted">
                        {deck.curriculum ? deck.curriculum : 'Core Curriculum'} · {deck.questions}q
                      </p>
                      <h4 className="mt-1.5 font-serif text-lg font-medium leading-snug text-ink">
                        {deck.title}
                      </h4>
                    </button>
                    <button
                      type="button"
                      onClick={() => onToggleBookmark(deck.id, !isBookmarked)}
                      aria-pressed={isBookmarked}
                      aria-label={
                        isBookmarked
                          ? `Remove bookmark for ${deck.title}`
                          : `Bookmark ${deck.title}`
                      }
                      className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                        isBookmarked
                          ? 'border-brass/40 bg-brass-soft text-brass-text'
                          : 'border-hairline bg-inset text-ink-muted hover:text-ink'
                      }`}
                    >
                      {isBookmarked ? '★' : '☆'}
                    </button>
                  </div>

                  <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-hairline pt-3.5">
                    <button
                      type="button"
                      onClick={() => handleSelectDeck(deck)}
                      className="rounded-full border border-edge bg-inset px-3 py-1.5 text-xs font-semibold text-ink transition-colors hover:border-ink/40"
                    >
                      {isSelected ? 'Viewing' : 'Open Studio'}
                    </button>
                    <button
                      type="button"
                      onClick={() => onStartQuiz(deck)}
                      className="rounded-full bg-brand px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-brand-dark"
                    >
                      FSRS Quiz
                    </button>
                    <button
                      type="button"
                      onClick={() => onHostCohort(deck)}
                      className="ml-auto text-xs font-semibold text-ink-muted transition-colors hover:text-crimson-text"
                    >
                      Cohort →
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
