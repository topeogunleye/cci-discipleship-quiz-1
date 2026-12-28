import { reduceLog, type StudyEvent } from './studyCore';
import type { DeckQuestion } from './tutorClient';

const ADVANCED_MODES_KEY = 'discipleos-advanced-modes';

export function readAdvancedModesEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(ADVANCED_MODES_KEY) === 'true';
  } catch {
    return false;
  }
}

export function saveAdvancedModesEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ADVANCED_MODES_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Identify weak cards in a deck from the reduced CRDT event log:
 * - Cards last rated Again (1) or Hard (2), OR
 * - Cards with at least one missed answer (correct < attempts).
 * Ordered weakest-first: Again (1) -> Hard (2) -> lowest accuracy -> most recently missed.
 */
export function computeWeakCardIds(
  questions: DeckQuestion[],
  eventLog: StudyEvent[],
): string[] {
  if (questions.length === 0 || eventLog.length === 0) return [];
  const state = reduceLog(eventLog);
  const scored: Array<{ id: string; severity: number; accuracy: number; lastTs: number }> = [];

  for (const q of questions) {
    const card = state.cards[q.id];
    if (!card) continue;
    const hasMiss = card.attempts > 0 && card.correct < card.attempts;
    const lowGrade = card.last_grade === 1 || card.last_grade === 2;
    if (!hasMiss && !lowGrade) continue;

    const severity = card.last_grade === 1 ? 0 : card.last_grade === 2 ? 1 : 2;
    const accuracy = card.attempts > 0 ? card.correct / card.attempts : 0;
    const lastTs = card.last_review_ms ?? card.last_answer_ms ?? 0;
    scored.push({ id: q.id, severity, accuracy, lastTs });
  }

  scored.sort(
    (a, b) => a.severity - b.severity || a.accuracy - b.accuracy || b.lastTs - a.lastTs,
  );
  return scored.map((entry) => entry.id);
}

/** Deterministic Fisher-Yates shuffle returning a new array. */
export function shuffleItems<T>(items: readonly T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
