import { type Episode, type TextChunk, type QuizQuestion } from '../schema.js';
export declare function parseEpisodes(json: string): {
    episodes: Episode[];
    errors: string[];
};
/**
 * Quiz-question chunk: citation-ready text combining the question, options and
 * answer, with a stable hash ID over deckId + question body.
 */
export declare function chunkQuestion(q: QuizQuestion): TextChunk;
