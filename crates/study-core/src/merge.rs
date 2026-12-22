//! Append-only study event log with a join-semilattice CRDT merge.
//!
//! The replicated state is a grow-only set of [`StudyEvent`] records keyed by
//! globally unique event `id`. Merging two replicas is set union; the merged
//! log is then canonicalised (deduplicated by id and sorted by a total order),
//! which makes the operation:
//!
//! * **commutative** — `merge(a, b) == merge(b, a)`
//! * **associative** — `merge(merge(a, b), c) == merge(a, merge(b, c))`
//! * **idempotent** — `merge(a, a) == a`
//!
//! Every derived value (card stats, FSRS memory state, bookmarks, streak
//! days) is a deterministic [`EventLog::reduce`] over the canonical log, so
//! offline devices that saw events in any order converge to identical state.

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};

use crate::fsrs::{Fsrs, MemoryState};

const DAY_MS: i64 = 24 * 60 * 60 * 1000;

/// The four event kinds produced by the study clients.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EventKind {
    AnswerSubmitted,
    ReviewRated,
    StreakHeartbeat,
    BookmarkToggled,
}

/// A single append-only study event. All optional fields are flattened so the
/// JS/TS clients can emit one JSON object shape without nested enums.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StudyEvent {
    /// Globally unique id (client-generated UUID or content hash). Two events
    /// with the same id are treated as replicas of the same event.
    pub id: String,
    pub kind: EventKind,
    /// Client wall-clock timestamp, epoch milliseconds.
    pub ts_ms: i64,
    /// Device that originated the event; informational, used in tie-breaks.
    #[serde(default)]
    pub device_id: String,
    /// Quiz card / Bible verse id the event refers to (answer, review).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub card_id: Option<String>,
    /// Lesson id (bookmarks, or the lesson a card belongs to).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lesson_id: Option<String>,
    /// `answer_submitted`: whether the chosen option was correct.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub correct: Option<bool>,
    /// `review_rated`: FSRS grade 1..=4.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub grade: Option<u8>,
    /// `bookmark_toggled`: desired bookmark state for `lesson_id`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bookmarked: Option<bool>,
    /// `streak_heartbeat`: UTC calendar day (`YYYY-MM-DD`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub day: Option<String>,
}

impl StudyEvent {
    /// Total order used for canonicalisation. Ids are unique among distinct
    /// events, so `(ts_ms, id)` already defines a total order; the remaining
    /// fields break ties between conflicting replicas sharing an id.
    fn sort_key(&self) -> (i64, &str, &str) {
        (self.ts_ms, &self.id, self.kind_key())
    }

    fn kind_key(&self) -> &'static str {
        match self.kind {
            EventKind::AnswerSubmitted => "answer_submitted",
            EventKind::ReviewRated => "review_rated",
            EventKind::StreakHeartbeat => "streak_heartbeat",
            EventKind::BookmarkToggled => "bookmark_toggled",
        }
    }

    /// Deterministic tie-break between conflicting replicas of the same id:
    /// pick the lexicographically greatest canonical JSON.
    fn canonical_rank(&self) -> String {
        serde_json::to_string(self).unwrap_or_default()
    }
}

/// Canonical, deduplicated, sorted event log. Internally immutable-by-append:
/// inserting an already-seen event is a no-op.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct EventLog {
    events: Vec<StudyEvent>,
}

impl EventLog {
    pub fn new() -> Self {
        Self::default()
    }

    /// Build a canonical log from any sequence of events (any order, possibly
    /// containing duplicates or conflicting ids).
    pub fn from_events(events: impl IntoIterator<Item = StudyEvent>) -> Self {
        let mut by_id: BTreeMap<String, StudyEvent> = BTreeMap::new();
        for ev in events {
            match by_id.get(&ev.id) {
                Some(existing) => {
                    // Deterministic winner among conflicting replicas of the
                    // same id, independent of input order.
                    let (new_rank, old_rank) = (ev.canonical_rank(), existing.canonical_rank());
                    if new_rank > old_rank {
                        by_id.insert(ev.id.clone(), ev);
                    }
                }
                None => {
                    by_id.insert(ev.id.clone(), ev);
                }
            }
        }
        let mut events: Vec<StudyEvent> = by_id.into_values().collect();
        events.sort_by(|a, b| a.sort_key().cmp(&b.sort_key()));
        EventLog { events }
    }

    /// Append `event` if its id has not been seen. Returns true if added.
    pub fn append(&mut self, event: StudyEvent) -> bool {
        let before = self.events.len();
        let mut all = self.events.clone();
        all.push(event);
        *self = EventLog::from_events(all);
        self.events.len() > before
    }

    pub fn extend(&mut self, events: impl IntoIterator<Item = StudyEvent>) {
        let all = self.events.drain(..).chain(events);
        *self = EventLog::from_events(all);
    }

    /// Join-semilattice merge: set union followed by canonicalisation.
    pub fn merge(&self, other: &EventLog) -> EventLog {
        EventLog::from_events(self.events.iter().cloned().chain(other.events.iter().cloned()))
    }

    pub fn events(&self) -> &[StudyEvent] {
        &self.events
    }

    pub fn len(&self) -> usize {
        self.events.len()
    }

    pub fn is_empty(&self) -> bool {
        self.events.is_empty()
    }

    pub fn to_json(&self) -> String {
        serde_json::to_string(&self.events).unwrap_or_else(|_| "[]".into())
    }

    pub fn from_json(json: &str) -> Result<Self, String> {
        let events: Vec<StudyEvent> =
            serde_json::from_str(json).map_err(|e| format!("invalid event log json: {e}"))?;
        Ok(EventLog::from_events(events))
    }

    /// Deterministically derive materialised study state from the log.
    pub fn reduce(&self) -> StudyState {
        let fsrs = Fsrs::default();
        let mut cards: BTreeMap<String, CardSummary> = BTreeMap::new();
        let mut bookmark_state: BTreeMap<String, (i64, String, bool)> = BTreeMap::new();
        let mut active_days: BTreeSet<String> = BTreeSet::new();
        // Previous review timestamp + memory state per card, replayed in
        // canonical (chronological) order.
        let mut review_cursor: BTreeMap<String, (i64, MemoryState)> = BTreeMap::new();

        for ev in &self.events {
            match ev.kind {
                EventKind::AnswerSubmitted => {
                    if let Some(card_id) = &ev.card_id {
                        let card = cards.entry(card_id.clone()).or_default();
                        card.attempts += 1;
                        if ev.correct.unwrap_or(false) {
                            card.correct += 1;
                        }
                        card.last_answer_ms = Some(card.last_answer_ms.map_or(ev.ts_ms, |t| t.max(ev.ts_ms)));
                        active_days.insert(day_key(ev.ts_ms));
                    }
                }
                EventKind::ReviewRated => {
                    if let Some(card_id) = &ev.card_id {
                        let grade = ev.grade.unwrap_or(3).clamp(1, 4);
                        let cursor = review_cursor.get(card_id).copied();
                        let (delta_t, prev_state) = match cursor {
                            Some((last_ts, state)) => {
                                (((ev.ts_ms - last_ts).max(0) as f64) / DAY_MS as f64, Some(state))
                            }
                            None => (0.0, None),
                        };
                        let next = fsrs.next_state(prev_state, crate::fsrs::Review { grade, delta_t });
                        let interval_ms = (fsrs.interval_days(next.stability) * DAY_MS as f64).round() as i64;
                        let card = cards.entry(card_id.clone()).or_default();
                        card.reviews += 1;
                        card.last_grade = Some(grade);
                        card.last_review_ms = Some(ev.ts_ms);
                        card.stability = Some(next.stability);
                        card.difficulty = Some(next.difficulty);
                        card.due_at_ms = Some(ev.ts_ms + interval_ms);
                        // Out-of-order events with older timestamps are still
                        // replayed in canonical order, so cursor only moves
                        // forward when this review is the latest one.
                        let is_latest = cursor.map_or(true, |(last_ts, _)| ev.ts_ms >= last_ts);
                        if is_latest {
                            review_cursor.insert(card_id.clone(), (ev.ts_ms, next));
                        }
                        active_days.insert(day_key(ev.ts_ms));
                    }
                }
                EventKind::StreakHeartbeat => {
                    if let Some(day) = &ev.day {
                        active_days.insert(day.clone());
                    } else {
                        active_days.insert(day_key(ev.ts_ms));
                    }
                }
                EventKind::BookmarkToggled => {
                    if let Some(lesson_id) = &ev.lesson_id {
                        let desired = ev.bookmarked.unwrap_or(false);
                        let candidate = (ev.ts_ms, ev.id.clone(), desired);
                        // Last-write-wins ordered by (ts_ms, id).
                        bookmark_state
                            .entry(lesson_id.clone())
                            .and_modify(|cur| {
                                if (candidate.0, &candidate.1) > (cur.0, &cur.1) {
                                    *cur = candidate.clone();
                                }
                            })
                            .or_insert(candidate);
                    }
                }
            }
        }

        StudyState {
            cards,
            bookmarks: bookmark_state.into_iter().map(|(k, (_, _, v))| (k, v)).collect(),
            streak_days: active_days.into_iter().collect(),
        }
    }
}

/// Materialised per-card summary derived from replayed events.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct CardSummary {
    pub attempts: u32,
    pub correct: u32,
    pub reviews: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_answer_ms: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_review_ms: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_grade: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stability: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub difficulty: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub due_at_ms: Option<i64>,
}

/// Deterministic reduced state: cards sorted by id, bookmark map, sorted
/// unique active days (`YYYY-MM-DD`, UTC).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct StudyState {
    pub cards: BTreeMap<String, CardSummary>,
    pub bookmarks: BTreeMap<String, bool>,
    pub streak_days: Vec<String>,
}

impl StudyState {
    /// Current streak length (consecutive days ending at `today` or
    /// yesterday, so a streak stays alive until the day is over).
    pub fn current_streak(&self, today: &str) -> u32 {
        let days: BTreeSet<i64> =
            self.streak_days.iter().filter_map(|d| day_number(d)).collect();
        let Some(&today_n) = day_number(today).as_ref() else { return 0 };
        let mut cursor = if days.contains(&today_n) { today_n } else { today_n - 1 };
        let mut streak = 0;
        while days.contains(&cursor) {
            streak += 1;
            cursor -= 1;
        }
        streak
    }

    /// Longest consecutive-day streak in the log.
    pub fn longest_streak(&self) -> u32 {
        let days: BTreeSet<i64> =
            self.streak_days.iter().filter_map(|d| day_number(d)).collect();
        let mut best = 0;
        let mut run = 0;
        let mut prev: Option<i64> = None;
        for d in days {
            run = match prev {
                Some(p) if d == p + 1 => run + 1,
                _ => 1,
            };
            best = best.max(run);
            prev = Some(d);
        }
        best
    }
}

/// Convert epoch milliseconds to a UTC `YYYY-MM-DD` day key.
pub fn day_key(ts_ms: i64) -> String {
    let days = ts_ms.div_euclid(DAY_MS);
    let (y, m, d) = civil_from_days(days);
    format!("{y:04}-{m:02}-{d:02}")
}

/// Days since 1970-01-01 for a `YYYY-MM-DD` key (None if malformed).
fn day_number(day: &str) -> Option<i64> {
    let mut parts = day.split('-');
    let y: i64 = parts.next()?.parse().ok()?;
    let m: i64 = parts.next()?.parse().ok()?;
    let d: i64 = parts.next()?.parse().ok()?;
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return None;
    }
    Some(days_from_civil(y, m, d))
}

/// Howard Hinnant's civil-from-days algorithm (proleptic Gregorian, UTC).
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m as u32, d as u32)
}

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = if m > 2 { m - 3 } else { m + 9 };
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ev(id: &str, ts: i64) -> StudyEvent {
        StudyEvent {
            id: id.into(),
            kind: EventKind::AnswerSubmitted,
            ts_ms: ts,
            device_id: "dev-a".into(),
            card_id: Some("c1".into()),
            lesson_id: None,
            correct: Some(true),
            grade: None,
            bookmarked: None,
            day: None,
        }
    }

    #[test]
    fn day_key_and_streaks() {
        assert_eq!(day_key(0), "1970-01-01");
        assert_eq!(day_key(1_700_000_000_000), "2023-11-14");
        let state = StudyState {
            streak_days: vec![
                "2026-12-18".into(),
                "2026-12-19".into(),
                "2026-12-20".into(),
                "2026-12-22".into(),
            ],
            ..Default::default()
        };
        assert_eq!(state.longest_streak(), 3);
        // today is 2026-12-22: gap on 21st means current streak = 1
        assert_eq!(state.current_streak("2026-12-22"), 1);
        assert_eq!(state.current_streak("2026-12-21"), 3);
    }

    #[test]
    fn duplicate_ids_collapse() {
        let log = EventLog::from_events(vec![ev("a", 1), ev("a", 1), ev("b", 2)]);
        assert_eq!(log.len(), 2);
    }

    #[test]
    fn bookmark_last_write_wins() {
        let base = |id: &str, ts: i64, on: bool| StudyEvent {
            id: id.into(),
            kind: EventKind::BookmarkToggled,
            ts_ms: ts,
            device_id: "d".into(),
            card_id: None,
            lesson_id: Some("lesson_1".into()),
            correct: None,
            grade: None,
            bookmarked: Some(on),
            day: None,
        };
        let log = EventLog::from_events(vec![
            base("e1", 100, true),
            base("e2", 200, false),
            base("e3", 200, true),
        ]);
        // Same timestamp: higher id wins deterministically.
        assert_eq!(log.reduce().bookmarks.get("lesson_1"), Some(&true));
    }

    #[test]
    fn reduce_replays_fsrs_reviews() {
        let review = |id: &str, ts: i64, grade: u8| StudyEvent {
            id: id.into(),
            kind: EventKind::ReviewRated,
            ts_ms: ts,
            device_id: "d".into(),
            card_id: Some("verse_john_3_16".into()),
            lesson_id: None,
            correct: None,
            grade: Some(grade),
            bookmarked: None,
            day: None,
        };
        let log = EventLog::from_events(vec![
            review("r2", 10 * DAY_MS, 3),
            review("r1", 0, 3),
        ]);
        let state = log.reduce();
        let card = &state.cards["verse_john_3_16"];
        assert_eq!(card.reviews, 2);
        assert_eq!(card.last_grade, Some(3));
        assert!(card.stability.unwrap() > 0.0);
        assert!(card.due_at_ms.unwrap() > 10 * DAY_MS);
        assert_eq!(state.streak_days.len(), 2);
    }
}
