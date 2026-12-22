import { contentHash, normalizeForHash, type Episode, type TextChunk, type QuizQuestion } from '../schema.js';

type RawEpisode = [string, string] | [string, string, Record<string, unknown>];

export function parseEpisodes(json: string): { episodes: Episode[]; errors: string[] } {
  const errors: string[] = [];
  const episodes: Episode[] = [];
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch (e) {
    return { episodes: [], errors: [`episodes.json is not valid JSON: ${(e as Error).message}`] };
  }
  if (!Array.isArray(raw)) return { episodes: [], errors: ['episodes.json must be an array'] };
  for (const [i, entry] of raw.entries()) {
    if (!Array.isArray(entry) || typeof entry[0] !== 'string' || typeof entry[1] !== 'string') {
      errors.push(`episodes.json entry ${i}: expected [videoId, title, meta?]`);
      continue;
    }
    episodes.push({
      videoId: entry[0],
      title: entry[1],
      meta: (entry[2] && typeof entry[2] === 'object' ? entry[2] : {}) as Episode['meta'],
    });
  }
  return { episodes, errors };
}

/**
 * Quiz-question chunk: citation-ready text combining the question, options and
 * answer, with a stable hash ID over deckId + question body.
 */
export function chunkQuestion(q: QuizQuestion): TextChunk {
  const text = [
    q.question,
    q.options.map((o) => `${o.letter}. ${o.text}`).join(' '),
    `Answer: ${q.answer}.`,
    q.explanation ? `Explanation: ${q.explanation}` : '',
    q.ref ? `Ref: ${q.ref}` : '',
    q.bible ? `Bible: ${q.bible}` : '',
  ]
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  return {
    id: contentHash('c', { deckId: q.deckId, question: normalizeForHash(q.question), options: q.options.map((o) => normalizeForHash(o.text)), answer: q.answer }),
    lessonIndex: q.lessonIndex,
    kind: 'quiz-question',
    text,
    citations: [{ sourceFile: q.sourceFile, line: q.sourceLine, startMs: 0, endMs: 0, speaker: null }],
    questionId: q.id,
    transcriptId: null,
  };
}
