import { describe, expect, it } from 'vitest';
import { resolveLessonRefLinks, parseTimeToSeconds } from '../src/lib/lessonRefs';
import type {
  CurriculumPayload,
  DeckSummary,
  LessonVideoEntry,
  TranscriptIndexEntry,
} from '../src/content';

const DECKS: DeckSummary[] = [
  {
    id: 'deck_soteriology',
    legacyDeckId: 'd-discipleship-experience-section-1-soteriology',
    title: 'Discipleship Experience (Section 1) Soteriology',
    sourceFile: 'decks/s1.txt',
    curriculum: null,
    questions: 91,
  },
  {
    id: 'deck_trinity',
    legacyDeckId: 'd-discipleship-experience-section-3-predestination-trinity',
    title: 'Discipleship Experience (Section 3) Predestination & Trinity',
    sourceFile: 'decks/s3.txt',
    curriculum: null,
    questions: 74,
  },
  {
    id: 'deck_bible_exp',
    legacyDeckId: 'd-discipleship-experience-section-7-bible-experience-i',
    title: 'Discipleship Experience (Section 7) Bible Experience I',
    sourceFile: 'decks/s7.txt',
    curriculum: null,
    questions: 120,
  },
  {
    id: 'deck_apologetics',
    legacyDeckId: 'd-discipleship-experience-section-10-apologetics',
    title: 'Discipleship Experience (Section 10) Apologetics',
    sourceFile: 'decks/s10.txt',
    curriculum: null,
    questions: 110,
  },
  {
    id: 'deck_plug_1',
    legacyDeckId: 'd-section-1-the-way-the-truth-and-the-life',
    title: 'The Way, the Truth, and the Life',
    sourceFile: 'curricula/plug-podcast/quiz.txt',
    curriculum: 'plug-podcast',
    questions: 24,
  },
  {
    id: 'deck_t30_gen25',
    legacyDeckId: 'd-section-53-genesis-25',
    title: 'Genesis 25 · The Rehoboth Principle',
    sourceFile: 'curricula/triumph30/quiz.txt',
    curriculum: 'triumph30',
    questions: 14,
  },
  {
    id: 'deck_nationals_r1',
    legacyDeckId: 'd-discipleship-nationals-round-1',
    title: 'Discipleship Nationals Round 1',
    sourceFile: 'curricula/discipleship-nationals/quiz.txt',
    curriculum: 'discipleship-nationals',
    questions: 20,
  },
];

const LESSON_VIDEOS: LessonVideoEntry[] = [
  {
    id: 'section-01-original-sin',
    deckId: 'd-discipleship-experience-section-1-soteriology',
    title: 'ORIGINAL SIN',
    objectKey: 'Section 1/ORIGINAL SIN.mp4',
  },
  {
    id: 'section-01-born-again',
    deckId: 'd-discipleship-experience-section-1-soteriology',
    title: 'BORN AGAIN',
    objectKey: 'Section 1/BORN AGAIN.mp4',
  },
  {
    id: 'section-01-righteousness',
    deckId: 'd-discipleship-experience-section-1-soteriology',
    title: 'RIGHTEOUSNESS',
    objectKey: 'Section 1/RIGHTEOUSNESS.mp4',
  },
  {
    id: 'section-03-trinity-i',
    deckId: 'd-discipleship-experience-section-3-predestination-trinity',
    title: 'TRINITY I',
    objectKey: 'Section 3/TRINITY I.mp4',
  },
  {
    id: 'section-03-trinity-ii',
    deckId: 'd-discipleship-experience-section-3-predestination-trinity',
    title: 'TRINITY II',
    objectKey: 'Section 3/TRINITY II.mp4',
  },
  {
    id: 'section-07-hermeneutics-part-1-i',
    deckId: 'd-discipleship-experience-section-7-bible-experience-i',
    title: 'HERMENEUTICS (PART 1) I',
    objectKey: 'Section 7/HERMENEUTICS (PART 1) I.mp4',
  },
  {
    id: 'section-07-hermeneutics-part-1-ii',
    deckId: 'd-discipleship-experience-section-7-bible-experience-i',
    title: 'HERMENEUTICS (PART 1) II',
    objectKey: 'Section 7/HERMENEUTICS (PART 1) II.mp4',
  },
  {
    id: 'section-10-did-jesus-rise-iii',
    deckId: 'd-discipleship-experience-section-10-apologetics',
    title: 'DID JESUS RISE FROM THE DEAD III',
    objectKey: 'Section 10/DID JESUS RISE III.mp4',
  },
];

const CURRICULA: Record<string, CurriculumPayload['curriculum']> = {
  'plug-podcast': {
    id: 'plug-podcast',
    edition: null,
    episodes: [{ videoId: 'Bf7N0uCFomo', title: 'The Way, the Truth, and the Life', meta: {} }],
    decks: ['deck_plug_1'],
  },
  triumph30: {
    id: 'triumph30',
    edition: null,
    episodes: [
      {
        videoId: 'T-SnEfhT3bk',
        title: 'Genesis 25 · The Rehoboth Principle',
        meta: {
          series: 'Genesis',
          parts: { 'Part 1': 'T-SnEfhT3bk', 'Part 2': 'sIVgoLXNs2g' },
        },
      },
    ],
    decks: ['deck_t30_gen25'],
  },
  'discipleship-nationals': {
    id: 'discipleship-nationals',
    edition: { videoId: 'fiuybzRgXvE', title: 'Discipleship Nationals' },
    episodes: [],
    decks: ['deck_nationals_r1'],
  },
};

const TRANSCRIPT_INDEX: TranscriptIndexEntry[] = [
  {
    id: 'tr_original_sin',
    title: 'ORIGINAL SIN – Celebration Church International',
    section: 'Section 1',
    format: 'srt',
    cueCount: 120,
    videoId: 'section-01-original-sin',
    legacyDeckId: 'd-discipleship-experience-section-1-soteriology',
  },
];

describe('resolveLessonRefLinks', () => {
  it('parses MM:SS and HH:MM:SS timestamps cleanly', () => {
    expect(parseTimeToSeconds('02:19')).toBe(139);
    expect(parseTimeToSeconds('01:00:02')).toBe(3602);
  });

  it('resolves multi-timestamp core deck ref onto a shared lesson with 3s lead-in', () => {
    const parsed = resolveLessonRefLinks('Original Sin — 02:19-03:22; 10:47-11:43', {
      deckId: 'deck_soteriology',
      decks: DECKS,
      lessonVideos: LESSON_VIDEOS,
      curricula: CURRICULA,
      transcriptIndex: TRANSCRIPT_INDEX,
    });

    expect(parsed.fallbackNotes).toEqual([]);
    expect(parsed.sharedLessonLabel).toBe('Original Sin');
    expect(parsed.links).toHaveLength(2);
    expect(parsed.links[0]).toMatchObject({
      lessonLabel: 'Original Sin',
      timeLabel: '02:19–03:22',
      target: {
        deckId: 'deck_soteriology',
        lessonId: 'section-01-original-sin',
        lessonNumber: 1,
        timestampStart: 136,
      },
    });
    expect(parsed.links[1]).toMatchObject({
      lessonLabel: 'Original Sin',
      timeLabel: '10:47–11:43',
      target: {
        deckId: 'deck_soteriology',
        lessonId: 'section-01-original-sin',
        timestampStart: 644,
      },
    });
  });

  it('disambiguates Roman numeral and parenthesized titles without prefix collisions', () => {
    const trinity = resolveLessonRefLinks('TRINITY II — [04:10]–[05:20]', {
      deckId: 'deck_trinity',
      decks: DECKS,
      lessonVideos: LESSON_VIDEOS,
      curricula: CURRICULA,
      transcriptIndex: TRANSCRIPT_INDEX,
    });
    expect(trinity.links).toHaveLength(1);
    expect(trinity.links[0].target.lessonId).toBe('section-03-trinity-ii');
    expect(trinity.sharedLessonLabel).toBe('Trinity II');

    const herm = resolveLessonRefLinks('HERMENEUTICS (PART 1) II — [02:57]–[03:55] and [06:28]–[07:53]', {
      deckId: 'deck_bible_exp',
      decks: DECKS,
      lessonVideos: LESSON_VIDEOS,
      curricula: CURRICULA,
      transcriptIndex: TRANSCRIPT_INDEX,
    });
    expect(herm.links).toHaveLength(2);
    expect(herm.links[0].target.lessonId).toBe('section-07-hermeneutics-part-1-ii');
    expect(herm.links[1].timeLabel).toBe('06:28–07:53');
    expect(herm.sharedLessonLabel).toBe('Hermeneutics (Part 1) II');
  });

  it('keeps multi-lesson core refs distinct (sharedLessonLabel = null)', () => {
    const parsed = resolveLessonRefLinks('Born Again — 09:15–10:04; Righteousness — 01:48–03:34', {
      deckId: 'deck_soteriology',
      decks: DECKS,
      lessonVideos: LESSON_VIDEOS,
      curricula: CURRICULA,
      transcriptIndex: TRANSCRIPT_INDEX,
    });
    expect(parsed.sharedLessonLabel).toBeNull();
    expect(parsed.links.map((l) => l.target.lessonId)).toEqual([
      'section-01-born-again',
      'section-01-righteousness',
    ]);
  });

  it('resolves Plug Podcast bare and .txt-prefixed refs without leaking filename', () => {
    const parsed = resolveLessonRefLinks(
      'Jesus The Way, The Truth, The Life-Stephanie Okafor.txt — 00:05:56',
      {
        deckId: 'deck_plug_1',
        decks: DECKS,
        lessonVideos: LESSON_VIDEOS,
        curricula: CURRICULA,
        transcriptIndex: TRANSCRIPT_INDEX,
      },
    );
    expect(parsed.links).toHaveLength(1);
    expect(parsed.sharedLessonLabel).toBe('The Way, the Truth, and the Life');
    expect(parsed.links[0].target).toMatchObject({
      deckId: 'deck_plug_1',
      lessonId: 'Bf7N0uCFomo',
      timestampStart: 353,
    });
  });

  it('resolves Triumph30 multi-part session refs to the matching part videoId', () => {
    const parsed = resolveLessonRefLinks('Bible Study (Part 2) — 00:01:43', {
      deckId: 'deck_t30_gen25',
      decks: DECKS,
      lessonVideos: LESSON_VIDEOS,
      curricula: CURRICULA,
      transcriptIndex: TRANSCRIPT_INDEX,
    });
    expect(parsed.links).toHaveLength(1);
    expect(parsed.sharedLessonLabel).toBe('Bible Study (Part 2)');
    expect(parsed.links[0].target).toMatchObject({
      deckId: 'deck_t30_gen25',
      lessonId: 'sIVgoLXNs2g',
      lessonNumber: 2,
      timestampStart: 100,
    });
  });

  it('resolves Nationals primary timestamp + supporting core-deck lesson video', () => {
    const parsed = resolveLessonRefLinks(
      'Nationals video - 01:00:02-01:00:24; Core deck: Section 10 Apologetics Q41 | Lesson video: Did Jesus Rise from the Dead III [04:08-05:06]',
      {
        deckId: 'deck_nationals_r1',
        decks: DECKS,
        lessonVideos: LESSON_VIDEOS,
        curricula: CURRICULA,
        transcriptIndex: TRANSCRIPT_INDEX,
      },
    );
    expect(parsed.sharedLessonLabel).toBeNull();
    expect(parsed.fallbackNotes).toEqual([]);
    expect(parsed.links).toHaveLength(2);
    expect(parsed.links[0]).toMatchObject({
      lessonLabel: 'Nationals video',
      timeLabel: '01:00:02–01:00:24',
      target: { deckId: 'deck_nationals_r1', lessonId: 'fiuybzRgXvE', timestampStart: 3599 },
    });
    expect(parsed.links[1]).toMatchObject({
      lessonLabel: 'Did Jesus Rise from the Dead III',
      timeLabel: '04:08–05:06',
      target: {
        deckId: 'deck_apologetics',
        lessonId: 'section-10-did-jesus-rise-iii',
        timestampStart: 245,
      },
    });
  });

  it('falls back cleanly to offline transcript index and unresolvable text notes', () => {
    const offline = resolveLessonRefLinks('Original Sin — 00:02–00:15', {
      deckId: 'deck_soteriology',
      decks: DECKS,
      lessonVideos: [],
      curricula: {},
      transcriptIndex: TRANSCRIPT_INDEX,
    });
    expect(offline.links).toHaveLength(1);
    expect(offline.links[0].target.timestampStart).toBe(0);

    const missing = resolveLessonRefLinks('Not found in the provided sources — N/A', {
      deckId: 'deck_apologetics',
      decks: DECKS,
      lessonVideos: LESSON_VIDEOS,
      curricula: CURRICULA,
      transcriptIndex: TRANSCRIPT_INDEX,
    });
    expect(missing.links).toEqual([]);
    expect(missing.fallbackNotes).toEqual(['Not found in the provided sources — N/A']);
  });
});
