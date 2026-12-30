import { expect, test } from '@playwright/test';

test.describe('First-steps onboarding, 30s spotlight tour & Psalm 28 & 29 book filter', () => {
  test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

  test.beforeEach(async ({ page }) => {
    await page.route('**/api/auth/config', (r) => r.fulfill({ json: { configured: false } }));
    await page.route('**/api/videos**', (r) => r.fulfill({ status: 403 }));
  });

  test('renders 320x568 First Steps card cleanly without header squeeze, supports Dismiss/Restore, and fits all 4 tour steps inside 320x568', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');

    const card = page.getByTestId('first-steps-card');
    const heroStrip = page.getByTestId('hero-onboarding-strip');
    await expect(heroStrip).toBeVisible();
    await expect(page.getByTestId('hero-start-tour-btn')).toBeVisible();
    await expect(card).toBeVisible();
    await expect(page.getByTestId('first-steps-progress-pill')).toHaveText('0/4 done');

    // Verify 320x568 above-the-fold CTA + onboarding strip clear the mobile dock (500px) and header spans full width
    const metrics = await page.evaluate(() => {
      const root = document.documentElement;
      const cardEl = document.querySelector('[data-testid="first-steps-card"]')!;
      const h2 = cardEl.querySelector('h2')!;
      const tourBtn = document.querySelector('[data-testid="start-product-tour-btn"]')!;
      const heroTourBtn = document.querySelector('[data-testid="hero-start-tour-btn"]')!;
      const heroCta = document.querySelector('[data-testid="start-adaptive-review-btn"]')!;
      const h2Rect = h2.getBoundingClientRect();
      const btnRect = tourBtn.getBoundingClientRect();
      return {
        scrollWidth: root.scrollWidth,
        clientWidth: root.clientWidth,
        h2Width: h2Rect.width,
        buttonsStackedBelowHeading: btnRect.top >= h2Rect.bottom,
        heroTourBottom: heroTourBtn.getBoundingClientRect().bottom,
        heroCtaBottom: heroCta.getBoundingClientRect().bottom,
      };
    });
    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1);
    expect(metrics.h2Width).toBeGreaterThanOrEqual(220);
    expect(metrics.buttonsStackedBelowHeading).toBe(true);
    expect(metrics.heroTourBottom).toBeLessThanOrEqual(500);
    expect(metrics.heroCtaBottom).toBeLessThanOrEqual(500);

    // Launch 30s Spotlight Tour on 320x568 and verify all 4 steps fit strictly within [12, 568]
    await page.getByTestId('start-product-tour-btn').click();
    const dialog = page.getByTestId('product-tour-dialog');
    await expect(dialog).toBeVisible();

    for (let step = 1; step <= 4; step++) {
      await expect(dialog).toContainText(`Step ${step} of 4`);
      const box = await dialog.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(8);
      expect(box!.x + box!.width).toBeLessThanOrEqual(312);
      expect(box!.y).toBeGreaterThanOrEqual(8);
      expect(box!.y + box!.height).toBeLessThanOrEqual(568);

      await page.getByTestId('product-tour-next-btn').click();
    }
    await expect(dialog).toHaveCount(0);

    // Test Dismiss + Restore Checklist from SyncStatusPill (both strip and card hide/restore together)
    await page.getByTestId('dismiss-first-steps-btn').click();
    await expect(card).toHaveCount(0);
    await expect(heroStrip).toHaveCount(0);

    await page.getByTestId('sync-status-pill').click();
    const restoreBtn = page.getByTestId('restore-first-steps-btn');
    await expect(restoreBtn).toBeVisible();
    await restoreBtn.click();
    await expect(heroStrip).toBeVisible();
    await expect(card).toBeVisible();
    await expect(page.getByTestId('first-steps-progress-pill')).toHaveText('1/4 done');
  });

  test('completes all 4 steps end-to-end, shows FSRS rating micro-tip only once, and groups all 21 Triumph30 Psalms cleanly', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 620 });
    await page.goto('/');

    // Verify onboarding strip + Take 30s tour are strictly above the fold on short laptop viewports (1280x620)
    const desktopStrip = page.getByTestId('hero-onboarding-strip');
    await expect(desktopStrip).toBeVisible();
    const stripBox = await desktopStrip.boundingBox();
    expect(stripBox).not.toBeNull();
    expect(stripBox!.y + stripBox!.height).toBeLessThanOrEqual(620);
    const heroTourBtn = page.getByTestId('hero-start-tour-btn');
    await heroTourBtn.click();
    await expect(page.getByTestId('product-tour-dialog')).toBeVisible();
    await page.getByTestId('product-tour-skip-btn').click();

    // Verify Steps ↓ scrolls smoothly to FirstStepsCard
    await page.getByTestId('hero-scroll-first-steps-btn').click();
    await expect(page.getByTestId('first-steps-card')).toBeInViewport();

    // Step 4 via Sync menu + tour replay
    await page.getByTestId('sync-status-pill').click();
    await page.getByTestId('replay-product-tour-btn').click();
    await expect(page.getByTestId('product-tour-dialog')).toBeVisible();
    await page.getByTestId('product-tour-skip-btn').click();
    await expect(page.getByTestId('first-steps-progress-pill')).toHaveText('1/4 done');

    // Step 2: Explore Decks & verify Triumph30 Psalm book filter (including Psalm 28 & 29)
    await page.getByTestId('first-step-explore_decks').click();
    await page.getByRole('button', { name: 'Triumph30', exact: true }).click();
    await expect(page.getByRole('article')).toHaveCount(98);

    const bookSelect = page.getByRole('combobox', { name: 'Book' });
    const bookOptions = await bookSelect.locator('option').allTextContents();
    expect(bookOptions).toEqual(['All books', 'Hebrews', '1 Samuel', 'Genesis', 'Psalm']);

    await bookSelect.selectOption('Psalm');
    await expect(page.getByRole('article')).toHaveCount(21);

    const chapterSelect = page.getByRole('combobox', { name: 'Chapter' });
    await chapterSelect.selectOption('28');
    await expect(page.getByRole('article')).toHaveCount(1);
    await expect(page.getByRole('article').first()).toContainText('Psalm 28 & 29');

    await chapterSelect.selectOption('29');
    await expect(page.getByRole('article')).toHaveCount(1);
    await expect(page.getByRole('article').first()).toContainText('Psalm 28 & 29');

    // Step 3: Open AI Tutor & close
    await page.getByTestId('open-tutor-btn').click();
    await expect(page.getByTestId('tutor-input')).toBeVisible();
    await page.keyboard.press('Escape');

    await page.getByTestId('nav-today').click();
    await expect(page.getByTestId('first-steps-progress-pill')).toHaveText('3/4 done');

    // Step 1: Launch quiz, verify one-time FSRS rating tip appears on Card 1 only, then 4/4 auto-hides FirstStepsCard
    await page.getByTestId('first-step-rate_card').click();
    await page.getByTestId('quiz-option-A').click();
    await expect(page.getByTestId('fsrs-first-rating-tip')).toBeVisible();
    await page.getByTestId('fsrs-grade-3').click();

    await page.getByTestId('quiz-option-A').click();
    await expect(page.getByTestId('fsrs-first-rating-tip')).toHaveCount(0);

    await page.getByRole('button', { name: 'Exit' }).click();
    await expect(page.getByTestId('today-review-view')).toBeVisible();
    await expect(page.getByTestId('first-steps-card')).toHaveCount(0);
  });
});
