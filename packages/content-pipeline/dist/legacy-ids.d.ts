/**
 * Faithful reimplementation of the v1 slug (js/app.js:536) so the pipeline can
 * emit legacy deck IDs ('d-' + slug(title)) for progress migration. The 60-char
 * truncation is intentional — several existing decks have truncated IDs and
 * "fixing" the slug would orphan live progress rows.
 */
export declare function legacySlug(title: string): string;
export declare function legacyDeckId(deckTitle: string): string;
/** Legacy composite card ID: deckId + '.' + 'q<N>' (js/app.js:1876). */
export declare function legacyCardId(deckTitle: string, questionNumber: number): string;
