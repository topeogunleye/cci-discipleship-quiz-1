//! Wire protocol for cohort quiz rooms. Every type here is the serde contract
//! between the Rust server and the TypeScript client in
//! `apps/web/src/lib/cohortClient.ts` — keep both sides in sync.

use serde::{Deserialize, Serialize};

/// A question as submitted at room creation. `answer_index` lives ONLY inside
/// the server actor; it is never serialized toward clients (see `ServerMsg`),
/// which is the structural anti-cheat guarantee.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct QuestionSpec {
    pub id: String,
    pub text: String,
    /// 2..=6 answer options.
    pub options: Vec<String>,
    /// Index into `options`; validated at room creation.
    pub answer_index: u32,
    /// Optional scripture reference shown with the reveal.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reference: Option<String>,
}

/// What clients may send over the WebSocket (after the join handshake).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub enum ClientMsg {
    Answer {
        question_index: u32,
        choice: u32,
    },
    HostStart,
    HostNext,
    HostPause,
    HostResume,
    HostAbort,
    Ping,
    Leave,
}

/// First message on the socket. `session_id` from a previous connection
/// restores the player's exact state (score, phase, timer offset) inside the
/// reconnect grace window.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct JoinMsg {
    pub display_name: String,
    /// Room host token returned by POST /api/rooms.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub host_token: Option<String>,
    /// Optional Supabase JWT — parsed for identity (`sub`) + expiry only;
    /// signature verification stays delegated to Supabase.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub token: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session_id: Option<String>,
}

/// Server → client messages. NOTE: no variant carries `answer_index` until the
/// `Reveal` phase, after the answer lock has closed.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ServerMsg {
    /// Reply to a successful join/reconnect.
    Joined {
        session_id: String,
        you: PlayerView,
        reconnected: bool,
    },
    /// Full authoritative snapshot (join, reconnect, or phase change fallback).
    RoomState {
        phase: &'static str,
        question_index: Option<u32>,
        /// Remaining ms on the active timer; null outside an active timer.
        remaining_ms: Option<i64>,
        question: Option<QuestionView>,
        players: Vec<PlayerView>,
        paused: bool,
    },
    /// A question opened. No correct answer is included.
    Question {
        index: u32,
        question: QuestionView,
        /// Server epoch ms when answering locks.
        ends_at_ms: i64,
        total_ms: i64,
    },
    /// Acknowledgement that the player's answer was recorded.
    AnswerAccepted {
        question_index: u32,
        /// Count of answers received so far for this question.
        answered_count: u32,
    },
    /// Answer window closed; correct answer and score deltas revealed.
    Reveal {
        index: u32,
        correct_index: u32,
        /// Per-player delta this round (only players who answered are listed
        /// with a delta > 0).
        deltas: Vec<ScoreDelta>,
        players: Vec<PlayerView>,
        reference: Option<String>,
    },
    Paused { paused: bool },
    Leaderboard { players: Vec<PlayerView> },
    /// Player left / was dropped after the grace window.
    PlayerLeft { session_id: String, display_name: String },
    /// Host aborted the room.
    Aborted,
    Ended { players: Vec<PlayerView> },
    Pong,
    Error { code: String, message: String },
}

/// Question view sent to clients — deliberately has no answer field.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuestionView {
    pub id: String,
    pub text: String,
    pub options: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlayerView {
    pub session_id: String,
    pub display_name: String,
    pub score: u64,
    pub connected: bool,
    pub is_host: bool,
    /// Whether this player has answered the current question (never WHAT they
    /// answered — that would leak correctness before the lock).
    pub answered: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScoreDelta {
    pub session_id: String,
    pub display_name: String,
    pub delta: i64,
    pub correct: bool,
}

/// Finalized summary flushed via POST /api/rooms/:code/flush.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionSummary {
    pub code: String,
    pub room_name: String,
    pub started_at_ms: i64,
    pub ended_at_ms: i64,
    pub question_count: u32,
    pub players: Vec<SummaryPlayer>,
    pub questions: Vec<SummaryQuestion>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SummaryPlayer {
    pub session_id: String,
    pub display_name: String,
    pub score: u64,
    pub correct_count: u32,
    pub answered_count: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SummaryQuestion {
    pub id: String,
    pub answered_count: u32,
    pub correct_count: u32,
}

/// Body for POST /api/rooms.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CreateRoom {
    pub name: String,
    pub questions: Vec<QuestionSpec>,
    /// Timer lengths in ms (defaults: 20000 question, 5000 reveal). Exposed so
    /// integration tests can run fast and hosts can tune pacing.
    #[serde(default)]
    pub question_ms: Option<u64>,
    #[serde(default)]
    pub reveal_ms: Option<u64>,
}
