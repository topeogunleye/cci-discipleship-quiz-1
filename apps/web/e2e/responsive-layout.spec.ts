import { test, expect, type Page } from '@playwright/test';

const TARGET_VIEWPORTS = [
  { width: 320, height: 568 },
  { width: 360, height: 800 },
  { width: 375, height: 667 },
  { width: 390, height: 844 },
  { width: 430, height: 932 },
  { width: 768, height: 1024 },
];

// Sweep 320–2560px including -1, at, and +1 around each relevant CSS breakpoint
// (360px, 640px sm, 768px md, 1024px lg, 1280px xl)
const BREAKPOINT_SWEEP_WIDTHS = [...new Set([
  ...Array.from({ length: 71 }, (_, index) => 320 + index * 32),
  320,
  359, 360, 361,
  375, 390, 430,
  639, 640, 641,
  767, 768, 769,
  1023, 1024, 1025,
  1279, 1280, 1281,
  1440, 1920, 2560,
])].sort((a, b) => a - b);

const ACCOUNT_EMAIL = 'learner.with.a.long.address@example.invalid';

async function stubBackendRoutes(page: Page, options?: { supabaseConfigured?: boolean; longTitle?: string }) {
  // Keep the entire auth exchange on the local preview origin.
  await page.route('**/api/auth/config', route => route.fulfill({
    json: {
      configured: options?.supabaseConfigured ?? true,
      url: new URL(route.request().url()).origin,
      publishableKey: 'local-test-key',
    },
  }));
  await page.route('**/api/auth/session', route => route.fulfill({ json: { ok: true } }));
  await page.route('**/auth/v1/token**', route => route.fulfill({
    json: {
      access_token: 'test-token',
      refresh_token: 'test-refresh',
      expires_in: 3600,
      token_type: 'bearer',
      user: { id: 'fixture', email: ACCOUNT_EMAIL },
    },
  }));

  await page.route('**/api/sync', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, version: 1, remoteEvents: [] }),
    });
  });

  if (options?.longTitle) {
    await page.route('**/content/manifest.json', async (route) => {
      const response = await route.fetch();
      const json = (await response.json()) as {
        decks: Array<{ id: string; title: string; curriculum: string | null }>;
      };
      const firstCore = json.decks.find((d) => d.curriculum === null) ?? json.decks[0];
      if (firstCore) {
        firstCore.title = options.longTitle!;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(json),
      });
    });
  }
}

async function assertNoHorizontalOverflow(page: Page, contextLabel: string) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    metrics.scrollWidth,
    `${contextLabel}: scrollWidth (${metrics.scrollWidth}) must be <= innerWidth + 1 (${metrics.innerWidth + 1})`,
  ).toBeLessThanOrEqual(metrics.innerWidth + 1);
}

async function assertHeaderLayout(
  page: Page,
  contextLabel: string,
  options?: { relativeToHeader?: boolean },
) {
  const headerMetrics = await page.evaluate(() => {
    const header = document.querySelector('header');
    if (!header) return null;
    const hRect = header.getBoundingClientRect();
    const inner = header.firstElementChild as HTMLElement | null;
    const innerScrollWidth = inner ? inner.scrollWidth : 0;
    const innerClientWidth = inner ? inner.clientWidth : 0;

    const buttons = Array.from(header.querySelectorAll('button')).filter((btn) => {
      const style = getComputedStyle(btn);
      const rect = btn.getBoundingClientRect();
      return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
    });

    const items = buttons.map((btn) => {
      const r = btn.getBoundingClientRect();
      return {
        testId: btn.getAttribute('data-testid') || btn.getAttribute('aria-label') || btn.textContent?.trim(),
        role: btn.getAttribute('role'),
        ariaLabel: btn.getAttribute('aria-label'),
        left: r.left,
        right: r.right,
        top: r.top,
        bottom: r.bottom,
        width: r.width,
        height: r.height,
      };
    });

    return {
      innerWidth: window.innerWidth,
      headerRect: { left: hRect.left, right: hRect.right, top: hRect.top, bottom: hRect.bottom, height: hRect.height },
      innerScrollWidth,
      innerClientWidth,
      items,
    };
  });

  expect(headerMetrics, `${contextLabel}: header must exist`).not.toBeNull();
  if (!headerMetrics) return;

  expect(
    headerMetrics.innerScrollWidth,
    `${contextLabel}: header inner container should not overflow horizontally`,
  ).toBeLessThanOrEqual(headerMetrics.innerClientWidth + 1);

  const originX = options?.relativeToHeader ? headerMetrics.headerRect.left : 0;

  for (const item of headerMetrics.items) {
    expect(item.left - originX, `${contextLabel}: ${item.testId} left >= 0`).toBeGreaterThanOrEqual(-1);
    expect(
      item.right - originX,
      `${contextLabel}: ${item.testId} right <= innerWidth`,
    ).toBeLessThanOrEqual(headerMetrics.innerWidth + 1);
    expect(item.top, `${contextLabel}: ${item.testId} top >= header.top`).toBeGreaterThanOrEqual(
      headerMetrics.headerRect.top - 1,
    );
    expect(
      item.bottom,
      `${contextLabel}: ${item.testId} bottom <= header.bottom`,
    ).toBeLessThanOrEqual(headerMetrics.headerRect.bottom + 1);

    expect(item.width, `${contextLabel}: ${item.testId} target width`).toBeGreaterThanOrEqual(44);
    expect(item.height, `${contextLabel}: ${item.testId} target height`).toBeGreaterThanOrEqual(44);

    // Tablet & desktop nav tabs must remain single-line (not multi-line wrapped)
    if (item.role === 'tab') {
      expect(
        item.height,
        `${contextLabel}: tab ${item.testId} should not wrap onto multiple lines`,
      ).toBeLessThanOrEqual(48);
    }
  }
}

async function assertSyncPanelFitsViewport(page: Page, contextLabel: string) {
  const rect = await page.evaluate(() => {
    const dialog = document.querySelector('[data-testid="sync-details-dialog"]');
    if (!dialog) return null;
    const r = dialog.getBoundingClientRect();
    const style = getComputedStyle(dialog);
    return {
      left: r.left,
      right: r.right,
      top: r.top,
      bottom: r.bottom,
      width: r.width,
      height: r.height,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      overflowY: style.overflowY,
      scrollHeight: dialog.scrollHeight,
      clientHeight: dialog.clientHeight,
    };
  });

  expect(rect, `${contextLabel}: sync dialog must be rendered`).not.toBeNull();
  if (!rect) return;

  expect(rect.left, `${contextLabel}: sync dialog left >= 0`).toBeGreaterThanOrEqual(0);
  expect(rect.top, `${contextLabel}: sync dialog top >= 0`).toBeGreaterThanOrEqual(0);
  expect(
    rect.right,
    `${contextLabel}: sync dialog right (${rect.right}) <= innerWidth (${rect.innerWidth})`,
  ).toBeLessThanOrEqual(rect.innerWidth + 1);
  expect(
    rect.bottom,
    `${contextLabel}: sync dialog bottom (${rect.bottom}) <= innerHeight (${rect.innerHeight})`,
  ).toBeLessThanOrEqual(rect.innerHeight + 1);
  return rect;
}

test.describe('Responsive Layout Regression (UX-01, UX-02, UX-04, UX-10)', () => {
  // The app worker proxies /api/ requests before page.route can supply auth fixtures.
  test.use({ serviceWorkers: 'block' });

  test('keyboard opening enters the nonmodal sync panel and dismissal restores focus', async ({ page }) => {
    await stubBackendRoutes(page, { supabaseConfigured: true });
    await page.goto('/');
    const trigger = page.getByTestId('sync-status-pill');
    await trigger.focus();
    await page.keyboard.press('Enter');
    const panel = page.getByTestId('sync-details-dialog');
    const close = panel.getByRole('button', { name: 'Close', exact: true });
    await expect(close).toBeFocused();
    await expect(panel.getByPlaceholder('Email')).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(panel.getByPlaceholder('Email')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(close).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(panel).toBeHidden();
    await expect(trigger).toBeFocused();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test('Sync yields to Tutor and Bible, and outside clicks keep their destination', async ({ page }) => {
    await stubBackendRoutes(page);
    await page.goto('/');
    const trigger = page.getByTestId('sync-status-pill');
    const panel = page.getByTestId('sync-details-dialog');
    await trigger.click();
    await page.keyboard.press('Control+/');
    await expect(page.getByTestId('tutor-input')).toBeFocused();
    await expect(panel).toBeHidden();
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await trigger.click();
    const theme = page.getByTestId('theme-toggle');
    await theme.click();
    await expect(theme).toBeFocused();
    await expect(panel).toBeHidden();

    // A keyboard activation doesn't produce an outside pointer event.
    await trigger.click();
    const passage = page.getByRole('region', { name: 'Daily Scripture focus' }).getByRole('button');
    await passage.press('Enter');
    await expect(page.getByTestId('bible-passage-drawer')).toBeVisible();
    await expect(panel).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('keeps keyboard focus visible inside a short panel without refocusing on resize', async ({ page }) => {
    await stubBackendRoutes(page);
    await page.setViewportSize({ width: 667, height: 280 });
    await page.goto('/');
    await page.getByTestId('sync-status-pill').press('Enter');
    const panel = page.getByTestId('sync-details-dialog');
    const first = panel.getByRole('button', { name: 'Close', exact: true });
    await expect(first).toBeFocused();
    await expect(first).toBeInViewport({ ratio: 0.99 });
    await expect(panel.getByPlaceholder('Email')).toBeVisible();
    await page.keyboard.press('Tab');
    const email = panel.getByPlaceholder('Email');
    await expect(email).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(first).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(email).toBeFocused();
    await page.setViewportSize({ width: 568, height: 230 });
    await expect(email).toBeInViewport({ ratio: 0.99 });
    await panel.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await expect(email).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('sync-status-pill')).toBeFocused();
  });

  test('fits the visual viewport at 200% mobile zoom without internal horizontal scrolling', async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: 'block',
    });
    try {
      const page = await context.newPage();
      await stubBackendRoutes(page);
      await page.goto('/');
      await page.getByTestId('sync-status-pill').tap();
      const panel = page.getByTestId('sync-details-dialog');
      await expect(panel.getByPlaceholder('Email')).toBeVisible();
      const client = await context.newCDPSession(page);
      await client.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 });
      await expect.poll(() => panel.evaluate(el => {
        const v = window.visualViewport!;
        const r = el.getBoundingClientRect();
        return v.scale === 2 && r.left >= v.offsetLeft && r.top >= v.offsetTop &&
          r.right <= v.offsetLeft + v.width + 1 && r.bottom <= v.offsetTop + v.height + 1 &&
          el.scrollWidth <= el.clientWidth + 1;
      })).toBe(true);
    } finally {
      await context.close();
    }
  });

  for (const count of [1, 123]) {
    test(`signed-in offline header fits with ${count} queued events`, async ({ page, context }) => {
      await stubBackendRoutes(page);
      // Hold both transports offline so reloading cannot acknowledge the queued events.
      for (const route of ['**/api/sync', '**/rest/v1/**']) {
        await page.route(route, req => req.fulfill({ status: 503, json: { message: 'Offline fixture' } }));
      }
      await page.goto('/');
      const trigger = page.getByTestId('sync-status-pill');
      const panel = page.getByTestId('sync-details-dialog');
      await trigger.click();
      await panel.getByPlaceholder('Email').fill(ACCOUNT_EMAIL);
      await panel.getByPlaceholder('Password').fill('test-password');
      await panel.getByRole('button', { name: 'Sign in' }).click();
      await expect(panel.getByText('Sign out')).toBeVisible();
      await page.keyboard.press('Escape');

      await page.evaluate(n => new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('discipleos-study');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction('events', 'readwrite');
          const events = tx.objectStore('events');
          for (let i = 0; i < n; i++) {
            events.put({
              id: 'fixture-' + i, kind: 'answer_submitted', ts_ms: Date.now() + i,
              device_id: 'fixture', card_id: 'sample-' + i, correct: true,
            });
          }
          tx.oncomplete = () => resolve();
          tx.onabort = () => reject(tx.error);
          db.close();
        };
      }), count);
      // Auth initialization follows IndexedDB hydration. Wait for the restored
      // session before inspecting the queue or changing the network state.
      await Promise.all([
        page.waitForResponse('**/api/auth/config'),
        page.reload(),
      ]);
      await expect(trigger).toHaveAccessibleName(/signed in as/);
      await expect(trigger).toHaveAttribute('data-pending-count', String(count));
      await context.setOffline(true);
      await expect(trigger).toHaveAccessibleName(`Sync and account (Offline · ${count} queued, signed in as ${ACCOUNT_EMAIL})`);
      for (const theme of ['light', 'dark']) {
        if (theme === 'dark') await page.getByTestId('theme-toggle').click();
        for (const width of [320, 360, 390, 768, 1024]) {
          await page.setViewportSize({ width, height: 768 });
          await assertNoHorizontalOverflow(page, theme + width);
          await assertHeaderLayout(page, theme + width);
        }
      }
      await page.setViewportSize({ width: 320, height: 568 });
      await trigger.click();
      await expect(panel.getByText(ACCOUNT_EMAIL)).toBeVisible();
      await expect(panel.locator('dl > div').filter({ hasText: 'Waiting to sync' }).locator('dd')).toHaveText(String(count));
      await expect(panel.getByRole('button', { name: 'Close' })).toBeFocused();
      await assertSyncPanelFitsViewport(page, 'signed-in offline');
    });
  }

  test('sweeps 320px–2560px including breakpoint boundaries on Today and Cohort', async ({ page }) => {
    test.setTimeout(180_000);
    await stubBackendRoutes(page, { supabaseConfigured: true });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    await expect(page.getByTestId('today-review-view')).toBeVisible();

    for (const width of BREAKPOINT_SWEEP_WIDTHS) {
      const height = width < 768 ? 800 : 900;
      await page.setViewportSize({ width, height });

      // Today view
      await assertNoHorizontalOverflow(page, `Today@${width}px`);
      await assertHeaderLayout(page, `Today@${width}px`);

      // Verify Today review card title and primary action
      const cardMetrics = await page.evaluate(() => {
        const title = document.querySelector('[data-testid="today-review-view"] h2');
        const btn = document.querySelector('[data-testid="start-adaptive-review-btn"]');
        const card = btn?.closest('.rounded-2xl');
        if (!title || !btn || !card) return null;
        const tr = title.getBoundingClientRect();
        const br = btn.getBoundingClientRect();
        const cr = card.getBoundingClientRect();
        const padL = parseFloat(getComputedStyle(card).paddingLeft) || 0;
        const padR = parseFloat(getComputedStyle(card).paddingRight) || 0;
        return {
          titleWidth: tr.width,
          titleBottom: tr.bottom,
          btnTop: br.top,
          btnWidth: br.width,
          btnHeight: br.height,
          availableCardWidth: cr.width - padL - padR,
        };
      });

      expect(cardMetrics, `Today@${width}px: card metrics`).not.toBeNull();
      if (cardMetrics) {
        expect(
          cardMetrics.titleWidth,
          `Today@${width}px: review title should not be squeezed`,
        ).toBeGreaterThanOrEqual(180);
        expect(cardMetrics.btnHeight).toBeGreaterThanOrEqual(43.5);

        if (width < 768) {
          // Stacked below md: CTA sits below title and takes full available width
          expect(cardMetrics.btnTop).toBeGreaterThanOrEqual(cardMetrics.titleBottom - 1);
          expect(cardMetrics.btnWidth).toBeGreaterThanOrEqual(cardMetrics.availableCardWidth - 4);
        }
      }

      // Verify Daily Scripture focus stacks vertically on mobile (<640px) so the quote isn't squeezed
      const scriptureMetrics = await page.evaluate(() => {
        const section = document.querySelector('section[aria-label="Daily Scripture focus"]');
        const quote = section?.querySelector('[data-testid="scripture-focus-quote"]');
        const btn = section?.querySelector('[data-testid="scripture-focus-action"]');
        const contentRow = quote?.parentElement?.parentElement;
        if (!section || !quote || !btn || !contentRow) return null;
        const sr = section.getBoundingClientRect();
        const qr = quote.getBoundingClientRect();
        const br = btn.getBoundingClientRect();
        const cr = contentRow.getBoundingClientRect();
        const rowPadL = parseFloat(getComputedStyle(contentRow).paddingLeft) || 0;
        const rowPadR = parseFloat(getComputedStyle(contentRow).paddingRight) || 0;
        return {
          sectionRight: sr.right,
          quoteWidth: qr.width,
          quoteRight: qr.right,
          quoteBottom: qr.bottom,
          btnTop: br.top,
          btnLeft: br.left,
          btnRight: br.right,
          btnHeight: br.height,
          availableRowWidth: cr.width - rowPadL - rowPadR,
        };
      });

      expect(scriptureMetrics, `Today@${width}px: scripture focus metrics`).not.toBeNull();
      if (scriptureMetrics) {
        expect(scriptureMetrics.btnHeight, `Today@${width}px: scripture CTA height`).toBeGreaterThanOrEqual(43.5);
        expect(
          scriptureMetrics.btnRight,
          `Today@${width}px: scripture CTA fits inside card`,
        ).toBeLessThanOrEqual(scriptureMetrics.sectionRight + 1);

        if (width < 640) {
          expect(
            scriptureMetrics.quoteWidth,
            `Today@${width}px: scripture quote should span card width on mobile`,
          ).toBeGreaterThanOrEqual(scriptureMetrics.availableRowWidth - 4);
          expect(
            scriptureMetrics.btnTop,
            `Today@${width}px: scripture CTA should stack below quote on mobile`,
          ).toBeGreaterThanOrEqual(scriptureMetrics.quoteBottom - 1);
        } else {
          expect(
            scriptureMetrics.quoteWidth,
            `Today@${width}px: scripture quote should stay comfortably wide`,
          ).toBeGreaterThanOrEqual(240);
          expect(
            scriptureMetrics.btnLeft,
            `Today@${width}px: scripture CTA should align right of quote at sm+`,
          ).toBeGreaterThanOrEqual(scriptureMetrics.quoteRight - 1);
        }
      }

      // Switch to Cohort view and verify zero overflow + header integrity
      if (width >= 768) {
        await page.getByTestId('nav-cohort').click();
      } else {
        await page.getByTestId('mobile-nav-cohort').click();
      }
      await expect(page.getByTestId('live-cohort-view')).toBeVisible();
      await assertNoHorizontalOverflow(page, `Cohort@${width}px`);
      await assertHeaderLayout(page, `Cohort@${width}px`);

      // Return to Today for next width
      if (width >= 768) {
        await page.getByTestId('nav-today').click();
      } else {
        await page.getByTestId('mobile-nav-today').click();
      }
      await expect(page.getByTestId('today-review-view')).toBeVisible();
    }
  });

  test('sync panel fits viewport, scrolls in landscape, and adapts when resizing while open', async ({
    page,
  }) => {
    await stubBackendRoutes(page, { supabaseConfigured: true });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    await expect(page.getByTestId('today-review-view')).toBeVisible();

    // Open sync panel on desktop
    await page.getByTestId('sync-status-pill').click();
    await expect(page.getByTestId('sync-details-dialog')).toBeVisible();
    await assertSyncPanelFitsViewport(page, 'open@1280x800');

    // Resize across tablet, phone portrait, phone landscape, and back to desktop while open
    const resizeSequence = [
      { width: 768, height: 1024 },
      { width: 430, height: 932 },
      { width: 390, height: 844 },
      { width: 320, height: 568 },
      { width: 568, height: 320 }, // landscape constrained height
      { width: 667, height: 375 }, // landscape constrained height
      { width: 1440, height: 900 },
    ];

    for (const vp of resizeSequence) {
      await page.setViewportSize(vp);
      const rect = await assertSyncPanelFitsViewport(page, `resize@${vp.width}x${vp.height}`);
      await assertNoHorizontalOverflow(page, `syncOpen@${vp.width}x${vp.height}`);
      if (vp.height <= 375 && rect) {
        expect(['auto', 'scroll']).toContain(rect.overflowY);
      }
    }

    // Escape closes dialog and restores focus to trigger
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('sync-details-dialog')).toBeHidden();
    await expect(page.getByTestId('sync-status-pill')).toBeFocused();
  });

  test('wraps long deck titles cleanly without overflow on phone and tablet', async ({ browser }) => {
    const longTitle =
      'Discipleship Experience Section 1: Comprehensive Soteriology, Justification, Sanctification & PerseveranceInChristWithoutBreaks';
    const context = await browser.newContext({
      viewport: { width: 320, height: 568 },
      serviceWorkers: 'block',
    });
    const page = await context.newPage();
    await stubBackendRoutes(page, { supabaseConfigured: false, longTitle });
    await page.goto('/');
    await expect(page.getByTestId('today-review-view')).toBeVisible();
    await expect(page.locator('[data-testid="today-review-view"] h2')).toContainText(
      'Comprehensive Soteriology',
    );

    for (const vp of [
      { width: 320, height: 568 },
      { width: 390, height: 844 },
      { width: 768, height: 1024 },
    ]) {
      await page.setViewportSize(vp);
      await assertNoHorizontalOverflow(page, `LongTitle@${vp.width}x${vp.height}`);
    }
    await context.close();
  });

  test('supports light & dark themes, touch interactions, keyboard focus, and Decks shared header', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      serviceWorkers: 'block',
    });
    const page = await context.newPage();
    await stubBackendRoutes(page, { supabaseConfigured: true });
    await page.goto('/');
    await expect(page.getByTestId('today-review-view')).toBeVisible();

    // Touch tap sync pill -> opens dialog -> tap Close
    await page.getByTestId('sync-status-pill').tap();
    await expect(page.getByTestId('sync-details-dialog')).toBeVisible();
    await assertSyncPanelFitsViewport(page, 'touch-light@390x844');
    await page.getByRole('button', { name: 'Close' }).tap();
    await expect(page.getByTestId('sync-details-dialog')).toBeHidden();

    // Toggle to dark theme (Vesper) and re-check layout + sync panel
    await page.getByTestId('theme-toggle').tap();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await assertNoHorizontalOverflow(page, 'dark@390x844');
    await assertHeaderLayout(page, 'dark@390x844');

    await page.getByTestId('sync-status-pill').tap();
    await assertSyncPanelFitsViewport(page, 'touch-dark@390x844');
    await page.keyboard.press('Escape');

    // Keyboard focus on header controls produces visible focus indicator
    await page.getByTestId('open-tutor-btn').focus();
    await expect(page.getByTestId('open-tutor-btn')).toBeFocused();

    // Check shared header on Decks separately from UX-03 studio content overflow
    for (const vp of TARGET_VIEWPORTS) {
      await page.setViewportSize(vp);
      if (vp.width >= 768) {
        await page.getByTestId('nav-decks').click();
      } else {
        await page.getByTestId('mobile-nav-decks').tap();
      }
      await expect(page.getByTestId('deck-lesson-browser')).toBeVisible();
      await assertHeaderLayout(page, `DecksHeader@${vp.width}x${vp.height}`, {
        relativeToHeader: true,
      });
    }

    await context.close();
  });
});
