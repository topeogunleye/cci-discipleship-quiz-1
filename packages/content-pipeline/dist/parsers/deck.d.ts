import { type QuizQuestion } from '../schema.js';
export declare const RE_DECK: RegExp;
export interface ParseInput {
    text: string;
    sourceFile: string;
    deckId: string;
    curriculum: string | null;
    fallbackTitle?: string;
}
export interface ParseResult {
    decks: Array<{
        id: string;
        title: string;
        questions: QuizQuestion[];
    }>;
    errors: string[];
    warnings: string[];
}
/**
 * Deck ID is hash-derived from source-relative identity — NOT from the file's
 * position in decks/manifest.json. Re-ordering decks cannot change any ID.
 * When a file holds multiple decks (curriculum quiz.txt), the deck title is
 * included so each deck remains uniquely identified.
 */
export declare function deckIdFor(sourceFile: string, deckTitle: string): string;
/**
 * Question ID hashes title + question body independent of Q-number. Reordering
 * questions inside a deck, or decks inside a curriculum, preserves the ID.
 * The legacy ID (q<n>) is retained separately for progress migration.
 */
export declare function questionIdFor(deckId: string, body: {
    question: string;
    options: string[];
    answer: string;
}): string;
export declare function questionBodyHash(body: {
    question: string;
    options: string[];
    answer: string;
}): string;
export declare function parseDeckText(input: ParseInput): ParseResult;
