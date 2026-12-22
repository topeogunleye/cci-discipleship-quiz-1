//! wasm-bindgen surface for apps/web. Kept thin: JS passes JSON strings,
//! Rust returns JSON strings, so the boundary stays serializable and testable.
//!
//! Surface areas:
//! * Legacy Leitner helpers (`record_answer`, `is_due`, `question_content_hash`)
//! * FSRS scheduler (`fsrs_schedule`, `fsrs_retrievability`)
//! * CRDT event log (`merge_event_logs`, `reduce_event_log`)
//! * Offline BM25 search (`search_index_*`)
//!
//! A single wasm-bindgen ABI means the JS wrapper can stay tiny and the
//! binary stays well under the 250KB gzip budget.

use wasm_bindgen::prelude::*;

use crate::fsrs::{Fsrs, MemoryState, Review};
use crate::merge::{EventLog, StudyEvent, StudyState};
use crate::search::SearchIndex;
use crate::{content_hash, CardProgress};

fn js_err(msg: impl Into<String>) -> JsValue {
    JsValue::from_str(&msg.into())
}

#[wasm_bindgen]
pub fn record_answer(progress_json: &str, correct: bool, now_ms: f64) -> Result<String, JsValue> {
    let mut p: CardProgress = serde_json::from_str(progress_json)
        .map_err(|e| js_err(format!("invalid progress json: {e}")))?;
    p.record(correct, now_ms as i64);
    serde_json::to_string(&p).map_err(|e| js_err(e.to_string()))
}

#[wasm_bindgen]
pub fn is_due(progress_json: &str, now_ms: f64) -> Result<bool, JsValue> {
    let p: CardProgress = serde_json::from_str(progress_json)
        .map_err(|e| js_err(format!("invalid progress json: {e}")))?;
    Ok(p.is_due(now_ms as i64))
}

/// Canonical-hash question ID. `canonical_json` must be produced by the same
/// stable-stringify rule as packages/content-pipeline (sorted keys, no spaces).
#[wasm_bindgen]
pub fn question_content_hash(canonical_json: &str) -> String {
    content_hash("q", canonical_json)
}

#[wasm_bindgen]
pub fn version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

// ---------------------------------------------------------------------------
// FSRS
// ---------------------------------------------------------------------------

/// JSON shape accepted by `fsrs_schedule` for the card's prior memory state.
#[derive(serde::Deserialize)]
struct FsrsPrior {
    stability: f64,
    difficulty: f64,
}

/// Result of scheduling one review.
#[derive(serde::Serialize)]
struct FsrsResult {
    stability: f64,
    difficulty: f64,
    /// Days until the next review at target retention.
    interval_days: f64,
    /// Epoch milliseconds when the card is next due.
    due_at_ms: i64,
    /// Predicted retrievability at the moment of review (0..1).
    retrievability: f64,
}

/// Schedule one FSRS review.
///
/// `prior_json` is `null` (or empty) for a card's first long-term review, or
/// `{"stability":s,"difficulty":d}` from the previous `fsrs_schedule`/`reduce_event_log`
/// result. `grade` is 1 Again / 2 Hard / 3 Good / 4 Easy. `now_ms` and
/// `last_review_ms` are epoch milliseconds; `last_review_ms` may be `0`/absent
/// for a first review, otherwise `delta_t` is derived as `(now_ms - last)/day`.
#[wasm_bindgen]
pub fn fsrs_schedule(
    prior_json: &str,
    grade: u8,
    now_ms: f64,
    last_review_ms: Option<f64>,
) -> Result<String, JsValue> {
    let prior: Option<FsrsPrior> = if prior_json.trim().is_empty() || prior_json.trim() == "null" {
        None
    } else {
        Some(serde_json::from_str(prior_json).map_err(|e| js_err(format!("invalid prior json: {e}")))?)
    };
    let fsrs = Fsrs::default();
    let now = now_ms as i64;
    let (prev, delta_t) = match (&prior, last_review_ms) {
        (Some(p), Some(last)) if last > 0.0 => (
            Some(MemoryState { stability: p.stability, difficulty: p.difficulty }),
            ((now - last as i64).max(0) as f64) / 86_400_000.0,
        ),
        (Some(p), _) => (Some(MemoryState { stability: p.stability, difficulty: p.difficulty }), 0.0),
        (None, _) => (None, 0.0),
    };
    let review = Review { grade, delta_t };
    let next = fsrs.next_state(prev, review);
    let interval_days = fsrs.interval_days(next.stability);
    let retrievability = match prev {
        Some(p) => fsrs.retrievability(delta_t, p.stability),
        None => 1.0,
    };
    let due_at_ms = now + (interval_days * 86_400_000.0).round() as i64;
    let result = FsrsResult {
        stability: next.stability,
        difficulty: next.difficulty,
        interval_days,
        due_at_ms,
        retrievability,
    };
    serde_json::to_string(&result).map_err(|e| js_err(e.to_string()))
}

/// Retrievability of a card with `stability` days after `elapsed_ms`.
#[wasm_bindgen]
pub fn fsrs_retrievability(stability: f64, elapsed_ms: f64) -> f64 {
    Fsrs::default().retrievability(elapsed_ms / 86_400_000.0, stability)
}

// ---------------------------------------------------------------------------
// CRDT merge
// ---------------------------------------------------------------------------

/// Merge two JSON-encoded event logs. Returns the canonical merged JSON.
/// The operation is commutative, associative and idempotent.
#[wasm_bindgen]
pub fn merge_event_logs(a_json: &str, b_json: &str) -> Result<String, JsValue> {
    let a = EventLog::from_json(a_json).map_err(js_err)?;
    let b = EventLog::from_json(b_json).map_err(js_err)?;
    Ok(a.merge(&b).to_json())
}

/// Merge any number of JSON-encoded event logs in one call.
#[wasm_bindgen]
pub fn merge_event_logs_many(logs_json: &str) -> Result<String, JsValue> {
    let logs: Vec<Vec<StudyEvent>> = serde_json::from_str(logs_json)
        .map_err(|e| js_err(format!("invalid logs array: {e}")))?;
    let all = logs.into_iter().flatten();
    Ok(EventLog::from_events(all).to_json())
}

/// Canonicalise and deduplicate a JSON event log.
#[wasm_bindgen]
pub fn canonicalize_event_log(log_json: &str) -> Result<String, JsValue> {
    Ok(EventLog::from_json(log_json).map_err(js_err)?.to_json())
}

/// Reduce a JSON event log to materialised study state
/// (`cards`, `bookmarks`, `streak_days`).
#[wasm_bindgen]
pub fn reduce_event_log(log_json: &str) -> Result<String, JsValue> {
    let log = EventLog::from_json(log_json).map_err(js_err)?;
    serde_json::to_string(&log.reduce()).map_err(|e| js_err(e.to_string()))
}

/// Reduce plus derived streak summary for `today` (YYYY-MM-DD).
#[wasm_bindgen]
pub fn summarize_event_log(log_json: &str, today: &str) -> Result<String, JsValue> {
    let log = EventLog::from_json(log_json).map_err(js_err)?;
    let state: StudyState = log.reduce();
    #[derive(serde::Serialize)]
    struct Summary<'a> {
        #[serde(flatten)]
        state: &'a StudyState,
        current_streak: u32,
        longest_streak: u32,
    }
    let summary = Summary {
        current_streak: state.current_streak(today),
        longest_streak: state.longest_streak(),
        state: &state,
    };
    serde_json::to_string(&summary).map_err(|e| js_err(e.to_string()))
}

/// Create a `StudyEvent` JSON string with the canonical field shape, so JS
/// callers do not have to know the Rust serde representation.
#[wasm_bindgen]
pub fn make_event(
    id: &str,
    kind: &str,
    ts_ms: f64,
    device_id: &str,
    card_id: Option<String>,
    lesson_id: Option<String>,
    correct: Option<bool>,
    grade: Option<u8>,
    bookmarked: Option<bool>,
    day: Option<String>,
) -> Result<String, JsValue> {
    let kind = match kind {
        "answer_submitted" => crate::merge::EventKind::AnswerSubmitted,
        "review_rated" => crate::merge::EventKind::ReviewRated,
        "streak_heartbeat" => crate::merge::EventKind::StreakHeartbeat,
        "bookmark_toggled" => crate::merge::EventKind::BookmarkToggled,
        other => return Err(js_err(format!("unknown event kind: {other}"))),
    };
    let ev = StudyEvent {
        id: id.to_string(),
        kind,
        ts_ms: ts_ms as i64,
        device_id: device_id.to_string(),
        card_id,
        lesson_id,
        correct,
        grade,
        bookmarked,
        day,
    };
    serde_json::to_string(&ev).map_err(|e| js_err(e.to_string()))
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

/// Opaque handle to a BM25 index built from JSON docs.
#[wasm_bindgen]
pub struct WasmSearchIndex {
    inner: SearchIndex,
}

#[wasm_bindgen]
impl WasmSearchIndex {
    /// Build from a JSON array of `{lesson_id, deck_id, title, text, timestamp_s}`.
    #[wasm_bindgen(constructor)]
    pub fn new(docs_json: &str) -> Result<WasmSearchIndex, JsValue> {
        let inner = SearchIndex::from_json(docs_json).map_err(js_err)?;
        Ok(WasmSearchIndex { inner })
    }

    /// Number of indexed chunks.
    pub fn len(&self) -> usize {
        self.inner.len()
    }

    pub fn is_empty(&self) -> bool {
        self.inner.is_empty()
    }

    /// Ranked results JSON for `query`, at most `limit` hits.
    pub fn search(&self, query: &str, limit: usize) -> Result<String, JsValue> {
        let hits = self.inner.search(query, limit);
        serde_json::to_string(&hits).map_err(|e| js_err(e.to_string()))
    }

    /// Re-export the indexed docs as JSON (for persistence/debugging).
    pub fn docs_json(&self) -> String {
        self.inner.to_json()
    }
}

/// One-shot search over JSON docs without retaining an index handle.
#[wasm_bindgen]
pub fn search_docs(docs_json: &str, query: &str, limit: usize) -> Result<String, JsValue> {
    let idx = SearchIndex::from_json(docs_json).map_err(js_err)?;
    let hits = idx.search(query, limit);
    serde_json::to_string(&hits).map_err(|e| js_err(e.to_string()))
}
