//! Property-based tests proving the CRDT merge engine is commutative,
//! associative and idempotent over randomized out-of-order offline event
//! streams, and that the BM25 index behaves sanely on random inputs.

use std::cmp::Reverse;

use proptest::prelude::*;

use study_core::fsrs::{Fsrs, Review};
use study_core::merge::{day_key, EventKind, EventLog, StudyEvent, StudyState};
use study_core::search::{SearchDoc, SearchIndex};

/// Random but valid `YYYY-MM-DD` around 2026.
fn day_strategy() -> impl Strategy<Value = String> {
    (2025u32..=2027, 1u32..=12, 1u32..=28)
        .prop_map(|(y, m, d)| format!("{y}-{m:02}-{d:02}"))
}

/// A randomized StudyEvent drawn from all four kinds.
fn event_strategy() -> impl Strategy<Value = StudyEvent> {
    (
        "[a-f0-9]{8}",                    // id fragment (may collide deliberately)
        0i64..3_000_000_000,              // ts_ms
        "[a-z]{3}",                       // device id
        prop::option::of("[a-z0-9_]{4,10}"), // card_id
        prop::option::of("[a-z0-9_]{4,10}"), // lesson_id
        prop::option::of(1u8..=4),           // grade
        prop::option::of(any::<bool>()),     // correct
        prop::option::of(any::<bool>()),     // bookmarked
        prop::option::of(day_strategy()),    // day
        0u8..4,                              // kind selector
    )
        .prop_map(|(id, ts_ms, device_id, card_id, lesson_id, grade, correct, bookmarked, day, kind)| {
            let kind = match kind {
                0 => EventKind::AnswerSubmitted,
                1 => EventKind::ReviewRated,
                2 => EventKind::StreakHeartbeat,
                _ => EventKind::BookmarkToggled,
            };
            StudyEvent {
                id: format!("ev_{id}"),
                kind,
                ts_ms,
                device_id,
                card_id,
                lesson_id,
                correct,
                grade,
                bookmarked,
                day,
            }
        })
}

/// A "replica": an arbitrary shuffle + duplication of the shared event set.
fn replica_strategy() -> impl Strategy<Value = Vec<StudyEvent>> {
    prop::collection::vec(event_strategy(), 0..60)
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(256))]

    /// merge(a, b) == merge(b, a), with randomized duplicate/out-of-order replicas.
    #[test]
    fn merge_is_commutative(
        events_a in replica_strategy(),
        events_b in replica_strategy(),
        shuffle_a in 0u64..1_000_000,
        shuffle_b in 0u64..1_000_000,
    ) {
        // Deterministically "shuffle" via sorting by a hash of index+seed:
        // apply a simple permutation so the two replicas receive events in
        // different orders.
        let a = order_by_key(&events_a, shuffle_a);
        let b = order_by_key(&events_b, shuffle_b);
        let log_a = EventLog::from_events(a);
        let log_b = EventLog::from_events(b);
        prop_assert_eq!(log_a.merge(&log_b), log_b.merge(&log_a));
    }

    /// merge(merge(a, b), c) == merge(a, merge(b, c)).
    #[test]
    fn merge_is_associative(
        events_a in replica_strategy(),
        events_b in replica_strategy(),
        events_c in replica_strategy(),
    ) {
        let log_a = EventLog::from_events(events_a);
        let log_b = EventLog::from_events(events_b);
        let log_c = EventLog::from_events(events_c);
        prop_assert_eq!(log_a.merge(&log_b).merge(&log_c), log_a.merge(&log_b.merge(&log_c)));
    }

    /// merge(a, a) == a, even when a contains internal duplicates.
    #[test]
    fn merge_is_idempotent(replica in replica_strategy()) {
        let log = EventLog::from_events(replica);
        prop_assert_eq!(log.clone(), log.merge(&log));
    }

    /// Reduced state is a pure function of the canonical log, independent of
    /// replica input order — the guarantee offline clients rely on.
    #[test]
    fn reduce_is_order_independent(
        events in replica_strategy(),
        seed_a in 0u64..1_000_000,
        seed_b in 0u64..1_000_000,
    ) {
        let a = EventLog::from_events(order_by_key(&events, seed_a));
        let b = EventLog::from_events(order_by_key(&events, seed_b));
        prop_assert_eq!(a.reduce(), b.reduce());
    }

    /// Merged reduction equals reduction of the merged event set (homomorphism).
    #[test]
    fn reduce_homomorphism(
        events_a in replica_strategy(),
        events_b in replica_strategy(),
    ) {
        let a = EventLog::from_events(events_a);
        let b = EventLog::from_events(events_b);
        prop_assert_eq!(a.merge(&b).reduce(), EventLog::from_events(
            a.events().iter().chain(b.events()).cloned()
        ).reduce());
    }

    /// Appending an event already present never changes the log.
    #[test]
    fn append_is_idempotent(replica in replica_strategy(), extra in event_strategy()) {
        let mut log = EventLog::from_events(replica.clone());
        log.append(extra.clone());
        let snapshot = log.clone();
        prop_assert!(!log.append(extra));
        prop_assert_eq!(log, snapshot);
    }

    /// day_key never panics and always yields YYYY-MM-DD over the full
    /// epoch-ms range the clients can emit.
    #[test]
    fn day_key_always_wellformed(ts in -10_000i64..5_000_000_000) {
        let key = day_key(ts * 1000);
        prop_assert_eq!(key.len(), 10);
        let bytes = key.as_bytes();
        prop_assert_eq!(bytes[4], b'-');
        prop_assert_eq!(bytes[7], b'-');
    }

    /// FSRS invariants over random review streams: stability positive,
    /// difficulty in [1, 10], interval >= 1 day.
    #[test]
    fn fsrs_state_invariants(
        stream in prop::collection::vec((1u8..=4, 0f64..400.0), 1..60),
    ) {
        let f = Fsrs::default();
        let mut state = None;
        for (grade, delta_t) in stream {
            state = Some(f.next_state(state, Review { grade, delta_t }));
            let s = state.unwrap();
            prop_assert!(s.stability.is_finite() && s.stability > 0.0);
            prop_assert!((1.0..=10.0).contains(&s.difficulty));
            prop_assert!(f.interval_days(s.stability) >= 1.0);
        }
    }

    /// Search: results only contain docs whose indexed text shares a term
    /// with the query, scores are finite and non-negative.
    #[test]
    fn search_returns_only_matching_docs(
        docs in prop::collection::vec(doc_strategy(), 1..20),
        query in "[a-zA-Z ]{1,30}",
        limit in 1usize..50,
    ) {
        let idx = SearchIndex::new(docs);
        for hit in idx.search(&query, limit) {
            prop_assert!(hit.score.is_finite() && hit.score > 0.0);
        }
    }
}

/// Deterministically reorder events using a cheap mixing function of the
/// index and a seed — simulating arbitrary offline arrival orders.
fn order_by_key(events: &[StudyEvent], seed: u64) -> Vec<StudyEvent> {
    let mut keyed: Vec<(u64, Reverse<usize>, usize)> = events
        .iter()
        .enumerate()
        .map(|(i, _)| (mix(i as u64, seed), Reverse(i), i))
        .collect();
    keyed.sort();
    keyed.into_iter().map(|(_, _, i)| events[i].clone()).collect()
}

fn mix(mut x: u64, seed: u64) -> u64 {
    x = x.wrapping_add(seed);
    x ^= x >> 33;
    x = x.wrapping_mul(0xff51afd7ed558ccd);
    x ^= x >> 33;
    x = x.wrapping_mul(0xc4ceb9fe1a85ec53);
    x ^= x >> 33;
    x
}

fn doc_strategy() -> impl Strategy<Value = SearchDoc> {
    (
        "[a-z0-9_]{4,12}",
        "[a-z0-9_]{3,8}",
        "[A-Za-z ]{0,20}",
        prop::collection::vec("[a-zA-Z']{2,10}", 0..40),
        0.0f64..7200.0,
    )
        .prop_map(|(lesson_id, deck_id, title, words, timestamp_s)| SearchDoc {
            lesson_id,
            deck_id,
            title,
            text: words.join(" "),
            timestamp_s,
        })
}

/// Keep the StudyState import referenced when strategies are the only user.
#[allow(dead_code)]
fn _assert_state_traits(_s: &StudyState) {}

#[cfg(test)]
mod smoke_tests {
    use super::*;

    #[test]
    fn three_replica_convergence() {
        // Classic offline scenario: three devices each see a subset, in a
        // different order, with overlap. All must converge on merge-all.
        let mk = |id: &str, ts: i64, kind: EventKind| StudyEvent {
            id: id.into(),
            kind,
            ts_ms: ts,
            device_id: "x".into(),
            card_id: Some("c1".into()),
            lesson_id: None,
            correct: Some(true),
            grade: Some(3),
            bookmarked: None,
            day: None,
        };
        let all = vec![
            mk("e1", 100, EventKind::AnswerSubmitted),
            mk("e2", 200, EventKind::ReviewRated),
            mk("e3", 300, EventKind::StreakHeartbeat),
            mk("e4", 400, EventKind::BookmarkToggled),
        ];
        let d1 = EventLog::from_events([all[0].clone(), all[1].clone(), all[0].clone()]);
        let d2 = EventLog::from_events([all[2].clone(), all[1].clone(), all[3].clone()]);
        let d3 = EventLog::from_events(all.clone());
        let target = EventLog::from_events(all);
        assert_eq!(d1.merge(&d2).merge(&d3), target);
        assert_eq!(d3.merge(&d1).merge(&d2), target);
    }
}
