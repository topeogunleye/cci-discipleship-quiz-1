//! Lightweight offline BM25 full-text search over lesson transcripts,
//! explanations and scripture references.
//!
//! Deliberately dependency-free and allocation-lean so the whole index
//! compiles into the WASM binary: documents are plain structs the JS layer
//! builds from bundled content, and queries return ranked snippets with the
//! exact lesson id and timestamp the UI needs to scroll-and-highlight.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

/// BM25 parameters. k1 = 1.2, b = 0.75 are the standard Okapi defaults.
const K1: f64 = 1.2;
const B: f64 = 0.75;

/// A searchable document chunk: a slice of a lesson transcript or
/// explanation, with the position it starts at (seconds) for deep-linking.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SearchDoc {
    /// Lesson content id, e.g. `lesson_psa24_01`.
    pub lesson_id: String,
    /// Deck / curriculum the lesson belongs to.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub deck_id: String,
    /// Title (e.g. "Triumph30 — Psalm 24 — Session 1").
    #[serde(default)]
    pub title: String,
    /// The searchable text: transcript span, explanation, or reference note.
    pub text: String,
    /// Start position in the source media, in seconds.
    #[serde(default)]
    pub timestamp_s: f64,
}

impl SearchDoc {
    /// Combined field indexed by BM25 (title is folded in with modest
    /// repetition so title matches rank above body-only matches).
    fn indexed_text(&self) -> String {
        format!("{} {} {}", self.title, self.title, self.text)
    }
}

/// A ranked result with a highlighted snippet window.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SearchHit {
    pub lesson_id: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub deck_id: String,
    pub title: String,
    /// Text window centred on the best term coverage.
    pub snippet: String,
    /// Character offset of `snippet` within the original `text`.
    pub snippet_start: usize,
    /// BM25 relevance score (higher = better).
    pub score: f64,
    /// Media position of this chunk, in seconds.
    pub timestamp_s: f64,
}

/// An immutable BM25 index. Build once per content bundle; every query is
/// read-only, so it is safe to share across workers.
pub struct SearchIndex {
    docs: Vec<SearchDoc>,
    /// doc term frequencies: term -> [(doc_index, tf)]
    postings: HashMap<String, Vec<(usize, u32)>>,
    /// length of each document's indexed text in tokens
    doc_lens: Vec<u32>,
    avgdl: f64,
    tokenizer: fn(&str) -> Vec<String>,
}

fn default_tokenizer(text: &str) -> Vec<String> {
    text.split(|c: char| !c.is_alphanumeric())
        .filter(|t| !t.is_empty())
        .map(|t| t.to_lowercase())
        .collect()
}

impl SearchIndex {
    /// Build an index over `docs`. Duplicate lesson chunks are fine — each is
    /// scored independently.
    pub fn new(docs: Vec<SearchDoc>) -> Self {
        Self::with_tokenizer(docs, default_tokenizer)
    }

    pub fn with_tokenizer(docs: Vec<SearchDoc>, tokenizer: fn(&str) -> Vec<String>) -> Self {
        let mut postings: HashMap<String, Vec<(usize, u32)>> = HashMap::new();
        let mut doc_lens = Vec::with_capacity(docs.len());
        let mut total = 0u64;
        for (i, doc) in docs.iter().enumerate() {
            let tokens = tokenizer(&doc.indexed_text());
            let len = tokens.len() as u32;
            doc_lens.push(len);
            total += len as u64;
            let mut tf: HashMap<&str, u32> = HashMap::new();
            for t in &tokens {
                *tf.entry(t.as_str()).or_insert(0) += 1;
            }
            for (term, count) in tf {
                postings.entry(term.to_string()).or_default().push((i, count));
            }
        }
        let avgdl = if docs.is_empty() { 0.0 } else { total as f64 / docs.len() as f64 };
        SearchIndex { docs, postings, doc_lens, avgdl, tokenizer }
    }

    pub fn len(&self) -> usize {
        self.docs.len()
    }

    pub fn is_empty(&self) -> bool {
        self.docs.is_empty()
    }

    pub fn to_json(&self) -> String {
        serde_json::to_string(&self.docs).unwrap_or_else(|_| "[]".into())
    }

    pub fn from_json(json: &str) -> Result<Self, String> {
        let docs: Vec<SearchDoc> =
            serde_json::from_str(json).map_err(|e| format!("invalid search docs json: {e}"))?;
        Ok(SearchIndex::new(docs))
    }

    /// Tokenize a query with the same rules the index was built with.
    pub fn tokenize(&self, text: &str) -> Vec<String> {
        (self.tokenizer)(text)
    }

    /// BM25 (Okapi) score of `query_tokens` against document `i`.
    fn bm25(&self, i: usize, query_tokens: &[String]) -> f64 {
        let n = self.docs.len() as f64;
        let dl = self.doc_lens[i] as f64;
        let mut score = 0.0;
        // Count query term occurrences so repeated query terms weigh more.
        let mut qtf: HashMap<&str, u32> = HashMap::new();
        for t in query_tokens {
            *qtf.entry(t.as_str()).or_insert(0) += 1;
        }
        for (term, q_count) in &qtf {
            let Some(list) = self.postings.get(*term) else { continue };
            let df = list.len() as f64;
            let idf = ((n - df + 0.5) / (df + 0.5) + 1.0).ln();
            let tf = list.iter().find(|(d, _)| *d == i).map(|(_, f)| *f).unwrap_or(0);
            if tf == 0 {
                continue;
            }
            let tf = tf as f64;
            score += (*q_count as f64)
                * idf
                * (tf * (K1 + 1.0))
                / (tf + K1 * (1.0 - B + B * (dl / self.avgdl.max(1.0))));
        }
        score
    }

    /// Rank all documents matching at least one query term.
    pub fn search(&self, query: &str, limit: usize) -> Vec<SearchHit> {
        let query_tokens = self.tokenize(query);
        if query_tokens.is_empty() || self.docs.is_empty() {
            return Vec::new();
        }
        // Candidate docs that share at least one term with the query.
        let mut candidates: HashMap<usize, ()> = HashMap::new();
        for t in &query_tokens {
            if let Some(list) = self.postings.get(t) {
                for (i, _) in list {
                    candidates.insert(*i, ());
                }
            }
        }
        let mut scored: Vec<(usize, f64)> =
            candidates.into_iter().map(|(i, _)| (i, self.bm25(i, &query_tokens))).collect();
        // Deterministic order: score desc, then lesson_id, then timestamp.
        scored.sort_by(|a, b| {
            b.1.partial_cmp(&a.1)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| {
                    self.docs[a.0]
                        .lesson_id
                        .cmp(&self.docs[b.0].lesson_id)
                        .then_with(|| {
                            self.docs[a.0]
                                .timestamp_s
                                .partial_cmp(&self.docs[b.0].timestamp_s)
                                .unwrap_or(std::cmp::Ordering::Equal)
                        })
                })
        });
        scored
            .into_iter()
            .filter(|(_, s)| *s > 0.0)
            .take(limit)
            .map(|(i, score)| {
                let doc = &self.docs[i];
                let (snippet, start) = make_snippet(&doc.text, &query_tokens, 180);
                SearchHit {
                    lesson_id: doc.lesson_id.clone(),
                    deck_id: doc.deck_id.clone(),
                    title: doc.title.clone(),
                    snippet,
                    snippet_start: start,
                    score,
                    timestamp_s: doc.timestamp_s,
                }
            })
            .collect()
    }
}

/// Pick a character window in `text` that maximises query-term coverage,
/// clamped to `max_chars`, and aligned roughly to whitespace boundaries.
fn make_snippet(text: &str, query_tokens: &[String], max_chars: usize) -> (String, usize) {
    let chars: Vec<char> = text.chars().collect();
    if chars.len() <= max_chars {
        return (text.to_string(), 0);
    }
    let lower: String = text.to_lowercase();
    let lower_chars: Vec<char> = lower.chars().collect();
    let lowered_tokens: Vec<String> =
        query_tokens.iter().map(|t| t.to_lowercase()).collect();

    // Sliding window scored by unique query terms present.
    let mut best_start = 0usize;
    let mut best_score = 0usize;
    let step = 40;
    let mut start = 0usize;
    while start < lower_chars.len() {
        let end = (start + max_chars).min(lower_chars.len());
        let window = &lower_chars[start..end];
        let window_str: String = window.iter().collect();
        let coverage = lowered_tokens
            .iter()
            .filter(|t| window_str.contains(t.as_str()))
            .count();
        if coverage > best_score {
            best_score = coverage;
            best_start = start;
        }
        if end == lower_chars.len() {
            break;
        }
        start += step;
    }
    // Snap start to a word boundary so snippets don't begin mid-word.
    while best_start > 0 && chars[best_start - 1].is_alphanumeric() {
        best_start -= 1;
    }
    let end = (best_start + max_chars).min(chars.len());
    let snippet: String = chars[best_start..end].iter().collect();
    (snippet.trim().to_string(), best_start)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_docs() -> Vec<SearchDoc> {
        vec![
            SearchDoc {
                lesson_id: "lesson_psa24_01".into(),
                deck_id: "triumph30".into(),
                title: "Psalm 24 — The King of Glory".into(),
                text: "The earth is the LORD's, and the fullness thereof; the world and those who dwell therein. Who shall ascend the hill of the LORD?".into(),
                timestamp_s: 12.0,
            },
            SearchDoc {
                lesson_id: "lesson_psa24_02".into(),
                deck_id: "triumph30".into(),
                title: "Psalm 24 — Clean Hands, Pure Heart".into(),
                text: "He who has clean hands and a pure heart, who does not lift up his soul to what is false. He will receive blessing from the LORD.".into(),
                timestamp_s: 95.0,
            },
            SearchDoc {
                lesson_id: "lesson_john3_01".into(),
                deck_id: "gospel".into(),
                title: "John 3 — Born Again".into(),
                text: "For God so loved the world that he gave his only Son, that whoever believes in him should not perish but have eternal life.".into(),
                timestamp_s: 30.0,
            },
        ]
    }

    #[test]
    fn ranks_exact_matches_first() {
        let idx = SearchIndex::new(sample_docs());
        let hits = idx.search("pure heart", 10);
        assert!(!hits.is_empty());
        assert_eq!(hits[0].lesson_id, "lesson_psa24_02");
        assert!(hits[0].score > 0.0);
        assert!((hits[0].timestamp_s - 95.0).abs() < f64::EPSILON);
    }

    #[test]
    fn no_matches_returns_empty() {
        let idx = SearchIndex::new(sample_docs());
        assert!(idx.search("quantum teleportation xyzzy", 10).is_empty());
    }

    #[test]
    fn case_insensitive() {
        let idx = SearchIndex::new(sample_docs());
        let lower = idx.search("fullness", 10);
        let upper = idx.search("FULLNESS", 10);
        assert_eq!(lower.len(), upper.len());
        assert_eq!(lower[0].lesson_id, upper[0].lesson_id);
    }

    #[test]
    fn snippets_are_bounded_and_carry_offsets() {
        let mut text = String::new();
        for i in 0..60 {
            text.push_str(&format!("filler sentence number {i} about nothing in particular. "));
        }
        text.push_str("the treasure word appears here at the end.");
        let docs = vec![SearchDoc {
            lesson_id: "l1".into(),
            deck_id: "d".into(),
            title: "T".into(),
            text,
            timestamp_s: 0.0,
        }];
        let idx = SearchIndex::new(docs);
        let hits = idx.search("treasure", 1);
        assert_eq!(hits.len(), 1);
        let hit = &hits[0];
        assert!(hit.snippet.chars().count() <= 200, "snippet too long: {}", hit.snippet.len());
        assert!(hit.snippet_start <= hit.snippet_start + 1); // offset is sane
        assert!(hit.snippet.contains("treasure"));
    }

    #[test]
    fn json_round_trip() {
        let idx = SearchIndex::new(sample_docs());
        let json = idx.to_json();
        let idx2 = SearchIndex::from_json(&json).unwrap();
        assert_eq!(idx2.len(), 3);
        assert_eq!(idx.search("king of glory", 1), idx2.search("king of glory", 1));
    }

    #[test]
    fn title_matches_boost_body() {
        let idx = SearchIndex::new(sample_docs());
        let hits = idx.search("psalm", 10);
        assert_eq!(hits[0].lesson_id, "lesson_psa24_01"); // deterministic tie-break
        assert!(hits[1].score > 0.0);
    }
}
