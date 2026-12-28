import { beforeAll, describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { initStudyCore, makeStudyEvent } from '../src/lib/studyCore.js';
import { computeWeakCardIds } from '../src/lib/studyPreferences.js';
import type { DeckQuestion } from '../src/lib/tutorClient.js';

beforeAll(async () => {
  const wasmBytes = await readFile(
    new URL('../src/wasm/study_core_pkg/study_core_bg.wasm', import.meta.url),
  );
  await initStudyCore(wasmBytes);
});

const SAMPLE_QUESTIONS: DeckQuestion[] = [
  {
    id: 'q_mastered',
    deckId: 'deck_1',
    question: 'Mastered question',
    options: [
      { letter: 'A', text: 'Right' },
      { letter: 'B', text: 'Wrong' },
    ],
    answer: 'A',
    explanation: '',
    ref: '',
    bible: '',
  },
  {
    id: 'q_hard',
    deckId: 'deck_1',
    question: 'Hard question',
    options: [
      { letter: 'A', text: 'Right' },
      { letter: 'B', text: 'Wrong' },
    ],
    answer: 'A',
    explanation: '',
    ref: '',
    bible: '',
  },
  {
    id: 'q_again',
    deckId: 'deck_1',
    question: 'Again question',
    options: [
      { letter: 'A', text: 'Right' },
      { letter: 'B', text: 'Wrong' },
    ],
    answer: 'A',
    explanation: '',
    ref: '',
    bible: '',
  },
  {
    id: 'q_missed_earlier',
    deckId: 'deck_1',
    question: 'Missed once then Good',
    options: [
      { letter: 'A', text: 'Right' },
      { letter: 'B', text: 'Wrong' },
    ],
    answer: 'A',
    explanation: '',
    ref: '',
    bible: '',
  },
];

describe('computeWeakCardIds', () => {
  it('returns empty array when no cards are missed or rated Again/Hard', () => {
    const events = [
      makeStudyEvent({
        id: 'a1',
        kind: 'answer_submitted',
        ts_ms: 1_750_000_000_000,
        device_id: 'dev',
        card_id: 'q_mastered',
        correct: true,
      }),
      makeStudyEvent({
        id: 'r1',
        kind: 'review_rated',
        ts_ms: 1_750_000_000_001,
        device_id: 'dev',
        card_id: 'q_mastered',
        grade: 3,
      }),
    ];
    expect(computeWeakCardIds(SAMPLE_QUESTIONS, events)).toEqual([]);
  });

  it('orders Again (1) before Hard (2) before prior missed cards and excludes mastered cards', () => {
    const events = [
      makeStudyEvent({
        id: 'm1',
        kind: 'answer_submitted',
        ts_ms: 1_750_000_000_000,
        device_id: 'dev',
        card_id: 'q_mastered',
        correct: true,
      }),
      makeStudyEvent({
        id: 'm2',
        kind: 'review_rated',
        ts_ms: 1_750_000_000_001,
        device_id: 'dev',
        card_id: 'q_mastered',
        grade: 4,
      }),
      makeStudyEvent({
        id: 'h1',
        kind: 'answer_submitted',
        ts_ms: 1_750_000_010_000,
        device_id: 'dev',
        card_id: 'q_hard',
        correct: true,
      }),
      makeStudyEvent({
        id: 'h2',
        kind: 'review_rated',
        ts_ms: 1_750_000_010_001,
        device_id: 'dev',
        card_id: 'q_hard',
        grade: 2,
      }),
      makeStudyEvent({
        id: 'ag1',
        kind: 'answer_submitted',
        ts_ms: 1_750_000_020_000,
        device_id: 'dev',
        card_id: 'q_again',
        correct: false,
      }),
      makeStudyEvent({
        id: 'ag2',
        kind: 'review_rated',
        ts_ms: 1_750_000_020_001,
        device_id: 'dev',
        card_id: 'q_again',
        grade: 1,
      }),
      makeStudyEvent({
        id: 'miss1',
        kind: 'answer_submitted',
        ts_ms: 1_750_000_030_000,
        device_id: 'dev',
        card_id: 'q_missed_earlier',
        correct: false,
      }),
      makeStudyEvent({
        id: 'miss2',
        kind: 'review_rated',
        ts_ms: 1_750_000_030_001,
        device_id: 'dev',
        card_id: 'q_missed_earlier',
        grade: 3,
      }),
    ];

    expect(computeWeakCardIds(SAMPLE_QUESTIONS, events)).toEqual([
      'q_again',
      'q_hard',
      'q_missed_earlier',
    ]);
  });
});
