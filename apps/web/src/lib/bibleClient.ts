/**
 * bibleClient.ts — Bible reference extraction, passage fetching, and compliant caching.
 *
 * Licensing & edition-integrity guardrails:
 * - Primary ASV & NKJV requests use `/api/api-bible` (`APIBIBLE_ASV`, `APIBIBLE_NKJV`) with
 *   API.Bible FUMS view reporting and `no-store` transport, falling back cleanly to `/api/bible`
 *   when `/api/api-bible` is unconfigured or unreachable.
 * - Never labels or caches a fallback edition (e.g. Amplified `AMP`) under a different
 *   requested translation key (e.g. `ASV`).
 * - ESV & licensed API.Bible passages stay in session memory only; only verified public-domain
 *   ASV / non-ESV YouVersion passages matching their own edition key are persisted in IndexedDB.
 */
import { loadMeta, saveMeta } from './studyCore';
import { apiUrl } from './apiBase';
import type { CachedBiblePassage } from './tutorClient';

export type BibleTranslation = 'ASV' | 'NKJV' | 'ESV';

export interface BiblePassageResult {
  reference: string;
  translation: string;
  requestedTranslation?: BibleTranslation;
  fallback?: boolean;
  provider?: 'api-bible' | 'youversion' | 'esv';
  text: string;
  copyright?: string;
  source: 'network' | 'cache' | 'offline-fallback';
  error?: string;
}

const BIBLE_CACHE_KEY = 'bible_passage_cache_v2';
const BIBLE_PREF_STORAGE_KEY = 'discipleos-bible-translation';

// In-memory cache (holds ESV & API.Bible session-only passages + fast lookup).
const sessionMemoryCache = new Map<string, BiblePassageResult>();

let apiBibleTrackerLoading = false;

declare global {
  interface Window {
    fumsData?: unknown[];
    fums?: (...args: unknown[]) => void;
  }
}

function reportApiBibleView(tokens?: string[]): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (!Array.isArray(tokens) || tokens.length === 0) return;
  window.fumsData = window.fumsData || [];
  window.fums =
    window.fums ||
    function (...args: unknown[]) {
      window.fumsData?.push(args);
    };
  window.fums('trackView', tokens);
  if (!apiBibleTrackerLoading) {
    apiBibleTrackerLoading = true;
    const script = document.createElement('script');
    script.src = 'https://pkg.api.bible/fumsV3.min.js';
    script.async = true;
    script.onerror = () => {
      apiBibleTrackerLoading = false;
      script.remove();
    };
    document.head.appendChild(script);
  }
}

export function normalizeEditionCode(raw?: string | null): string {
  return String(raw || '')
    .trim()
    .replace(/^APIBIBLE_/i, '')
    .replace(/^eng/i, '')
    .toUpperCase();
}

export function readPreferredBibleTranslation(): BibleTranslation {
  if (typeof window === 'undefined') return 'ASV';
  try {
    const saved = window.localStorage.getItem(BIBLE_PREF_STORAGE_KEY);
    if (saved === 'ASV' || saved === 'NKJV' || saved === 'ESV') return saved;
  } catch {
    // Ignore storage errors
  }
  return 'ASV';
}

export function savePreferredBibleTranslation(translation: BibleTranslation): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(BIBLE_PREF_STORAGE_KEY, translation);
  } catch {
    // Ignore storage errors
  }
}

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

function cacheKey(reference: string, edition: string): string {
  return `${normalizeEditionCode(edition)}::${normalizeReference(reference).toLowerCase()}`;
}

function isAuthenticCachedEdition(entry: CachedBiblePassage | null | undefined, expectedEdition?: string): boolean {
  if (!entry || !entry.reference || !entry.text || !entry.translation) return false;
  const actual = normalizeEditionCode(entry.translation);
  if (!actual || actual === 'ESV') return false;
  if (expectedEdition && actual !== normalizeEditionCode(expectedEdition)) return false;
  if (actual === 'ASV' && /amplified/i.test(entry.copyright || '')) return false;
  return true;
}

/** Load all persisted, edition-verified non-ESV passages from IndexedDB. */
export async function loadCachedBiblePassages(): Promise<CachedBiblePassage[]> {
  if (typeof indexedDB === 'undefined') return [];
  try {
    const map = await loadMeta<Record<string, CachedBiblePassage>>(BIBLE_CACHE_KEY);
    if (!map) return [];
    return Object.values(map).filter((p) => isAuthenticCachedEdition(p));
  } catch {
    return [];
  }
}

async function persistOfflinePassage(passage: CachedBiblePassage): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  if (!isAuthenticCachedEdition(passage)) return;
  try {
    const existing = (await loadMeta<Record<string, CachedBiblePassage>>(BIBLE_CACHE_KEY)) ?? {};
    const canonicalTranslation = normalizeEditionCode(passage.translation);
    existing[cacheKey(passage.reference, canonicalTranslation)] = {
      ...passage,
      translation: canonicalTranslation,
    };
    await saveMeta(BIBLE_CACHE_KEY, existing);
  } catch {
    // Non-fatal
  }
}

export function __clearBibleMemoryCacheForTests(): void {
  sessionMemoryCache.clear();
}

/**
 * Fetch a Bible passage via `/api/api-bible` (ASV/NKJV), `/api/bible` (YouVersion fallback),
 * or `/api/esv-passage` (ESV), preserving exact resolved translation metadata.
 */
export async function fetchBiblePassage(
  rawReference: string,
  translation: BibleTranslation = 'ASV',
  opts: { fetcher?: typeof fetch; isOnline?: boolean } = {},
): Promise<BiblePassageResult> {
  const reference = normalizeReference(rawReference);
  const requestedKey = cacheKey(reference, translation);

  // 1. Exact in-memory session hit for the requested translation
  const memHit = sessionMemoryCache.get(requestedKey);
  if (memHit && normalizeEditionCode(memHit.translation) === translation) {
    return {
      ...memHit,
      requestedTranslation: translation,
      fallback: false,
      source: 'cache',
    };
  }

  // 2. Check persisted IndexedDB cache (only accepts entries matching the requested edition)
  if (translation !== 'ESV' && typeof indexedDB !== 'undefined') {
    const persisted = await loadMeta<Record<string, CachedBiblePassage>>(BIBLE_CACHE_KEY).catch(
      () => null,
    );
    const hit = persisted?.[requestedKey];
    if (isAuthenticCachedEdition(hit, translation) && hit) {
      const result: BiblePassageResult = {
        reference: hit.reference,
        translation: normalizeEditionCode(hit.translation),
        requestedTranslation: translation,
        fallback: false,
        text: hit.text,
        copyright: hit.copyright,
        source: 'cache',
      };
      sessionMemoryCache.set(requestedKey, result);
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
      requestedTranslation: translation,
      text: '',
      source: 'offline-fallback',
      error:
        'You are offline and this passage has not been cached yet. Connect once to preview passages.',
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
          requestedTranslation: 'ESV',
          text: '',
          source: 'offline-fallback',
          error: json.error || `Could not load ${reference} (ESV).`,
        };
      }
      const result: BiblePassageResult = {
        reference,
        translation: 'ESV',
        requestedTranslation: 'ESV',
        fallback: false,
        provider: 'esv',
        text: json.text.trim(),
        copyright:
          'Scripture quotations are from the ESV® Bible (The Holy Bible, English Standard Version®).',
        source: 'network',
      };
      sessionMemoryCache.set(requestedKey, result);
      return result;
    }

    // Primary path for ASV & NKJV: licensed API.Bible endpoint (`APIBIBLE_ASV`, `APIBIBLE_NKJV`)
    try {
      const apiBibleRes = await fetcher(
        apiUrl(
          `/api/api-bible?q=${encodeURIComponent(reference)}&version=${encodeURIComponent(
            `APIBIBLE_${translation}`,
          )}`,
        ),
        { cache: 'no-store' },
      );
      if (apiBibleRes.ok) {
        const apiJson = (await apiBibleRes.json().catch(() => ({}))) as {
          text?: string;
          provider?: string;
          fumsTokens?: string[];
          version?: { abbreviation?: string; copyright?: string; coverage?: string };
        };
        const apiText = (apiJson.text || '').trim();
        const apiAbbr = normalizeEditionCode(apiJson.version?.abbreviation);
        if (apiText && apiAbbr === translation) {
          reportApiBibleView(apiJson.fumsTokens);
          const rawCopyright = (apiJson.version?.copyright || '').trim();
          const coveragePrefix = apiJson.version?.coverage ? `${apiJson.version.coverage}. ` : '';
          const attribution = rawCopyright
            ? `${coveragePrefix}${rawCopyright}${
                /API\.Bible/i.test(rawCopyright) ? '' : ' Provided by API.Bible.'
              }`
            : undefined;
          const result: BiblePassageResult = {
            reference,
            translation: apiAbbr,
            requestedTranslation: translation,
            fallback: false,
            provider: 'api-bible',
            text: apiText,
            copyright: attribution,
            source: 'network',
          };
          sessionMemoryCache.set(cacheKey(reference, apiAbbr), result);
          // Public-domain ASV (1901) can also assist offline study; keep licensed NKJV session-only.
          if (apiAbbr === 'ASV') {
            await persistOfflinePassage({
              reference,
              translation: 'ASV',
              text: apiText,
              copyright: attribution,
            });
          }
          return result;
        }
      }
    } catch {
      // Fall through cleanly to /api/bible fallback (e.g. local preview or mocked tests).
    }

    // Secondary path: /api/bible (YouVersion). Never mislabel a fallback edition (e.g. AMP) as ASV!
    const res = await fetcher(
      apiUrl(`/api/bible?q=${encodeURIComponent(reference)}&version=${encodeURIComponent(translation)}`),
      { cache: 'no-store' },
    );
    const json = (await res.json().catch(() => ({}))) as {
      text?: string;
      content?: string;
      copyright?: string;
      fallback?: boolean;
      version?: { abbreviation?: string; title?: string; copyright?: string; publisher?: string };
      error?: string;
    };
    const passageText = (json.text || json.content || '').trim();
    if (!res.ok || !passageText) {
      return {
        reference,
        translation,
        requestedTranslation: translation,
        text: '',
        source: 'offline-fallback',
        error: json.error || `Passage preview unavailable (${res.status}).`,
      };
    }

    const resolvedTranslation = normalizeEditionCode(json.version?.abbreviation || translation) || translation;
    const isFallback = Boolean(json.fallback || resolvedTranslation !== translation);
    const copyright =
      json.copyright ||
      [json.version?.title, json.version?.copyright, json.version?.publisher]
        .filter(Boolean)
        .join('. ') ||
      undefined;

    const result: BiblePassageResult = {
      reference,
      translation: resolvedTranslation,
      requestedTranslation: translation,
      fallback: isFallback,
      provider: 'youversion',
      text: passageText,
      copyright,
      source: 'network',
    };

    // Store ONLY under the actual returned edition key so AMP never poisons ASV:: cache!
    sessionMemoryCache.set(cacheKey(reference, resolvedTranslation), result);
    if (!isFallback && resolvedTranslation !== 'ESV') {
      await persistOfflinePassage({
        reference,
        translation: resolvedTranslation,
        text: passageText,
        copyright,
      });
    }
    return result;
  } catch (err) {
    return {
      reference,
      translation,
      requestedTranslation: translation,
      text: '',
      source: 'offline-fallback',
      error: err instanceof Error ? err.message : 'Unable to reach Bible passage service.',
    };
  }
}
