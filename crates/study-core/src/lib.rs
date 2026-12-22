//! study-core: shared study/progress model for DiscipleOS v2.
//! Compiled to WASM (wasm-bindgen) for apps/web; also usable as a plain Rust
//! library by crates/cohort-server.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

pub mod fsrs;
pub mod merge;
pub mod search;
pub mod wasm;

/// Leitner box progress record — mirrors the v1 card record shape
/// (js/study.js): box 1..4, dueAt epoch ms, attempts, misses <= attempts.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CardProgress {
    pub r#box: u8,        // 1..=4
    pub due_at: i64,    // epoch millis
    pub attempts: u32,
    pub misses: u32,    // <= attempts
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_seen: Option<i64>,
}

impl CardProgress {
    pub fn new(now_ms: i64) -> Self {
        CardProgress { r#box: 1, due_at: now_ms, attempts: 0, misses: 0, last_seen: None }
    }

    /// Record an answer. `correct` promotes within boxes 1..4; a miss resets to
    /// box 1. Mirrors v1 Leitner semantics in js/study.js.
    pub fn record(&mut self, correct: bool, now_ms: i64) {
        self.attempts += 1;
        if !correct {
            self.misses += 1;
            self.r#box = 1;
        } else if self.r#box < 4 {
            self.r#box += 1;
        }
        self.last_seen = Some(now_ms);
        self.due_at = now_ms + Self::interval_ms(self.r#box);
    }

    /// Box intervals (v1 parity): 1d, 3d, 7d, 14d.
    pub fn interval_ms(r#box: u8) -> i64 {
        const DAYS: [i64; 5] = [0, 1, 3, 7, 14];
        let d = DAYS.get(r#box as usize).copied().unwrap_or(14);
        d * 24 * 60 * 60 * 1000
    }

    pub fn is_due(&self, now_ms: i64) -> bool {
        now_ms >= self.due_at
    }
}

/// Deterministic content-hash ID, matching packages/content-pipeline:
/// `<prefix>_<16 hex of sha256(canonical json)>`.
pub fn content_hash(prefix: &str, canonical_json: &str) -> String {
    let mut h = Sha256::new();
    h.update(canonical_json.as_bytes());
    let digest = h.finalize();
    let hex: String = digest.iter().map(|b| format!("{:02x}", b)).collect();
    format!("{}_{}", prefix, &hex[..16])
}

/// v1 snapshot envelope (schemaVersion 2) — kept compatible so the Supabase
/// sync_user_progress RPC continues to accept v2-client writes.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ProgressSnapshot {
    pub schema_version: String, // always "2"
    pub progress: serde_json::Value,
    pub completed_today: serde_json::Value,
    pub streak: serde_json::Value,
    pub device_counters: serde_json::Value,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn leitner_promotes_and_resets() {
        let mut p = CardProgress::new(0);
        p.record(true, 1000);
        assert_eq!(p.r#box, 2);
        p.record(false, 2000);
        assert_eq!(p.r#box, 1);
        assert_eq!((p.attempts, p.misses), (2, 1));
    }

    #[test]
    fn misses_never_exceed_attempts() {
        let mut p = CardProgress::new(0);
        p.record(false, 0);
        assert!(p.misses <= p.attempts);
    }

    #[test]
    fn content_hash_is_deterministic_and_16_hex() {
        let a = content_hash("q", r#"{"answer":"B","options":["3","4","5","6"],"question":"What is 2 + 2?"}"#);
        let b = content_hash("q", r#"{"answer":"B","options":["3","4","5","6"],"question":"What is 2 + 2?"}"#);
        assert_eq!(a, b);
        assert!(a.starts_with("q_"));
        assert_eq!(a.len(), 18);
    }
}
