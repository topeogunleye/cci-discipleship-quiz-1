import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearLessonWatchPosition,
  filterQuestionIdsForLesson,
  getLessonWatchPosition,
  getMostRecentWatchEntry,
  isLessonCompleted,
  readWatchHistory,
  saveLessonWatchPosition,
  WATCH_HISTORY_STORAGE_KEY,
} from '../src/lib/watchHistory.js';
import type { DeckQuestion } from '../src/lib/tutorClient.js';

const memoryStorage = new Map<string, string>();
Object.defineProperty(globalThis, 'window', {
  value: {
    localStorage: {
      getItem: (k: string) => memoryStorage.get(k) ?? null,
      setItem: (k: string, v: string) => memoryStorage.set(k, v),
      removeItem: (k: string) => memoryStorage.delete(k),
    },
  },
  configurable: true,
});

describe('watchHistory Continue Watching & sanitization', () => {
  beforeEach(() => {
    memoryStorage.clear();
  });

  it('ignores accidental <5s opens and clears finished lessons', () => {
    saveLessonWatchPosition(
      {
        deckId: 'deck_1',
        legacyDeckId: 'd-1',
        deckTitle: 'Soteriology',
        lessonId: 'section-01-justification',
        lessonTitle: 'Justification',
        positionSec: 3,
        durationSec: 600,
      },
      1_750_000_000_000,
    );
    expect(readWatchHistory()).toHaveLength(0);

    saveLessonWatchPosition(
      {
        deckId: 'deck_1',
        legacyDeckId: 'd-1',
        deckTitle: 'Soteriology',
        lessonId: 'section-01-justification',
        lessonTitle: 'Justification',
        positionSec: 185,
        durationSec: 600,
      },
      1_750_000_010_000,
    );
    expect(getLessonWatchPosition('deck_1', 'section-01-justification')?.positionSec).toBe(185);
    expect(getMostRecentWatchEntry()?.lessonId).toBe('section-01-justification');

    // Finishing the video removes it from Continue Watching
    saveLessonWatchPosition(
      {
        deckId: 'deck_1',
        legacyDeckId: 'd-1',
        deckTitle: 'Soteriology',
        lessonId: 'section-01-justification',
        lessonTitle: 'Justification',
        positionSec: 595,
        durationSec: 600,
      },
      1_750_000_020_000,
    );
    expect(readWatchHistory()).toHaveLength(0);
    expect(isLessonCompleted(595, 600)).toBe(true);
    expect(isLessonCompleted(185, 600)).toBe(false);
  });

  it('sanitizes invalid IDs/entries and supports clearing individual lessons', () => {
    memoryStorage.set(
      WATCH_HISTORY_STORAGE_KEY,
      JSON.stringify([
        { deckId: 'bad/url?x=1', lessonId: 'l1', positionSec: 90, durationSec: 300, updatedAtMs: 10 },
        { deckId: 'deck_ok', lessonId: 'lesson_ok', positionSec: 120, durationSec: 300, updatedAtMs: 20 },
      ]),
    );
    expect(readWatchHistory()).toHaveLength(1);
    clearLessonWatchPosition('deck_ok', 'lesson_ok');
    expect(readWatchHistory()).toHaveLength(0);
  });
});

describe('filterQuestionIdsForLesson', () => {
  it('selects strictly questions matching the active core LMS lesson', () => {
    const questions: DeckQuestion[] = [
      {
        id: 'q_sin',
        deckId: 'deck_sot',
        question: 'Original sin?',
        options: [{ letter: 'A', text: 'Yes' }],
        answer: 'A',
        explanation: '',
        ref: 'Original Sin — 02:19-03:22',
        bible: '',
      },
      {
        id: 'q_just',
        deckId: 'deck_sot',
        question: 'Justification?',
        options: [{ letter: 'A', text: 'Yes' }],
        answer: 'A',
        explanation: '',
        ref: 'Justification — 05:03',
        bible: '',
      },
      {
        id: 'q_just_2',
        deckId: 'deck_sot',
        question: 'Criminal on cross?',
        options: [{ letter: 'A', text: 'Yes' }],
        answer: 'A',
        explanation: '',
        ref: 'Justification — 08:12',
        bible: '',
      },
    ];

    const matched = filterQuestionIdsForLesson(questions, 'section-01-justification', {
      deckId: 'deck_sot',
      decks: [
        {
          id: 'deck_sot',
          legacyDeckId: 'd-sot',
          title: 'Soteriology',
          sourceFile: 'sot.txt',
          curriculum: null,
          questions: 3,
        },
      ],
      lessonVideos: [
        {
          id: 'section-01-original-sin',
          deckId: 'd-sot',
          title: 'Original Sin',
          objectKey: 'sin.mp4',
        },
        {
          id: 'section-01-justification',
          deckId: 'd-sot',
          title: 'Justification',
          objectKey: 'just.mp4',
        },
      ],
      curricula: {},
      transcriptIndex: [],
    });

    expect(matched).toEqual(['q_just', 'q_just_2']);
  });
});
