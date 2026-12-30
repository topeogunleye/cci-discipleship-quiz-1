import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ONBOARDING_STATE,
  ONBOARDING_STORAGE_KEY,
  PRODUCT_TOUR_STEPS,
  deriveFirstStepsProgress,
  patchOnboardingState,
  readOnboardingState,
  saveOnboardingState,
  type OnboardingLiveSignals,
  type OnboardingPersistedState,
} from '../src/lib/onboardingState';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

function makeSignals(overrides: Partial<OnboardingLiveSignals> = {}): OnboardingLiveSignals {
  return {
    ratedCardsCount: 0,
    hasWatchHistory: false,
    isSignedIn: false,
    hasSyncedBefore: false,
    ...overrides,
  };
}

describe('First-steps onboarding state & guided product tour model', () => {
  it('defaults to all 4 steps incomplete, card visible, and FSRS rating tip enabled for a brand-new learner', () => {
    const storage = createMemoryStorage();
    const state = readOnboardingState(storage);
    expect(state).toEqual(DEFAULT_ONBOARDING_STATE);

    const progress = deriveFirstStepsProgress(state, makeSignals());
    expect(progress.completedCount).toBe(0);
    expect(progress.totalCount).toBe(4);
    expect(progress.allCompleted).toBe(false);
    expect(progress.shouldShowCard).toBe(true);
    expect(progress.shouldShowFsrsTip).toBe(true);
    expect(progress.steps.map((s) => s.id)).toEqual([
      'rate_card',
      'explore_decks',
      'ask_tutor',
      'sync_backup',
    ]);
  });

  it('persists and hydrates partial patches without unnecessary writes', () => {
    const storage = createMemoryStorage();
    const initial = readOnboardingState(storage);

    // No-op patch returns exact same reference
    const same = patchOnboardingState(initial, { visitedDecks: false }, storage);
    expect(same).toBe(initial);
    expect(storage.getItem(ONBOARDING_STORAGE_KEY)).toBeNull();

    const updated = patchOnboardingState(
      initial,
      { visitedDecks: true, openedTutor: true },
      storage,
    );
    expect(updated.visitedDecks).toBe(true);
    expect(updated.openedTutor).toBe(true);

    const hydrated = readOnboardingState(storage);
    expect(hydrated).toEqual(updated);
  });

  it('recovers gracefully from malformed storage JSON', () => {
    const storage = createMemoryStorage();
    storage.setItem(ONBOARDING_STORAGE_KEY, '{corrupted-json');
    expect(readOnboardingState(storage)).toEqual(DEFAULT_ONBOARDING_STATE);
  });

  it('credits live study signals (rated cards, watch history, cloud sign-in) automatically', () => {
    const progress = deriveFirstStepsProgress(
      DEFAULT_ONBOARDING_STATE,
      makeSignals({
        ratedCardsCount: 3,
        hasWatchHistory: true,
        isSignedIn: true,
      }),
    );

    expect(progress.steps.find((s) => s.id === 'rate_card')?.completed).toBe(true);
    expect(progress.steps.find((s) => s.id === 'explore_decks')?.completed).toBe(true);
    expect(progress.steps.find((s) => s.id === 'sync_backup')?.completed).toBe(true);
    expect(progress.steps.find((s) => s.id === 'ask_tutor')?.completed).toBe(false);
    expect(progress.completedCount).toBe(3);
    expect(progress.shouldShowCard).toBe(true);
    // Once a learner has already rated >= 1 card, hide the first-time FSRS tip
    expect(progress.shouldShowFsrsTip).toBe(false);
  });

  it('auto-hides the First Steps card once all 4 steps are completed or dismissed', () => {
    const allDoneState: OnboardingPersistedState = {
      ...DEFAULT_ONBOARDING_STATE,
      visitedDecks: true,
      openedTutor: true,
      openedSync: true,
    };
    const allDoneProgress = deriveFirstStepsProgress(
      allDoneState,
      makeSignals({ ratedCardsCount: 1 }),
    );
    expect(allDoneProgress.allCompleted).toBe(true);
    expect(allDoneProgress.shouldShowCard).toBe(false);

    const dismissedProgress = deriveFirstStepsProgress(
      { ...DEFAULT_ONBOARDING_STATE, checklistDismissed: true },
      makeSignals(),
    );
    expect(dismissedProgress.allCompleted).toBe(false);
    expect(dismissedProgress.shouldShowCard).toBe(false);
  });

  it('suppresses the First Steps checklist for established returning learners (20+ rated reviews)', () => {
    const veteranProgress = deriveFirstStepsProgress(
      DEFAULT_ONBOARDING_STATE,
      makeSignals({ ratedCardsCount: 25 }),
    );
    expect(veteranProgress.shouldShowCard).toBe(false);
    expect(veteranProgress.shouldShowFsrsTip).toBe(false);
  });

  it('hides the FSRS rating micro-tip as soon as seenFsrsTip is saved', () => {
    const storage = createMemoryStorage();
    const next = saveOnboardingState(
      { ...DEFAULT_ONBOARDING_STATE, seenFsrsTip: true },
      storage,
    );
    const progress = deriveFirstStepsProgress(next, makeSignals({ ratedCardsCount: 0 }));
    expect(progress.shouldShowFsrsTip).toBe(false);
  });

  it('defines 4 spotlight tour steps covering Today, Decks & Studio, AI Tutor, and Sync with mobile/desktop selectors', () => {
    expect(PRODUCT_TOUR_STEPS).toHaveLength(4);
    expect(PRODUCT_TOUR_STEPS.map((s) => s.id)).toEqual(['today', 'decks', 'tutor', 'sync']);
    for (const step of PRODUCT_TOUR_STEPS) {
      expect(step.title.length).toBeGreaterThan(5);
      expect(step.body.length).toBeGreaterThan(20);
      expect(step.targetSelectors.length).toBeGreaterThan(0);
    }
    // Step 2 must include both desktop tab and mobile bottom-dock selector fallbacks
    const decksStep = PRODUCT_TOUR_STEPS.find((s) => s.id === 'decks')!;
    expect(decksStep.targetSelectors).toContain('[data-testid="nav-decks"]');
    expect(decksStep.targetSelectors).toContain('[data-testid="mobile-nav-decks"]');
  });
});
