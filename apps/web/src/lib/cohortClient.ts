/**
 * cohortClient.ts — typed WebSocket client for cohort quiz rooms
 * (crates/cohort-server). Reconnects with exponential backoff and restores
 * the exact room state via the server's session_id + RoomState snapshot;
 * answers submitted while offline are queued and replayed on reconnect.
 */

// ---------------------------------------------------------------------------
// Wire types — mirror crates/cohort-server/src/protocol.rs exactly.
// ---------------------------------------------------------------------------

export interface QuestionView {
  id: string;
  text: string;
  options: string[];
}

export interface PlayerView {
  session_id: string;
  display_name: string;
  score: number;
  connected: boolean;
  is_host: boolean;
  answered: boolean;
}

export interface ScoreDelta {
  session_id: string;
  display_name: string;
  delta: number;
  correct: boolean;
}

export interface QuestionSpec {
  id: string;
  text: string;
  options: string[];
  answer_index: number;
  reference?: string | null;
}

export interface CreateRoomResult {
  code: string;
  host_token: string;
  ws_path: string;
}

export interface SessionSummary {
  code: string;
  room_name: string;
  started_at_ms: number;
  ended_at_ms: number;
  question_count: number;
  players: Array<{
    session_id: string;
    display_name: string;
    score: number;
    correct_count: number;
    answered_count: number;
  }>;
  questions: Array<{ id: string; answered_count: number; correct_count: number }>;
}

export type ServerMsg =
  | { type: "joined"; session_id: string; you: PlayerView; reconnected: boolean }
  | {
      type: "room_state";
      phase: "lobby" | "question" | "reveal" | "ended";
      question_index: number | null;
      remaining_ms: number | null;
      question: QuestionView | null;
      players: PlayerView[];
      paused: boolean;
    }
  | {
      type: "question";
      index: number;
      question: QuestionView;
      ends_at_ms: number;
      total_ms: number;
    }
  | { type: "answer_accepted"; question_index: number; answered_count: number }
  | {
      type: "reveal";
      index: number;
      correct_index: number;
      deltas: ScoreDelta[];
      players: PlayerView[];
      reference: string | null;
    }
  | { type: "paused"; paused: boolean }
  | { type: "leaderboard"; players: PlayerView[] }
  | { type: "player_left"; session_id: string; display_name: string }
  | { type: "aborted" }
  | { type: "ended"; players: PlayerView[] }
  | { type: "pong" }
  | { type: "error"; code: string; message: string };

export type ClientMsg =
  | { type: "answer"; question_index: number; choice: number }
  | { type: "host_start" }
  | { type: "host_next" }
  | { type: "host_pause" }
  | { type: "host_resume" }
  | { type: "host_abort" }
  | { type: "ping" }
  | { type: "leave" };

export interface JoinOptions {
  display_name: string;
  /** Host token from CreateRoomResult; required to control the room. */
  host_token?: string;
  /** Optional Supabase JWT (identity only; the server reads `sub`). */
  token?: string;
}

// ---------------------------------------------------------------------------
// REST helpers
// ---------------------------------------------------------------------------

/** Create a room server-side. Returns the join code + host token. */
export async function createRoom(
  baseUrl: string,
  name: string,
  questions: QuestionSpec[],
  opts?: { question_ms?: number; reveal_ms?: number }
): Promise<CreateRoomResult> {
  const res = await fetch(`${baseUrl.replace(/\/$/, "")}/api/rooms`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name, questions, ...opts }),
  });
  if (!res.ok) throw new Error(`createRoom failed: ${res.status} ${await res.text()}`);
  return (await res.json()) as CreateRoomResult;
}

/** Flush a finalized room summary. Returns null when not yet finalized (409). */
export async function flushRoom(
  baseUrl: string,
  code: string,
  cohortId?: string
): Promise<{ accepted: boolean; forwarded: boolean; players: number; questions: number } | null> {
  const res = await fetch(`${baseUrl.replace(/\/$/, "")}/api/rooms/${code}/flush`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(cohortId ? { cohort_id: cohortId } : {}),
  });
  if (res.status === 409) return null;
  if (!res.ok) throw new Error(`flushRoom failed: ${res.status}`);
  return res.json();
}

// ---------------------------------------------------------------------------
// CohortClient
// ---------------------------------------------------------------------------

export interface CohortClientHooks {
  /** Called on every decoded server message. */
  onMessage?: (msg: ServerMsg) => void;
  /** Called whenever connection status changes. */
  onStatusChange?: (status: CohortStatus) => void;
  /** Called when a queued answer is dropped (stale question) after reconnect. */
  onAnswerDropped?: (questionIndex: number) => void;
}

export type CohortStatus =
  | "idle"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "closed";

/** Backoff schedule (ms) before the nth reconnect attempt. */
const BACKOFF_MS = [0, 500, 1000, 2000, 4000, 8000, 16000, 30000];

/** Reconnect only while phase changes matter; give up after this many tries. */
const MAX_RECONNECT_ATTEMPTS = 8;

export class CohortClient {
  private ws: WebSocket | null = null;
  private status: CohortStatus = "idle";
  private sessionId: string | null = null;
  private queue: ClientMsg[] = [];
  private attempts = 0;
  private closedByUser = false;
  private outSeq = 0;
  private hooks: CohortClientHooks;

  constructor(
    private baseUrl: string,
    private code: string,
    private join: JoinOptions,
    hooks: CohortClientHooks = {}
  ) {
    this.hooks = hooks;
  }

  statusNow(): CohortStatus {
    return this.status;
  }

  sessionIdNow(): string | null {
    return this.sessionId;
  }

  /** Number of messages buffered while offline. */
  queueDepth(): number {
    return this.queue.length;
  }

  setStatus(s: CohortStatus): void {
    if (this.status !== s) {
      this.status = s;
      this.hooks.onStatusChange?.(s);
    }
  }

  connect(): void {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    this.closedByUser = false;
    this.setStatus(this.attempts === 0 ? "connecting" : "reconnecting");
    const url = `${this.baseUrl.replace(/\/$/, "").replace(/^http/, "ws")}/ws/rooms/${this.code}`;
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = () => {
      const joinFrame = {
        display_name: this.join.display_name,
        ...(this.join.host_token ? { host_token: this.join.host_token } : {}),
        ...(this.join.token ? { token: this.join.token } : {}),
        ...(this.sessionId ? { session_id: this.sessionId } : {}),
      };
      ws.send(JSON.stringify(joinFrame));
    };

    ws.onmessage = (ev) => {
      let msg: ServerMsg;
      try {
        msg = JSON.parse(typeof ev.data === "string" ? ev.data : String(ev.data)) as ServerMsg;
      } catch {
        return;
      }
      if (msg.type === "joined") {
        this.sessionId = msg.session_id;
        this.attempts = 0;
        this.setStatus("connected");
        this.flushQueue();
      } else if (msg.type === "error" && msg.code === "join_rejected") {
        // Session no longer exists (evicted past grace window). Start fresh
        // without a session_id on the next attempt.
        this.sessionId = null;
      }
      this.hooks.onMessage?.(msg);
    };

    ws.onclose = () => {
      this.ws = null;
      if (this.closedByUser) {
        this.setStatus("closed");
        return;
      }
      this.scheduleReconnect();
    };

    ws.onerror = () => {
      // onclose follows; nothing to do here.
    };
  }

  private scheduleReconnect(): void {
    if (this.closedByUser) return;
    if (this.attempts >= MAX_RECONNECT_ATTEMPTS) {
      this.setStatus("closed");
      return;
    }
    const delay = BACKOFF_MS[Math.min(this.attempts, BACKOFF_MS.length - 1)];
    this.attempts += 1;
    this.setStatus("reconnecting");
    setTimeout(() => this.connect(), delay);
  }

  /** Drain queued messages after a successful reconnect. */
  private flushQueue(): void {
    const pending = this.queue.splice(0, this.queue.length);
    for (const msg of pending) {
      this.send(msg, false);
    }
  }

  /**
   * Send a message. When offline, answers are queued and replayed on
   * reconnect; the server rejects stale ones ("stale_question") and the
   * queue stays correct for the current round.
   */
  send(msg: ClientMsg, queueWhenOffline = true): void {
    if (msg.type === "answer" && this.queue.length >= 32) {
      // Never let the offline queue grow unbounded on flaky networks.
      this.queue.shift();
      this.hooks.onAnswerDropped?.(-1);
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    } else if (queueWhenOffline && (msg.type === "answer" || msg.type.startsWith("host_"))) {
      this.queue.push(msg);
    }
  }

  answer(questionIndex: number, choice: number): void {
    this.send({ type: "answer", question_index: questionIndex, choice });
  }

  hostStart(): void {
    this.send({ type: "host_start" });
  }

  hostNext(): void {
    this.send({ type: "host_next" });
  }

  hostPause(): void {
    this.send({ type: "host_pause" });
  }

  hostResume(): void {
    this.send({ type: "host_resume" });
  }

  hostAbort(): void {
    this.send({ type: "host_abort" });
  }

  ping(): void {
    this.send({ type: "ping" }, false);
  }

  close(): void {
    this.closedByUser = true;
    if (this.ws) {
      try {
        this.ws.send(JSON.stringify({ type: "leave" }));
      } catch {
        /* socket already gone */
      }
      this.ws.close();
      this.ws = null;
    }
    this.setStatus("closed");
  }

  /** Monotonic local sequence for debugging/logging (not sent on the wire). */
  nextSeq(): number {
    return ++this.outSeq;
  }
}
