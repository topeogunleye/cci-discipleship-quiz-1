import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { loadDeckArtifact, type DeckSummary } from '../content';
import {
  CohortClient,
  createRoom,
  flushRoom,
  type CohortStatus,
  type PlayerView,
  type QuestionSpec,
  type QuestionView,
  type ScoreDelta,
  type ServerMsg,
} from '../lib/cohortClient';
import { extractBibleReferences } from '../lib/bibleClient';
import { shareStudyText } from '../lib/nativeBridge';

export interface LiveCohortViewProps {
  decks: DeckSummary[];
  initialHostDeck?: DeckSummary | null;
  onClearInitialHostDeck?: () => void;
  onOpenBibleRef: (reference: string) => void;
}

type CohortTab = 'join' | 'host';

function defaultCohortServerUrl(): string {
  const fromEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ?.VITE_COHORT_URL;
  if (fromEnv) return fromEnv;
  if (typeof window !== 'undefined') {
    const saved = window.localStorage.getItem('discipleos-cohort-url');
    if (saved) return saved;
    // Check URL search param `?cohortUrl=...` for flexible deployments & E2E
    const param = new URLSearchParams(window.location.search).get('cohortUrl');
    if (param) return param;
  }
  return 'http://127.0.0.1:8080';
}

export default function LiveCohortView({
  decks,
  initialHostDeck = null,
  onClearInitialHostDeck,
  onOpenBibleRef,
}: LiveCohortViewProps) {
  const [mode, setMode] = useState<CohortTab>(initialHostDeck ? 'host' : 'join');
  const [serverUrl, setServerUrl] = useState<string>(defaultCohortServerUrl);

  // Join form state
  const [joinCode, setJoinCode] = useState('');
  const [displayName, setDisplayName] = useState('Disciple');

  // Host form state
  const [hostDeckId, setHostDeckId] = useState<string>(
    initialHostDeck?.id ?? decks[0]?.id ?? '',
  );
  const [roomName, setRoomName] = useState('CCI Live Study Room');
  const [questionCount, setQuestionCount] = useState(5);
  const [questionSeconds, setQuestionSeconds] = useState(20);
  const [creating, setCreating] = useState(false);

  // Live room session state
  const [activeCode, setActiveCode] = useState<string | null>(null);
  const [isHost, setIsHost] = useState(false);
  const [status, setStatus] = useState<CohortStatus>('idle');
  const [phase, setPhase] = useState<'lobby' | 'question' | 'reveal' | 'ended'>('lobby');
  const [paused, setPaused] = useState(false);
  const [players, setPlayers] = useState<PlayerView[]>([]);
  const [you, setYou] = useState<PlayerView | null>(null);
  const [questionIndex, setQuestionIndex] = useState<number | null>(null);
  const [question, setQuestion] = useState<QuestionView | null>(null);
  const [endsAtMs, setEndsAtMs] = useState<number | null>(null);
  const [totalMs, setTotalMs] = useState<number>(20_000);
  const [remainingMs, setRemainingMs] = useState<number>(0);
  const [selectedChoice, setSelectedChoice] = useState<number | null>(null);
  const [answeredCount, setAnsweredCount] = useState(0);
  const [revealData, setRevealData] = useState<{
    correctIndex: number;
    deltas: ScoreDelta[];
    reference: string | null;
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);
  const [flushStatus, setFlushStatus] = useState<string | null>(null);
  const [queueDepth, setQueueDepth] = useState(0);

  const clientRef = useRef<CohortClient | null>(null);

  useEffect(() => {
    if (initialHostDeck) {
      setMode('host');
      setHostDeckId(initialHostDeck.id);
      setRoomName(initialHostDeck.title.slice(0, 60));
      onClearInitialHostDeck?.();
    }
  }, [initialHostDeck, onClearInitialHostDeck]);

  useEffect(() => {
    if (!hostDeckId && decks[0]) setHostDeckId(decks[0].id);
  }, [decks, hostDeckId]);

  // Countdown tick during question phase
  useEffect(() => {
    if (phase !== 'question' || paused || !endsAtMs) return;
    const tick = () => {
      setRemainingMs(Math.max(0, endsAtMs - Date.now()));
    };
    tick();
    const id = window.setInterval(tick, 200);
    return () => window.clearInterval(id);
  }, [phase, paused, endsAtMs]);

  useEffect(() => {
    return () => {
      clientRef.current?.close();
      clientRef.current = null;
    };
  }, []);

  function connectToRoom(code: string, name: string, hostToken?: string) {
    clientRef.current?.close();
    setErrorMsg(null);
    setFlushStatus(null);
    setRevealData(null);
    setSelectedChoice(null);
    setPhase('lobby');
    setActiveCode(code.toUpperCase());
    setIsHost(Boolean(hostToken));

    try {
      window.localStorage.setItem('discipleos-cohort-url', serverUrl);
    } catch {
      // ignore
    }

    const client = new CohortClient(
      serverUrl,
      code.toUpperCase(),
      {
        display_name: name.trim() || 'Disciple',
        ...(hostToken ? { host_token: hostToken } : {}),
      },
      {
        onStatusChange: (nextStatus) => {
          setStatus(nextStatus);
          setQueueDepth(client.queueDepth());
        },
        onMessage: (msg: ServerMsg) => {
          setQueueDepth(client.queueDepth());
          switch (msg.type) {
            case 'joined':
              setYou(msg.you);
              setIsHost(msg.you.is_host);
              setErrorMsg(null);
              break;
            case 'room_state':
              setPhase(msg.phase);
              setPlayers(msg.players);
              setPaused(msg.paused);
              setQuestionIndex(msg.question_index);
              setQuestion(msg.question);
              if (msg.remaining_ms !== null) {
                setRemainingMs(msg.remaining_ms);
                setEndsAtMs(Date.now() + msg.remaining_ms);
              }
              break;
            case 'question':
              setPhase('question');
              setQuestionIndex(msg.index);
              setQuestion(msg.question);
              setTotalMs(msg.total_ms);
              setEndsAtMs(msg.ends_at_ms);
              setRemainingMs(Math.max(0, msg.ends_at_ms - Date.now()));
              setSelectedChoice(null);
              setAnsweredCount(0);
              setRevealData(null);
              break;
            case 'answer_accepted':
              setAnsweredCount(msg.answered_count);
              break;
            case 'reveal':
              setPhase('reveal');
              setPlayers(msg.players);
              setRevealData({
                correctIndex: msg.correct_index,
                deltas: msg.deltas,
                reference: msg.reference,
              });
              break;
            case 'paused':
              setPaused(msg.paused);
              break;
            case 'leaderboard':
              setPlayers(msg.players);
              break;
            case 'ended':
              setPhase('ended');
              setPlayers(msg.players);
              break;
            case 'aborted':
              setPhase('ended');
              setErrorMsg('The host ended this session early.');
              break;
            case 'error':
              setErrorMsg(`${msg.code}: ${msg.message}`);
              break;
            default:
              break;
          }
        },
      },
    );

    clientRef.current = client;
    client.connect();
  }

  async function handleCreateRoom(e: FormEvent) {
    e.preventDefault();
    if (!hostDeckId || creating) return;
    setCreating(true);
    setErrorMsg(null);
    try {
      const artifact = await loadDeckArtifact(hostDeckId);
      const specs: QuestionSpec[] = artifact.deck.questions
        .slice(0, Math.max(1, Math.min(questionCount, 25)))
        .map((q) => {
          const letters: Array<'A' | 'B' | 'C' | 'D'> = ['A', 'B', 'C', 'D'];
          const answerIndex = Math.max(0, letters.indexOf(q.answer));
          return {
            id: q.id,
            text: q.question,
            options: q.options.map((o) => o.text),
            answer_index: answerIndex,
            reference: q.bible || q.ref || null,
          };
        });

      const created = await createRoom(serverUrl, roomName.trim() || artifact.deck.title, specs, {
        question_ms: questionSeconds * 1000,
        reveal_ms: 5000,
      });
      connectToRoom(created.code, displayName || 'Host', created.host_token);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create cohort room.');
    } finally {
      setCreating(false);
    }
  }

  function handleJoinSubmit(e: FormEvent) {
    e.preventDefault();
    const cleaned = joinCode.trim().toUpperCase();
    if (!cleaned) {
      setErrorMsg('Enter a room code to join.');
      return;
    }
    connectToRoom(cleaned, displayName || 'Disciple');
  }

  function handleSelectAnswer(choiceIdx: number) {
    if (phase !== 'question' || questionIndex === null || selectedChoice !== null) return;
    setSelectedChoice(choiceIdx);
    clientRef.current?.answer(questionIndex, choiceIdx);
    setQueueDepth(clientRef.current?.queueDepth() ?? 0);
  }

  function handleLeave() {
    clientRef.current?.close();
    clientRef.current = null;
    setActiveCode(null);
    setStatus('idle');
    setPlayers([]);
    setQuestion(null);
    setRevealData(null);
    setErrorMsg(null);
  }

  async function handleShareCode() {
    if (!activeCode) return;
    const result = await shareStudyText({
      title: `Join CCI Live Cohort Room ${activeCode}`,
      text: `Join my live DiscipleOS study cohort room! Room code: ${activeCode}`,
    });
    setShareFeedback(
      result === 'clipboard'
        ? 'Room code copied!'
        : result === 'native' || result === 'web'
          ? 'Shared!'
          : `Code: ${activeCode}`,
    );
    setTimeout(() => setShareFeedback(null), 2500);
  }

  async function handleFlushSummary() {
    if (!activeCode) return;
    try {
      const res = await flushRoom(serverUrl, activeCode);
      if (!res) {
        setFlushStatus('Room is not finalized yet.');
      } else {
        setFlushStatus(
          `Flushed summary for ${res.players} player(s) across ${res.questions} question(s).`,
        );
      }
    } catch (err) {
      setFlushStatus(err instanceof Error ? err.message : 'Flush failed.');
    }
  }

  const sortedPlayers = useMemo(
    () => [...players].sort((a, b) => b.score - a.score || a.display_name.localeCompare(b.display_name)),
    [players],
  );

  // Keyboard shortcuts 1-4 during live question
  useEffect(() => {
    if (phase !== 'question' || !question || selectedChoice !== null) return;
    const onKey = (e: KeyboardEvent) => {
      const idx = Number(e.key) - 1;
      if (idx >= 0 && idx < question.options.length) {
        handleSelectAnswer(idx);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase, question, selectedChoice, questionIndex]);

  const revealRefs = revealData?.reference ? extractBibleReferences(revealData.reference) : [];

  return (
    <div className="space-y-6" data-testid="live-cohort-view">
      {!activeCode ? (
        <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-brand">
                Live Cohort Rooms
              </p>
              <h2 className="mt-0.5 text-xl font-bold text-slate-900">
                Synchronized Group Discipleship Quiz
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                Host a live WebSocket room from any CCI study deck or join your small group with
                a 6-character code.
              </p>
            </div>
            <div className="flex rounded-full bg-surface p-1" role="tablist" aria-label="Cohort mode">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'join'}
                data-testid="cohort-mode-join"
                onClick={() => setMode('join')}
                className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-colors ${
                  mode === 'join' ? 'bg-brand text-white shadow-sm' : 'text-slate-700 hover:text-slate-900'
                }`}
              >
                Join Room
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'host'}
                data-testid="cohort-mode-host"
                onClick={() => setMode('host')}
                className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-colors ${
                  mode === 'host' ? 'bg-brand text-white shadow-sm' : 'text-slate-700 hover:text-slate-900'
                }`}
              >
                Host Room
              </button>
            </div>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900"
            >
              {errorMsg}
            </div>
          )}

          {/* Shared Server URL & Display Name */}
          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-slate-700">
              Your Display Name
              <input
                type="text"
                data-testid="cohort-display-name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                maxLength={40}
                required
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
              />
            </label>
            <label className="block text-xs font-semibold text-slate-700">
              Cohort Server URL
              <input
                type="url"
                data-testid="cohort-server-url"
                value={serverUrl}
                onChange={(e) => setServerUrl(e.target.value)}
                placeholder="http://127.0.0.1:8080"
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
              />
            </label>
          </div>

          {mode === 'join' ? (
            <form onSubmit={handleJoinSubmit} className="mt-5 space-y-4">
              <label className="block text-xs font-semibold text-slate-700">
                Room Code
                <input
                  type="text"
                  data-testid="cohort-join-code"
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                  placeholder="e.g. ABC123"
                  maxLength={12}
                  required
                  className="mt-1 w-full max-w-xs rounded-xl border border-slate-300 px-4 py-2.5 font-mono text-lg font-bold uppercase tracking-widest text-slate-900 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
                />
              </label>
              <button
                type="submit"
                data-testid="cohort-join-submit"
                className="rounded-full bg-brand px-6 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-brand-dark transition-colors"
              >
                Join Live Cohort
              </button>
            </form>
          ) : (
            <form onSubmit={handleCreateRoom} className="mt-5 space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-xs font-semibold text-slate-700">
                  Room Name
                  <input
                    type="text"
                    data-testid="cohort-room-name"
                    value={roomName}
                    onChange={(e) => setRoomName(e.target.value)}
                    maxLength={80}
                    required
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
                  />
                </label>
                <label className="block text-xs font-semibold text-slate-700">
                  Study Deck
                  <select
                    data-testid="cohort-host-deck"
                    value={hostDeckId}
                    onChange={(e) => setHostDeckId(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
                  >
                    {decks.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.title} ({d.questions}q)
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-xs font-semibold text-slate-700">
                  Questions ({questionCount})
                  <input
                    type="range"
                    min={1}
                    max={20}
                    value={questionCount}
                    onChange={(e) => setQuestionCount(Number(e.target.value))}
                    className="mt-2 w-full accent-brand"
                  />
                </label>
                <label className="block text-xs font-semibold text-slate-700">
                  Seconds per question ({questionSeconds}s)
                  <input
                    type="range"
                    min={5}
                    max={60}
                    step={5}
                    value={questionSeconds}
                    onChange={(e) => setQuestionSeconds(Number(e.target.value))}
                    className="mt-2 w-full accent-brand"
                  />
                </label>
              </div>
              <button
                type="submit"
                disabled={creating || !hostDeckId}
                data-testid="cohort-host-submit"
                className="rounded-full bg-brand px-6 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-brand-dark disabled:opacity-50 transition-colors"
              >
                {creating ? 'Creating Room…' : 'Create & Host Live Room'}
              </button>
            </form>
          )}
        </section>
      ) : (
        /* Active Room Shell */
        <section
          aria-label="Active live cohort room"
          data-testid="cohort-active-room"
          className="space-y-4"
        >
          {/* Room Header Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-center gap-3">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                  Room Code
                </p>
                <p
                  data-testid="cohort-active-code"
                  className="font-mono text-2xl font-extrabold tracking-widest text-brand"
                >
                  {activeCode}
                </p>
              </div>
              <span
                data-testid="cohort-connection-status"
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${
                  status === 'connected'
                    ? 'bg-emerald-50 text-emerald-800'
                    : status === 'reconnecting' || status === 'connecting'
                      ? 'bg-amber-50 text-amber-900'
                      : 'bg-rose-50 text-rose-800'
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    status === 'connected'
                      ? 'bg-emerald-600'
                      : status === 'reconnecting' || status === 'connecting'
                        ? 'bg-amber-600'
                        : 'bg-rose-600'
                  }`}
                />
                {status}
                {queueDepth > 0 ? ` · ${queueDepth} queued` : ''}
              </span>
              {isHost && (
                <span className="rounded-full bg-slate-900 px-2.5 py-1 text-xs font-semibold text-white">
                  Host
                </span>
              )}
              {you && (
                <span className="text-xs font-medium text-slate-700">
                  Joined as <strong>{you.display_name}</strong>
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleShareCode()}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100"
              >
                {shareFeedback || 'Share Code'}
              </button>
              <button
                type="button"
                onClick={handleLeave}
                className="rounded-lg border border-rose-300 px-3 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-50"
              >
                Leave Room
              </button>
            </div>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900"
            >
              {errorMsg}
            </div>
          )}

          {/* Host Controls Bar */}
          {isHost && phase !== 'ended' && (
            <div
              aria-label="Host room controls"
              className="flex flex-wrap items-center gap-2 rounded-2xl border border-brand/25 bg-brand/5 p-3"
            >
              <span className="mr-2 text-xs font-bold uppercase tracking-wide text-brand">
                Host Controls
              </span>
              {phase === 'lobby' && (
                <button
                  type="button"
                  data-testid="cohort-host-start"
                  onClick={() => clientRef.current?.hostStart()}
                  className="rounded-lg bg-brand px-4 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark"
                >
                  Start Session
                </button>
              )}
              {phase === 'question' && (
                <button
                  type="button"
                  onClick={() =>
                    paused ? clientRef.current?.hostResume() : clientRef.current?.hostPause()
                  }
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100"
                >
                  {paused ? 'Resume' : 'Pause'}
                </button>
              )}
              {phase === 'reveal' && (
                <button
                  type="button"
                  data-testid="cohort-host-next"
                  onClick={() => clientRef.current?.hostNext()}
                  className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  Next →
                </button>
              )}
              <button
                type="button"
                onClick={() => clientRef.current?.hostAbort()}
                className="ml-auto rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-50"
              >
                Abort
              </button>
            </div>
          )}

          <div className="grid gap-5 lg:grid-cols-12">
            {/* Main Stage */}
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-8">
              {phase === 'lobby' && (
                <div data-testid="cohort-phase-lobby" className="py-6 text-center">
                  <p className="text-xs font-semibold uppercase tracking-wide text-brand">
                    Lobby Open
                  </p>
                  <h3 className="mt-2 text-xl font-bold text-slate-900">
                    Waiting for {isHost ? 'you to start the quiz' : 'the host to start'}
                  </h3>
                  <p className="mt-2 text-sm text-slate-600">
                    {players.length} participant{players.length === 1 ? '' : 's'} connected. Share
                    room code <strong className="font-mono">{activeCode}</strong> with your group.
                  </p>
                </div>
              )}

              {phase === 'question' && question && (
                <div data-testid="cohort-phase-question">
                  <div className="flex items-center justify-between text-xs text-slate-600">
                    <span className="font-semibold uppercase tracking-wide text-brand">
                      Question {(questionIndex ?? 0) + 1} {paused ? '· PAUSED' : ''}
                    </span>
                    <span className="font-mono font-bold text-slate-900">
                      {(remainingMs / 1000).toFixed(1)}s · {answeredCount} answered
                    </span>
                  </div>
                  <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full rounded-full bg-brand transition-all duration-200"
                      style={{
                        width: `${Math.min(100, Math.round((remainingMs / Math.max(1, totalMs)) * 100))}%`,
                      }}
                    />
                  </div>

                  <h3 className="mt-4 text-lg font-bold text-slate-900">{question.text}</h3>

                  <div className="mt-4 space-y-2.5">
                    {question.options.map((opt, idx) => {
                      const letter = String.fromCharCode(65 + idx);
                      const chosen = selectedChoice === idx;
                      return (
                        <button
                          key={idx}
                          type="button"
                          data-testid={`cohort-option-${idx}`}
                          disabled={selectedChoice !== null}
                          onClick={() => handleSelectAnswer(idx)}
                          className={`flex w-full items-start gap-3 rounded-xl border px-4 py-3 text-left text-sm transition-colors ${
                            chosen
                              ? 'border-brand bg-brand/10 font-semibold text-brand-dark'
                              : 'border-slate-200 bg-white text-slate-900 hover:border-brand/50 hover:bg-brand/5 disabled:opacity-70'
                          }`}
                        >
                          <span className="font-bold">{letter}.</span>
                          <span>{opt}</span>
                        </button>
                      );
                    })}
                  </div>

                  {selectedChoice !== null && (
                    <p
                      role="status"
                      aria-live="polite"
                      className="mt-3 text-xs font-semibold text-emerald-800"
                    >
                      Answer locked in! Waiting for reveal…
                    </p>
                  )}
                </div>
              )}

              {phase === 'reveal' && question && revealData && (
                <div data-testid="cohort-phase-reveal" className="space-y-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">
                    Answer Reveal
                  </p>
                  <h3 className="text-lg font-bold text-slate-900">{question.text}</h3>
                  <div className="space-y-2">
                    {question.options.map((opt, idx) => {
                      const isCorrect = idx === revealData.correctIndex;
                      const isYours = idx === selectedChoice;
                      return (
                        <div
                          key={idx}
                          className={`flex items-center justify-between rounded-xl border px-4 py-2.5 text-sm ${
                            isCorrect
                              ? 'border-emerald-600 bg-emerald-50 font-semibold text-emerald-950'
                              : isYours
                                ? 'border-rose-400 bg-rose-50 text-rose-900'
                                : 'border-slate-200 bg-slate-50 text-slate-600'
                          }`}
                        >
                          <span>
                            {String.fromCharCode(65 + idx)}. {opt}
                          </span>
                          {isCorrect && <span className="text-xs font-bold">✓ Correct</span>}
                        </div>
                      );
                    })}
                  </div>

                  {revealRefs.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <span className="text-xs font-medium text-slate-600">Scripture:</span>
                      {revealRefs.map((ref) => (
                        <button
                          key={ref}
                          type="button"
                          onClick={() => onOpenBibleRef(ref)}
                          className="rounded-md bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-700 hover:text-white"
                        >
                          📖 {ref}
                        </button>
                      ))}
                    </div>
                  )}

                  {revealData.deltas.length > 0 && (
                    <div className="rounded-xl border border-slate-200 bg-surface p-3">
                      <p className="text-xs font-semibold text-slate-700">Round Points</p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {revealData.deltas.map((d) => (
                          <span
                            key={d.session_id}
                            className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                              d.correct
                                ? 'bg-emerald-100 text-emerald-900'
                                : 'bg-slate-200 text-slate-700'
                            }`}
                          >
                            {d.display_name}: +{d.delta}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {phase === 'ended' && (
                <div data-testid="cohort-phase-ended" className="space-y-4 py-4 text-center">
                  <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">
                    Session Complete
                  </p>
                  <h3 className="text-xl font-bold text-slate-900">Final Cohort Standings</h3>
                  <div className="mx-auto max-w-md space-y-2 text-left">
                    {sortedPlayers.map((p, i) => (
                      <div
                        key={p.session_id}
                        className="flex items-center justify-between rounded-xl border border-slate-200 bg-surface px-4 py-2.5 text-sm"
                      >
                        <span className="font-semibold text-slate-900">
                          #{i + 1} {p.display_name}
                        </span>
                        <span className="font-mono font-bold text-brand">{p.score} pts</span>
                      </div>
                    ))}
                  </div>
                  {isHost && (
                    <div className="pt-2">
                      <button
                        type="button"
                        onClick={() => void handleFlushSummary()}
                        className="rounded-full bg-brand px-5 py-2 text-xs font-semibold text-white hover:bg-brand-dark"
                      >
                        Flush Session Summary
                      </button>
                      {flushStatus && (
                        <p className="mt-2 text-xs font-medium text-slate-700">{flushStatus}</p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Live Leaderboard & Roster */}
            <aside
              aria-label="Live cohort participants"
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-4"
            >
              <h3 className="text-sm font-bold text-slate-900">
                Participants ({sortedPlayers.length})
              </h3>
              <ul className="mt-3 space-y-2">
                {sortedPlayers.map((p, idx) => (
                  <li
                    key={p.session_id}
                    className="flex items-center justify-between rounded-xl border border-slate-100 bg-surface px-3 py-2 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${
                          p.connected ? 'bg-emerald-600' : 'bg-slate-400'
                        }`}
                        aria-label={p.connected ? 'Online' : 'Disconnected'}
                      />
                      <span className="truncate font-semibold text-slate-900">
                        {idx + 1}. {p.display_name}
                      </span>
                      {p.is_host && (
                        <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-bold text-slate-800">
                          Host
                        </span>
                      )}
                      {p.answered && phase === 'question' && (
                        <span className="text-emerald-700" title="Answered">
                          ✓
                        </span>
                      )}
                    </div>
                    <span className="ml-2 font-mono font-bold text-slate-900">{p.score}</span>
                  </li>
                ))}
              </ul>
            </aside>
          </div>
        </section>
      )}
    </div>
  );
}
