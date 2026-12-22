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
import { parseEpisodes } from '../src/parsers/curriculum.js';
import { parseSrt, parseMarkdownTranscript } from '../src/parsers/transcript.js';
import { legacyDeckId, legacySlug } from '../src/legacy-ids.js';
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
    expect(summary.totals.decks).toBe(119);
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

  it('cleanup', () => {
    rmSync(out, { recursive: true, force: true });
  });
});
