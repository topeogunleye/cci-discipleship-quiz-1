/**
 * watchHistory.ts — Safe local Continue Watching positions and video-scoped quiz matching.
 *
 * Guardrails:
 * - Stores only bounded numeric timestamps and validated deck/lesson IDs (no URLs or secrets).
 * - Ignores accidental opens (< 5s) and clears entries when finished (within 10s or >= 97%).
 * - Reuses `resolveLessonRefLinks` so lesson-scoped quizzes match the exact same lesson rules
 *   as clickable Lesson ref pills across core LMS lessons, Roman numerals, and multi-part episodes.
 */
import { resolveLessonRefLinks, type ResolveLessonRefContext } from './lessonRefs';
import type { DeckQuestion } from './tutorClient';

export interface WatchHistoryEntry {
  deckId: string;
  legacyDeckId: string | null;
  deckTitle: string;
  lessonId: string;
  lessonTitle: string;
  positionSec: number;
  durationSec: number | null;
  updatedAtMs: number;
}

export const WATCH_HISTORY_STORAGE_KEY = 'discipleos-watch-history-v1';
export const MIN_RESUME_SECONDS = 5;
const COMPLETE_TAIL_SECONDS = 10;
const COMPLETE_RATIO = 0.97;
const MAX_WATCH_ENTRIES = 24;
const SAFE_ID_RE = /^[a-zA-Z0-9._:-]{1,180}$/;

function sanitizeEntry(raw: unknown): WatchHistoryEntry | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const deckId = typeof obj.deckId === 'string' && SAFE_ID_RE.test(obj.deckId) ? obj.deckId : null;
  const lessonId =
    typeof obj.lessonId === 'string' && SAFE_ID_RE.test(obj.lessonId) ? obj.lessonId : null;
  if (!deckId || !lessonId) return null;

  const positionSec = Number(obj.positionSec);
  if (!Number.isFinite(positionSec) || positionSec < MIN_RESUME_SECONDS) return null;

  const rawDuration = obj.durationSec === null || obj.durationSec === undefined ? null : Number(obj.durationSec);
  const durationSec =
    rawDuration !== null && Number.isFinite(rawDuration) && rawDuration > 0
      ? Math.floor(rawDuration)
      : null;

  if (durationSec !== null && isLessonCompleted(positionSec, durationSec)) return null;

  const updatedAtMs = Number(obj.updatedAtMs);
  if (!Number.isFinite(updatedAtMs) || updatedAtMs <= 0) return null;

  const legacyDeckId =
    typeof obj.legacyDeckId === 'string' && SAFE_ID_RE.test(obj.legacyDeckId)
      ? obj.legacyDeckId
      : null;
  const deckTitle = typeof obj.deckTitle === 'string' ? obj.deckTitle.slice(0, 180).trim() : '';
  const lessonTitle = typeof obj.lessonTitle === 'string' ? obj.lessonTitle.slice(0, 180).trim() : '';

  return {
    deckId,
    legacyDeckId,
    deckTitle,
    lessonId,
    lessonTitle,
    positionSec: Math.floor(positionSec),
    durationSec,
    updatedAtMs: Math.floor(updatedAtMs),
  };
}

export function isLessonCompleted(positionSec: number, durationSec: number | null): boolean {
  if (durationSec === null || !Number.isFinite(durationSec) || durationSec <= 0) return false;
  if (durationSec <= COMPLETE_TAIL_SECONDS * 2) {
    return positionSec / durationSec >= COMPLETE_RATIO;
  }
  return (
    positionSec >= durationSec - COMPLETE_TAIL_SECONDS ||
    positionSec / durationSec >= COMPLETE_RATIO
  );
}

export function readWatchHistory(): WatchHistoryEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(WATCH_HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(sanitizeEntry)
      .filter((entry): entry is WatchHistoryEntry => entry !== null)
      .sort((a, b) => b.updatedAtMs - a.updatedAtMs)
      .slice(0, MAX_WATCH_ENTRIES);
  } catch {
    return [];
  }
}

function writeWatchHistory(entries: WatchHistoryEntry[]): WatchHistoryEntry[] {
  const sorted = [...entries]
    .sort((a, b) => b.updatedAtMs - a.updatedAtMs)
    .slice(0, MAX_WATCH_ENTRIES);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(WATCH_HISTORY_STORAGE_KEY, JSON.stringify(sorted));
    } catch {
      // Ignore storage quota errors
    }
  }
  return sorted;
}

export function getLessonWatchPosition(
  deckId: string,
  lessonId: string,
): WatchHistoryEntry | null {
  return (
    readWatchHistory().find((entry) => entry.deckId === deckId && entry.lessonId === lessonId) ??
    null
  );
}

export function getMostRecentWatchEntry(): WatchHistoryEntry | null {
  return readWatchHistory()[0] ?? null;
}

export function saveLessonWatchPosition(
  input: Omit<WatchHistoryEntry, 'updatedAtMs'>,
  nowMs = Date.now(),
): WatchHistoryEntry[] {
  const current = readWatchHistory().filter(
    (entry) => !(entry.deckId === input.deckId && entry.lessonId === input.lessonId),
  );
  const pos = Math.floor(input.positionSec);
  const dur =
    input.durationSec !== null && Number.isFinite(input.durationSec) && input.durationSec > 0
      ? Math.floor(input.durationSec)
      : null;

  // Below resume threshold or finished: clear saved resume checkpoint cleanly.
  if (!Number.isFinite(pos) || pos < MIN_RESUME_SECONDS || isLessonCompleted(pos, dur)) {
    return writeWatchHistory(current);
  }

  const sanitized = sanitizeEntry({ ...input, positionSec: pos, durationSec: dur, updatedAtMs: nowMs });
  if (!sanitized) return current;
  return writeWatchHistory([sanitized, ...current]);
}

export function clearLessonWatchPosition(deckId: string, lessonId: string): WatchHistoryEntry[] {
  const remaining = readWatchHistory().filter(
    (entry) => !(entry.deckId === deckId && entry.lessonId === lessonId),
  );
  return writeWatchHistory(remaining);
}

/**
 * Filter a deck's questions strictly to those whose `ref` resolves to `activeLessonId`.
 * Preserves deck order and deduplicates IDs.
 */
export function filterQuestionIdsForLesson(
  questions: DeckQuestion[],
  activeLessonId: string,
  ctx: ResolveLessonRefContext,
): string[] {
  if (!activeLessonId || questions.length === 0) return [];
  const seen = new Set<string>();
  const matched: string[] = [];

  for (const q of questions) {
    if (!q.ref || seen.has(q.id)) continue;
    const parsed = resolveLessonRefLinks(q.ref, ctx);
    if (parsed.links.some((link) => link.target.lessonId === activeLessonId)) {
      seen.add(q.id);
      matched.push(q.id);
    }
  }
  return matched;
}
