import { contentHash, normalizeForHash } from '../schema.js';
export const RE_DECK = /^DECK:\s*(.*)$/i;
const RE_Q = /^(Q)?(\d+)\s*[.)]\s*(.*)$/i;
const RE_Q_STRICT = /^Q\d+\s*[.)]\s/i;
const RE_OPT = /^([A-Ha-h])\s*[.)]\s*(.*)$/;
const RE_ANS = /^ANSWER\s*:\s*(.*)$/i;
const RE_EXPLANATION = /^EXPLANATION\s*:\s*(.*)$/i;
const RE_REF = /^REF\s*:\s*(.*)$/i;
const RE_SOURCE = /^SOURCE\s*:\s*(.*)$/i;
const RE_BIBLE = /^BIBLE(?:\s+REFERENCES|\s+REFS)?\s*:\s*(.*)$/i;
const LETTERS = ['A', 'B', 'C', 'D'];
/**
 * Deck ID is hash-derived from source-relative identity — NOT from the file's
 * position in decks/manifest.json. Re-ordering decks cannot change any ID.
 * When a file holds multiple decks (curriculum quiz.txt), the deck title is
 * included so each deck remains uniquely identified.
 */
export function deckIdFor(sourceFile, deckTitle) {
    return contentHash('deck', { sourceFile, title: normalizeForHash(deckTitle) });
}
/**
 * Question ID hashes title + question body independent of Q-number. Reordering
 * questions inside a deck, or decks inside a curriculum, preserves the ID.
 * The legacy ID (q<n>) is retained separately for progress migration.
 */
export function questionIdFor(deckId, body) {
    return contentHash('q', {
        deckId,
        question: normalizeForHash(body.question),
        options: body.options.map(normalizeForHash),
        answer: body.answer,
    });
}
export function questionBodyHash(body) {
    return contentHash('body', {
        question: normalizeForHash(body.question),
        options: body.options.map(normalizeForHash),
        answer: body.answer,
    });
}
function splitBlocks(lines) {
    const blocks = [];
    let b = null;
    for (const l of lines) {
        if (!l.t.trim()) {
            b = null;
            continue;
        }
        if (b && RE_Q_STRICT.test(l.t) && b.lines.some((x) => RE_ANS.test(x.t) || RE_OPT.test(x.t)))
            b = null;
        if (!b) {
            b = { start: l.n, lines: [] };
            blocks.push(b);
        }
        b.lines.push(l);
    }
    return blocks;
}
function parseBlock(b, deckTitle, sourceFile, deckId) {
    const errors = [];
    const warnings = [];
    const first = b.lines[0];
    const m = RE_Q.exec(first.t.trim());
    if (!m) {
        errors.push(`${sourceFile}:${first.n}: unreadable block, expected "Q<n>." — "${first.t.slice(0, 60)}"`);
        return { q: null, errors, warnings };
    }
    const num = parseInt(m[2], 10);
    const label = `Q${num}`;
    const qText = [m[3]];
    const opts = {};
    const order = [];
    let curOpt = null;
    let answerRaw = null;
    let answerLine = 0;
    let explanation = '';
    let ref = '';
    const sources = [];
    let bible = '';
    const extra = [];
    let phase = 'q';
    for (const l of b.lines.slice(1)) {
        const t = l.t.trim();
        const a = RE_ANS.exec(t);
        const o = RE_OPT.exec(t);
        if (phase === 'done') {
            const e = RE_EXPLANATION.exec(t);
            const r = RE_REF.exec(t);
            const s = RE_SOURCE.exec(t);
            const bb = RE_BIBLE.exec(t);
            if (e) {
                explanation = e[1].trim();
                continue;
            }
            if (r) {
                ref = r[1].trim();
                continue;
            }
            if (s && s[1].trim()) {
                sources.push(s[1].trim());
                continue;
            }
            if (bb) {
                bible = bb[1].trim();
                continue;
            }
            extra.push(l.n);
            continue;
        }
        if (a) {
            answerRaw = a[1].trim();
            answerLine = l.n;
            phase = 'done';
            curOpt = null;
            continue;
        }
        if (o && (phase === 'o' || o[1].toUpperCase() === 'A')) {
            const L = o[1].toUpperCase();
            phase = 'o';
            if (opts[L] !== undefined)
                errors.push(`${sourceFile}:${l.n}: ${label} has option ${L} twice`);
            opts[L] = o[2].trim();
            order.push(L);
            curOpt = L;
            continue;
        }
        if (phase === 'q')
            qText.push(t);
        else if (curOpt)
            opts[curOpt] += ` ${t}`;
    }
    const question = qText.join(' ').replace(/\s+/g, ' ').trim();
    const missing = LETTERS.filter((L) => opts[L] === undefined);
    if (!question)
        errors.push(`${sourceFile}:${first.n}: ${label} has no question text`);
    if (missing.length)
        errors.push(`${sourceFile}:${first.n}: ${label} missing option(s) ${missing.join(', ')}`);
    for (const L of order)
        if (!LETTERS.includes(L))
            errors.push(`${sourceFile}:${first.n}: ${label} has unsupported option ${L}`);
    for (const L of LETTERS)
        if (opts[L] !== undefined && !opts[L])
            errors.push(`${sourceFile}:${first.n}: ${label} option ${L} is empty`);
    let answer = null;
    if (answerRaw === null)
        errors.push(`${sourceFile}:${first.n}: ${label} is missing ANSWER`);
    else {
        const am = /^([A-Da-d])\.?$/.exec(answerRaw);
        if (!am)
            errors.push(`${sourceFile}:${answerLine}: ${label} has invalid ANSWER "${answerRaw}"`);
        else
            answer = am[1].toUpperCase();
    }
    if (extra.length)
        warnings.push(`${sourceFile}:${extra[0]}: ${label} has extra text after ANSWER; ignored`);
    if (errors.length || !answer)
        return { q: null, errors, warnings };
    const options = LETTERS.map((L) => opts[L]);
    const body = { question, options, answer };
    const sourcePart = sources.length ? `Source: ${sources.join('; ')}` : '';
    const combinedRef = [ref, sourcePart].filter(Boolean).join('; ');
    return {
        q: {
            id: questionIdFor(deckId, body),
            legacyId: `q${num}`,
            lessonIndex: num,
            deckId,
            deckTitle,
            sourceFile,
            sourceLine: first.n,
            question,
            options: LETTERS.map((letter, i) => ({ letter, text: options[i] })),
            answer,
            explanation,
            ref: combinedRef,
            bible,
            bodyHash: questionBodyHash(body),
        },
        errors,
        warnings,
    };
}
export function parseDeckText(input) {
    const lines = input.text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
    const sections = [];
    let cur = null;
    const errors = [];
    const warnings = [];
    lines.forEach((raw, i) => {
        const line = raw.replace(/\s+$/, '');
        const m = RE_DECK.exec(line.trim());
        if (m) {
            let title = m[1].trim();
            if (!title) {
                title = 'Untitled deck';
                errors.push(`${input.sourceFile}:${i + 1}: DECK title is empty`);
            }
            cur = { title, startLine: i + 1, lines: [] };
            sections.push(cur);
        }
        else if (line.trim()) {
            if (!cur) {
                cur = { title: input.fallbackTitle || 'Untitled deck', startLine: 1, lines: [] };
                sections.push(cur);
                warnings.push(`${input.sourceFile}:${i + 1}: no DECK line; using fallback title`);
            }
            cur.lines.push({ n: i + 1, t: line });
        }
        else if (cur) {
            cur.lines.push({ n: i + 1, t: '' });
        }
    });
    if (!sections.length)
        errors.push(`${input.sourceFile}: no content found`);
    const decks = sections.map((sec, sectionIndex) => {
        const id = sectionIndex === 0 && sections.length === 1 && input.curriculum === null
            ? deckIdFor(input.sourceFile, sec.title) // section decks: source file is stable identity
            : deckIdFor(input.sourceFile, sec.title);
        const questions = [];
        const seen = {};
        for (const b of splitBlocks(sec.lines)) {
            const r = parseBlock(b, sec.title, input.sourceFile, id);
            errors.push(...r.errors);
            warnings.push(...r.warnings);
            if (!r.q)
                continue;
            // Duplicate legacy Q numbers (kept by the v1 parser) get distinct bodies
            // only if their content differs; identical bodies collide deterministically.
            if (seen[r.q.legacyId]) {
                warnings.push(`${input.sourceFile}:${b.start}: ${r.q.legacyId} appears more than once in "${sec.title}"`);
            }
            seen[r.q.legacyId] = (seen[r.q.legacyId] ?? 0) + 1;
            questions.push(r.q);
        }
        if (!questions.length)
            warnings.push(`${input.sourceFile}: deck "${sec.title}" has no readable questions`);
        return { id, title: sec.title, questions };
    });
    return { decks, errors, warnings };
}
