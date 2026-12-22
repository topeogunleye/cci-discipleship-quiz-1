//! Room actor: one tokio task owns one room's entire state. All mutation flows
//! through `RoomCommand`s over an mpsc channel, so there are no shared
//! mutexes and no cross-task data races. The actor fans outbound messages
//! out itself, preserving per-room ordering.
//!
//! State machine: Lobby → Question → Reveal → Question → … → Ended.
//! Answer correctness and `answer_index` live only inside the actor until the
//! Reveal message, which is the structural anti-cheat guarantee.

use std::collections::HashMap;
use std::time::{Duration, Instant};

use tokio::sync::{mpsc, oneshot};
use tokio::time::sleep_until;

use crate::protocol::{
    PlayerView, QuestionSpec, QuestionView, ScoreDelta, ServerMsg, SessionSummary, SummaryPlayer,
    SummaryQuestion,
};

/// How long a dropped socket's session stays reclaimable before eviction.
pub const RECONNECT_GRACE: Duration = Duration::from_secs(30);

const SCORING_BASE: i64 = 100;
const SCORING_SPEED_BONUS: i64 = 50;

#[derive(Debug)]
pub enum RoomCommand {
    Attach {
        session_id: Option<String>,
        display_name: String,
        /// Outbound channel for this connection; the actor holds it until the
        /// socket drops.
        tx: mpsc::UnboundedSender<ServerMsg>,
        reply: oneshot::Sender<Result<AttachOk, String>>,
    },
    Answer {
        session_id: String,
        question_index: u32,
        choice: u32,
        reply: oneshot::Sender<Result<(), String>>,
    },
    Control {
        session_id: String,
        action: ControlAction,
        reply: oneshot::Sender<Result<(), String>>,
    },
    /// Socket closed (possibly a transient mobile drop).
    Disconnect { session_id: String },
    /// Send an authoritative RoomState snapshot to one connection (join /
    /// reconnect restores exact phase, timer offset, and score).
    Snapshot { session_id: String },
    /// Snapshot for the REST flush endpoint.
    Summary { reply: oneshot::Sender<Option<SessionSummary>> },
}

#[derive(Debug)]
pub struct AttachOk {
    pub session_id: String,
    pub reconnected: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ControlAction {
    Start,
    Next,
    Pause,
    Resume,
    Abort,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Phase {
    Lobby,
    Question,
    Reveal,
    Ended,
}

impl Phase {
    pub fn as_str(self) -> &'static str {
        match self {
            Phase::Lobby => "lobby",
            Phase::Question => "question",
            Phase::Reveal => "reveal",
            Phase::Ended => "ended",
        }
    }
}

impl Player {
    fn view(&self, sid: &str, answered: bool, is_host: bool) -> PlayerView {
        PlayerView {
            session_id: sid.to_string(),
            display_name: self.display_name.clone(),
            score: self.score.max(0) as u64,
            connected: self.tx.is_some(),
            is_host,
            answered,
        }
    }
}

struct Player {
    display_name: String,
    score: i64,
    tx: Option<mpsc::UnboundedSender<ServerMsg>>,
    /// Set when the socket drops; drives grace-window eviction.
    disconnected_at: Option<Instant>,
    correct_count: u32,
    answered_count: u32,
}

/// In-flight answers for the active question. Correctness is computed on
/// submit but only broadcast at reveal time.
struct PendingAnswers {
    /// session_id -> (choice, correct, elapsed_ms)
    entries: HashMap<String, (u32, bool, i64)>,
}

impl PendingAnswers {
    fn new() -> Self {
        Self { entries: HashMap::new() }
    }
}

pub struct RoomActor {
    pub code: String,
    pub room_name: String,
    question_ms: u64,
    reveal_ms: u64,
    questions: Vec<QuestionSpec>,
    players: HashMap<String, Player>,
    /// Insertion order for deterministic listing; first entry is the host.
    order: Vec<String>,
    phase: Phase,
    current_index: Option<u32>,
    paused: bool,
    /// Instant the active Question/Reveal phase fires.
    phase_deadline: Option<Instant>,
    /// Remaining question ms, cached while paused.
    paused_remaining_ms: Option<i64>,
    /// Wall-clock ends_at for the active question (epoch ms), for clients.
    ends_at_ms: i64,
    /// Total ms of the active question timer (speed-weight denominator).
    question_total_ms: i64,
    answers: PendingAnswers,
    /// Per-round (answered_count, correct_count).
    round_stats: Vec<(u32, u32)>,
    started_at_ms: Option<i64>,
    ended_at_ms: Option<i64>,
}

impl RoomActor {
    pub fn new(
        code: String,
        room_name: String,
        question_ms: u64,
        reveal_ms: u64,
        questions: Vec<QuestionSpec>,
    ) -> Self {
        let n = questions.len();
        RoomActor {
            code,
            room_name,
            question_ms,
            reveal_ms,
            questions,
            players: HashMap::new(),
            order: vec![],
            phase: Phase::Lobby,
            current_index: None,
            paused: false,
            phase_deadline: None,
            paused_remaining_ms: None,
            ends_at_ms: 0,
            question_total_ms: question_ms as i64,
            answers: PendingAnswers::new(),
            round_stats: vec![(0, 0); n],
            started_at_ms: None,
            ended_at_ms: None,
        }
    }

    /// Spawn the actor task; returns its command channel.
    pub fn spawn(self) -> mpsc::UnboundedSender<RoomCommand> {
        let (tx, rx) = mpsc::unbounded_channel();
        tokio::spawn(self.run(rx));
        tx
    }

    async fn run(mut self, mut rx: mpsc::UnboundedReceiver<RoomCommand>) {
        loop {
            enum Wake {
                Command(Option<RoomCommand>),
                Deadline,
            }
            let wake = match self.phase_deadline {
                Some(deadline) => {
                    tokio::select! {
                        cmd = rx.recv() => Wake::Command(cmd),
                        _ = sleep_until(tokio::time::Instant::from_std(deadline)) => Wake::Deadline,
                    }
                }
                None => Wake::Command(rx.recv().await),
            };
            match wake {
                Wake::Command(None) => break, // all room senders dropped
                Wake::Command(Some(cmd)) => self.on_command(cmd).await,
                Wake::Deadline => self.on_deadline().await,
            }
        }
    }

    async fn on_command(&mut self, cmd: RoomCommand) {
        match cmd {
            RoomCommand::Attach { session_id, display_name, tx, reply } => {
                let _ = reply.send(self.attach(session_id, &display_name, tx));
            }
            RoomCommand::Answer { session_id, question_index, choice, reply } => {
                let _ = reply.send(self.answer(&session_id, question_index, choice));
            }
            RoomCommand::Control { session_id, action, reply } => {
                let _ = reply.send(self.control(&session_id, action));
            }
            RoomCommand::Disconnect { session_id } => self.disconnect(&session_id),
            RoomCommand::Snapshot { session_id } => self.send_snapshot(&session_id),
            RoomCommand::Summary { reply } => {
                let _ = reply.send(self.finalized_summary());
            }
        }
    }

    async fn on_deadline(&mut self) {
        let now = Instant::now();
        self.evict_expired(now);
        if self.paused {
            self.phase_deadline = None;
            return;
        }
        match self.phase {
            Phase::Question if self.phase_deadline.map(|d| now >= d).unwrap_or(false) => self.reveal_now(),
            Phase::Reveal if self.phase_deadline.map(|d| now >= d).unwrap_or(false) => self.begin_question_or_end(),
            _ => self.phase_deadline = None,
        }
    }

    fn evict_expired(&mut self, now: Instant) {
        let expired: Vec<String> = self
            .players
            .iter()
            .filter(|(_, p)| {
                p.disconnected_at
                    .map(|t| now.duration_since(t) > RECONNECT_GRACE)
                    .unwrap_or(false)
            })
            .map(|(sid, _)| sid.clone())
            .collect();
        for sid in expired {
            if let Some(p) = self.players.remove(&sid) {
                tracing::info!(room = %self.code, sid = %sid, name = %p.display_name, "evicted after reconnect grace window");
            }
            self.order.retain(|s| s != &sid);
        }
    }

    fn host_sid(&self) -> Option<&str> {
        self.order.first().map(|s| s.as_str())
    }

    fn attach(
        &mut self,
        session_id: Option<String>,
        display_name: &str,
        tx: mpsc::UnboundedSender<ServerMsg>,
    ) -> Result<AttachOk, String> {
        if let Some(sid) = session_id {
            // Reconnect: restore this session's score/phase context. The score
            // and counts were never lost — they live in the actor, and the
            // client receives a full RoomState snapshot right after Joined.
            match self.players.get_mut(&sid) {
                Some(p) => {
                    p.tx = Some(tx);
                    p.disconnected_at = None;
                    Ok(AttachOk { session_id: sid, reconnected: true })
                }
                None => Err("session_not_found".into()),
            }
        } else {
            if self.phase == Phase::Ended {
                return Err("room_ended".into());
            }
            if self.players.len() >= 200 {
                return Err("room_full".into());
            }
            let sid = crate::new_session_id();
            self.players.insert(
                sid.clone(),
                Player {
                    display_name: display_name.to_string(),
                    score: 0,
                    tx: Some(tx),
                    disconnected_at: None,
                    correct_count: 0,
                    answered_count: 0,
                },
            );
            self.order.push(sid.clone());
            Ok(AttachOk { session_id: sid, reconnected: false })
        }
    }

    fn disconnect(&mut self, session_id: &str) {
        if let Some(p) = self.players.get_mut(session_id) {
            p.tx = None;
            p.disconnected_at = Some(Instant::now());
        }
    }

    fn answer(&mut self, session_id: &str, question_index: u32, choice: u32) -> Result<(), String> {
        if self.phase != Phase::Question || self.paused {
            return Err("not_accepting_answers".into());
        }
        if question_index != self.current_index.unwrap_or(u32::MAX) {
            return Err("stale_question".into());
        }
        if Some(session_id) == self.host_sid() {
            return Err("host_cannot_answer".into());
        }
        if !self.players.contains_key(session_id) {
            return Err("unknown_session".into());
        }
        let q = self
            .questions
            .get(question_index as usize)
            .ok_or_else(|| "unknown_question".to_string())?;
        if choice as usize >= q.options.len() {
            return Err("invalid_choice".into());
        }
        if self.answers.entries.contains_key(session_id) {
            return Ok(()); // idempotent duplicate
        }
        let correct = q.answer_index == choice;
        // Elapsed time drives the speed bonus; clamp against clock skew.
        let remaining = (self.ends_at_ms - crate::now_ms()).max(0);
        let elapsed_ms = self.question_total_ms - remaining.min(self.question_total_ms);
        self.answers
            .entries
            .insert(session_id.to_string(), (choice, correct, elapsed_ms));
        if let Some(p) = self.players.get_mut(session_id) {
            p.answered_count += 1;
        }
        let answered_count = self.answers.entries.len() as u32;
        self.send_to(
            session_id,
            ServerMsg::AnswerAccepted { question_index, answered_count },
        );
        Ok(())
    }

    fn control(&mut self, session_id: &str, action: ControlAction) -> Result<(), String> {
        if Some(session_id) != self.host_sid() {
            return Err("not_host".into());
        }
        match action {
            ControlAction::Start => {
                if self.phase != Phase::Lobby {
                    return Err("not_in_lobby".into());
                }
                self.started_at_ms = Some(crate::now_ms());
                self.begin_question_or_end();
                Ok(())
            }
            ControlAction::Next => {
                if self.phase != Phase::Reveal {
                    return Err("not_in_reveal".into());
                }
                self.begin_question_or_end();
                Ok(())
            }
            ControlAction::Pause => {
                if self.phase == Phase::Question && !self.paused {
                    self.paused = true;
                    if let Some(d) = self.phase_deadline {
                        self.paused_remaining_ms =
                            Some(d.saturating_duration_since(Instant::now()).as_millis() as i64);
                    }
                    self.phase_deadline = None;
                    self.broadcast_state();
                }
                Ok(())
            }
            ControlAction::Resume => {
                if self.paused && self.phase == Phase::Question {
                    self.paused = false;
                    let remaining = self
                        .paused_remaining_ms
                        .take()
                        .unwrap_or(self.question_ms as i64)
                        .max(0);
                    self.ends_at_ms = crate::now_ms() + remaining;
                    self.phase_deadline =
                        Some(Instant::now() + Duration::from_millis(remaining as u64));
                    self.broadcast_state();
                }
                Ok(())
            }
            ControlAction::Abort => {
                if self.phase != Phase::Ended {
                    self.ended_at_ms = Some(crate::now_ms());
                    self.phase = Phase::Ended;
                    self.phase_deadline = None;
                    self.broadcast(ServerMsg::Aborted);
                    self.broadcast(ServerMsg::Ended { players: self.player_views() });
                }
                Ok(())
            }
        }
    }

    fn begin_question_or_end(&mut self) {
        let next = match self.current_index {
            None => 0,
            Some(i) => i + 1,
        };
        if next as usize >= self.questions.len() {
            self.ended_at_ms = Some(crate::now_ms());
            self.phase = Phase::Ended;
            self.phase_deadline = None;
            self.broadcast(ServerMsg::Ended { players: self.player_views() });
            return;
        }
        self.current_index = Some(next);
        self.phase = Phase::Question;
        self.paused = false;
        self.paused_remaining_ms = None;
        self.answers = PendingAnswers::new();
        self.question_total_ms = self.question_ms as i64;
        let deadline = Instant::now() + Duration::from_millis(self.question_ms);
        self.ends_at_ms = crate::now_ms() + self.question_ms as i64;
        self.phase_deadline = Some(deadline);
        let q = &self.questions[next as usize];
        let view = QuestionView {
            id: q.id.clone(),
            text: q.text.clone(),
            options: q.options.clone(),
        };
        self.broadcast(ServerMsg::Question {
            index: next,
            question: view,
            ends_at_ms: self.ends_at_ms,
            total_ms: self.question_ms as i64,
        });
    }

    fn reveal_now(&mut self) {
        let Some(idx) = self.current_index else { return };
        let Some(q) = self.questions.get(idx as usize) else { return };
        let mut deltas = Vec::new();
        let mut correct_count = 0u32;
        for (sid, (_choice, correct, elapsed_ms)) in &self.answers.entries {
            if *correct {
                correct_count += 1;
                // Speed-weighted accuracy: base for a correct answer plus a
                // bonus proportional to the timer remaining at submit time.
                let remaining_frac = if self.question_total_ms > 0 {
                    (self.question_total_ms - elapsed_ms).clamp(0, self.question_total_ms) as f64
                        / self.question_total_ms as f64
                } else {
                    0.0
                };
                let delta =
                    SCORING_BASE + (SCORING_SPEED_BONUS as f64 * remaining_frac).round() as i64;
                if let Some(p) = self.players.get_mut(sid) {
                    p.score += delta;
                    p.correct_count += 1;
                    deltas.push(ScoreDelta {
                        session_id: sid.clone(),
                        display_name: p.display_name.clone(),
                        delta,
                        correct: true,
                    });
                }
            } else {
                deltas.push(ScoreDelta {
                    session_id: sid.clone(),
                    display_name: self
                        .players
                        .get(sid)
                        .map(|p| p.display_name.clone())
                        .unwrap_or_default(),
                    delta: 0,
                    correct: false,
                });
            }
        }
        if let Some(slot) = self.round_stats.get_mut(idx as usize) {
            *slot = (self.answers.entries.len() as u32, correct_count);
        }
        self.phase = Phase::Reveal;
        self.phase_deadline = Some(Instant::now() + Duration::from_millis(self.reveal_ms));
        let players = self.player_views();
        self.broadcast(ServerMsg::Reveal {
            index: idx,
            correct_index: q.answer_index,
            deltas,
            players: players.clone(),
            reference: q.reference.clone(),
        });
        self.broadcast(ServerMsg::Leaderboard { players });
    }

    fn finalized_summary(&self) -> Option<SessionSummary> {
        if self.phase != Phase::Ended {
            return None;
        }
        let questions = self
            .questions
            .iter()
            .enumerate()
            .map(|(i, q)| {
                let (answered, correct) = self.round_stats.get(i).copied().unwrap_or((0, 0));
                SummaryQuestion {
                    id: q.id.clone(),
                    answered_count: answered,
                    correct_count: correct,
                }
            })
            .collect();
        let players = self
            .order
            .iter()
            .filter_map(|sid| {
                let p = self.players.get(sid)?;
                Some(SummaryPlayer {
                    session_id: sid.clone(),
                    display_name: p.display_name.clone(),
                    score: p.score.max(0) as u64,
                    correct_count: p.correct_count,
                    answered_count: p.answered_count,
                })
            })
            .collect();
        Some(SessionSummary {
            code: self.code.clone(),
            room_name: self.room_name.clone(),
            started_at_ms: self.started_at_ms.unwrap_or(0),
            ended_at_ms: self.ended_at_ms.unwrap_or(0),
            question_count: self.questions.len() as u32,
            players,
            questions,
        })
    }

    fn player_views(&self) -> Vec<PlayerView> {
        let host = self.host_sid().map(|s| s.to_string());
        self.order
            .iter()
            .filter_map(|sid| {
                let p = self.players.get(sid)?;
                Some(p.view(
                    sid,
                    self.answers.entries.contains_key(sid),
                    host.as_deref() == Some(sid.as_str()),
                ))
            })
            .collect()
    }

    fn broadcast(&mut self, msg: ServerMsg) {
        let mut dead = Vec::new();
        for (sid, p) in self.players.iter_mut() {
            if let Some(tx) = &p.tx {
                if tx.send(msg.clone()).is_err() {
                    dead.push(sid.clone());
                }
            }
        }
        for sid in dead {
            if let Some(p) = self.players.get_mut(&sid) {
                p.tx = None;
                p.disconnected_at = Some(Instant::now());
            }
        }
    }

    fn send_to(&mut self, session_id: &str, msg: ServerMsg) {
        if let Some(p) = self.players.get(session_id) {
            if let Some(tx) = &p.tx {
                let _ = tx.send(msg);
            }
        }
    }

    /// Broadcast an authoritative snapshot (used on pause/resume and any
    /// state change where per-message deltas would be lossy).
    fn broadcast_state(&mut self) {
        let question = self.current_index.and_then(|i| {
            self.questions.get(i as usize).map(|q| QuestionView {
                id: q.id.clone(),
                text: q.text.clone(),
                options: q.options.clone(),
            })
        });
        let remaining_ms = self.remaining_ms();
        self.broadcast(ServerMsg::RoomState {
            phase: self.phase.as_str(),
            question_index: self.current_index,
            remaining_ms,
            question,
            players: self.player_views(),
            paused: self.paused,
        });
    }

    fn remaining_ms(&self) -> Option<i64> {
        if self.paused {
            self.paused_remaining_ms
        } else if matches!(self.phase, Phase::Question | Phase::Reveal) {
            Some((self.ends_at_ms - crate::now_ms()).max(0))
        } else {
            None
        }
    }

    /// Send a full RoomState snapshot to a single connection (join/reconnect).
    fn send_snapshot(&mut self, session_id: &str) {
        let question = self.current_index.and_then(|i| {
            self.questions.get(i as usize).map(|q| QuestionView {
                id: q.id.clone(),
                text: q.text.clone(),
                options: q.options.clone(),
            })
        });
        self.send_to(
            session_id,
            ServerMsg::RoomState {
                phase: self.phase.as_str(),
                question_index: self.current_index,
                remaining_ms: self.remaining_ms(),
                question,
                players: self.player_views(),
                paused: self.paused,
            },
        );
    }
}
