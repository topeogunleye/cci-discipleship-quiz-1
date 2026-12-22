export interface PipelineOptions {
    repoRoot: string;
    outDir: string;
    generatedAt?: string;
}
export interface CurriculumSummary {
    id: string;
    decks: number;
    questions: number;
    episodes: number;
}
export interface DeckSummary {
    id: string;
    legacyDeckId: string;
    title: string;
    sourceFile: string;
    curriculum: string | null;
    questions: number;
}
export interface PipelineSummary {
    generatedAt: string;
    curricula: CurriculumSummary[];
    decks: DeckSummary[];
    totals: {
        decks: number;
        questions: number;
        episodes: number;
        transcripts: number;
        chunks: number;
        quizChunks: number;
        transcriptChunks: number;
        legacyAliases: number;
    };
    errors: string[];
    warnings: string[];
    duplicateQuestionIds: string[];
    duplicateChunkIds: string[];
}
export interface LegacyAlias {
    legacyDeckId: string;
    legacyCardId: string;
    questionId: string;
    deckId: string;
    title: string;
}
export declare function runPipeline(opts: PipelineOptions): PipelineSummary;
