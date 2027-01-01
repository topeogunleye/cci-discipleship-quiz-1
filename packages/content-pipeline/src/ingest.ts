import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { z } from 'zod';
import {
  ChunkIndexArtifact,
  DeckArtifact,
  TranscriptArtifact,
  contentHash,
  type TextChunk,
} from './schema.js';

export const EMBEDDING_DIM = 1536;

export const EnrichedContentChunkSchema = z.object({
  id: z.string().min(1),
  chunk_kind: z.enum(['transcript', 'quiz-question', 'bible-passage']),
  deck_id: z.string().min(1),
  legacy_deck_id: z.string().nullable(),
  lesson_id: z.string().min(1),
  lesson_number: z.number().int().nonnegative(),
  lesson_title: z.string().min(1),
  source_file: z.string().min(1),
  timestamp_start: z.number().int().nonnegative(),
  timestamp_end: z.number().int().nonnegative(),
  scripture_refs: z.array(z.string()),
  content: z.string().min(1),
  metadata: z.record(z.unknown()),
});
export type EnrichedContentChunk = z.infer<typeof EnrichedContentChunkSchema>;

export interface EmbeddedContentChunk extends EnrichedContentChunk {
  embedding: number[];
}

export interface OfflineSearchDoc {
  lesson_id: string;
  deck_id: string;
  title: string;
  text: string;
  timestamp_s: number;
  chunk_id: string;
  chunk_kind: 'transcript' | 'quiz-question' | 'bible-passage';
  lesson_number: number;
  lesson_title: string;
  scripture_refs: string[];
  question_id?: string | null;
}

export interface CachedBiblePassageInput {
  reference: string;
  translation: string;
  text: string;
  copyright?: string;
  provider?: string;
}

export interface BuildEnrichedChunksOptions {
  repoRoot: string;
  pipelineOutDir?: string;
  cachedBiblePassagesPath?: string;
}

// Canonical 66 books sorted longest-first for greedy regex matching.
const BIBLE_BOOKS: Array<[string, string]> = [
  ['Song of Solomon', 'Song of Solomon'],
  ['Song of Songs', 'Song of Solomon'],
  ['1 Thessalonians', '1 Thessalonians'],
  ['2 Thessalonians', '2 Thessalonians'],
  ['1 Corinthians', '1 Corinthians'],
  ['2 Corinthians', '2 Corinthians'],
  ['1 Chronicles', '1 Chronicles'],
  ['2 Chronicles', '2 Chronicles'],
  ['Deuteronomy', 'Deuteronomy'],
  ['Ecclesiastes', 'Ecclesiastes'],
  ['Philippians', 'Philippians'],
  ['Lamentations', 'Lamentations'],
  ['Revelation', 'Revelation'],
  ['1 Timothy', '1 Timothy'],
  ['2 Timothy', '2 Timothy'],
  ['Colossians', 'Colossians'],
  ['1 Samuel', '1 Samuel'],
  ['2 Samuel', '2 Samuel'],
  ['Ephesians', 'Ephesians'],
  ['Galatians', 'Galatians'],
  ['Leviticus', 'Leviticus'],
  ['Nehemiah', 'Nehemiah'],
  ['Proverbs', 'Proverbs'],
  ['Habakkuk', 'Habakkuk'],
  ['Zephaniah', 'Zephaniah'],
  ['Zechariah', 'Zechariah'],
  ['Jeremiah', 'Jeremiah'],
  ['Philemon', 'Philemon'],
  ['1 Kings', '1 Kings'],
  ['2 Kings', '2 Kings'],
  ['1 Peter', '1 Peter'],
  ['2 Peter', '2 Peter'],
  ['Ezekiel', 'Ezekiel'],
  ['Genesis', 'Genesis'],
  ['Hebrews', 'Hebrews'],
  ['Malachi', 'Malachi'],
  ['Matthew', 'Matthew'],
  ['Numbers', 'Numbers'],
  ['Obadiah', 'Obadiah'],
  ['1 John', '1 John'],
  ['2 John', '2 John'],
  ['3 John', '3 John'],
  ['Daniel', 'Daniel'],
  ['Exodus', 'Exodus'],
  ['Esther', 'Esther'],
  ['Haggai', 'Haggai'],
  ['Isaiah', 'Isaiah'],
  ['Joshua', 'Joshua'],
  ['Judges', 'Judges'],
  ['Psalms', 'Psalm'],
  ['Psalm', 'Psalm'],
  ['Romans', 'Romans'],
  ['Hosea', 'Hosea'],
  ['James', 'James'],
  ['Jonah', 'Jonah'],
  ['Micah', 'Micah'],
  ['Nahum', 'Nahum'],
  ['Titus', 'Titus'],
  ['Acts', 'Acts'],
  ['Amos', 'Amos'],
  ['Ezra', 'Ezra'],
  ['Joel', 'Joel'],
  ['John', 'John'],
  ['Jude', 'Jude'],
  ['Luke', 'Luke'],
  ['Mark', 'Mark'],
  ['Ruth', 'Ruth'],
  ['Job', 'Job'],
];

const BOOK_CANONICAL = new Map(BIBLE_BOOKS.map(([k, v]) => [k.toLowerCase(), v]));
const BOOK_PATTERN = BIBLE_BOOKS.map(([name]) => name.replace(/\s+/g, '\\s+')).join('|');

// Written form: "Romans 8:33–34", "John 3:18-19", "1 Corinthians 15:3, 4"
const WRITTEN_REF_RE = new RegExp(
  `\\b(${BOOK_PATTERN})\\s+(\\d{1,3})\\s*:\\s*(\\d{1,3}(?:\\s*[–—-]\\s*\\d{1,3})?)`,
  'gi',
);

// Spoken transcript form: "Isaiah, chapter 32, verse 17" / "Romans chapter 8 verses 33 to 34"
const SPOKEN_REF_RE = new RegExp(
  `\\b(${BOOK_PATTERN})[,\\s]+chapter\\s+(\\d{1,3})[,\\s]+verses?\\s+(\\d{1,3})(?:\\s*(?:to|through|[–—-])\\s*(\\d{1,3}))?`,
  'gi',
);

/**
 * Extract canonical Bible references (`Book Ch:V` or `Book Ch:V-V`) from text.
 */
export function extractScriptureRefs(text: string): string[] {
  if (!text) return [];
  const found = new Set<string>();

  for (const m of text.matchAll(WRITTEN_REF_RE)) {
    const rawBook = m[1].replace(/\s+/g, ' ').trim().toLowerCase();
    const book = BOOK_CANONICAL.get(rawBook);
    const chapter = Number(m[2]);
    if (!book || chapter < 1 || chapter > 150) continue;
    const verseSpec = m[3].replace(/\s+/g, '').replace(/[–—]/g, '-');
    const [vStart, vEnd] = verseSpec.split('-').map(Number);
    if (vStart < 1 || vStart > 176) continue;
    if (vEnd !== undefined && (vEnd < vStart || vEnd > 176)) continue;
    found.add(`${book} ${chapter}:${vEnd !== undefined ? `${vStart}-${vEnd}` : vStart}`);
  }

  for (const m of text.matchAll(SPOKEN_REF_RE)) {
    const rawBook = m[1].replace(/\s+/g, ' ').trim().toLowerCase();
    const book = BOOK_CANONICAL.get(rawBook);
    const chapter = Number(m[2]);
    const vStart = Number(m[3]);
    const vEnd = m[4] ? Number(m[4]) : undefined;
    if (!book || chapter < 1 || chapter > 150 || vStart < 1 || vStart > 176) continue;
    if (vEnd !== undefined && (vEnd < vStart || vEnd > 176)) continue;
    found.add(`${book} ${chapter}:${vEnd !== undefined ? `${vStart}-${vEnd}` : vStart}`);
  }

  return [...found];
}

/** Parse first timestamp (`MM:SS` or `HH:MM:SS`) from a deck REF string into seconds. */
export function parseRefTimestampSeconds(ref: string): number {
  if (!ref) return 0;
  const m = /(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(ref);
  if (!m) return 0;
  if (m[3] !== undefined) {
    return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  }
  return Number(m[1]) * 60 + Number(m[2]);
}

function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function titleCaseLesson(raw: string): string {
  const cleaned = raw
    .replace(/-Celebration-Church-International-LMS.*$/i, '')
    .replace(/-mp4-.*$/i, '')
    .replace(/\.md$/i, '')
    .replace(/\.srt$/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'Lesson';
  return cleaned
    .split(' ')
    .map((word) => {
      if (/^(I|II|III|IV|V|VI|VII|VIII|IX|X)$/i.test(word)) return word.toUpperCase();
      if (/^(of|the|and|in|on|to|for|a|an|at|by|from|with)$/i.test(word)) return word.toLowerCase();
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(' ')
    .replace(/^[a-z]/, (c) => c.toUpperCase());
}

function extractRefLessonName(ref: string): string | null {
  if (!ref) return null;
  const beforeDash = ref.split(/[—–-]\s*\d/)[0]?.trim();
  if (!beforeDash || beforeDash.length < 2) return null;
  if (/^(?:Source:\s*)?<?https?:\/\//i.test(beforeDash)) return null;
  return beforeDash.replace(/[—–-]\s*$/, '').trim();
}

interface ManifestDeck {
  id: string;
  legacyDeckId: string;
  title: string;
  sourceFile: string;
  curriculum: string | null;
  questions: number;
}

interface LessonVideoEntry {
  id: string;
  deckId: string;
  title: string;
  objectKey?: string;
}

interface LessonTranscriptMapEntry {
  videoId: string;
  file: string;
}

/**
 * Enrich all chunks produced by `packages/content-pipeline` with valid `deck_id`,
 * `lesson_number`, `lesson_title`, `timestamp_start`, `scripture_refs`, and metadata,
 * plus any attributed cached Bible passages.
 */
export function buildEnrichedChunks(opts: BuildEnrichedChunksOptions): {
  chunks: EnrichedContentChunk[];
  searchDocs: OfflineSearchDoc[];
  lessonCatalog: Array<{
    lesson_number: number;
    lesson_id: string;
    lesson_title: string;
    deck_id: string;
    legacy_deck_id: string | null;
  }>;
} {
  const repoRoot = resolve(opts.repoRoot);
  const outDir = resolve(opts.pipelineOutDir ?? join(repoRoot, '.pipeline-out'));

  const manifest = JSON.parse(readFileSync(join(outDir, 'manifest.json'), 'utf8')) as {
    sourceFingerprint: string;
    decks: ManifestDeck[];
  };
  const chunkIndex = ChunkIndexArtifact.parse(
    JSON.parse(readFileSync(join(outDir, 'chunks.json'), 'utf8')),
  );

  // Load lesson video catalog & transcript filename mappings.
  const videosPath = join(repoRoot, 'content/lesson-videos.json');
  const videos: LessonVideoEntry[] = existsSync(videosPath)
    ? (JSON.parse(readFileSync(videosPath, 'utf8')).videos as LessonVideoEntry[])
    : [];
  const ltPath = join(repoRoot, 'content/lesson-transcripts.json');
  const ltEntries: LessonTranscriptMapEntry[] = existsSync(ltPath)
    ? (JSON.parse(readFileSync(ltPath, 'utf8')).transcripts as LessonTranscriptMapEntry[])
    : [];

  const deckById = new Map<string, ManifestDeck>();
  const deckByLegacyId = new Map<string, ManifestDeck>();
  const sectionNumToDeck = new Map<number, ManifestDeck>();
  for (const d of manifest.decks) {
    deckById.set(d.id, d);
    deckByLegacyId.set(d.legacyDeckId, d);
    const m = /^decks\/section-(\d+)-/.exec(d.sourceFile);
    if (m) sectionNumToDeck.set(Number(m[1]), d);
  }

  // Load question metadata (deckId, ref, bible, explanation) from deck artifacts.
  const questionMeta = new Map<
    string,
    { deckId: string; deckTitle: string; ref: string; bible: string; explanation: string; question: string }
  >();
  const decksOutDir = join(outDir, 'decks');
  if (existsSync(decksOutDir)) {
    for (const file of readdirSync(decksOutDir).filter((f) => f.endsWith('.json')).sort()) {
      const parsed = DeckArtifact.parse(JSON.parse(readFileSync(join(decksOutDir, file), 'utf8')));
      for (const q of parsed.deck.questions) {
        questionMeta.set(q.id, {
          deckId: parsed.deck.id,
          deckTitle: parsed.deck.title,
          ref: q.ref,
          bible: q.bible,
          explanation: q.explanation,
          question: q.question,
        });
      }
    }
  }

  // Load transcript metadata from transcript artifacts.
  const transcriptMeta = new Map<string, { title: string; section: string | null; sourceFile: string }>();
  const transcriptsOutDir = join(outDir, 'transcripts');
  if (existsSync(transcriptsOutDir)) {
    for (const file of readdirSync(transcriptsOutDir).filter((f) => f.endsWith('.json')).sort()) {
      const parsed = TranscriptArtifact.parse(
        JSON.parse(readFileSync(join(transcriptsOutDir, file), 'utf8')),
      );
      transcriptMeta.set(parsed.transcript.id, {
        title: parsed.transcript.title,
        section: parsed.transcript.section,
        sourceFile: parsed.transcript.sourceFile,
      });
    }
  }

  // Build deterministic lesson number registry starting from content/lesson-videos.json.
  const videoById = new Map<string, LessonVideoEntry>();
  const videoByTitleSlug = new Map<string, LessonVideoEntry>();
  const lessonNumberByKey = new Map<string, number>();
  const lessonCatalog: Array<{
    lesson_number: number;
    lesson_id: string;
    lesson_title: string;
    deck_id: string;
    legacy_deck_id: string | null;
  }> = [];

  let nextLessonNumber = 1;
  for (const v of videos) {
    videoById.set(v.id, v);
    videoByTitleSlug.set(slug(v.title), v);
    const deck = deckByLegacyId.get(v.deckId);
    const deckId = deck?.id ?? v.deckId;
    const lessonNumber = nextLessonNumber++;
    lessonNumberByKey.set(v.id, lessonNumber);
    lessonCatalog.push({
      lesson_number: lessonNumber,
      lesson_id: v.id,
      lesson_title: titleCaseLesson(v.title),
      deck_id: deckId,
      legacy_deck_id: deck?.legacyDeckId ?? v.deckId,
    });
  }

  const ltByFile = new Map(ltEntries.map((e) => [e.file, e.videoId]));

  function getOrAssignLessonNumber(
    lessonId: string,
    lessonTitle: string,
    deckId: string,
    legacyDeckId: string | null,
  ): number {
    const existing = lessonNumberByKey.get(lessonId);
    if (existing !== undefined) return existing;
    const assigned = nextLessonNumber++;
    lessonNumberByKey.set(lessonId, assigned);
    lessonCatalog.push({
      lesson_number: assigned,
      lesson_id: lessonId,
      lesson_title: lessonTitle,
      deck_id: deckId,
      legacy_deck_id: legacyDeckId,
    });
    return assigned;
  }

  const enriched: EnrichedContentChunk[] = [];
  const searchDocs: OfflineSearchDoc[] = [];

  for (const chunk of chunkIndex.chunks) {
    const cit = chunk.citations[0] ?? {
      sourceFile: 'unknown',
      line: 0,
      startMs: 0,
      endMs: 0,
      speaker: null,
    };

    if (chunk.kind === 'quiz-question') {
      const qm = chunk.questionId ? questionMeta.get(chunk.questionId) : undefined;
      const deck = qm ? deckById.get(qm.deckId) : manifest.decks.find((d) => d.sourceFile === cit.sourceFile);
      const deckId = deck?.id ?? qm?.deckId ?? 'unknown-deck';
      const legacyDeckId = deck?.legacyDeckId ?? null;
      const refName = qm ? extractRefLessonName(qm.ref) : null;
      const matchedVideo = refName ? videoByTitleSlug.get(slug(refName)) : undefined;
      const lessonId = matchedVideo?.id ?? deckId;
      const lessonTitle = matchedVideo
        ? titleCaseLesson(matchedVideo.title)
        : refName || deck?.title || qm?.deckTitle || 'Study Deck';
      const lessonNumber = getOrAssignLessonNumber(lessonId, lessonTitle, deckId, legacyDeckId);
      const tsStart = qm ? parseRefTimestampSeconds(qm.ref) : 0;
      const scriptureRefs = extractScriptureRefs(`${qm?.bible ?? ''} ${chunk.text}`);

      const record = EnrichedContentChunkSchema.parse({
        id: chunk.id,
        chunk_kind: 'quiz-question',
        deck_id: deckId,
        legacy_deck_id: legacyDeckId,
        lesson_id: lessonId,
        lesson_number: lessonNumber,
        lesson_title: lessonTitle,
        source_file: cit.sourceFile,
        timestamp_start: tsStart,
        timestamp_end: tsStart,
        scripture_refs: scriptureRefs,
        content: chunk.text,
        metadata: {
          questionId: chunk.questionId,
          deckTitle: deck?.title ?? qm?.deckTitle ?? lessonTitle,
          ref: qm?.ref ?? '',
          bible: qm?.bible ?? '',
          videoId: matchedVideo?.id ?? null,
          sourceFingerprint: manifest.sourceFingerprint,
        },
      });
      enriched.push(record);
      searchDocs.push({
        lesson_id: record.lesson_id,
        deck_id: record.deck_id,
        title: `Lesson ${record.lesson_number}: ${record.lesson_title} (${deck?.title ?? record.lesson_title})`,
        text: record.content,
        timestamp_s: record.timestamp_start,
        chunk_id: record.id,
        chunk_kind: record.chunk_kind,
        lesson_number: record.lesson_number,
        lesson_title: record.lesson_title,
        scripture_refs: record.scripture_refs,
        question_id: chunk.questionId,
      });
    } else {
      // Transcript chunk (.md or .srt)
      const sf = cit.sourceFile;
      let matchedVideo: LessonVideoEntry | undefined;
      let deck: ManifestDeck | undefined;

      if (sf.startsWith('transcript/')) {
        const fname = sf.slice('transcript/'.length);
        const mappedVid = ltByFile.get(fname);
        matchedVideo = mappedVid ? videoById.get(mappedVid) : undefined;
        if (!matchedVideo) {
          const base = fname.replace(/-Celebration-Church-International-LMS.*$|-mp4-.*$/i, '');
          matchedVideo = videoByTitleSlug.get(slug(base));
        }
        if (matchedVideo) {
          deck = deckByLegacyId.get(matchedVideo.deckId);
        }
      } else if (sf.startsWith('transcripts/')) {
        const secMatch = /^transcripts\/Section\s+(\d+)\b/i.exec(sf);
        if (secMatch) {
          deck = sectionNumToDeck.get(Number(secMatch[1]));
        }
        const fname = basename(sf, '.md');
        const base = fname.replace(/-Celebration-Church-International-LMS.*$|-mp4-.*$/i, '');
        matchedVideo = videoByTitleSlug.get(slug(base));
        if (!deck && matchedVideo) {
          deck = deckByLegacyId.get(matchedVideo.deckId);
        }
      }

      const tm = chunk.transcriptId ? transcriptMeta.get(chunk.transcriptId) : undefined;
      const deckId = deck?.id ?? (matchedVideo ? (deckByLegacyId.get(matchedVideo.deckId)?.id ?? matchedVideo.deckId) : 'unknown-deck');
      const legacyDeckId = deck?.legacyDeckId ?? matchedVideo?.deckId ?? null;
      const lessonId = matchedVideo?.id ?? chunk.transcriptId ?? slug(sf);
      const lessonTitle = matchedVideo
        ? titleCaseLesson(matchedVideo.title)
        : titleCaseLesson(tm?.title ?? basename(sf));
      const lessonNumber = getOrAssignLessonNumber(lessonId, lessonTitle, deckId, legacyDeckId);
      const tsStart = Math.max(0, Math.floor(cit.startMs / 1000));
      const tsEnd = Math.max(tsStart, Math.floor(cit.endMs / 1000));
      const scriptureRefs = extractScriptureRefs(chunk.text);

      const record = EnrichedContentChunkSchema.parse({
        id: chunk.id,
        chunk_kind: 'transcript',
        deck_id: deckId,
        legacy_deck_id: legacyDeckId,
        lesson_id: lessonId,
        lesson_number: lessonNumber,
        lesson_title: lessonTitle,
        source_file: sf,
        timestamp_start: tsStart,
        timestamp_end: tsEnd,
        scripture_refs: scriptureRefs,
        content: chunk.text,
        metadata: {
          transcriptId: chunk.transcriptId,
          videoId: matchedVideo?.id ?? null,
          speaker: cit.speaker,
          deckTitle: deck?.title ?? lessonTitle,
          sourceFingerprint: manifest.sourceFingerprint,
        },
      });
      enriched.push(record);
      searchDocs.push({
        lesson_id: record.lesson_id,
        deck_id: record.deck_id,
        title: `Lesson ${record.lesson_number}: ${record.lesson_title}`,
        text: record.content,
        timestamp_s: record.timestamp_start,
        chunk_id: record.id,
        chunk_kind: record.chunk_kind,
        lesson_number: record.lesson_number,
        lesson_title: record.lesson_title,
        scripture_refs: record.scripture_refs,
        question_id: null,
      });
    }
  }

  // Optionally ingest attributed, cache-eligible Bible passages (never ESV).
  const bibleCachePath =
    opts.cachedBiblePassagesPath ?? join(repoRoot, 'content/cached-bible-passages.json');
  if (existsSync(bibleCachePath)) {
    const raw = JSON.parse(readFileSync(bibleCachePath, 'utf8'));
    const passages: CachedBiblePassageInput[] = Array.isArray(raw) ? raw : raw.passages ?? [];
    for (const p of passages) {
      if (!p.reference || !p.text || !p.translation) continue;
      if (p.translation.trim().toUpperCase() === 'ESV') continue; // Crossway license guard
      const id = contentHash('b', { reference: p.reference, translation: p.translation });
      const refs = extractScriptureRefs(p.reference);
      const record = EnrichedContentChunkSchema.parse({
        id,
        chunk_kind: 'bible-passage',
        deck_id: 'bible-cache',
        legacy_deck_id: null,
        lesson_id: `bible:${slug(p.reference)}`,
        lesson_number: 0,
        lesson_title: `${p.reference} (${p.translation})`,
        source_file: 'content/cached-bible-passages.json',
        timestamp_start: 0,
        timestamp_end: 0,
        scripture_refs: refs.length ? refs : [p.reference],
        content: p.text.trim(),
        metadata: {
          bibleTranslation: p.translation,
          bibleCopyright: p.copyright ?? '',
          provider: p.provider ?? 'cache',
        },
      });
      enriched.push(record);
    }
  }

  return { chunks: enriched, searchDocs, lessonCatalog };
}

// ---------------------------------------------------------------------------
// Deterministic local feature-hashing embeddings (1536-dim, L2-normalized)
// + OpenAI / Gemini remote embedding providers with retry & disk cache.
// ---------------------------------------------------------------------------

const STOPWORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'of', 'with',
  'by', 'from', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had',
  'do', 'does', 'did', 'will', 'would', 'shall', 'should', 'may', 'might', 'can', 'could',
  'this', 'that', 'these', 'those', 'it', 'its', 'they', 'them', 'their', 'we', 'us', 'our',
  'you', 'your', 'he', 'him', 'his', 'she', 'her', 'i', 'me', 'my', 'not', 'no', 'so', 'as',
  'if', 'then', 'than', 'about', 'into', 'what', 'which', 'who', 'whom', 'how', 'why', 'when',
  'where', 'there', 'here', 'just', 'like', 'know', 'also', 'very', 'more', 'most', 'some',
]);

function fnv1a32(str: string, seed = 2166136261): number {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

function stemLite(word: string): string {
  if (word.length <= 4) return word;
  return word.replace(/(?:ing|tion|sion|ment|ness|able|ible|ally|ed|es|s)$/i, '') || word;
}

/**
 * Deterministic 1536-dim L2-normalized hashed embedding (word unigrams + stems
 * + bigrams + character 3-grams). Useful for local/offline/CI ingestion & tests.
 */
export function computeLocalHashEmbedding(text: string, dim = EMBEDDING_DIM): number[] {
  const vec = new Float64Array(dim);
  const tokens = text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));

  const addFeature = (feat: string, weight: number) => {
    const h = fnv1a32(feat);
    const idx = h % dim;
    const sign = (fnv1a32(feat, 0x811c9dc5 ^ 0x9e3779b9) & 1) === 0 ? 1 : -1;
    vec[idx] += sign * weight;
  };

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const stem = stemLite(tok);
    addFeature(`w:${tok}`, 2.0);
    if (stem !== tok) addFeature(`s:${stem}`, 1.5);
    if (i + 1 < tokens.length) {
      addFeature(`b:${stem}_${stemLite(tokens[i + 1])}`, 1.25);
    }
    if (tok.length >= 4) {
      for (let j = 0; j <= tok.length - 3; j++) {
        addFeature(`c:${tok.slice(j, j + 3)}`, 0.35);
      }
    }
  }

  let normSq = 0;
  for (let i = 0; i < dim; i++) normSq += vec[i] * vec[i];
  const norm = Math.sqrt(normSq);
  const out = new Array<number>(dim);
  for (let i = 0; i < dim; i++) {
    out[i] = norm > 0 ? Number((vec[i] / norm).toFixed(6)) : 0;
  }
  return out;
}

export type EmbeddingProvider = 'openai' | 'gemini' | 'local-hash';

export interface EmbedBatchOptions {
  provider: EmbeddingProvider;
  apiKey?: string;
  apiUrl?: string;
  model?: string;
  batchSize?: number;
  fetcher?: typeof fetch;
}

async function fetchWithRetry(
  fetcher: typeof fetch,
  url: string,
  init: RequestInit,
  maxAttempts = 4,
): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetcher(url, init);
      if (res.ok || (res.status < 500 && res.status !== 429)) return res;
      if (attempt === maxAttempts) return res;
      const retryAfter = Number(res.headers.get('retry-after'));
      const waitMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 500 * 2 ** (attempt - 1);
      await new Promise((r) => setTimeout(r, Math.min(waitMs, 15_000)));
    } catch (err) {
      lastError = err;
      if (attempt === maxAttempts) throw err;
      await new Promise((r) => setTimeout(r, 500 * 2 ** (attempt - 1)));
    }
  }
  throw lastError ?? new Error('Embedding request failed');
}

export async function embedTexts(
  texts: string[],
  opts: EmbedBatchOptions,
): Promise<number[][]> {
  if (opts.provider === 'local-hash') {
    return texts.map((t) => computeLocalHashEmbedding(t, EMBEDDING_DIM));
  }

  const fetcher = opts.fetcher ?? fetch;
  const batchSize = Math.max(1, opts.batchSize ?? (opts.provider === 'gemini' ? 64 : 100));
  const results: number[][] = [];

  if (opts.provider === 'openai') {
    if (!opts.apiKey) throw new Error('OPENAI_API_KEY is required for openai embedding provider');
    const url = (opts.apiUrl ?? 'https://api.openai.com/v1/embeddings').replace(/\/$/, '');
    const model = opts.model ?? 'text-embedding-3-small';
    for (let i = 0; i < texts.length; i += batchSize) {
      const slice = texts.slice(i, i + batchSize);
      const res = await fetchWithRetry(fetcher, url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${opts.apiKey}`,
        },
        body: JSON.stringify({ model, input: slice, dimensions: EMBEDDING_DIM }),
      });
      if (!res.ok) {
        throw new Error(`OpenAI embeddings failed (${res.status}): ${await res.text()}`);
      }
      const data = (await res.json()) as { data: Array<{ index: number; embedding: number[] }> };
      const sorted = [...data.data].sort((a, b) => a.index - b.index);
      for (const row of sorted) {
        if (row.embedding.length !== EMBEDDING_DIM) {
          throw new Error(`Expected ${EMBEDDING_DIM}-dim embedding, got ${row.embedding.length}`);
        }
        results.push(row.embedding);
      }
    }
    return results;
  }

  if (opts.provider === 'gemini') {
    if (!opts.apiKey) throw new Error('GEMINI_API_KEY is required for gemini embedding provider');
    const model = opts.model ?? 'gemini-embedding-001';
    const url =
      opts.apiUrl ??
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:batchEmbedContents`;
    for (let i = 0; i < texts.length; i += batchSize) {
      const slice = texts.slice(i, i + batchSize);
      const res = await fetchWithRetry(fetcher, url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': opts.apiKey,
        },
        body: JSON.stringify({
          requests: slice.map((text) => ({
            model: `models/${model}`,
            content: { parts: [{ text }] },
            outputDimensionality: EMBEDDING_DIM,
          })),
        }),
      });
      if (!res.ok) {
        throw new Error(`Gemini embeddings failed (${res.status}): ${await res.text()}`);
      }
      const data = (await res.json()) as { embeddings: Array<{ values: number[] }> };
      for (const row of data.embeddings) {
        if (row.values.length !== EMBEDDING_DIM) {
          throw new Error(`Expected ${EMBEDDING_DIM}-dim embedding, got ${row.values.length}`);
        }
        results.push(row.values);
      }
    }
    return results;
  }

  throw new Error(`Unsupported embedding provider: ${String(opts.provider)}`);
}

export function formatVectorLiteral(embedding: number[]): string {
  return `[${embedding.join(',')}]`;
}

export interface UpsertOptions {
  supabaseUrl: string;
  serviceRoleKey: string;
  batchSize?: number;
  fetcher?: typeof fetch;
}

export async function upsertChunksToSupabase(
  rows: EmbeddedContentChunk[],
  opts: UpsertOptions,
): Promise<{ upserted: number; batches: number }> {
  const fetcher = opts.fetcher ?? fetch;
  const batchSize = Math.max(1, opts.batchSize ?? 100);
  const endpoint = `${opts.supabaseUrl.replace(/\/$/, '')}/rest/v1/content_chunks?on_conflict=id`;
  let upserted = 0;
  let batches = 0;

  for (let i = 0; i < rows.length; i += batchSize) {
    const slice = rows.slice(i, i + batchSize).map((row) => ({
      id: row.id,
      chunk_kind: row.chunk_kind,
      deck_id: row.deck_id,
      legacy_deck_id: row.legacy_deck_id,
      lesson_id: row.lesson_id,
      lesson_number: row.lesson_number,
      lesson_title: row.lesson_title,
      source_file: row.source_file,
      timestamp_start: row.timestamp_start,
      timestamp_end: row.timestamp_end,
      scripture_refs: row.scripture_refs,
      content: row.content,
      embedding: formatVectorLiteral(row.embedding),
      metadata: row.metadata,
    }));

    const res = await fetchWithRetry(fetcher, endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: opts.serviceRoleKey,
        Authorization: `Bearer ${opts.serviceRoleKey}`,
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify(slice),
    });
    if (!res.ok) {
      throw new Error(`Supabase upsert failed on batch ${batches + 1} (${res.status}): ${await res.text()}`);
    }
    upserted += slice.length;
    batches += 1;
  }

  return { upserted, batches };
}

export async function pruneStaleChunksInSupabase(
  activeIds: Iterable<string>,
  opts: UpsertOptions,
): Promise<{ pruned: number }> {
  const fetcher = opts.fetcher ?? fetch;
  const keep = new Set(activeIds);
  if (keep.size < 100) return { pruned: 0 };

  const baseUrl = opts.supabaseUrl.replace(/\/$/, '');
  const existingIds: string[] = [];
  const pageSize = 1000;
  for (let offset = 0; offset < 50_000; offset += pageSize) {
    const res = await fetchWithRetry(
      fetcher,
      `${baseUrl}/rest/v1/content_chunks?select=id&order=id.asc&limit=${pageSize}&offset=${offset}`,
      {
        method: 'GET',
        headers: {
          apikey: opts.serviceRoleKey,
          Authorization: `Bearer ${opts.serviceRoleKey}`,
        },
      },
    );
    if (!res.ok) {
      throw new Error(`Supabase list chunk IDs failed (${res.status}): ${await res.text()}`);
    }
    const rows = (await res.json()) as Array<{ id: string }>;
    for (const r of rows) {
      if (r && typeof r.id === 'string') existingIds.push(r.id);
    }
    if (rows.length < pageSize) break;
  }

  const staleIds = existingIds.filter((id) => !keep.has(id));
  const delBatch = Math.max(1, Math.min(opts.batchSize ?? 100, 200));
  let pruned = 0;
  for (let i = 0; i < staleIds.length; i += delBatch) {
    const slice = staleIds.slice(i, i + delBatch);
    const inList = slice.map((id) => encodeURIComponent(id)).join(',');
    const delRes = await fetchWithRetry(
      fetcher,
      `${baseUrl}/rest/v1/content_chunks?id=in.(${inList})`,
      {
        method: 'DELETE',
        headers: {
          apikey: opts.serviceRoleKey,
          Authorization: `Bearer ${opts.serviceRoleKey}`,
        },
      },
    );
    if (!delRes.ok) {
      throw new Error(`Supabase delete stale chunks failed (${delRes.status}): ${await delRes.text()}`);
    }
    pruned += slice.length;
  }
  return { pruned };
}

export interface IngestPipelineOptions {
  repoRoot: string;
  pipelineOutDir?: string;
  provider: EmbeddingProvider;
  apiKey?: string;
  apiUrl?: string;
  model?: string;
  batchSize?: number;
  supabaseUrl?: string;
  supabaseServiceRoleKey?: string;
  dryRun?: boolean;
  prune?: boolean;
  writeArtifacts?: boolean;
  cachePath?: string;
  fetcher?: typeof fetch;
}

export interface IngestSummary {
  totalChunks: number;
  transcriptChunks: number;
  quizChunks: number;
  biblePassageChunks: number;
  embeddedFresh: number;
  embeddedFromCache: number;
  upserted: number;
  pruned: number;
  provider: EmbeddingProvider;
  dryRun: boolean;
  lessonCount: number;
  uniqueDeckCount: number;
}

export async function runIngestion(opts: IngestPipelineOptions): Promise<IngestSummary> {
  const repoRoot = resolve(opts.repoRoot);
  const outDir = resolve(opts.pipelineOutDir ?? join(repoRoot, '.pipeline-out'));
  const { chunks, searchDocs, lessonCatalog } = buildEnrichedChunks({
    repoRoot,
    pipelineOutDir: outDir,
  });

  const modelName =
    opts.model ??
    (opts.provider === 'openai'
      ? 'text-embedding-3-small'
      : opts.provider === 'gemini'
        ? 'gemini-embedding-001'
        : 'local-hash-v1');

  const cacheFile = opts.cachePath ?? join(outDir, 'embeddings-cache.json');
  const cache: Record<string, number[]> = existsSync(cacheFile)
    ? (JSON.parse(readFileSync(cacheFile, 'utf8')) as Record<string, number[]>)
    : {};

  const toEmbedIdx: number[] = [];
  const toEmbedTexts: string[] = [];
  const embeddings: number[][] = new Array(chunks.length);
  let fromCache = 0;

  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i];
    const embedInput = `${c.lesson_title}\n${c.scripture_refs.join(', ')}\n${c.content}`;
    const digest = createHash('sha256').update(embedInput).digest('hex').slice(0, 16);
    const cacheKey = `${opts.provider}:${modelName}:${c.id}:${digest}`;
    const cached = cache[cacheKey];
    if (Array.isArray(cached) && cached.length === EMBEDDING_DIM) {
      embeddings[i] = cached;
      fromCache += 1;
    } else {
      toEmbedIdx.push(i);
      toEmbedTexts.push(embedInput);
    }
  }

  if (toEmbedTexts.length > 0) {
    const fresh = await embedTexts(toEmbedTexts, {
      provider: opts.provider,
      apiKey: opts.apiKey,
      apiUrl: opts.apiUrl,
      model: modelName,
      batchSize: opts.batchSize,
      fetcher: opts.fetcher,
    });
    for (let j = 0; j < toEmbedIdx.length; j++) {
      const idx = toEmbedIdx[j];
      const c = chunks[idx];
      const embedInput = toEmbedTexts[j];
      const digest = createHash('sha256').update(embedInput).digest('hex').slice(0, 16);
      const cacheKey = `${opts.provider}:${modelName}:${c.id}:${digest}`;
      embeddings[idx] = fresh[j];
      cache[cacheKey] = fresh[j];
    }
  }

  const embeddedRows: EmbeddedContentChunk[] = chunks.map((c, i) => ({
    ...c,
    embedding: embeddings[i],
  }));

  if (opts.writeArtifacts !== false) {
    mkdirSync(outDir, { recursive: true });
    if (opts.provider !== 'local-hash' || opts.cachePath) {
      writeFileSync(cacheFile, JSON.stringify(cache));
    }
    writeFileSync(
      join(outDir, 'tutor-chunks-enriched.json'),
      JSON.stringify(
        {
          schemaVersion: 2,
          provider: opts.provider,
          model: modelName,
          embeddingDim: EMBEDDING_DIM,
          lessonCatalog,
          chunks: chunks,
        },
        null,
        2,
      ) + '\n',
    );
    writeFileSync(join(outDir, 'tutor-search-docs.json'), JSON.stringify(searchDocs));
  }

  let upserted = 0;
  let pruned = 0;
  if (!opts.dryRun) {
    if (!opts.supabaseUrl || !opts.supabaseServiceRoleKey) {
      throw new Error(
        'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required unless --dry-run is set',
      );
    }
    const res = await upsertChunksToSupabase(embeddedRows, {
      supabaseUrl: opts.supabaseUrl,
      serviceRoleKey: opts.supabaseServiceRoleKey,
      batchSize: opts.batchSize,
      fetcher: opts.fetcher,
    });
    upserted = res.upserted;
    if (opts.prune) {
      const pruneRes = await pruneStaleChunksInSupabase(
        embeddedRows.map((r) => r.id),
        {
          supabaseUrl: opts.supabaseUrl,
          serviceRoleKey: opts.supabaseServiceRoleKey,
          batchSize: opts.batchSize,
          fetcher: opts.fetcher,
        },
      );
      pruned = pruneRes.pruned;
    }
  }

  return {
    totalChunks: chunks.length,
    transcriptChunks: chunks.filter((c) => c.chunk_kind === 'transcript').length,
    quizChunks: chunks.filter((c) => c.chunk_kind === 'quiz-question').length,
    biblePassageChunks: chunks.filter((c) => c.chunk_kind === 'bible-passage').length,
    embeddedFresh: toEmbedTexts.length,
    embeddedFromCache: fromCache,
    upserted,
    pruned,
    provider: opts.provider,
    dryRun: Boolean(opts.dryRun),
    lessonCount: lessonCatalog.length,
    uniqueDeckCount: new Set(chunks.map((c) => c.deck_id)).size,
  };
}
