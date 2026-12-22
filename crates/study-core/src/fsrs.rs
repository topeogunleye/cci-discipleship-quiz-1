//! FSRS (Free Spaced Repetition Scheduler), version 5.
//!
//! Implements the three-parameter-model recall curve (stability, difficulty,
//! retrievability) with the FSRS-5 power forgetting curve and 19 default
//! weight parameters. Used for every quiz card and Bible verse recall card.
//!
//! Grades follow the standard FSRS mapping: 1 = Again, 2 = Hard, 3 = Good,
//! 4 = Easy. All time inputs/outputs are in days internally; the wasm
//! boundary works in epoch milliseconds.

/// FSRS-5 default weights, trained on the open review datasets. Can be
/// swapped for user-fitted weights of the same length.
pub const DEFAULT_WEIGHTS: [f64; 19] = [
    0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575, 0.1192, 1.01925,
    1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655, 0.6621,
];

/// Shape constant of the FSRS-5 power forgetting curve.
const DECAY: f64 = -0.5;
const FACTOR: f64 = 19.0 / 81.0;

/// Scheduler target retention in [0, 1]. 0.9 is the FSRS default.
#[derive(Debug, Clone)]
pub struct Fsrs {
    weights: [f64; 19],
    pub target_retention: f64,
}

/// A card's long-term memory state.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct MemoryState {
    /// Stability in days: time for retrievability to decay to 90%.
    pub stability: f64,
    /// Difficulty in [1, 10]; higher = harder to grow stability.
    pub difficulty: f64,
}

/// A review the scheduler is asked to process.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Review {
    /// Grade: 1 Again, 2 Hard, 3 Good, 4 Easy.
    pub grade: u8,
    /// Days elapsed since the previous review of this card (0 for first/same-day).
    pub delta_t: f64,
}

impl Default for Fsrs {
    fn default() -> Self {
        Fsrs { weights: DEFAULT_WEIGHTS, target_retention: 0.9 }
    }
}

impl Fsrs {
    pub fn new(weights: [f64; 19], target_retention: f64) -> Self {
        assert!(target_retention > 0.0 && target_retention < 1.0, "target_retention must be in (0, 1)");
        Fsrs { weights, target_retention }
    }

    fn w(&self, i: usize) -> f64 {
        self.weights[i]
    }

    /// Retrievability R(days_elapsed, stability) — probability the card is
    /// still recalled after `days_elapsed` days. Uses the FSRS-5 power
    /// forgetting curve: R = (1 + FACTOR * t / S)^DECAY.
    pub fn retrievability(&self, days_elapsed: f64, stability: f64) -> f64 {
        if stability <= 0.0 {
            return 0.0;
        }
        (1.0 + FACTOR * days_elapsed.max(0.0) / stability).powf(DECAY)
    }

    /// Initial stability for the first review with grade `grade` (1..=4).
    fn initial_stability(&self, grade: u8) -> f64 {
        self.w((grade as usize).min(4) - 1)
    }

    /// Initial difficulty for the first review with grade `grade`.
    fn initial_difficulty(&self, grade: u8) -> f64 {
        self.clamp_difficulty(self.w(4) - (self.w(5) * ((grade as f64) - 1.0)).exp() + 1.0)
    }

    fn clamp_difficulty(&self, d: f64) -> f64 {
        d.clamp(1.0, 10.0)
    }

    /// Next difficulty after a review, with linear damping toward D0(4)
    /// and mean reversion (FSRS-5 formulation).
    fn next_difficulty(&self, d: f64, grade: u8) -> f64 {
        let d0_easy = self.initial_difficulty(4);
        // Linear damping: the delta is scaled down as difficulty approaches
        // its floor, preventing D from going far below 1 on "Easy" streaks.
        let linear_damping = d - self.w(6) * ((grade as f64) - 3.0);
        let damped = self.w(7) * d0_easy + (1.0 - self.w(7)) * linear_damping;
        // Mean reversion toward the easy initial difficulty.
        let reverted = self.w(8) * d0_easy + (1.0 - self.w(8)) * damped;
        self.clamp_difficulty(reverted)
    }

    /// Post-lapse (forgotten) stability.
    fn stability_after_failure(&self, d: f64, s: f64, r: f64) -> f64 {
        let w = &self.weights;
        w[11] * d.powf(-w[12]) * ((s + 1.0).powf(w[13]) - 1.0) * (-(1.0 - r) * w[14]).exp()
    }

    /// Successful-recall stability growth (long interval, delta_t > 0).
    fn stability_after_success(&self, d: f64, s: f64, r: f64, grade: u8) -> f64 {
        let w = &self.weights;
        let hard_penalty = if grade == 2 { w[15] } else { 1.0 };
        let easy_bonus = if grade == 4 { w[16] } else { 1.0 };
        s * (1.0 + (-w[8]).exp() * (11.0 - d) * s.powf(-w[9]) * ((1.0 - r) * w[10]).exp_m1()
            * hard_penalty
            * easy_bonus)
    }

    /// Same-day stability update (FSRS-5 short-term model).
    fn stability_same_day(&self, s: f64, grade: u8) -> f64 {
        s * (self.w(17) * ((grade as f64) - 3.0 + self.w(18))).exp()
    }

    /// Process a review, producing the card's next memory state.
    /// `prev` is None for a card never reviewed long-term.
    pub fn next_state(&self, prev: Option<MemoryState>, review: Review) -> MemoryState {
        let grade = review.grade.clamp(1, 4);
        match prev {
            None => MemoryState {
                stability: self.initial_stability(grade),
                difficulty: self.initial_difficulty(grade),
            },
            Some(prev) => {
                let r = self.retrievability(review.delta_t, prev.stability);
                let stability = if review.delta_t == 0.0 {
                    self.stability_same_day(prev.stability, grade)
                } else if grade == 1 {
                    self.stability_after_failure(prev.difficulty, prev.stability, r).max(0.01)
                } else {
                    self.stability_after_success(prev.difficulty, prev.stability, r, grade)
                };
                MemoryState { stability, difficulty: self.next_difficulty(prev.difficulty, grade) }
            }
        }
    }

    /// Interval in days until retrievability drops to `target_retention`.
    /// From R = (1 + FACTOR*t/S)^DECAY solved for t.
    pub fn interval_days(&self, stability: f64) -> f64 {
        let t = stability / FACTOR * (self.target_retention.powf(1.0 / DECAY) - 1.0);
        t.max(1.0)
    }

    /// Convenience: next due date in epoch milliseconds.
    pub fn next_due_ms(&self, prev: Option<MemoryState>, review: Review, now_ms: i64) -> i64 {
        let state = self.next_state(prev, review);
        now_ms + (self.interval_days(state.stability) * 24.0 * 60.0 * 60.0 * 1000.0).round() as i64
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn first_review_uses_initial_weights() {
        let f = Fsrs::default();
        let s_good = f.next_state(None, Review { grade: 3, delta_t: 0.0 });
        assert!((s_good.stability - DEFAULT_WEIGHTS[2]).abs() < 1e-9);
        assert!(s_good.difficulty >= 1.0 && s_good.difficulty <= 10.0);
        // Harder grades => shorter initial stability, lower difficulty.
        let s_again = f.next_state(None, Review { grade: 1, delta_t: 0.0 });
        assert!(s_again.stability < s_good.stability);
        assert!(s_again.difficulty > s_good.difficulty);
    }

    #[test]
    fn retrievability_monotonic_and_bounded() {
        let f = Fsrs::default();
        assert!(f.retrievability(0.0, 10.0) > f.retrievability(10.0, 10.0));
        assert!(f.retrievability(5.0, 5.0) > f.retrievability(5.0, 1.0));
        assert!((f.retrievability(0.0, 1e9) - 1.0).abs() < 1e-6);
        assert!(f.retrievability(1e9, 1.0) >= 0.0);
    }

    #[test]
    fn good_reviews_grow_stability_failures_shrink_it() {
        let f = Fsrs::default();
        let mut s = Some(f.next_state(None, Review { grade: 3, delta_t: 0.0 }));
        for _ in 0..5 {
            let next = f.next_state(s, Review { grade: 3, delta_t: 10.0 });
            assert!(next.stability > s.unwrap().stability);
            s = Some(next);
        }
        let forgotten = f.next_state(s, Review { grade: 1, delta_t: 30.0 });
        assert!(forgotten.stability < s.unwrap().stability);
        assert!(forgotten.stability > 0.0);
    }

    #[test]
    fn difficulty_stays_bounded() {
        let f = Fsrs::default();
        let mut s = Some(f.next_state(None, Review { grade: 4, delta_t: 0.0 }));
        for _ in 0..30 {
            s = Some(f.next_state(s, Review { grade: 4, delta_t: 3.0 }));
            assert!((1.0..=10.0).contains(&s.unwrap().difficulty), "difficulty out of bounds: {}", s.unwrap().difficulty);
        }
        let mut s = Some(f.next_state(None, Review { grade: 1, delta_t: 0.0 }));
        for _ in 0..30 {
            s = Some(f.next_state(s, Review { grade: 1, delta_t: 1.0 }));
            assert!((1.0..=10.0).contains(&s.unwrap().difficulty));
        }
    }

    #[test]
    fn interval_meets_target_retention() {
        let f = Fsrs::default();
        let s = 10.0;
        let r = f.retrievability(f.interval_days(s), s);
        assert!((r - f.target_retention).abs() < 1e-9, "r={r}");
    }

    #[test]
    fn easy_beats_good_beats_hard_growth() {
        let f = Fsrs::default();
        let prev = Some(f.next_state(None, Review { grade: 3, delta_t: 0.0 }));
        let easy = f.next_state(prev, Review { grade: 4, delta_t: 5.0 }).stability;
        let good = f.next_state(prev, Review { grade: 3, delta_t: 5.0 }).stability;
        let hard = f.next_state(prev, Review { grade: 2, delta_t: 5.0 }).stability;
        assert!(easy > good && good > hard);
    }

    #[test]
    fn same_day_review_modestly_grows_stability() {
        let f = Fsrs::default();
        let s0 = f.next_state(None, Review { grade: 3, delta_t: 0.0 });
        let s1 = f.next_state(Some(s0), Review { grade: 3, delta_t: 0.0 });
        assert!(s1.stability > s0.stability && s1.stability < s0.stability * 2.0);
    }
}
