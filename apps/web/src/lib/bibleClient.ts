/**
 * bibleClient.ts — Bible reference extraction, passage fetching, and compliant caching.
 *
 * Licensing guardrails (matching v1 functions/api/esv-passage.js & functions/api/bible.js):
 * - Non-ESV translations (ASV, WEB, NKJV) may be cached in IndexedDB for offline reading
 *   and passed into the AI Study Tutor's `cachedPassages` list.
 * - ESV passage text is NEVER persisted to IndexedDB or Cache API; it stays in-memory
 *   for the current browser session only (capped at 500 verses).
 */
import { loadMeta, saveMeta } from './studyCore';
import { apiUrl } from './apiBase';
import type { CachedBiblePassage } from './tutorClient';

export type BibleTranslation = 'ASV' | 'NKJV' | 'ESV';

export interface BiblePassageResult {
  reference: string;
  translation: string;
  text: string;
  copyright?: string;
  source: 'network' | 'cache' | 'offline-fallback';
  error?: string;
}

const BIBLE_CACHE_KEY = 'bible_passage_cache_v1';

// In-memory cache (holds ESV session-only passages + fast lookup for non-ESV).
const sessionMemoryCache = new Map<string, BiblePassageResult>();

// Matches canonical Bible references like "Romans 8:33–34", "John 3:18-19", "1 John 4:8",
// "2 Corinthians 1:13", "Isaiah 32:17", "Psalm 24:1-6".
const BIBLE_REF_RE =
  /\b((?:[1-3]\s+)?(?:Genesis|Exodus|Leviticus|Numbers|Deuteronomy|Joshua|Judges|Ruth|Samuel|Kings|Chronicles|Ezra|Nehemiah|Esther|Job|Psalms?|Proverbs|Ecclesiastes|Song of Solomon|Isaiah|Jeremiah|Lamentations|Ezekiel|Daniel|Hosea|Joel|Amos|Obadiah|Jonah|Micah|Nahum|Habakkuk|Zephaniah|Haggai|Zechariah|Malachi|Matthew|Mark|Luke|John|Acts|Romans|Corinthians|Galatians|Ephesians|Philippians|Colossians|Thessalonians|Timothy|Titus|Philemon|Hebrews|James|Peter|Jude|Revelation)\s+\d{1,3}:\d{1,3}(?:\s*[–—-]\s*\d{1,3})?)\b/gi;

export function normalizeReference(ref: string): string {
  return ref
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\s*[–—-]\s*/g, '–')
    .replace(/^Psalms\s+/i, 'Psalm ');
}

/** Extract unique Bible references mentioned in a question, explanation, or transcript cue. */
export function extractBibleReferences(text: string): string[] {
  if (!text) return [];
  const seen = new Set<string>();
  const results: string[] = [];
  for (const match of text.matchAll(BIBLE_REF_RE)) {
    const cleaned = normalizeReference(match[1]);
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      results.push(cleaned);
    }
  }
  return results;
}

function cacheKey(reference: string, translation: string): string {
  return `${translation.toUpperCase()}::${normalizeReference(reference).toLowerCase()}`;
}

/** Load all persisted non-ESV passages from IndexedDB (for offline drawer + Tutor grounding). */
export async function loadCachedBiblePassages(): Promise<CachedBiblePassage[]> {
  if (typeof indexedDB === 'undefined') return [];
  try {
    const map = await loadMeta<Record<string, CachedBiblePassage>>(BIBLE_CACHE_KEY);
    if (!map) return [];
    return Object.values(map).filter(
      (p) => p && p.reference && p.text && p.translation.toUpperCase() !== 'ESV',
    );
  } catch {
    return [];
  }
}

async function persistNonEsvPassage(passage: CachedBiblePassage): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  if (passage.translation.toUpperCase() === 'ESV') return; // Never persist ESV
  try {
    const existing = (await loadMeta<Record<string, CachedBiblePassage>>(BIBLE_CACHE_KEY)) ?? {};
    existing[cacheKey(passage.reference, passage.translation)] = passage;
    await saveMeta(BIBLE_CACHE_KEY, existing);
  } catch {
    // Non-fatal
  }
}

/**
 * Fetch a Bible passage via the app's `/api/bible` (ASV/NKJV) or `/api/esv-passage` (ESV)
 * endpoints, falling back gracefully to IndexedDB cache when offline.
 */
export async function fetchBiblePassage(
  rawReference: string,
  translation: BibleTranslation = 'ASV',
  opts: { fetcher?: typeof fetch; isOnline?: boolean } = {},
): Promise<BiblePassageResult> {
  const reference = normalizeReference(rawReference);
  const key = cacheKey(reference, translation);

  // 1. Check in-memory session cache first
  const memHit = sessionMemoryCache.get(key);
  if (memHit) return { ...memHit, source: 'cache' };

  // 2. Check persisted non-ESV IndexedDB cache
  if (translation !== 'ESV' && typeof indexedDB !== 'undefined') {
    const persisted = await loadMeta<Record<string, CachedBiblePassage>>(BIBLE_CACHE_KEY).catch(
      () => null,
    );
    const hit = persisted?.[key];
    if (hit && hit.text) {
      const result: BiblePassageResult = {
        reference: hit.reference,
        translation: hit.translation,
        text: hit.text,
        copyright: hit.copyright,
        source: 'cache',
      };
      sessionMemoryCache.set(key, result);
      return result;
    }
  }

  const online =
    opts.isOnline !== undefined
      ? opts.isOnline
      : typeof navigator === 'undefined'
        ? true
        : navigator.onLine;

  if (!online) {
    return {
      reference,
      translation,
      text: '',
      source: 'offline-fallback',
      error:
        'You are offline and this passage has not been cached yet. Connect once to preview and cache non-ESV passages locally.',
    };
  }

  const fetcher = opts.fetcher ?? fetch;
  try {
    if (translation === 'ESV') {
      const res = await fetcher(apiUrl(`/api/esv-passage?q=${encodeURIComponent(reference)}`), {
        cache: 'no-store',
      });
      const json = (await res.json().catch(() => ({}))) as { text?: string; error?: string };
      if (!res.ok || !json.text) {
        return {
          reference,
          translation: 'ESV',
          text: '',
          source: 'offline-fallback',
          error: json.error || `Could not load ${reference} (ESV).`,
        };
      }
      const result: BiblePassageResult = {
        reference,
        translation: 'ESV',
        text: json.text,
        copyright: 'Scripture quotations are from the ESV® Bible (The Holy Bible, English Standard Version®).',
        source: 'network',
      };
      // Session-only memory cache (never persisted to IndexedDB)
      sessionMemoryCache.set(key, result);
      return result;
    }

    const res = await fetcher(
      apiUrl(`/api/bible?q=${encodeURIComponent(reference)}&version=${encodeURIComponent(translation)}`),
    );
    const json = (await res.json().catch(() => ({}))) as {
      text?: string;
      content?: string;
      copyright?: string;
      version?: { abbreviation?: string; copyright?: string };
      error?: string;
    };
    const passageText = (json.text || json.content || '').trim();
    if (!res.ok || !passageText) {
      return {
        reference,
        translation,
        text: '',
        source: 'offline-fallback',
        error: json.error || `Passage preview unavailable (${res.status}).`,
      };
    }
    const resolvedTranslation = json.version?.abbreviation || translation;
    const copyright = json.copyright || json.version?.copyright;
    const result: BiblePassageResult = {
      reference,
      translation: resolvedTranslation,
      text: passageText,
      copyright,
      source: 'network',
    };
    sessionMemoryCache.set(key, result);
    await persistNonEsvPassage({
      reference,
      translation: resolvedTranslation,
      text: passageText,
      copyright,
    });
    return result;
  } catch {
    return {
      reference,
      translation,
      text: '',
      source: 'offline-fallback',
      error: 'Unable to reach the Bible preview service right now.',
    };
  }
}
