import { z } from 'zod';
export declare const EMBEDDING_DIM = 1536;
export declare const EnrichedContentChunkSchema: z.ZodObject<{
    id: z.ZodString;
    chunk_kind: z.ZodEnum<["transcript", "quiz-question", "bible-passage"]>;
    deck_id: z.ZodString;
    legacy_deck_id: z.ZodNullable<z.ZodString>;
    lesson_id: z.ZodString;
    lesson_number: z.ZodNumber;
    lesson_title: z.ZodString;
    source_file: z.ZodString;
    timestamp_start: z.ZodNumber;
    timestamp_end: z.ZodNumber;
    scripture_refs: z.ZodArray<z.ZodString, "many">;
    content: z.ZodString;
    metadata: z.ZodRecord<z.ZodString, z.ZodUnknown>;
}, "strip", z.ZodTypeAny, {
    id: string;
    chunk_kind: "transcript" | "quiz-question" | "bible-passage";
    deck_id: string;
    legacy_deck_id: string | null;
    lesson_id: string;
    lesson_number: number;
    lesson_title: string;
    source_file: string;
    timestamp_start: number;
    timestamp_end: number;
    scripture_refs: string[];
    content: string;
    metadata: Record<string, unknown>;
}, {
    id: string;
    chunk_kind: "transcript" | "quiz-question" | "bible-passage";
    deck_id: string;
    legacy_deck_id: string | null;
    lesson_id: string;
    lesson_number: number;
    lesson_title: string;
    source_file: string;
    timestamp_start: number;
    timestamp_end: number;
    scripture_refs: string[];
    content: string;
    metadata: Record<string, unknown>;
}>;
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
/**
 * Extract canonical Bible references (`Book Ch:V` or `Book Ch:V-V`) from text.
 */
export declare function extractScriptureRefs(text: string): string[];
/** Parse first timestamp (`MM:SS` or `HH:MM:SS`) from a deck REF string into seconds. */
export declare function parseRefTimestampSeconds(ref: string): number;
/**
 * Enrich all chunks produced by `packages/content-pipeline` with valid `deck_id`,
 * `lesson_number`, `lesson_title`, `timestamp_start`, `scripture_refs`, and metadata,
 * plus any attributed cached Bible passages.
 */
export declare function buildEnrichedChunks(opts: BuildEnrichedChunksOptions): {
    chunks: EnrichedContentChunk[];
    searchDocs: OfflineSearchDoc[];
    lessonCatalog: Array<{
        lesson_number: number;
        lesson_id: string;
        lesson_title: string;
        deck_id: string;
        legacy_deck_id: string | null;
    }>;
};
/**
 * Deterministic 1536-dim L2-normalized hashed embedding (word unigrams + stems
 * + bigrams + character 3-grams). Useful for local/offline/CI ingestion & tests.
 */
export declare function computeLocalHashEmbedding(text: string, dim?: number): number[];
export type EmbeddingProvider = 'openai' | 'gemini' | 'local-hash';
export interface EmbedBatchOptions {
    provider: EmbeddingProvider;
    apiKey?: string;
    apiUrl?: string;
    model?: string;
    batchSize?: number;
    fetcher?: typeof fetch;
}
export declare function embedTexts(texts: string[], opts: EmbedBatchOptions): Promise<number[][]>;
export declare function formatVectorLiteral(embedding: number[]): string;
export interface UpsertOptions {
    supabaseUrl: string;
    serviceRoleKey: string;
    batchSize?: number;
    fetcher?: typeof fetch;
}
export declare function upsertChunksToSupabase(rows: EmbeddedContentChunk[], opts: UpsertOptions): Promise<{
    upserted: number;
    batches: number;
}>;
export declare function pruneStaleChunksInSupabase(activeIds: Iterable<string>, opts: UpsertOptions): Promise<{
    pruned: number;
}>;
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
export declare function runIngestion(opts: IngestPipelineOptions): Promise<IngestSummary>;
