import { expect, test, type Locator, type Page } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

test.beforeEach(async ({ page }) => {
  await page.route('**/api/auth/config', route => route.fulfill({ json: { configured: false } }));
  await page.route('**/api/sync', route => route.fulfill({ json: { ok: true, version: 1, remoteEvents: [] } }));
  await page.route('**/api/bible**', route => route.fulfill({ status: 503 }));
});

async function tabTo(page: Page, target: Locator) {
  await expect(target).toBeVisible();
  for (let i = 0; i < 18; i++) {
    if (await target.evaluate(el => el === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  await expect(target).toBeFocused();
}

async function checkTrap(page: Page, modal: Locator, background: Locator) {
  await expect(modal).toHaveAccessibleName(/.+/);
  await background.evaluate(el => (el as HTMLElement).focus());
  for (const key of ['Tab', 'Shift+Tab']) {
    for (let i = 0; i < 14; i++) {
      expect(await modal.evaluate(el => el.contains(document.activeElement))).toBe(true);
      await page.keyboard.press(key);
    }
  }
  expect(await modal.evaluate(el => el.contains(document.activeElement))).toBe(true);
}

test('Tutor wraps both ways and nested Scripture returns to the citation, then the opener', async ({ page }) => {
  const meta = {
    mode: 'online-hybrid', grounded: true, confidence: 1, suggestedLessons: [], quizDecks: [],
    citations: [{ type: 'scripture', reference: 'Romans 8:33', label: '[Romans 8:33]' }],
  };
  await page.route('**/api/tutor', route => route.fulfill({
    contentType: 'text/event-stream',
    body: 'event: metadata\ndata: ' + JSON.stringify(meta) + '\n\nevent: done\ndata: ' +
      JSON.stringify({ ...meta, answer: 'See [Romans 8:33].' }) + '\n\n',
  }));
  await page.goto('/');
  const opener = page.getByTestId('open-tutor-btn');
  await opener.press('Enter');
  const input = page.getByTestId('tutor-input');
  await expect(input).toBeFocused();
  const tutor = page.getByRole('dialog', { name: /Study Tutor/ });
  await checkTrap(page, tutor, opener);
  await input.fill('Explain justification');
  await input.press('Enter');
  const citation = page.getByTestId('tutor-scripture-citation');
  await citation.press('Enter');
  const bible = page.getByTestId('bible-passage-drawer');
  await expect(bible.getByLabel('Close Bible passage drawer')).toBeFocused();
  await checkTrap(page, bible, input);
  await page.keyboard.press('Escape');
  await expect(citation).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(opener).toBeFocused();
});

test('Sync releases Tab into the header and yields to the Tutor shortcut', async ({ page }) => {
  await page.goto('/');
  const trigger = page.getByTestId('sync-status-pill');
  const panel = page.getByTestId('sync-details-dialog');
  await trigger.press('Enter');
  await expect(panel).toBeVisible();
  await page.keyboard.press('Shift+Tab');
  await expect(panel).toBeHidden();
  await expect(trigger).toBeFocused();
  await trigger.press('Enter');
  await panel.getByText('Technical details').press('Tab');
  await expect(page.getByTestId('theme-toggle')).toBeFocused();
  await expect(panel).toBeHidden();
  await trigger.press('Enter');
  await page.keyboard.press('Control+/');
  await expect(page.getByTestId('tutor-input')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
});

test('Bible and Tutor return to their openers on button and backdrop dismissal', async ({ page }) => {
  await page.goto('/');
  const scripture = page.getByRole('region', { name: 'Daily Scripture focus' }).getByRole('button');
  await scripture.press('Enter');
  await page.getByRole('button', { name: 'Done' }).press('Enter');
  await expect(scripture).toBeFocused();
  const opener = page.getByTestId('open-tutor-btn');
  await opener.click();
  await expect(page.getByTestId('tutor-input')).toBeFocused();
  await page.mouse.click(10, 200);
  await expect(opener).toBeFocused();
});

const sizes = [[320, 568], [390, 844], [844, 390], [1440, 900]];

// At pinch zoom a wide control can extend beyond the visual viewport. Its
// centre must still be visible and hit-test to the control, without a dock.
async function expectReachable(button: Locator) {
  await expect.poll(() => button.evaluate(el => {
    const v = window.visualViewport!;
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    return x >= v.offsetLeft && x <= v.offsetLeft + v.width &&
      y >= v.offsetTop && y <= v.offsetTop + v.height &&
      el.contains(document.elementFromPoint(x, y));
  })).toBe(true);
}

for (const [width, height] of sizes) {
  for (const zoom of [1, 2]) {
    test(`keyboard quiz at ${width}×${height}, ${zoom * 100}%`, async ({ page, context }) => {
      await page.setViewportSize({ width, height });
      await page.goto('/');
      if (zoom === 2) {
        const cdp = await context.newCDPSession(page);
        await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: zoom });
        await expect.poll(() => page.evaluate(() => visualViewport!.scale)).toBe(zoom);
      }
      await tabTo(page, page.getByTestId('start-adaptive-review-btn'));
      await page.keyboard.press('Enter');
      const question = page.getByTestId('fsrs-quiz-panel').locator('h3').first();
      await expect(question).toBeFocused();
      const text = await question.textContent();
      const last = page.getByTestId('quiz-option-D');
      await tabTo(page, last);
      await expectReachable(last);
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('quiz-feedback')).toBeFocused();
      const easy = page.getByTestId('fsrs-grade-4');
      await tabTo(page, easy);
      await expectReachable(easy);
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('fsrs-reschedule-banner')).toContainText('(Easy)');
      await expect(question).toBeFocused();
      await expect(question).not.toHaveText(text!);
      await page.keyboard.press('a');
      await expect(page.getByTestId('quiz-feedback')).toBeFocused();
      await page.keyboard.press('Space');
      await expect(page.getByTestId('fsrs-reschedule-banner')).toContainText('(Good)');
      await expect(question).toBeFocused();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
  }
}

test.describe('touch practice', () => {
  test.use({ hasTouch: true, isMobile: true });

  for (const [width, height] of sizes) {
    test(`tap the last choice and rating at ${width}×${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto('/');
      await page.getByTestId('start-adaptive-review-btn').tap();
      const panel = page.getByTestId('fsrs-quiz-panel');
      await expect(panel).toBeVisible();
      await expect(panel.locator('kbd:visible')).toHaveCount(0);
      await expect(page.getByTestId('mobile-nav-today')).toBeHidden();
      await page.getByTestId('quiz-option-D').tap();
      await expect(page.getByTestId('quiz-feedback')).toBeFocused();
      await page.getByTestId('fsrs-grade-4').tap();
      await expect(panel).toContainText('02 / 10');
      await expect(panel.locator('h3')).toBeFocused();
    });
  }
});

test('a deck quiz survives back, forward and reload, then completes all ten cards', async ({ page }) => {
  // Effective CSS viewport of a 1440×900 desktop at 200% browser zoom.
  await page.setViewportSize({ width: 720, height: 450 });
  await page.goto('/');
  await page.getByTestId('mobile-nav-decks').click();
  await page.getByRole('button', { name: 'Quiz', exact: true }).first().click();
  const panel = page.getByTestId('fsrs-quiz-panel');
  await expect(panel.locator('h3')).toBeFocused();
  await page.keyboard.press('1');
  await expect(page.getByTestId('quiz-feedback')).toBeFocused();
  await page.goBack();
  await expect(page.getByText('Resume quiz')).toBeVisible();
  await page.goForward();
  await expect(page.getByTestId('quiz-feedback')).toBeFocused();
  await page.reload();
  await expect(page.getByTestId('quiz-feedback')).toBeFocused();
  await page.keyboard.press('2');
  for (let i = 2; i <= 10; i++) {
    await expect(panel).toContainText(String(i).padStart(2, '0') + ' / 10');
    await expect(panel.locator('h3')).toBeFocused();
    await page.keyboard.press('d');
    await expect(page.getByTestId('quiz-feedback')).toBeFocused();
    await page.keyboard.press('3');
  }
  const summary = page.getByTestId('fsrs-quiz-complete');
  await expect(summary.locator('h2')).toBeFocused();
  await expect(summary.getByRole('listitem')).toHaveCount(10);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('deck-lesson-browser')).toBeVisible();
  await expect(page.getByText('Resume quiz')).toHaveCount(0);
});

test('reload, pause, navigation, and drawers preserve an unrated answer until explicit exit', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('start-adaptive-review-btn').click();
  const panel = page.getByTestId('fsrs-quiz-panel');
  await expect(panel.locator('h3')).toBeFocused();
  await page.keyboard.press('4');
  const feedback = page.getByTestId('quiz-feedback');
  await expect(feedback).toBeFocused();
  const reference = panel.getByRole('button', { name: /Romans/ }).first();
  await reference.press('Enter');
  await page.getByLabel('Close Bible passage drawer').press('4');
  await page.keyboard.press('Escape');
  await expect(reference).toBeFocused();
  await expect(feedback).toBeVisible();
  await page.keyboard.press('Control+/');
  await page.getByLabel('Close Study Tutor').press('1');
  await page.keyboard.press('Escape');
  await expect(reference).toBeFocused();
  await page.reload();
  await expect(feedback).toBeFocused();
  await page.keyboard.press('3');
  await expect(panel).toContainText('02 / 10');
  await page.keyboard.press('b');
  const prompt = await panel.locator('h3').first().textContent();
  await panel.getByText('Pause').click();
  await expect(page.getByText('Resume quiz')).toBeFocused();
  await page.reload();
  await page.getByText('Resume quiz').click();
  await expect(feedback).toBeFocused();
  await page.getByTestId('nav-decks').click();
  await page.getByTestId('nav-today').click();
  await page.getByText('Resume quiz').click();
  await expect(panel).toContainText(prompt!);
  await expect(feedback).toBeFocused();
  await panel.getByText('Exit').click();
  await page.reload();
  await expect(page.getByTestId('today-review-view')).toBeVisible();
  await expect(page.getByText('Resume quiz')).toHaveCount(0);
});

test('Lesson ref pills jump to Lesson Studio at the timestamp and resume the exact quiz card', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('start-adaptive-review-btn').click();
  const panel = page.getByTestId('fsrs-quiz-panel');
  await expect(panel.locator('h3')).toBeFocused();
  const cardQuestion = await panel.locator('h3').first().textContent();

  await page.keyboard.press('a');
  await expect(page.getByTestId('quiz-feedback')).toBeFocused();

  const refButtons = panel.getByTestId('quiz-lesson-ref-btn');
  await expect(refButtons.first()).toBeVisible();
  await refButtons.first().click();

  await expect(page.getByTestId('deck-lesson-browser')).toBeVisible();
  await expect(page.getByTestId('lesson-jump-banner')).toBeVisible();
  await expect(page).toHaveURL(/[?&]lesson=/);
  await expect(page).toHaveURL(/[?&]t=\d+/);

  // Jump banner offers Resume quiz instead of resetting the paused quiz
  const jumpResume = page.getByTestId('lesson-jump-banner').getByRole('button', { name: 'Resume quiz' });
  await expect(jumpResume).toBeVisible();
  await jumpResume.click();

  await expect(panel).toBeVisible();
  await expect(panel).toContainText(cardQuestion!);
  await expect(page.getByTestId('quiz-feedback')).toBeFocused();

  // Browser Back also restores the exact card when jumping again
  await panel.getByTestId('quiz-lesson-ref-btn').first().click();
  await expect(page.getByTestId('lesson-jump-banner')).toBeVisible();
  await page.goBack();
  await expect(panel).toContainText(cardQuestion!);
  await expect(page.getByTestId('quiz-feedback')).toBeFocused();
});
