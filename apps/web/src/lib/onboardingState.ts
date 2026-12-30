import type { PrimaryView } from './deckNavigation';

export const ONBOARDING_STORAGE_KEY = 'discipleos-onboarding-v1';

export interface OnboardingPersistedState {
  checklistDismissed: boolean;
  visitedDecks: boolean;
  openedTutor: boolean;
  openedSync: boolean;
  seenFsrsTip: boolean;
  completedTour: boolean;
}

export const DEFAULT_ONBOARDING_STATE: OnboardingPersistedState = {
  checklistDismissed: false,
  visitedDecks: false,
  openedTutor: false,
  openedSync: false,
  seenFsrsTip: false,
  completedTour: false,
};

export interface OnboardingLiveSignals {
  ratedCardsCount: number;
  hasWatchHistory: boolean;
  isSignedIn: boolean;
  hasSyncedBefore: boolean;
}

export type FirstStepId = 'rate_card' | 'explore_decks' | 'ask_tutor' | 'sync_backup';

export interface FirstStepStatus {
  id: FirstStepId;
  title: string;
  description: string;
  ctaLabel: string;
  completed: boolean;
}

export interface FirstStepsProgress {
  steps: FirstStepStatus[];
  completedCount: number;
  totalCount: number;
  allCompleted: boolean;
  shouldShowCard: boolean;
  shouldShowFsrsTip: boolean;
}

export interface TourStepDefinition {
  id: 'today' | 'decks' | 'tutor' | 'sync';
  eyebrow: string;
  title: string;
  body: string;
  view?: PrimaryView;
  /** Ordered candidate selectors; the overlay highlights the first visible element. */
  targetSelectors: string[];
}

export const PRODUCT_TOUR_STEPS: TourStepDefinition[] = [
  {
    id: 'today',
    eyebrow: 'Step 1 of 4 · Daily Rhythm',
    title: "Today's Study & Spaced Recall",
    body: 'Start a quick 10-card session right away. After each answer, rate how well you remembered (Again, Hard, Good, or Easy) and DiscipleOS schedules your next review automatically.',
    view: 'today',
    targetSelectors: [
      '[data-testid="start-adaptive-review-btn"]',
      '[data-testid="nav-today"]',
      '[data-testid="mobile-nav-today"]',
    ],
  },
  {
    id: 'decks',
    eyebrow: 'Step 2 of 4 · 4 Curricula & Video',
    title: 'Decks & Lesson Studio',
    body: 'Switch between CCI Discipleship, Triumph30, Plug Podcast, and Nationals. Open any lesson to watch the teaching alongside clickable transcripts and timestamped quizzes.',
    view: 'today',
    targetSelectors: [
      '[data-testid="nav-decks"]',
      '[data-testid="mobile-nav-decks"]',
    ],
  },
  {
    id: 'tutor',
    eyebrow: 'Step 3 of 4 · Study Companion',
    title: 'Citation-Locked AI Tutor',
    body: 'Ask questions about doctrine, lessons, or Scripture. Answers cite verified teaching timestamps and work offline using on-device search when you have no signal.',
    targetSelectors: ['[data-testid="open-tutor-btn"]'],
  },
  {
    id: 'sync',
    eyebrow: 'Step 4 of 4 · Offline-First Backup',
    title: 'Saved Locally · Cloud Sync Optional',
    body: 'Your progress saves on this device immediately—even offline. Tap here anytime to sign in for cross-device backup, toggle Advanced Study Modes, or replay this tour.',
    targetSelectors: ['[data-testid="sync-status-pill"]'],
  },
];

export function readOnboardingState(
  storage: Pick<Storage, 'getItem'> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null,
): OnboardingPersistedState {
  if (!storage) return { ...DEFAULT_ONBOARDING_STATE };
  try {
    const raw = storage.getItem(ONBOARDING_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_ONBOARDING_STATE };
    const parsed = JSON.parse(raw) as Partial<OnboardingPersistedState>;
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_ONBOARDING_STATE };
    return {
      checklistDismissed: Boolean(parsed.checklistDismissed),
      visitedDecks: Boolean(parsed.visitedDecks),
      openedTutor: Boolean(parsed.openedTutor),
      openedSync: Boolean(parsed.openedSync),
      seenFsrsTip: Boolean(parsed.seenFsrsTip),
      completedTour: Boolean(parsed.completedTour),
    };
  } catch {
    return { ...DEFAULT_ONBOARDING_STATE };
  }
}

export function saveOnboardingState(
  next: OnboardingPersistedState,
  storage: Pick<Storage, 'setItem'> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null,
): OnboardingPersistedState {
  if (storage) {
    try {
      storage.setItem(ONBOARDING_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota / private mode restrictions
    }
  }
  return next;
}

export function patchOnboardingState(
  current: OnboardingPersistedState,
  patch: Partial<OnboardingPersistedState>,
  storage?: Pick<Storage, 'setItem'> | null,
): OnboardingPersistedState {
  const unchanged = (Object.keys(patch) as Array<keyof OnboardingPersistedState>).every(
    (key) => current[key] === patch[key],
  );
  if (unchanged) return current;
  return saveOnboardingState({ ...current, ...patch }, storage);
}

export function deriveFirstStepsProgress(
  persisted: OnboardingPersistedState,
  signals: OnboardingLiveSignals,
): FirstStepsProgress {
  const steps: FirstStepStatus[] = [
    {
      id: 'rate_card',
      title: 'Answer & rate your first card',
      description: 'See how spaced repetition schedules your next review.',
      ctaLabel: 'Start quiz',
      completed: signals.ratedCardsCount > 0,
    },
    {
      id: 'explore_decks',
      title: 'Browse curricula & Lesson Studio',
      description: 'Discipleship, Triumph30, Plug Podcast & Nationals with transcripts.',
      ctaLabel: 'Open Decks',
      completed: persisted.visitedDecks || signals.hasWatchHistory,
    },
    {
      id: 'ask_tutor',
      title: 'Ask the AI Study Companion',
      description: 'Search lessons & Scripture citations—online or offline.',
      ctaLabel: 'Try Tutor',
      completed: persisted.openedTutor,
    },
    {
      id: 'sync_backup',
      title: 'Check offline save & cloud sync',
      description: signals.isSignedIn
        ? 'Signed in and backing up across devices.'
        : 'Saved on device automatically; sign in anytime to back up.',
      ctaLabel: signals.isSignedIn ? 'Account' : 'Open Sync',
      completed: persisted.openedSync || signals.isSignedIn || signals.hasSyncedBefore,
    },
  ];

  const completedCount = steps.filter((s) => s.completed).length;
  const totalCount = steps.length;
  const allCompleted = completedCount === totalCount;
  // Don't clutter Today for established returning learners who already have 20+ rated reviews.
  const isEstablishedReturningLearner = signals.ratedCardsCount >= 20;

  return {
    steps,
    completedCount,
    totalCount,
    allCompleted,
    shouldShowCard:
      !persisted.checklistDismissed && !allCompleted && !isEstablishedReturningLearner,
    shouldShowFsrsTip: !persisted.seenFsrsTip && signals.ratedCardsCount === 0,
  };
}
