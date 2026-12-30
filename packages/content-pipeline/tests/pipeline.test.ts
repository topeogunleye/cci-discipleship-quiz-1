import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ChunkIndexArtifact,
  CurriculumArtifact,
  DeckArtifact,
  TranscriptArtifact,
  contentHash,
  stableStringify,
} from '../src/schema.js';
import { parseDeckText, deckIdFor, questionIdFor } from '../src/parsers/deck.js';
import { parseEpisodes, chunkQuestion } from '../src/parsers/curriculum.js';
import { parseSrt, parseMarkdownTranscript } from '../src/parsers/transcript.js';
import { legacyDeckId, legacyCardId, legacySlug } from '../src/legacy-ids.js';
import { runPipeline } from '../src/pipeline.js';

const REPO = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');

const SAMPLE = `DECK: Sample Deck

Q1. What is 2 + 2?
A. 3
B. 4
C. 5
D. 6
ANSWER: B
EXPLANATION: Basic arithmetic.
REF: Lesson — 00:01:00
BIBLE: John 1:1

Q2. Which is a fruit?
A. Carrot
B. Potato
C. Apple
D. Onion
ANSWER: C
`;

describe('deterministic content hashes', () => {
  it('stableStringify is key-order independent', () => {
    expect(stableStringify({ b: 1, a: 2 })).toBe(stableStringify({ a: 2, b: 1 }));
  });

  it('question IDs survive deck reordering and Q-number changes', () => {
    const reordered = `DECK: Sample Deck

Q1. Which is a fruit?
A. Carrot
B. Potato
C. Apple
D. Onion
ANSWER: C

Q2. What is 2 + 2?
A. 3
B. 4
C. 5
D. 6
ANSWER: B
`;
    const a = parseDeckText({ text: SAMPLE, sourceFile: 'decks/sample.txt', deckId: '', curriculum: null });
    const b = parseDeckText({ text: reordered, sourceFile: 'decks/sample.txt', deckId: '', curriculum: null });
    const idOf = (res: ReturnType<typeof parseDeckText>, q: string) => res.decks[0].questions.find((x) => x.question === q)!.id;
    expect(idOf(a, 'What is 2 + 2?')).toBe(idOf(b, 'What is 2 + 2?'));
    expect(idOf(a, 'Which is a fruit?')).toBe(idOf(b, 'Which is a fruit?'));
    // IDs do not depend on the Q number / legacyId.
    expect(a.decks[0].questions[0].legacyId).toBe('q1');
    expect(b.decks[0].questions[0].legacyId).toBe('q1');
    expect(idOf(a, 'What is 2 + 2?')).not.toBe(idOf(a, 'Which is a fruit?'));
  });

  it('question IDs differ across decks with identical questions', () => {
    const a = parseDeckText({ text: SAMPLE.replace('Sample Deck', 'Deck A'), sourceFile: 'a.txt', deckId: '', curriculum: null });
    const b = parseDeckText({ text: SAMPLE.replace('Sample Deck', 'Deck B'), sourceFile: 'b.txt', deckId: '', curriculum: null });
    expect(a.decks[0].questions[0].id).not.toBe(b.decks[0].questions[0].id);
  });

  it('IDs are stable across repeated parses', () => {
    const a = parseDeckText({ text: SAMPLE, sourceFile: 'decks/sample.txt', deckId: '', curriculum: null });
    const b = parseDeckText({ text: SAMPLE, sourceFile: 'decks/sample.txt', deckId: '', curriculum: null });
    expect(a.decks[0].questions.map((q) => q.id)).toEqual(b.decks[0].questions.map((q) => q.id));
  });

  it('hashes are prefixed and 16 hex chars', () => {
    expect(contentHash('q', { x: 1 })).toMatch(/^q_[0-9a-f]{16}$/);
    expect(deckIdFor('decks/a.txt', 'A')).toMatch(/^deck_[0-9a-f]{16}$/);
    expect(questionIdFor('deck_0123456789abcdef', { question: 'q', options: ['a', 'b', 'c', 'd'], answer: 'A' })).toMatch(/^q_[0-9a-f]{16}$/);
  });
});

describe('deck parser', () => {
  it('parses a deck and accepts bare N. questions', () => {
    const res = parseDeckText({ text: SAMPLE, sourceFile: 'decks/sample.txt', deckId: '', curriculum: null });
    expect(res.errors).toEqual([]);
    expect(res.decks).toHaveLength(1);
    expect(res.decks[0].questions).toHaveLength(2);
    expect(res.decks[0].questions[0].answer).toBe('B');
    expect(res.decks[0].questions[0].ref).toBe('Lesson — 00:01:00');
    expect(res.decks[0].questions[0].bible).toBe('John 1:1');
  });

  it('reports errors for missing ANSWER', () => {
    const res = parseDeckText({ text: 'DECK: X\n\nQ1. Q?\nA. a\nB. b\nC. c\nD. d\n', sourceFile: 'x.txt', deckId: '', curriculum: null });
    expect(res.errors.length).toBeGreaterThan(0);
  });

  it('parses all four Nationals SOURCE citation shapes without warnings and preserves IDs', () => {
    const fixture = `DECK: Discipleship Nationals - Theme Challenge

Q3. What was Celebration Church International's theme for 2024?
A. The Ebenezer Year
B. Contagious
C. Occupy: Heralding the Joshua Generation
D. The Unstoppable Move of God
ANSWER: C
EXPLANATION: CCI declared 2024 as "Occupy: Heralding the Joshua Generation."
REF: Nationals video - 01:10:24-01:10:49
SOURCE: <https://www.christianevents.com.ng/>

Q4. What was the Reboot Camp theme for 2022?
A. Contagious
B. Metamorphosis
C. Occupy
D. Year of Light
ANSWER: A
EXPLANATION: Reboot Camp 2022 used the theme "Contagious."
REF: Nationals video - 01:04:21-01:04:40
SOURCE: <https://www.youtube.com/watch?v=oS1o4IWSgyw>

Q6. What phrase did Celebration Church International use for the official Reboot Camp 2025 theme?
A. The Ebenezer Year
B. The Unstoppable Move of God
C. Year of Light
D. Occupy
ANSWER: B
EXPLANATION: CCI described its official RBC 2025 theme as "the unstoppable move of God."
SOURCE: <https://x.com/cci__global/status/1995478268107948081>

Q7. What is Celebration Church International's theme for 2026?
A. Year of Movement
B. The Ebenezer Year
C. Occupy
D. The Unstoppable Move of God
ANSWER: B
EXPLANATION: CCI's official 2026 video identifies the year as Ebenezer 2026; an independent report names the theme "The Ebenezer Year."
SOURCE: <https://www.youtube.com/results?search_query=Celebration+Church+International+2026+Ebenezer+Year>; <https://www.bellanaija.com/2026/07/celebrationchurchinternational-six-months-global-headquarters/>
`;
    const withoutSources = fixture
      .split('\n')
      .filter((line) => !/^SOURCE:/i.test(line))
      .join('\n');

    const withSourceRes = parseDeckText({
      text: fixture,
      sourceFile: 'curricula/discipleship-nationals/quiz.txt',
      deckId: '',
      curriculum: 'discipleship-nationals',
    });
    const withoutSourceRes = parseDeckText({
      text: withoutSources,
      sourceFile: 'curricula/discipleship-nationals/quiz.txt',
      deckId: '',
      curriculum: 'discipleship-nationals',
    });

    expect(withSourceRes.errors).toEqual([]);
    expect(withSourceRes.warnings).toEqual([]);
    const qs = withSourceRes.decks[0].questions;
    const baseQs = withoutSourceRes.decks[0].questions;
    expect(qs).toHaveLength(4);

    // Every REF and SOURCE value is preserved verbatim without overwriting REF.
    expect(qs[0].ref).toBe('Nationals video - 01:10:24-01:10:49; Source: <https://www.christianevents.com.ng/>');
    expect(qs[1].ref).toBe('Nationals video - 01:04:21-01:04:40; Source: <https://www.youtube.com/watch?v=oS1o4IWSgyw>');
    expect(qs[2].ref).toBe('Source: <https://x.com/cci__global/status/1995478268107948081>');
    expect(qs[3].ref).toBe(
      'Source: <https://www.youtube.com/results?search_query=Celebration+Church+International+2026+Ebenezer+Year>; <https://www.bellanaija.com/2026/07/celebrationchurchinternational-six-months-global-headquarters/>',
    );

    // Explanations stay untouched verbatim.
    expect(qs.map((q) => q.explanation)).toEqual(baseQs.map((q) => q.explanation));

    // Question IDs, body hashes, and chunk IDs are strictly unchanged when question/options/answer are unchanged.
    expect(qs.map((q) => q.id)).toEqual(baseQs.map((q) => q.id));
    expect(qs.map((q) => q.bodyHash)).toEqual(baseQs.map((q) => q.bodyHash));
    expect(qs.map((q) => chunkQuestion(q).id)).toEqual(baseQs.map((q) => chunkQuestion(q).id));
    expect(qs.map((q) => q.id)).toEqual([
      'q_bb990497145cc0fb',
      'q_71f50069d499342e',
      'q_262d3d7889052a26',
      'q_7c1691400903f8f3',
    ]);
  });

  it('still warns on genuinely unexpected text or blank SOURCE lines after ANSWER', () => {
    const unexpected = `DECK: Unexpected Text Fixture

Q1. Which option is correct?
A. First
B. Second
C. Third
D. Fourth
ANSWER: A
EXPLANATION: First is correct.
NOTE: Stray editorial note that is not a supported field.

Q2. Second question?
A. One
B. Two
C. Three
D. Four
ANSWER: B
Unexpected plain line after answer.

Q3. Third question?
A. Alpha
B. Beta
C. Gamma
D. Delta
ANSWER: C
${'SOURCE:   '}
`;
    const res = parseDeckText({ text: unexpected, sourceFile: 'fixture.txt', deckId: '', curriculum: null });
    expect(res.errors).toEqual([]);
    expect(res.decks[0].questions).toHaveLength(3);
    expect(res.warnings).toEqual([
      'fixture.txt:10: Q1 has extra text after ANSWER; ignored',
      'fixture.txt:18: Q2 has extra text after ANSWER; ignored',
      'fixture.txt:26: Q3 has extra text after ANSWER; ignored',
    ]);
  });
});

describe('episodes parser', () => {
  it('accepts 2- and 3-element tuples', () => {
    const { episodes, errors } = parseEpisodes('[["a","A"],["b","B",{"series":"S"}]]');
    expect(errors).toEqual([]);
    expect(episodes).toHaveLength(2);
    expect(episodes[1].meta.series).toBe('S');
  });
});

describe('transcript parsers', () => {
  it('parses SRT cues', () => {
    const cues = parseSrt('1\n00:00:16,960 --> 00:00:20,720\nSpeaker 1: Hello\n\n2\n00:00:20,720 --> 00:00:28,160\nSpeaker 1: World\n');
    expect(cues).toHaveLength(2);
    expect(cues[0].startMs).toBe(16960);
    expect(cues[0].speaker).toBe('Speaker 1');
    expect(cues[1].text).toBe('World');
  });

  it('parses markdown cues with mm:ss timestamps and sets endMs from next cue', () => {
    const cues = parseMarkdownTranscript('**Speaker 1** *[00:16]*: Hi there.\n**Speaker 1** *[01:02]*: Bye.\n');
    expect(cues).toHaveLength(2);
    expect(cues[0].startMs).toBe(16000);
    expect(cues[0].endMs).toBe(62000);
    expect(cues[1].text).toBe('Bye.');
  });
});

describe('legacy ids', () => {
  it('matches the v1 slug truncation', () => {
    expect(legacyDeckId('Discipleship Experience (Section 11) Believers Authority & Charisma')).toBe(
      'd-discipleship-experience-section-11-believers-authority-chari',
    );
    expect(legacySlug('!!!')).toBe('deck');
  });
});

describe('pipeline artifacts validate against Zod schemas', () => {
  const out = mkdtempSync(join(tmpdir(), 'discipleos-pipeline-'));
  const summary = runPipeline({ repoRoot: REPO, outDir: out, generatedAt: '2026-01-01T00:00:00.000Z' });

  it('parses all sources with zero errors and no duplicate IDs', () => {
    expect(summary.errors).toEqual([]);
    expect(summary.duplicateQuestionIds).toEqual([]);
    expect(summary.duplicateChunkIds).toEqual([]);
    expect(summary.totals.decks).toBe(125);
    expect(summary.totals.questions).toBeGreaterThan(3000);
  });

  it('every emitted deck artifact validates', () => {
    for (const d of summary.decks) {
      const json = JSON.parse(readFileSync(join(out, 'decks', `${d.id}.json`), 'utf8'));
      expect(() => DeckArtifact.parse(json)).not.toThrow();
    }
  });

  it('every emitted curriculum artifact validates', () => {
    for (const c of summary.curricula) {
      const json = JSON.parse(readFileSync(join(out, 'curricula', `${c.id}.json`), 'utf8'));
      expect(() => CurriculumArtifact.parse(json)).not.toThrow();
    }
  });

  it('chunk index validates and covers every question with timestamps', () => {
    const json = JSON.parse(readFileSync(join(out, 'chunks.json'), 'utf8'));
    const parsed = ChunkIndexArtifact.parse(json);
    expect(parsed.chunks.length).toBe(summary.totals.chunks);
    expect(parsed.chunks.filter((c) => c.kind === 'quiz-question').length).toBe(summary.totals.questions);
    expect(parsed.chunks.some((c) => c.kind === 'transcript' && c.citations[0].endMs > 0)).toBe(true);
  });

  it('transcript artifacts validate', () => {
    const manifest = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8'));
    const files = readdirSync(join(out, 'transcripts'));
    expect(files.length).toBe(summary.totals.transcripts);
    expect(manifest.counts.transcripts).toBe(summary.totals.transcripts);
    for (const f of files.slice(0, 25)) {
      const json = JSON.parse(readFileSync(join(out, 'transcripts', f), 'utf8'));
      expect(() => TranscriptArtifact.parse(json)).not.toThrow();
    }
  });

  it('legacy alias map covers every question', () => {
    const aliases = JSON.parse(readFileSync(join(out, 'legacy-aliases.json'), 'utf8'));
    expect(aliases.aliases.length).toBe(summary.totals.questions);
    expect(aliases.aliases[0].legacyCardId).toMatch(/^d-.+\.q\d+$/);
    expect(aliases.aliases[0].questionId).toMatch(/^q_[0-9a-f]{16}$/);
  });

  it('parses all 55 Nationals questions with zero discarded-text warnings and preserves progress alias resolution', () => {
    expect(summary.totals.decks).toBe(125);
    expect(summary.totals.questions).toBe(3150);
    expect(summary.warnings.filter((w) => w.includes('extra text after ANSWER'))).toEqual([]);
    // The separate missing episodes.json warning remains unsuppressed and matches Nationals' edition.json config.
    expect(summary.warnings).toEqual(['curricula/discipleship-nationals: episodes.json missing']);

    const nationalsCur = JSON.parse(readFileSync(join(out, 'curricula', 'discipleship-nationals.json'), 'utf8'));
    expect(nationalsCur.curriculum.edition).toEqual({
      videoId: 'fiuybzRgXvE',
      title: 'Discipleship Nationals',
    });
    expect(nationalsCur.curriculum.episodes).toEqual([]);

    const nationalsSummary = summary.curricula.find((c) => c.id === 'discipleship-nationals');
    expect(nationalsSummary).toEqual({
      id: 'discipleship-nationals',
      decks: 3,
      questions: 55,
      episodes: 0,
    });

    const themeSummary = summary.decks.find((d) => d.title === 'Discipleship Nationals - Theme Challenge')!;
    const themeDeck = DeckArtifact.parse(
      JSON.parse(readFileSync(join(out, 'decks', `${themeSummary.id}.json`), 'utf8')),
    );
    const chunks = ChunkIndexArtifact.parse(JSON.parse(readFileSync(join(out, 'chunks.json'), 'utf8')));
    const aliasData = JSON.parse(readFileSync(join(out, 'legacy-aliases.json'), 'utf8')) as {
      aliases: Array<{ legacyDeckId: string; legacyCardId: string; questionId: string; deckId: string; title: string }>;
    };
    const aliasByLegacyCardId = new Map(aliasData.aliases.map((a) => [a.legacyCardId, a]));

    const expectedNationals = [
      {
        num: 3,
        id: 'q_bb990497145cc0fb',
        ref: 'Nationals video - 01:10:24-01:10:49; Source: <https://www.christianevents.com.ng/>',
      },
      {
        num: 4,
        id: 'q_71f50069d499342e',
        ref: 'Nationals video - 01:04:21-01:04:40; Source: <https://www.youtube.com/watch?v=oS1o4IWSgyw>',
      },
      {
        num: 6,
        id: 'q_262d3d7889052a26',
        ref: 'Source: <https://x.com/cci__global/status/1995478268107948081>',
      },
      {
        num: 7,
        id: 'q_7c1691400903f8f3',
        ref: 'Source: <https://www.youtube.com/results?search_query=Celebration+Church+International+2026+Ebenezer+Year>; <https://www.bellanaija.com/2026/07/celebrationchurchinternational-six-months-global-headquarters/>',
      },
    ];

    // Simulate migrating existing v1 progress keyed by composite legacyCardId via legacy-aliases.json.
    const legacyProgress: Record<string, { box: number; attempts: number }> = {
      [legacyCardId(themeDeck.deck.title, 3)]: { box: 2, attempts: 3 },
      [legacyCardId(themeDeck.deck.title, 4)]: { box: 3, attempts: 5 },
      [legacyCardId(themeDeck.deck.title, 6)]: { box: 1, attempts: 1 },
      [legacyCardId(themeDeck.deck.title, 7)]: { box: 4, attempts: 6 },
    };
    const migratedProgress: Record<string, { box: number; attempts: number }> = {};
    for (const [oldCardId, record] of Object.entries(legacyProgress)) {
      const alias = aliasByLegacyCardId.get(oldCardId);
      expect(alias, `missing migration alias for ${oldCardId}`).toBeDefined();
      expect(alias!.deckId).toBe(themeDeck.deck.id);
      migratedProgress[alias!.questionId] = record;
    }

    for (const exp of expectedNationals) {
      const q = themeDeck.deck.questions.find((x) => x.lessonIndex === exp.num)!;
      expect(q.id).toBe(exp.id);
      expect(q.ref).toBe(exp.ref);
      const chunk = chunks.chunks.find((c) => c.questionId === q.id);
      expect(chunk?.text).toContain(`Ref: ${exp.ref}`);
      expect(migratedProgress[exp.id]).toEqual(legacyProgress[legacyCardId(themeDeck.deck.title, exp.num)]);
    }
  });

  it('cleanup', () => {
    rmSync(out, { recursive: true, force: true });
  });
});
