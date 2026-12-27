import type {
  CurriculumPayload,
  DeckSummary,
  LessonVideoEntry,
  TranscriptIndexEntry,
} from '../content';
import type { LessonJumpTarget } from './deckNavigation';

export interface LessonRefLink {
  key: string;
  lessonLabel: string;
  timeLabel: string;
  target: LessonJumpTarget;
  ariaLabel: string;
}

export interface ParsedLessonRef {
  links: LessonRefLink[];
  fallbackNotes: string[];
  sharedLessonLabel: string | null;
}

export interface ResolveLessonRefContext {
  deckId: string;
  decks: DeckSummary[];
  lessonVideos: LessonVideoEntry[];
  curricula: Record<string, CurriculumPayload['curriculum']>;
  transcriptIndex: TranscriptIndexEntry[];
}

interface CoreLessonCandidate {
  id: string;
  deckId: string; // legacyDeckId
  title: string;
  normTitle: string;
  normId: string;
  lessonNumber: number;
}

interface TimeRangeMatch {
  startStr: string;
  endStr: string | null;
  displayLabel: string;
  startSec: number;
  leadInSec: number;
}

const LEAD_IN_SECONDS = 3;

const TIME_RANGE_REGEX =
  /(?:\[|\()?\s*\b(\d{1,2}:\d{2}(?::\d{2})?)\b\s*(?:\]|\))?(?:\s*(?:–|-|to)\s*(?:\[|\()?\s*\b(\d{1,2}:\d{2}(?::\d{2})?)\b\s*(?:\]|\))?)?/gi;

const MINOR_WORDS = new Set([
  'a',
  'an',
  'and',
  'as',
  'at',
  'by',
  'for',
  'from',
  'in',
  'of',
  'on',
  'or',
  'the',
  'to',
  'vs',
  'with',
]);

const ROMAN_NUMERAL_REGEX = /^(?:I|II|III|IV|V|VI|VII|VIII|IX|X|XI|XII)$/;

export function parseTimeToSeconds(timeStr: string): number {
  const parts = timeStr.trim().split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

function normalizeAlnum(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function formatLessonLabel(raw: string): string {
  const trimmed = raw.replace(/\s+/g, ' ').trim();
  if (!trimmed) return '';
  const hasLower = /[a-z]/.test(trimmed);
  if (hasLower) return trimmed;

  const words = trimmed.split(' ');
  return words
    .map((word, idx) => {
      const stripped = word.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '');
      if (ROMAN_NUMERAL_REGEX.test(stripped)) return word;
      return word.replace(/[A-Za-z]+/g, (token) => {
        if (ROMAN_NUMERAL_REGEX.test(token)) return token;
        const lower = token.toLowerCase();
        if (idx > 0 && idx < words.length - 1 && MINOR_WORDS.has(lower)) {
          return lower;
        }
        return lower.charAt(0).toUpperCase() + lower.slice(1);
      });
    })
    .join(' ');
}

function extractTimeRanges(text: string): TimeRangeMatch[] {
  const out: TimeRangeMatch[] = [];
  for (const match of text.matchAll(TIME_RANGE_REGEX)) {
    const startStr = match[1];
    const endStr = match[2] ?? null;
    if (!startStr) continue;
    const startSec = parseTimeToSeconds(startStr);
    out.push({
      startStr,
      endStr,
      displayLabel: endStr ? `${startStr}–${endStr}` : startStr,
      startSec,
      leadInSec: Math.max(0, startSec - LEAD_IN_SECONDS),
    });
  }
  return out;
}

function extractPrefixBeforeTime(segment: string): string {
  return segment
    .replace(/^Lesson video:\s*/i, '')
    .replace(/\s*(?:—|–|\s-\s|\[|\(\s*(?:approx\.?\s*)?\d{1,2}:\d{2}).*$/i, '')
    .replace(/^see also\b.*$/i, '')
    .trim();
}

function buildCoreCandidates(
  lessonVideos: LessonVideoEntry[],
  transcriptIndex: TranscriptIndexEntry[],
): CoreLessonCandidate[] {
  const byDeck = new Map<string, number>();
  const out: CoreLessonCandidate[] = [];

  if (lessonVideos.length > 0) {
    for (const v of lessonVideos) {
      const idx = (byDeck.get(v.deckId) ?? 0) + 1;
      byDeck.set(v.deckId, idx);
      out.push({
        id: v.id,
        deckId: v.deckId,
        title: v.title,
        normTitle: normalizeAlnum(v.title),
        normId: normalizeAlnum(v.id.replace(/^section-\d+-/i, '')),
        lessonNumber: idx,
      });
    }
    return out;
  }

  // Offline fallback when lesson-videos.json is empty/unavailable
  const seen = new Set<string>();
  for (const t of transcriptIndex) {
    if (!t.legacyDeckId) continue;
    const key = t.videoId ?? t.id;
    if (seen.has(key)) continue;
    seen.add(key);
    const title = t.title.split(/ – Celebration Church|[- ]Celebration[- ]Church/i)[0].replace(/-/g, ' ').trim();
    const idx = (byDeck.get(t.legacyDeckId) ?? 0) + 1;
    byDeck.set(t.legacyDeckId, idx);
    out.push({
      id: key,
      deckId: t.legacyDeckId,
      title,
      normTitle: normalizeAlnum(title),
      normId: normalizeAlnum(key.replace(/^section-\d+-/i, '')),
      lessonNumber: idx,
    });
  }
  return out;
}

function matchCandidateInPool(segment: string, pool: CoreLessonCandidate[]): CoreLessonCandidate | null {
  if (pool.length === 0) return null;
  // Sort longest titles first so "TRINITY II" and "SCHOOL OF PRAYER VII" beat shorter prefixes.
  const ordered = [...pool].sort((a, b) => b.normTitle.length - a.normTitle.length);

  const prefix = extractPrefixBeforeTime(segment);
  const normPrefix = normalizeAlnum(prefix);

  // Pass 1: exact normalized prefix match
  if (normPrefix) {
    for (const cand of ordered) {
      if (normPrefix === cand.normTitle || (cand.normId && normPrefix === cand.normId)) {
        return cand;
      }
    }
  }

  // Pass 2: trailing Roman numeral or lesson number boundary match
  for (const cand of ordered) {
    const words = cand.title.trim().split(/\s+/);
    const lastWord = words[words.length - 1]?.replace(/[^a-zA-Z0-9]/g, '').toUpperCase() ?? '';
    if (words.length > 1 && (/^[IVXLCDM]+$/.test(lastWord) || /^\d+$/.test(lastWord))) {
      const base = words.slice(0, -1).join(' ').replace(/[^a-zA-Z0-9]/g, '');
      if (base) {
        const pattern = new RegExp(
          `\\b${base.split('').join('[^a-zA-Z0-9]*')}[^a-zA-Z0-9]+${lastWord}\\b`,
          'i',
        );
        if (pattern.test(segment)) return cand;
      }
    }
  }

  // Pass 3: general title boundary match
  for (const cand of ordered) {
    if (!cand.normTitle) continue;
    const pattern = new RegExp(
      `\\b${cand.normTitle.split('').join('[^a-zA-Z0-9]*')}\\b`,
      'i',
    );
    if (pattern.test(segment)) return cand;
  }

  return null;
}

function resolveCoreCandidate(
  segment: string,
  preferredLegacyDeckId: string | null,
  candidates: CoreLessonCandidate[],
): CoreLessonCandidate | null {
  if (!segment.trim()) return null;
  if (preferredLegacyDeckId) {
    const deckPool = candidates.filter((c) => c.deckId === preferredLegacyDeckId);
    const hit = matchCandidateInPool(segment, deckPool);
    if (hit) return hit;
  }
  return matchCandidateInPool(segment, candidates);
}

function buildAriaLabel(lessonLabel: string, range: TimeRangeMatch): string {
  const timeDesc = range.endStr
    ? `from ${range.startStr} to ${range.endStr}`
    : `at ${range.startStr}`;
  return `Open ${lessonLabel} ${timeDesc} in Lesson Studio`;
}

function finalizeResult(links: LessonRefLink[], fallbackNotes: string[]): ParsedLessonRef {
  let sharedLessonLabel: string | null = null;
  if (links.length > 0) {
    const first = links[0];
    const allSameLesson = links.every(
      (link) =>
        link.target.deckId === first.target.deckId &&
        link.target.lessonId === first.target.lessonId &&
        link.lessonLabel.toLowerCase() === first.lessonLabel.toLowerCase(),
    );
    if (allSameLesson) {
      sharedLessonLabel = first.lessonLabel;
    }
  }
  return { links, fallbackNotes, sharedLessonLabel };
}

export function resolveLessonRefLinks(
  refText: string,
  context: ResolveLessonRefContext,
): ParsedLessonRef {
  const trimmedRef = refText.trim();
  if (!trimmedRef) {
    return { links: [], fallbackNotes: [], sharedLessonLabel: null };
  }

  const deck = context.decks.find(
    (d) => d.id === context.deckId || d.legacyDeckId === context.deckId,
  );
  const deckByLegacy = new Map(context.decks.map((d) => [d.legacyDeckId, d]));
  const coreCandidates = buildCoreCandidates(context.lessonVideos, context.transcriptIndex);

  const links: LessonRefLink[] = [];
  const fallbackNotes: string[] = [];

  // 1. Plug Podcast & Triumph30 (YouTube episode curricula)
  if (deck && (deck.curriculum === 'plug-podcast' || deck.curriculum === 'triumph30')) {
    const cur = context.curricula[deck.curriculum];
    const deckPos = cur ? cur.decks.indexOf(deck.id) : -1;
    const episode = deckPos >= 0 && cur ? cur.episodes[deckPos] : null;
    if (episode?.videoId) {
      const segments = trimmedRef.split(';').map((s) => s.trim()).filter(Boolean);
      for (let sIdx = 0; sIdx < segments.length; sIdx++) {
        const seg = segments[sIdx];
        const ranges = extractTimeRanges(seg);
        if (ranges.length === 0) {
          fallbackNotes.push(seg);
          continue;
        }
        const prefixMatch = /^(.+?)\s*(?:—|–)\s*\d{1,2}:\d{2}/.exec(seg);
        const rawSegmentLabel = prefixMatch ? prefixMatch[1].trim() : '';
        const partMatch = /\((Part \d+)\)$/i.exec(rawSegmentLabel);
        const partKey = partMatch ? partMatch[1] : null;
        const partEntries = episode.meta?.parts ? Object.entries(episode.meta.parts) : [];
        const matchedPartEntry = partKey
          ? partEntries.find(([k]) => k.toLowerCase() === partKey.toLowerCase())
          : undefined;
        const videoId = matchedPartEntry?.[1] ?? episode.videoId;
        const lessonNumber = matchedPartEntry
          ? partEntries.indexOf(matchedPartEntry) + 1
          : deckPos + 1;

        // Avoid exposing raw ".txt" transcript filenames from Plug Podcast refs
        const cleanSegmentLabel =
          deck.curriculum === 'plug-podcast' || /\.txt$/i.test(rawSegmentLabel)
            ? episode.title
            : rawSegmentLabel || episode.title;
        const studioTitle = matchedPartEntry
          ? `${episode.title} (${matchedPartEntry[0]})`
          : episode.title;

        for (let rIdx = 0; rIdx < ranges.length; rIdx++) {
          const range = ranges[rIdx];
          links.push({
            key: `${deck.id}:${videoId}:${range.startSec}:${sIdx}:${rIdx}`,
            lessonLabel: cleanSegmentLabel,
            timeLabel: range.displayLabel,
            target: {
              deckId: deck.id,
              lessonId: videoId,
              lessonNumber,
              lessonTitle: studioTitle,
              timestampStart: range.leadInSec,
              label: `${cleanSegmentLabel} · ${range.displayLabel}`,
            },
            ariaLabel: buildAriaLabel(cleanSegmentLabel, range),
          });
        }
      }
      return finalizeResult(links, fallbackNotes);
    }
  }

  // 2. Discipleship Nationals (Nationals YouTube video + optional supporting core-deck lesson)
  if (deck && deck.curriculum === 'discipleship-nationals') {
    const cur = context.curricula['discipleship-nationals'];
    const edition = cur?.edition ?? null;
    const segments = trimmedRef.split(';').map((s) => s.trim()).filter(Boolean);

    for (let sIdx = 0; sIdx < segments.length; sIdx++) {
      const seg = segments[sIdx];
      const natMatch =
        /^Nationals video\s*[-—–]\s*(\d{1,2}:\d{2}(?::\d{2})?)(?:\s*[-–]\s*(\d{1,2}:\d{2}(?::\d{2})?))?$/i.exec(
          seg,
        );
      if (natMatch && edition?.videoId) {
        const startSec = parseTimeToSeconds(natMatch[1]);
        const range: TimeRangeMatch = {
          startStr: natMatch[1],
          endStr: natMatch[2] ?? null,
          displayLabel: natMatch[2] ? `${natMatch[1]}–${natMatch[2]}` : natMatch[1],
          startSec,
          leadInSec: Math.max(0, startSec - LEAD_IN_SECONDS),
        };
        links.push({
          key: `${deck.id}:${edition.videoId}:${range.startSec}:${sIdx}`,
          lessonLabel: 'Nationals video',
          timeLabel: range.displayLabel,
          target: {
            deckId: deck.id,
            lessonId: edition.videoId,
            lessonNumber: 1,
            lessonTitle: edition.title || 'Discipleship Nationals',
            timestampStart: range.leadInSec,
            label: `Nationals video · ${range.displayLabel}`,
          },
          ariaLabel: buildAriaLabel('Nationals video', range),
        });
        continue;
      }

      const supportMatch =
        /^(?:(Core deck:\s*.+?)\s*\|\s*)?Lesson video:\s*(.+?)\s*\[(\d{1,2}:\d{2}(?::\d{2})?)(?:\s*[-–]\s*(\d{1,2}:\d{2}(?::\d{2})?))?\]$/i.exec(
          seg,
        );
      if (supportMatch) {
        const videoName = supportMatch[2].trim();
        const startStr = supportMatch[3];
        const endStr = supportMatch[4] ?? null;
        const candidate = resolveCoreCandidate(videoName, null, coreCandidates);
        if (candidate) {
          const targetDeck = deckByLegacy.get(candidate.deckId);
          const startSec = parseTimeToSeconds(startStr);
          const range: TimeRangeMatch = {
            startStr,
            endStr,
            displayLabel: endStr ? `${startStr}–${endStr}` : startStr,
            startSec,
            leadInSec: Math.max(0, startSec - LEAD_IN_SECONDS),
          };
          const lessonLabel = formatLessonLabel(videoName);
          links.push({
            key: `${targetDeck?.id ?? candidate.deckId}:${candidate.id}:${range.startSec}:${sIdx}`,
            lessonLabel,
            timeLabel: range.displayLabel,
            target: {
              deckId: targetDeck?.id ?? candidate.deckId,
              lessonId: candidate.id,
              lessonNumber: candidate.lessonNumber,
              lessonTitle: lessonLabel,
              timestampStart: range.leadInSec,
              label: `${lessonLabel} · ${range.displayLabel}`,
            },
            ariaLabel: buildAriaLabel(lessonLabel, range),
          });
          continue;
        }
      }

      fallbackNotes.push(seg.replace(/<(https?:\/\/[^>\s]+)>/g, '$1'));
    }

    return finalizeResult(links, fallbackNotes);
  }

  // 3. CCI Discipleship core decks (and general LMS lesson refs)
  const segments = trimmedRef.split(';').map((s) => s.trim()).filter(Boolean);
  let lastCandidate: CoreLessonCandidate | null = null;
  let lastLabel = '';

  for (let sIdx = 0; sIdx < segments.length; sIdx++) {
    const seg = segments[sIdx];
    const ranges = extractTimeRanges(seg);
    const matched = resolveCoreCandidate(seg, deck?.legacyDeckId ?? null, coreCandidates);
    const candidate = matched ?? lastCandidate;

    if (matched) {
      lastCandidate = matched;
      const rawPrefix = extractPrefixBeforeTime(seg);
      lastLabel = formatLessonLabel(rawPrefix || matched.title);
    }

    if (!candidate || ranges.length === 0) {
      fallbackNotes.push(seg);
      continue;
    }

    const targetDeck = deckByLegacy.get(candidate.deckId);
    const lessonLabel = lastLabel || formatLessonLabel(candidate.title);

    for (let rIdx = 0; rIdx < ranges.length; rIdx++) {
      const range = ranges[rIdx];
      links.push({
        key: `${targetDeck?.id ?? candidate.deckId}:${candidate.id}:${range.startSec}:${sIdx}:${rIdx}`,
        lessonLabel,
        timeLabel: range.displayLabel,
        target: {
          deckId: targetDeck?.id ?? context.deckId,
          lessonId: candidate.id,
          lessonNumber: candidate.lessonNumber,
          lessonTitle: lessonLabel,
          timestampStart: range.leadInSec,
          label: `${lessonLabel} · ${range.displayLabel}`,
        },
        ariaLabel: buildAriaLabel(lessonLabel, range),
      });
    }
  }

  return finalizeResult(links, fallbackNotes);
}
