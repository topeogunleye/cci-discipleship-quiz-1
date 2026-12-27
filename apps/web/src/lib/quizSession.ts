import type { FsrsResult } from './studyCore';
import type { DeckQuestion, PrioritizedQuizCard, QuizDeckSuggestion } from './tutorClient';

export interface QuizSession {
  id: string;
  suggestion: QuizDeckSuggestion;
  queue: PrioritizedQuizCard[];
  selectedOption: DeckQuestion['answer'] | null;
  completed: { grade: number; schedule: FsrsResult }[];
}

// Keep just the current queue in this tab. Rated reviews still live in IndexedDB.
const key = 'discipleos-quiz-v1';

export function readQuizSession(): QuizSession | null {
  try {
    const quiz: QuizSession = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (
      !quiz?.id || !quiz.suggestion?.deckId ||
      !Array.isArray(quiz.queue) || !Array.isArray(quiz.completed) ||
      quiz.completed.length >= quiz.queue.length ||
      !quiz.queue.every(({ question }) =>
        question.deckId === quiz.suggestion.deckId && Array.isArray(question.options)) ||
      !quiz.completed.every(({ grade, schedule }) =>
        [1, 2, 3, 4].includes(grade) && Number.isFinite(schedule.interval_days) &&
        Number.isFinite(schedule.stability) && Number.isFinite(schedule.difficulty)) ||
      (quiz.selectedOption !== null &&
        !quiz.queue[quiz.completed.length].question.options.some(opt => opt.letter === quiz.selectedOption))
    ) return null;
    return quiz;
  } catch {
    return null;
  }
}

export function saveQuizSession(quiz: QuizSession | null) {
  try {
    if (quiz && quiz.completed.length < quiz.queue.length) {
      sessionStorage.setItem(key, JSON.stringify(quiz));
    } else {
      sessionStorage.removeItem(key);
    }
  } catch {
    // Storage may be unavailable. In-memory pause/resume still works.
  }
}
