import { z } from 'zod';
import { createHash } from 'node:crypto';

/**
 * Deterministic content hash ID.
 * Hash = sha256(canonicalJson(payload)) truncated to 16 hex chars, prefixed.
 * Canonical JSON: keys sorted, no whitespace — so the same logical content
 * always yields the same ID regardless of key insertion order.
 */
export function contentHash(prefix: string, payload: unknown): string {
  const canonical = stableStringify(payload);
  const h = createHash('sha256').update(canonical).digest('hex').slice(0, 16);
  return `${prefix}_${h}`;
}

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value as Record<string, unknown>).sort();
  const body = keys
    .map((k) => `${JSON.stringify(k)}:${stableStringify((value as Record<string, unknown>)[k])}`)
    .join(',');
  return `{${body}}`;
}

/** Normalize text for hashing: collapse whitespace, strip BOM, trim. */
export function normalizeForHash(s: string): string {
  return s.replace(/^\uFEFF/, '').replace(/\s+/g, ' ').trim();
}

// ---------------------------------------------------------------------------
// Zod schemas — the validated, versioned artifact contract for DiscipleOS v2.
// ---------------------------------------------------------------------------

export const ArtifactHeader = z.object({
  schemaVersion: z.literal(2),
  artifactType: z.enum(['deck', 'curriculum', 'transcript', 'episode', 'chunk-index']),
  generatedAt: z.string(), // ISO timestamp of the pipeline run (not part of content hashes)
  generator: z.string(),
  sourceFingerprint: z.string(), // sha256 of concatenated source bytes — changes iff sources change
});
export type ArtifactHeader = z.infer<typeof ArtifactHeader>;

export const QuizOption = z.object({
  letter: z.enum(['A', 'B', 'C', 'D']),
  text: z.string().min(1),
});

export const QuizQuestion = z.object({
  /** Deterministic content hash — survives deck/question reordering. */
  id: z.string().regex(/^q_[0-9a-f]{16}$/),
  /** Legacy v1 card ID ("q<n>" within deck) for progress migration. */
  legacyId: z.string(),
  /** 1-based index within its deck at parse time (informational only). */
  lessonIndex: z.number().int().positive(),
  deckId: z.string(),
  deckTitle: z.string(),
  sourceFile: z.string(),
  sourceLine: z.number().int().positive(),
  question: z.string().min(1),
  options: z.array(QuizOption).length(4),
  /** Letter of the correct option. */
  answer: z.enum(['A', 'B', 'C', 'D']),
  explanation: z.string().default(''),
  ref: z.string().default(''),
  bible: z.string().default(''),
  /** Content hash of the question body (question + options + answer), excluding metadata. */
  bodyHash: z.string(),
});
export type QuizQuestion = z.infer<typeof QuizQuestion>;

export const DeckArtifact = z.object({
  header: ArtifactHeader,
  deck: z.object({
    id: z.string(),
    title: z.string(),
    sourceFile: z.string(),
    curriculum: z.string().nullable(),
    questions: z.array(QuizQuestion),
  }),
});
export type DeckArtifact = z.infer<typeof DeckArtifact>;

export const EpisodeMeta = z.object({
  series: z.string().optional(),
  speaker: z.string().optional(),
  playlistId: z.string().optional(),
  parts: z.record(z.string(), z.string()).optional(),
});

export const Episode = z.object({
  videoId: z.string(),
  title: z.string(),
  meta: EpisodeMeta.default({}),
});
export type Episode = z.infer<typeof Episode>;

export const CurriculumArtifact = z.object({
  header: ArtifactHeader,
  curriculum: z.object({
    id: z.string(),
    edition: z
      .object({ videoId: z.string(), title: z.string() })
      .nullable(),
    episodes: z.array(Episode),
    decks: z.array(z.string()), // deck IDs, in file order
  }),
});
export type CurriculumArtifact = z.infer<typeof CurriculumArtifact>;

export const TranscriptCue = z.object({
  index: z.number().int().nonnegative(),
  startMs: z.number().int().nonnegative(),
  endMs: z.number().int().nonnegative(),
  speaker: z.string().nullable(),
  text: z.string(),
});
export type TranscriptCue = z.infer<typeof TranscriptCue>;

export const TranscriptArtifact = z.object({
  header: ArtifactHeader,
  transcript: z.object({
    id: z.string(),
    sourceFile: z.string(),
    section: z.string().nullable(),
    title: z.string(),
    format: z.enum(['srt', 'markdown-timestamped']),
    cues: z.array(TranscriptCue),
  }),
});
export type TranscriptArtifact = z.infer<typeof TranscriptArtifact>;

export const TextChunk = z.object({
  id: z.string().regex(/^c_[0-9a-f]{16}$/),
  /** Lesson index: index of the owning lesson/deck/question within its ordered parent. */
  lessonIndex: z.number().int().nonnegative(),
  kind: z.enum(['quiz-question', 'transcript']),
  text: z.string(), // citation-ready plain text
  citations: z.array(
    z.object({
      sourceFile: z.string(),
      /** For quiz: question line. For transcripts: cue index. */
      line: z.number().int().nonnegative().default(0),
      /** Timestamp metadata for transcript chunks, ms. */
      startMs: z.number().int().nonnegative().default(0),
      endMs: z.number().int().nonnegative().default(0),
      speaker: z.string().nullable().default(null),
    }),
  ),
  questionId: z.string().nullable(), // set for quiz-question chunks
  transcriptId: z.string().nullable(), // set for transcript chunks
});
export type TextChunk = z.infer<typeof TextChunk>;

export const ChunkIndexArtifact = z.object({
  header: ArtifactHeader,
  chunks: z.array(TextChunk),
});

export const PipelineReport = z.object({
  decks: z.number().int().nonnegative(),
  questions: z.number().int().nonnegative(),
  curricula: z.number().int().nonnegative(),
  episodes: z.number().int().nonnegative(),
  transcripts: z.number().int().nonnegative(),
  chunks: z.number().int().nonnegative(),
  errors: z.array(z.string()),
  warnings: z.array(z.string()),
});
