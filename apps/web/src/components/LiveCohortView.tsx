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
  const [rankDeltas, setRankDeltas] = useState<Record<string, number>>({});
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
  const prevRanksRef = useRef<Record<string, number>>({});

  function updatePlayersWithRankDeltas(nextPlayers: PlayerView[]) {
    const sorted = [...nextPlayers].sort(
      (a, b) => b.score - a.score || a.display_name.localeCompare(b.display_name),
    );
    const prev = prevRanksRef.current;
    const nextRanks: Record<string, number> = {};
    const deltas: Record<string, number> = {};
    sorted.forEach((p, i) => {
      nextRanks[p.session_id] = i;
      if (typeof prev[p.session_id] === 'number') {
        deltas[p.session_id] = prev[p.session_id] - i; // positive means climbed up
      }
    });
    prevRanksRef.current = nextRanks;
    setRankDeltas(deltas);
    setPlayers(nextPlayers);
  }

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
    const id = window.setInterval(tick, 120);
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
    prevRanksRef.current = {};
    setRankDeltas({});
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
              updatePlayersWithRankDeltas(msg.players);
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
              updatePlayersWithRankDeltas(msg.players);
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
              updatePlayersWithRankDeltas(msg.players);
              break;
            case 'player_left':
              setPlayers((prev) => prev.filter((p) => p.session_id !== msg.session_id));
              break;
            case 'ended':
              setPhase('ended');
              updatePlayersWithRankDeltas(msg.players);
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
    if (isHost || phase !== 'question' || questionIndex === null || selectedChoice !== null) return;
    setSelectedChoice(choiceIdx);
    clientRef.current?.answer(questionIndex, choiceIdx);
    setQueueDepth(clientRef.current?.queueDepth() ?? 0);
  }

  function handleLeave() {
    clientRef.current?.close();
    clientRef.current = null;
    prevRanksRef.current = {};
    setRankDeltas({});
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
        setFlushStatus('Session summary is not ready yet.');
      } else {
        setFlushStatus(
          `Saved summary for ${res.players} participant(s) across ${res.questions} question(s).`,
        );
      }
    } catch (err) {
      setFlushStatus(err instanceof Error ? err.message : 'Could not save session summary.');
    }
  }

  const sortedPlayers = useMemo(
    () =>
      [...players].sort(
        (a, b) => b.score - a.score || a.display_name.localeCompare(b.display_name),
      ),
    [players],
  );
  // Exclude non-playing hosts from competitive rankings and the final podium.
  const competitors = useMemo(
    () => sortedPlayers.filter((p) => !p.is_host || p.score > 0),
    [sortedPlayers],
  );
  const hostOnlyPlayers = useMemo(
    () => sortedPlayers.filter((p) => p.is_host && p.score === 0),
    [sortedPlayers],
  );

  // Keyboard shortcuts 1-4 during live question (learners only)
  useEffect(() => {
    if (isHost || phase !== 'question' || !question || selectedChoice !== null) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('dialog, [role="dialog"]')) return;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }
      const idx = Number(e.key) - 1;
      if (idx >= 0 && idx < question.options.length) {
        handleSelectAnswer(idx);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isHost, phase, question, selectedChoice, questionIndex]);

  const revealRefs = revealData?.reference ? extractBibleReferences(revealData.reference) : [];

  // Broadcast studio countdown arc math (whole seconds — calm, flicker-free)
  const remainingSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
  const timerRatio = Math.max(0, Math.min(1, remainingMs / Math.max(1, totalMs)));
  const timerRadius = 34;
  const timerCirc = 2 * Math.PI * timerRadius;
  const timerDashOffset = timerCirc * (1 - timerRatio);
  const timerStroke =
    timerRatio > 0.45 ? '#7BA173' : timerRatio > 0.2 ? '#D9B15F' : '#E23D5D';

  const podiumPlayers = competitors.slice(0, 3);

  return (
    <div className="space-y-6" data-testid="live-cohort-view">
      {!activeCode ? (
        /* Broadcast Studio Pre-Show Console — Join CTA clears floating dock on 320×568 */
        <section className="relative overflow-hidden rounded-3xl border border-white/10 bg-[#191512] p-4 text-[#F3EDE4] shadow-paper-lg sm:p-8">
          {/* Ambient Studio Warm Crimson & Brass Glow */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full opacity-30 blur-3xl"
            style={{
              background: 'radial-gradient(circle, rgba(181,23,58,0.65) 0%, transparent 70%)',
            }}
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-24 left-12 h-64 w-64 rounded-full opacity-25 blur-3xl"
            style={{
              background: 'radial-gradient(circle, rgba(200,162,88,0.55) 0%, transparent 70%)',
            }}
          />

          <div className="relative flex flex-wrap items-start justify-between gap-3 border-b border-white/10 pb-3.5 sm:gap-4 sm:pb-6">
            <div>
              <div className="hidden items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1 font-mono text-[10px] font-semibold uppercase tracking-[0.2em] text-[#E6C67D] sm:inline-flex">
                <span className="h-1.5 w-1.5 rounded-full bg-brand" aria-hidden="true" />
                Broadcast Studio
              </div>
              <h2 className="font-serif text-2xl font-medium tracking-tight text-[#F3EDE4] sm:mt-3 sm:text-4xl">
                Live Cohort Rooms
              </h2>
              <p className="mt-1 hidden max-w-xl text-sm leading-relaxed text-[#CBC1B6] sm:block">
                Host a live group quiz from any CCI deck or enter your group&apos;s 6-character
                room code to study together in real time.
              </p>
            </div>

            <div
              className="flex rounded-full border border-white/10 bg-black/35 p-1"
              role="tablist"
              aria-label="Cohort mode"
            >
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'join'}
                data-testid="cohort-mode-join"
                onClick={() => setMode('join')}
                className={`inline-flex min-h-11 items-center rounded-full px-4 py-2 text-xs font-semibold transition-colors ${
                  mode === 'join'
                    ? 'bg-brand text-white shadow-seal'
                    : 'text-[#CBC1B6] hover:text-white'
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
                className={`inline-flex min-h-11 items-center rounded-full px-4 py-2 text-xs font-semibold transition-colors ${
                  mode === 'host'
                    ? 'bg-brand text-white shadow-seal'
                    : 'text-[#CBC1B6] hover:text-white'
                }`}
              >
                Host Room
              </button>
            </div>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="relative mt-4 rounded-2xl border border-brand/50 bg-brand/15 px-4 py-3 text-sm text-[#FFD2DA]"
            >
              {errorMsg}
            </div>
          )}

          {mode === 'join' ? (
            <form onSubmit={handleJoinSubmit} className="relative mt-4 space-y-3.5 sm:mt-6 sm:space-y-5">
              <label className="block text-[11px] font-semibold uppercase tracking-[0.14em] text-[#CBC1B6]">
                6-Character Room Code
                <input
                  type="text"
                  data-testid="cohort-join-code"
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                  placeholder="ABC123"
                  maxLength={12}
                  required
                  className="mt-1.5 block w-full max-w-sm rounded-2xl border border-[#C8A258]/45 bg-black/45 px-4 py-2.5 font-mono text-xl font-bold uppercase tracking-[0.26em] text-[#F3EDE4] placeholder:text-[#9F9387] focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand sm:mt-2 sm:px-5 sm:py-3.5 sm:text-2xl"
                />
              </label>

              <label className="block max-w-md text-[11px] font-semibold uppercase tracking-[0.14em] text-[#CBC1B6]">
                Your Display Name
                <input
                  type="text"
                  data-testid="cohort-display-name"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  maxLength={40}
                  required
                  className="mt-1.5 min-h-11 w-full rounded-xl border border-white/15 bg-white/[0.06] px-3.5 py-2 text-sm font-medium text-[#F3EDE4] placeholder:text-[#9F9387] focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand sm:mt-2 sm:py-2.5"
                />
              </label>

              <button
                type="submit"
                data-testid="cohort-join-submit"
                className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-brand px-7 py-2.5 text-sm font-semibold text-white shadow-seal transition-colors hover:bg-brand-dark sm:w-auto"
              >
                <span>Join Live Room</span>
                <span aria-hidden="true">→</span>
              </button>
            </form>
          ) : (
            <form onSubmit={handleCreateRoom} className="relative mt-4 space-y-4 sm:mt-6 sm:space-y-5">
              <div className="max-w-md">
                <label className="block text-[11px] font-semibold uppercase tracking-[0.14em] text-[#CBC1B6]">
                  Your Display Name
                  <input
                    type="text"
                    data-testid="cohort-display-name"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    maxLength={40}
                    required
                    className="mt-1.5 min-h-11 w-full rounded-xl border border-white/15 bg-white/[0.06] px-3.5 py-2 text-sm font-medium text-[#F3EDE4] placeholder:text-[#9F9387] focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand sm:mt-2 sm:py-2.5"
                  />
                </label>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-[11px] font-semibold uppercase tracking-[0.14em] text-[#CBC1B6]">
                  Room Name
                  <input
                    type="text"
                    data-testid="cohort-room-name"
                    value={roomName}
                    onChange={(e) => setRoomName(e.target.value)}
                    maxLength={80}
                    required
                    className="mt-2 w-full rounded-xl border border-white/15 bg-white/[0.06] px-3.5 py-2.5 text-sm text-[#F3EDE4] focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
                  />
                </label>
                <label className="block text-[11px] font-semibold uppercase tracking-[0.14em] text-[#CBC1B6]">
                  Study Deck
                  <select
                    data-testid="cohort-host-deck"
                    value={hostDeckId}
                    onChange={(e) => setHostDeckId(e.target.value)}
                    className="mt-2 w-full rounded-xl border border-white/15 bg-[#231E1B] px-3.5 py-2.5 text-sm text-[#F3EDE4] focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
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
                <label className="block text-[11px] font-semibold uppercase tracking-[0.14em] text-[#CBC1B6]">
                  Questions (<span className="font-mono text-[#E6C67D]">{questionCount}</span>)
                  <input
                    type="range"
                    min={1}
                    max={20}
                    value={questionCount}
                    onChange={(e) => setQuestionCount(Number(e.target.value))}
                    className="mt-3 w-full accent-brand"
                  />
                </label>
                <label className="block text-[11px] font-semibold uppercase tracking-[0.14em] text-[#CBC1B6]">
                  Seconds per question (
                  <span className="font-mono text-[#E6C67D]">{questionSeconds}s</span>)
                  <input
                    type="range"
                    min={5}
                    max={60}
                    step={5}
                    value={questionSeconds}
                    onChange={(e) => setQuestionSeconds(Number(e.target.value))}
                    className="mt-3 w-full accent-brand"
                  />
                </label>
              </div>
              <button
                type="submit"
                disabled={creating || !hostDeckId}
                data-testid="cohort-host-submit"
                className="inline-flex items-center gap-2 rounded-full bg-brand px-7 py-3 text-sm font-semibold text-white shadow-seal transition-colors hover:bg-brand-dark disabled:opacity-45"
              >
                {creating ? 'Spinning Up Studio…' : 'Create & Host Live Room'}
              </button>
            </form>
          )}

          {/* Accessible Advanced Connection Settings (Cohort Server URL & WebSocket Diagnostics) */}
          <details
            data-testid="cohort-advanced-settings"
            className="relative mt-6 border-t border-white/10 pt-4 text-xs text-[#CBC1B6]"
          >
            <summary className="inline-flex min-h-[36px] cursor-pointer select-none items-center rounded-lg py-1.5 font-semibold text-[#E6C67D] transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand">
              Advanced connection settings
            </summary>
            <div className="mt-3 max-w-md space-y-2 rounded-2xl border border-white/10 bg-black/30 p-4">
              <label className="block text-[11px] font-semibold uppercase tracking-[0.14em] text-[#CBC1B6]">
                Cohort Server URL
                <input
                  type="url"
                  data-testid="cohort-server-url"
                  value={serverUrl}
                  onChange={(e) => setServerUrl(e.target.value)}
                  placeholder="http://127.0.0.1:8080"
                  className="mt-2 w-full rounded-xl border border-white/15 bg-white/[0.06] px-3.5 py-2.5 font-mono text-xs text-[#F3EDE4] placeholder:text-[#9F9387] focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand"
                />
              </label>
              <p className="text-[11px] leading-relaxed text-[#9F9387]">
                Connects over live WebSocket to your group&apos;s room server. Change this only if
                your host gave you a custom server address.
              </p>
            </div>
          </details>
        </section>
      ) : (
        /* Active Broadcast Studio Shell */
        <section
          aria-label="Active live cohort room"
          data-testid="cohort-active-room"
          className="space-y-5"
        >
          {/* Broadcast Chyron Header with Oversized 6-Char Monospace Join Code Badge */}
          <div className="relative overflow-hidden rounded-3xl border border-white/10 bg-[#191512] p-5 text-[#F3EDE4] shadow-paper-lg sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-4">
                {/* Oversized Join Code Ticket Badge */}
                <div className="rounded-2xl border border-[#C8A258]/40 bg-black/45 px-5 py-3 shadow-inner">
                  <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.22em] text-[#E6C67D]">
                    Studio Code
                  </p>
                  <p
                    data-testid="cohort-active-code"
                    className="mt-0.5 font-mono text-3xl font-extrabold tracking-[0.22em] text-white sm:text-4xl"
                  >
                    {activeCode}
                  </p>
                </div>

                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      data-testid="cohort-connection-status"
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-mono text-[11px] font-semibold uppercase tracking-wider ${
                        status === 'connected'
                          ? 'border-[#6E8D67]/50 bg-[#6E8D67]/20 text-[#B4D6AC]'
                          : status === 'reconnecting' || status === 'connecting'
                            ? 'border-[#C8A258]/50 bg-[#C8A258]/20 text-[#E6C67D]'
                            : 'border-brand/50 bg-brand/20 text-[#FCA5B5]'
                      }`}
                    >
                      <span
                        className={`h-2 w-2 rounded-full ${
                          status === 'connected'
                            ? 'bg-[#7BA173]'
                            : status === 'reconnecting' || status === 'connecting'
                              ? 'animate-pulse bg-[#D9B15F]'
                              : 'bg-brand'
                        }`}
                      />
                      {status}
                      {queueDepth > 0 ? ` · ${queueDepth} queued` : ''}
                    </span>

                    {isHost && (
                      <span className="rounded-full bg-brand px-2.5 py-1 font-mono text-[10px] font-bold uppercase tracking-wider text-white">
                        Host Desk
                      </span>
                    )}
                  </div>

                  {you && (
                    <p className="text-xs text-[#CBC1B6]">
                      On air as <strong className="font-semibold text-white">{you.display_name}</strong>
                    </p>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleShareCode()}
                  className="rounded-full border border-white/20 bg-white/10 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-white/20"
                >
                  {shareFeedback || 'Share Code'}
                </button>
                <button
                  type="button"
                  onClick={handleLeave}
                  className="rounded-full border border-brand/50 bg-brand/15 px-4 py-2 text-xs font-semibold text-[#FCA5B5] transition-colors hover:bg-brand hover:text-white"
                >
                  Leave Room
                </button>
              </div>
            </div>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="rounded-2xl border border-brand/35 bg-crimson-soft px-4 py-3 text-sm text-crimson-text"
            >
              {errorMsg}
            </div>
          )}

          {/* Host Broadcast Control Desk */}
          {isHost && phase !== 'ended' && (
            <div
              aria-label="Host room controls"
              className="flex flex-wrap items-center gap-2.5 rounded-2xl border border-brand/30 bg-crimson-soft px-4 py-3"
            >
              <span className="mr-2 font-mono text-[11px] font-bold uppercase tracking-[0.16em] text-crimson-text">
                Director Desk
              </span>
              {phase === 'lobby' && (
                <button
                  type="button"
                  data-testid="cohort-host-start"
                  onClick={() => clientRef.current?.hostStart()}
                  className="rounded-full bg-brand px-5 py-1.5 text-xs font-semibold text-white shadow-seal transition-colors hover:bg-brand-dark"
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
                  className="rounded-full border border-edge bg-card px-4 py-1.5 text-xs font-semibold text-ink transition-colors hover:bg-subtle"
                >
                  {paused ? 'Resume' : 'Pause'}
                </button>
              )}
              {phase === 'reveal' && (
                <button
                  type="button"
                  data-testid="cohort-host-next"
                  onClick={() => clientRef.current?.hostNext()}
                  className="rounded-full bg-ink px-4 py-1.5 text-xs font-semibold text-canvas transition-colors hover:opacity-90"
                >
                  Next Question →
                </button>
              )}
              <button
                type="button"
                onClick={() => clientRef.current?.hostAbort()}
                className="ml-auto rounded-full border border-brand/40 bg-card px-3.5 py-1.5 text-xs font-semibold text-crimson-text transition-colors hover:bg-brand hover:text-white"
              >
                Abort
              </button>
            </div>
          )}

          <div className="grid gap-6 lg:grid-cols-12">
            {/* Broadcast Main Stage (8 cols) */}
            <div className="relative overflow-hidden rounded-3xl border border-white/10 bg-[#1B1714] p-6 text-[#F3EDE4] shadow-paper-lg sm:p-8 lg:col-span-8">
              {phase === 'lobby' && (
                <div data-testid="cohort-phase-lobby" className="py-10 text-center">
                  <span className="inline-flex items-center gap-2 rounded-full border border-[#C8A258]/40 bg-[#C8A258]/15 px-3.5 py-1 font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-[#E6C67D]">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#E6C67D]" />
                    Green Room Open
                  </span>
                  <h3 className="mt-4 font-serif text-3xl font-medium text-[#F3EDE4]">
                    Waiting for {isHost ? 'you to roll the session' : 'the host to begin'}
                  </h3>
                  <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-[#CBC1B6]">
                    <strong className="font-mono text-white">{players.length}</strong> participant
                    {players.length === 1 ? '' : 's'} tuned in. Share code{' '}
                    <strong className="rounded bg-white/10 px-2 py-0.5 font-mono text-[#E6C67D]">
                      {activeCode}
                    </strong>{' '}
                    with your group.
                  </p>
                </div>
              )}

              {phase === 'question' && question && (
                <div data-testid="cohort-phase-question" className="animate-card-reveal">
                  {/* Question Header + Animated Studio Countdown Arc */}
                  <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-5">
                    <div>
                      <span className="inline-flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-[#E6C67D]">
                        <span className="h-2 w-2 rounded-full bg-brand" aria-hidden="true" />
                        Question {String((questionIndex ?? 0) + 1).padStart(2, '0')}
                        {paused ? ' · PAUSED' : ' · LIVE'}
                      </span>
                      <p className="mt-1 font-mono text-xs text-[#9F9387]">
                        {isHost
                          ? `${answeredCount} of ${competitors.length} learners answered · Host preview`
                          : `${answeredCount} locked in · Press 1–${question.options.length}`}
                      </p>
                    </div>

                    {/* Animated SVG Countdown Arc */}
                    <div className="relative flex h-20 w-20 shrink-0 items-center justify-center">
                      <svg
                        className="h-20 w-20 -rotate-90"
                        viewBox="0 0 80 80"
                        role="img"
                        aria-label={`${remainingSeconds} seconds remaining`}
                      >
                        <circle
                          cx="40"
                          cy="40"
                          r={timerRadius}
                          fill="none"
                          stroke="rgba(255,245,230,0.12)"
                          strokeWidth="5"
                        />
                        <circle
                          cx="40"
                          cy="40"
                          r={timerRadius}
                          fill="none"
                          stroke={timerStroke}
                          strokeWidth="5"
                          strokeLinecap="round"
                          strokeDasharray={timerCirc}
                          strokeDashoffset={timerDashOffset}
                          className="transition-[stroke-dashoffset,stroke] duration-150 linear"
                        />
                      </svg>
                      <span
                        data-testid="cohort-timer-seconds"
                        className="absolute font-mono text-base font-bold text-white"
                      >
                        {remainingSeconds}s
                      </span>
                    </div>
                  </div>

                  <h3 className="mt-6 font-serif text-2xl font-medium leading-snug text-[#F3EDE4] sm:text-[26px]">
                    {question.text}
                  </h3>

                  {/* 2x2 Broadcast Answer Tiles (read-only preview for Host; interactive buttons for Learners) */}
                  <div className="mt-6 grid gap-3 sm:grid-cols-2">
                    {question.options.map((opt, idx) => {
                      const letter = String.fromCharCode(65 + idx);
                      const chosen = selectedChoice === idx;
                      if (isHost) {
                        return (
                          <div
                            key={idx}
                            data-testid={`cohort-host-option-${idx}`}
                            className="flex items-start gap-3 rounded-2xl border border-white/12 bg-white/[0.04] p-4 text-left text-sm text-[#F3EDE4]"
                          >
                            <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-white/20 bg-black/35 font-mono text-xs font-bold text-[#E6C67D]">
                              {letter}
                            </span>
                            <span className="leading-relaxed">{opt}</span>
                          </div>
                        );
                      }
                      return (
                        <button
                          key={idx}
                          type="button"
                          data-testid={`cohort-option-${idx}`}
                          disabled={selectedChoice !== null}
                          onClick={() => handleSelectAnswer(idx)}
                          className={`group flex min-h-12 items-start gap-3 rounded-2xl border p-4 text-left text-sm transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
                            chosen
                              ? 'border-brand bg-brand/25 font-semibold text-white shadow-seal'
                              : 'border-white/12 bg-white/[0.04] text-[#F3EDE4] hover:border-[#C8A258]/60 hover:bg-white/[0.08] disabled:opacity-65'
                          }`}
                        >
                          <span
                            className={`mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border font-mono text-xs font-bold ${
                              chosen
                                ? 'border-brand bg-brand text-white'
                                : 'border-white/20 bg-black/35 text-[#E6C67D]'
                            }`}
                          >
                            {letter}
                          </span>
                          <span className="leading-relaxed">{opt}</span>
                        </button>
                      );
                    })}
                  </div>

                  {isHost && (
                    <p
                      role="status"
                      data-testid="cohort-host-preview-note"
                      className="mt-4 inline-flex items-center gap-2 rounded-full border border-[#C8A258]/40 bg-[#C8A258]/15 px-3.5 py-1.5 text-xs font-semibold text-[#E6C67D]"
                    >
                      <span>Host preview — learners are answering on their devices</span>
                    </p>
                  )}

                  {selectedChoice !== null && (
                    <p
                      role="status"
                      aria-live="polite"
                      className="mt-4 inline-flex items-center gap-2 rounded-full border border-[#6E8D67]/40 bg-[#6E8D67]/20 px-3.5 py-1.5 text-xs font-semibold text-[#B4D6AC]"
                    >
                      <span>✓</span>
                      <span>Answer locked in! Standing by for studio reveal…</span>
                    </p>
                  )}
                </div>
              )}

              {phase === 'reveal' && question && revealData && (
                <div data-testid="cohort-phase-reveal" className="animate-card-reveal space-y-5">
                  <div className="flex items-center justify-between border-b border-white/10 pb-3">
                    <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-[#B4D6AC]">
                      Official Answer Reveal
                    </p>
                    <span className="font-mono text-xs text-[#9F9387]">
                      Q{String((questionIndex ?? 0) + 1).padStart(2, '0')}
                    </span>
                  </div>

                  <h3 className="font-serif text-2xl font-medium leading-snug text-[#F3EDE4]">
                    {question.text}
                  </h3>

                  <div className="space-y-2.5">
                    {question.options.map((opt, idx) => {
                      const isCorrect = idx === revealData.correctIndex;
                      const isYours = idx === selectedChoice;
                      return (
                        <div
                          key={idx}
                          className={`flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-sm transition-all ${
                            isCorrect
                              ? 'border-[#6E8D67] bg-[#6E8D67]/25 font-semibold text-white'
                              : isYours
                                ? 'border-brand/70 bg-brand/20 text-[#FFD2DA]'
                                : 'border-white/8 bg-white/[0.03] text-[#9F9387]'
                          }`}
                        >
                          <span className="flex items-start gap-2.5">
                            <span className="font-mono font-bold">
                              {String.fromCharCode(65 + idx)}.
                            </span>
                            <span>{opt}</span>
                          </span>
                          {isCorrect && (
                            <span className="shrink-0 rounded-full bg-[#5B7355] px-2.5 py-0.5 font-mono text-xs font-bold text-white">
                              ✓ Correct
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {revealRefs.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <span className="font-mono text-[11px] uppercase tracking-wider text-[#9F9387]">
                        Scripture
                      </span>
                      {revealRefs.map((ref) => (
                        <button
                          key={ref}
                          type="button"
                          onClick={() => onOpenBibleRef(ref)}
                          className="rounded-full border border-[#C8A258]/40 bg-[#C8A258]/15 px-3 py-1 text-xs font-semibold text-[#E6C67D] transition-colors hover:bg-[#C8A258] hover:text-[#161311]"
                        >
                          § {ref}
                        </button>
                      ))}
                    </div>
                  )}

                  {revealData.deltas.length > 0 && (
                    <div className="rounded-2xl border border-white/10 bg-black/30 p-4">
                      <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-[#9F9387]">
                        Points Earned This Round
                      </p>
                      <div className="mt-2.5 flex flex-wrap gap-2">
                        {revealData.deltas.map((d) => (
                          <span
                            key={d.session_id}
                            className={`rounded-full px-3 py-1 font-mono text-xs font-semibold ${
                              d.correct
                                ? 'bg-[#6E8D67]/25 text-[#B4D6AC]'
                                : 'bg-white/10 text-[#CBC1B6]'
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
                <div data-testid="cohort-phase-ended" className="animate-card-reveal space-y-6 py-4 text-center">
                  <div>
                    <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-[#E6C67D]">
                      Broadcast Complete
                    </p>
                    <h3 className="mt-1 font-serif text-3xl font-medium text-[#F3EDE4]">
                      Final Cohort Podium
                    </h3>
                  </div>

                  {/* Top-3 Podium Stage */}
                  {podiumPlayers.length > 0 && (
                    <div className="mx-auto grid max-w-lg grid-cols-3 items-end gap-3 pt-2">
                      {[1, 0, 2].map((podiumIdx) => {
                        const player = podiumPlayers[podiumIdx];
                        if (!player) return <div key={podiumIdx} />;
                        const isFirst = podiumIdx === 0;
                        const medal =
                          podiumIdx === 0 ? '1st' : podiumIdx === 1 ? '2nd' : '3rd';
                        return (
                          <div
                            key={player.session_id}
                            className={`rounded-2xl border p-3.5 text-center ${
                              isFirst
                                ? 'border-[#C8A258]/60 bg-[#C8A258]/15 pb-6'
                                : 'border-white/10 bg-white/[0.05] pb-4'
                            }`}
                          >
                            <span
                              className={`inline-block rounded-full px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${
                                isFirst
                                  ? 'bg-[#C8A258] text-[#161311]'
                                  : 'bg-white/15 text-[#E5DDD3]'
                              }`}
                            >
                              {medal}
                            </span>
                            <p className="mt-2 truncate text-sm font-semibold text-white">
                              {player.display_name}
                            </p>
                            <p className="mt-1 font-mono text-base font-bold text-[#E6C67D]">
                              {player.score}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {competitors.length > 0 ? (
                    <div className="mx-auto max-w-md space-y-2 text-left">
                      {competitors.map((p, i) => (
                        <div
                          key={p.session_id}
                          className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.04] px-4 py-2.5 text-sm"
                        >
                          <span className="font-semibold text-[#F3EDE4]">
                            <span className="mr-2 font-mono text-xs text-[#9F9387]">#{i + 1}</span>
                            {p.display_name}
                          </span>
                          <span className="font-mono font-bold text-[#E6C67D]">{p.score} pts</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-sm text-[#CBC1B6]">
                      No learner scores were recorded in this session.
                    </p>
                  )}

                  {isHost && (
                    <div className="pt-2">
                      <button
                        type="button"
                        onClick={() => void handleFlushSummary()}
                        className="rounded-full bg-brand px-6 py-2.5 text-xs font-semibold text-white shadow-seal transition-colors hover:bg-brand-dark"
                      >
                        Save Session Summary
                      </button>
                      {flushStatus && (
                        <p className="mt-2 text-xs font-medium text-[#CBC1B6]">{flushStatus}</p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Live Podium Leaderboard & Roster (4 cols) */}
            <aside
              aria-label="Live cohort participants"
              className="index-card-surface rounded-3xl p-5 lg:col-span-4"
            >
              <div className="flex items-center justify-between border-b border-hairline pb-3">
                <div>
                  <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-muted">
                    Live Standings
                  </p>
                  <h3 className="mt-0.5 font-serif text-lg font-medium text-ink">
                    Participants ({sortedPlayers.length})
                  </h3>
                </div>
                <span className="rounded-full bg-brass-soft px-2.5 py-0.5 font-mono text-[10px] font-semibold text-brass-text">
                  PTS
                </span>
              </div>

              <ul className="mt-3.5 space-y-2">
                {competitors.map((p, idx) => {
                  const delta = rankDeltas[p.session_id] ?? 0;
                  const isTopThree = idx < 3 && p.score > 0;
                  return (
                    <li
                      key={p.session_id}
                      className={`flex items-center justify-between rounded-2xl border px-3.5 py-2.5 text-xs transition-all duration-200 ${
                        isTopThree
                          ? 'border-brass/35 bg-brass-soft/60'
                          : 'border-hairline bg-inset'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span
                          className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-[10px] font-bold ${
                            idx === 0 && p.score > 0
                              ? 'bg-brass text-white'
                              : 'bg-subtle text-ink-secondary'
                          }`}
                        >
                          {idx + 1}
                        </span>
                        <span
                          className={`h-2 w-2 shrink-0 rounded-full ${
                            p.connected ? 'bg-olive' : 'bg-ink-muted/40'
                          }`}
                          aria-label={p.connected ? 'Online' : 'Disconnected'}
                        />
                        <span className="truncate font-semibold text-ink">{p.display_name}</span>
                        {p.answered && phase === 'question' && (
                          <span className="text-olive-text" title="Answered">
                            ✓
                          </span>
                        )}
                      </div>

                      <div className="ml-2 flex shrink-0 items-center gap-1.5">
                        {delta > 0 && (
                          <span className="rounded-full bg-olive-soft px-1.5 py-0.5 font-mono text-[10px] font-bold text-olive-text">
                            ↑{delta}
                          </span>
                        )}
                        {delta < 0 && (
                          <span className="rounded-full bg-crimson-soft px-1.5 py-0.5 font-mono text-[10px] font-bold text-crimson-text">
                            ↓{Math.abs(delta)}
                          </span>
                        )}
                        <span className="font-mono font-bold text-ink">{p.score}</span>
                      </div>
                    </li>
                  );
                })}
                {hostOnlyPlayers.map((p) => (
                  <li
                    key={p.session_id}
                    className="flex items-center justify-between rounded-2xl border border-dashed border-hairline bg-inset/60 px-3.5 py-2.5 text-xs"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-crimson-soft font-mono text-[10px] font-bold text-crimson-text"
                        aria-hidden="true"
                      >
                        ★
                      </span>
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${
                          p.connected ? 'bg-olive' : 'bg-ink-muted/40'
                        }`}
                        aria-label={p.connected ? 'Online' : 'Disconnected'}
                      />
                      <span className="truncate font-semibold text-ink">{p.display_name}</span>
                    </div>
                    <span className="shrink-0 rounded-full bg-crimson-soft px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-crimson-text">
                      Host
                    </span>
                  </li>
                ))}
              </ul>

              <details
                data-testid="cohort-connection-details"
                className="mt-4 border-t border-hairline pt-3 text-xs text-ink-secondary"
              >
                <summary className="cursor-pointer select-none rounded-lg py-1 font-semibold text-ink-muted transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand">
                  Connection details
                </summary>
                <dl className="mt-2 space-y-1 rounded-xl border border-hairline bg-inset p-3 font-mono text-[11px]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <dt className="text-ink-muted">Transport</dt>
                    <dd className="text-ink">WebSocket ({status})</dd>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <dt className="text-ink-muted">Server</dt>
                    <dd className="truncate text-ink">{serverUrl}</dd>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <dt className="text-ink-muted">Queued msgs</dt>
                    <dd className="text-ink">{queueDepth}</dd>
                  </div>
                </dl>
              </details>
            </aside>
          </div>
        </section>
      )}
    </div>
  );
}
