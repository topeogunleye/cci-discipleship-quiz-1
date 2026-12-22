//! wasm-bindgen surface for apps/web. Kept thin: JS passes JSON strings,
//! Rust returns JSON strings, so the boundary stays serializable and testable.

use wasm_bindgen::prelude::*;

use crate::{content_hash, CardProgress};

#[wasm_bindgen]
pub fn record_answer(progress_json: &str, correct: bool, now_ms: f64) -> Result<String, JsValue> {
    let mut p: CardProgress = serde_json::from_str(progress_json)
        .map_err(|e| JsValue::from_str(&format!("invalid progress json: {e}")))?;
    p.record(correct, now_ms as i64);
    serde_json::to_string(&p).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn is_due(progress_json: &str, now_ms: f64) -> Result<bool, JsValue> {
    let p: CardProgress = serde_json::from_str(progress_json)
        .map_err(|e| JsValue::from_str(&format!("invalid progress json: {e}")))?;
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
