/**
 * Faithful reimplementation of the v1 slug (js/app.js:536) so the pipeline can
 * emit legacy deck IDs ('d-' + slug(title)) for progress migration. The 60-char
 * truncation is intentional — several existing decks have truncated IDs and
 * "fixing" the slug would orphan live progress rows.
 */
export function legacySlug(title) {
    return (title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60)
        .replace(/-+$/, '') || 'deck');
}
export function legacyDeckId(deckTitle) {
    return `d-${legacySlug(deckTitle)}`;
}
/** Legacy composite card ID: deckId + '.' + 'q<N>' (js/app.js:1876). */
export function legacyCardId(deckTitle, questionNumber) {
    return `${legacyDeckId(deckTitle)}.q${questionNumber}`;
}
