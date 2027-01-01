import { expect, test, type Page } from '@playwright/test';

const ALICE = 'alice.learner@example.invalid';
const BOB = 'bob.learner@example.invalid';

const FORBIDDEN_VISIBLE_JARGON = [
  /Rust\/WASM/i,
  /\bCRDT\b/,
  /\bBM25\b/,
  /\bFSRS\b/,
  /\bWebSocket\b/i,
  /\bIndexedDB\b/i,
  /\bQueued deltas\b/i,
  /\bHybrid Vector\b/i,
];

async function expectNoVisibleJargon(locator: ReturnType<Page['locator']>, contextLabel: string) {
  const visibleText = await locator.innerText();
  for (const pattern of FORBIDDEN_VISIBLE_JARGON) {
    expect(visibleText, `${contextLabel} exposed jargon matching ${pattern}`).not.toMatch(pattern);
  }
}

async function setupCloudFixtures(
  page: Page,
  opts: {
    supabaseConfigured?: boolean;
    onSyncRpc?: (
      rpcName: string,
      callCount: number,
    ) => Promise<{ status: number; body: Record<string, unknown> }>;
  } = {},
) {
  let rpcCalls = 0;
  await page.route('**/api/auth/config', (route) =>
    route.fulfill({
      json: opts.supabaseConfigured === false
        ? { configured: false }
        : {
            configured: true,
            url: new URL(route.request().url()).origin,
            publishableKey: 'local-test-key',
          },
    }),
  );
  await page.route('**/api/auth/session', (route) => route.fulfill({ json: { ok: true } }));
  await page.route('**/auth/v1/token**', (route) => {
    const reqBody = route.request().postDataJSON() as { email?: string } | null;
    const email = reqBody?.email ?? ALICE;
    const id = email === BOB ? 'user-bob' : 'user-alice';
    return route.fulfill({
      json: {
        access_token: `token-${id}`,
        refresh_token: `refresh-${id}`,
        expires_in: 3600,
        token_type: 'bearer',
        user: { id, email },
      },
    });
  });
  await page.route('**/auth/v1/logout**', (route) => route.fulfill({ status: 204, body: '' }));
  await page.route('**/rest/v1/rpc/**', async (route) => {
    rpcCalls += 1;
    const url = route.request().url();
    const rpcName = url.split('/rpc/')[1]?.split('?')[0] ?? 'unknown';
    if (opts.onSyncRpc) {
      const res = await opts.onSyncRpc(rpcName, rpcCalls);
      await route.fulfill({ status: res.status, json: res.body });
      return;
    }
    if (rpcName === 'get_user_progress') {
      await route.fulfill({ json: { version: 0, data: null } });
    } else {
      await route.fulfill({ json: { ok: true, version: 1, data: { v2EventLog: [] } } });
    }
  });
  await page.route('**/api/sync', (route) => route.fulfill({ status: 404, json: {} }));
  await page.route('**/api/bible**', (route) => route.fulfill({ status: 503 }));
}

async function seedEventsInIndexedDb(page: Page, events: Array<Record<string, unknown>>) {
  await page.evaluate(
    (rows) =>
      new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('discipleos-study', 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('events')) {
            db.createObjectStore('events', { keyPath: 'id' });
          }
          if (!db.objectStoreNames.contains('meta')) {
            db.createObjectStore('meta');
          }
        };
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('events', 'readwrite');
          const store = tx.objectStore('events');
          for (const ev of rows) store.put(ev);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onabort = () => reject(tx.error);
        };
      }),
    events,
  );
}

test.describe('UX-08 & UX-09: Honest Status, Retention Validity, and Plain Language', () => {
  test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

  test('fresh guest sees unknown retention (never 100%) and Saved on device (never Synced) in badge and details', async ({
    page,
    context,
  }) => {
    await setupCloudFixtures(page, { supabaseConfigured: true });
    await page.goto('/');
    await expect(page.getByTestId('today-review-view')).toBeVisible();

    // Unknown retention on 0 reviews — never 100%
    await expect(page.getByTestId('retention-ring-value')).toHaveText('—');
    await expect(page.getByTestId('fsrs-retention-value')).toHaveText('—');
    await expect(page.getByTestId('fsrs-retention-caption')).toHaveText('Review cards to estimate');
    await expect(page.locator('[aria-label="Mastery and study streak"]')).not.toContainText('100%');

    // Sync badge & details match each other (Saved on device + Not yet synced)
    const pill = page.getByTestId('sync-status-pill');
    await expect(pill).toHaveAttribute('data-sync-state', 'local-only');
    await expect(pill).toContainText('Saved on device');
    await expect(pill).not.toContainText('Synced');

    await pill.click();
    const panel = page.getByTestId('sync-details-dialog');
    await expect(panel.getByTestId('sync-details-heading')).toHaveText('Saved on this device');
    await expect(panel.getByTestId('sync-last-synced')).toHaveText('Not yet synced');
    await expect(panel.getByRole('button', { name: /Sync now|Retry sync/ })).toHaveCount(0);
    await expectNoVisibleJargon(panel, 'Guest sync popover (default collapsed)');

    // Technical details are tucked under an accessible disclosure
    const techDetails = panel.getByTestId('sync-technical-details');
    await expect(techDetails).not.toHaveAttribute('open', '');
    await techDetails.locator('summary').click();
    await expect(techDetails).toHaveAttribute('open', '');
    await expect(techDetails).toContainText('Sync version');
    await expect(techDetails).toContainText('None');
    await expect(techDetails).toContainText('Total CRDT events');

    // Guest offline state keeps badge and details aligned
    await context.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await expect(pill).toHaveAttribute('data-sync-state', 'offline');
    await expect(pill).toContainText('Offline');
    await expect(panel.getByTestId('sync-details-heading')).toHaveText('Offline · Saved on this device');
    await expect(panel.getByTestId('sync-last-synced')).toHaveText('Not yet synced');
  });

  test('covers syncing, synced, offline+pending, failed retry after prior success, reconnect recovery, and account isolation', async ({
    page,
    context,
  }) => {
    let syncMode: 'hold' | 'ok' | 'fail' = 'hold';
    let remoteVersion = 0;
    const hold = { release: () => {} };
    const holdPromise = () =>
      new Promise<void>((resolve) => {
        hold.release = resolve;
      });

    await setupCloudFixtures(page, {
      supabaseConfigured: true,
      onSyncRpc: async (rpcName) => {
        if (rpcName === 'get_user_progress') {
          if (syncMode === 'hold') {
            await holdPromise();
          }
          if (syncMode === 'fail') {
            return { status: 503, body: { message: 'Cloud backup temporarily unavailable' } };
          }
          return { status: 200, body: { version: remoteVersion, data: { v2EventLog: [] } } };
        }
        if (syncMode === 'fail') {
          return { status: 503, body: { message: 'Cloud backup temporarily unavailable' } };
        }
        remoteVersion += 1;
        return { status: 200, body: { ok: true, version: remoteVersion, data: { v2EventLog: [] } } };
      },
    });

    await page.goto('/');
    const pill = page.getByTestId('sync-status-pill');
    const panel = page.getByTestId('sync-details-dialog');

    // 1. Sign in as Alice while sync RPC is held -> verifies Syncing state (no premature Synced!)
    await pill.click();
    await panel.getByPlaceholder('Email').fill(ALICE);
    await panel.getByPlaceholder('Password').fill('fixture-pass');
    await panel.getByRole('button', { name: 'Sign in' }).click();

    await expect(pill).toHaveAttribute('data-sync-state', 'syncing');
    await expect(pill).toContainText('Syncing…');
    await expect(panel.getByTestId('sync-details-heading')).toHaveText('Syncing your progress…');
    await expect(panel.getByTestId('sync-last-synced')).toHaveText('Not yet synced');
    await expect(panel.getByRole('button', { name: 'Syncing…' })).toBeDisabled();

    // 2. Release first sync -> transitions to verified Synced with real timestamp
    syncMode = 'ok';
    hold.release();
    await expect(pill).toHaveAttribute('data-sync-state', 'synced');
    await expect(pill).toContainText('Synced');
    await expect(panel.getByTestId('sync-details-heading')).toHaveText('All progress synced');
    await expect(panel.getByTestId('sync-last-synced')).toHaveText('Just now');
    await expect(panel.getByRole('button', { name: 'Sync now' })).toBeEnabled();

    await panel.getByRole('button', { name: 'Close' }).click();

    // 3. Open quiz (loads deck JSON while online), then go offline and complete 1 review
    //    -> overlapping Offline + Pending after earlier success
    await page.getByTestId('start-adaptive-review-btn').click();
    await expect(page.getByTestId('fsrs-quiz-panel')).toBeVisible();
    await context.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await page.getByTestId('quiz-option-A').click();
    await page.getByTestId('fsrs-grade-3').click();
    await page.getByTestId('fsrs-quiz-panel').getByText('Exit').click();

    await expect(pill).toHaveAttribute('data-sync-state', 'offline');
    await expect(pill).toContainText('Offline · 3 queued');
    await pill.click();
    await expect(panel.getByTestId('sync-details-heading')).toHaveText('Offline · 3 updates waiting');
    await expect(panel.getByTestId('sync-waiting-count')).toHaveText('3');
    await expect(panel.getByTestId('sync-last-synced')).not.toHaveText('Not yet synced');
    await expect(panel.getByTestId('sync-status-summary')).toContainText('Earlier progress remains backed up');
    await expect(panel.getByRole('button', { name: 'Sync now' })).toBeDisabled();

    // 4. Reconnect while RPC fails -> overlapping Failed retry after earlier success
    syncMode = 'fail';
    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));

    await expect(pill).toHaveAttribute('data-sync-state', 'error');
    await expect(pill).toContainText('Sync failed · 3 waiting');
    await expect(panel.getByTestId('sync-details-heading')).toHaveText('Latest sync failed');
    await expect(panel.getByTestId('sync-error-message')).toContainText('Cloud backup temporarily unavailable');
    await expect(panel.getByTestId('sync-last-synced')).not.toHaveText('Not yet synced');
    await expect(panel.getByTestId('sync-status-summary')).toContainText('earlier backup');
    await expect(panel.getByRole('button', { name: 'Retry sync' })).toBeEnabled();

    // 5. Retry succeeds -> recovers to Synced
    syncMode = 'ok';
    await panel.getByRole('button', { name: 'Retry sync' }).click();
    await expect(pill).toHaveAttribute('data-sync-state', 'synced');
    await expect(pill).toContainText('Synced');
    await expect(panel.getByTestId('sync-details-heading')).toHaveText('All progress synced');
    await expect(panel.getByTestId('sync-waiting-count')).toHaveText('0');
    await expect(panel.getByTestId('sync-error-message')).toHaveCount(0);

    // 6. Sign out -> Guest must not see Alice's email, timestamp, or sync version
    await panel.getByRole('button', { name: 'Sign out' }).click();
    await expect(pill).toHaveAttribute('data-sync-state', 'local-only');
    await expect(pill).toContainText('Saved on device');
    await expect(panel).not.toContainText(ALICE);
    await expect(panel.getByTestId('sync-last-synced')).toHaveText('Not yet synced');

    // 7. Sign in as Bob while RPC fails -> Bob must NOT inherit Alice's prior sync status or timestamp
    syncMode = 'fail';
    await panel.getByPlaceholder('Email').fill(BOB);
    await panel.getByPlaceholder('Password').fill('fixture-pass');
    await panel.getByRole('button', { name: 'Sign in' }).click();

    await expect(pill).toHaveAttribute('data-sync-state', 'error');
    await expect(panel).toContainText(BOB);
    await expect(panel).not.toContainText(ALICE);
    await expect(panel.getByTestId('sync-details-heading')).toHaveText('Sync could not complete');
    await expect(panel.getByTestId('sync-last-synced')).toHaveText('Not yet synced');
  });

  test('keeps a real 0% retention distinct from unknown retention (—)', async ({ page }) => {
    await setupCloudFixtures(page, { supabaseConfigured: false });
    await page.goto('/');
    await expect(page.getByTestId('today-review-view')).toBeVisible();

    // Unrated answer only -> still unknown (—)
    await seedEventsInIndexedDb(page, [
      {
        id: 'ans_unrated_1',
        kind: 'answer_submitted',
        ts_ms: Date.now() - 10_000,
        device_id: 'fixture',
        card_id: 'q_unrated',
        correct: false,
      },
    ]);
    await page.reload();
    await expect(page.getByTestId('retention-ring-value')).toHaveText('—');
    await expect(page.getByTestId('fsrs-retention-value')).toHaveText('—');
    await expect(page.getByTestId('fsrs-retention-caption')).toHaveText('Review cards to estimate');

    // Real lapsed reviews (low FSRS stability + 25 years elapsed -> real 0% predicted recall)
    const dayMs = 86_400_000;
    const twentyFiveYearsAgo = Date.now() - 25 * 365 * dayMs;
    await seedEventsInIndexedDb(page, [
      {
        id: 'rev_real_zero_1',
        kind: 'review_rated',
        ts_ms: twentyFiveYearsAgo - 30 * dayMs,
        device_id: 'fixture',
        card_id: 'q_lapsed_zero',
        grade: 1,
      },
      {
        id: 'rev_real_zero_2',
        kind: 'review_rated',
        ts_ms: twentyFiveYearsAgo,
        device_id: 'fixture',
        card_id: 'q_lapsed_zero',
        grade: 1,
      },
    ]);
    await page.reload();
    await expect(page.getByTestId('retention-ring-value')).toHaveText('0%');
    await expect(page.getByTestId('fsrs-retention-value')).toHaveText('0%');
    await expect(page.getByTestId('fsrs-retention-caption')).toHaveText('Based on 1 reviewed card');
  });

  test('replaces visible jargon with plain language while preserving accessible advanced diagnostics in both themes on phone and desktop', async ({
    page,
    context,
  }) => {
    await setupCloudFixtures(page, { supabaseConfigured: true });
    await page.goto('/');
    await expect(page.getByTestId('today-review-view')).toBeVisible();

    for (const [vpLabel, viewport] of [
      ['desktop', { width: 1280, height: 900 }],
      ['phone', { width: 390, height: 844 }],
    ] as const) {
      await page.setViewportSize(viewport);
      for (const theme of ['light', 'dark'] as const) {
        const isDark = await page.evaluate(() => document.documentElement.classList.contains('dark'));
        if ((theme === 'dark') !== isDark) {
          await page.getByTestId('theme-toggle').click();
        }

        // Today view — plain language, zero overflow
        await expectNoVisibleJargon(page.getByTestId('today-review-view'), `Today (${vpLabel} ${theme})`);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
          `Today overflow (${vpLabel} ${theme})`,
        ).toBe(true);

        // Tutor drawer — plain language online and offline, diagnostics under accessible disclosure
        await page.getByTestId('open-tutor-btn').click();
        const tutorDialog = page.getByRole('dialog', { name: /Study Companion/ });
        await expect(tutorDialog).toBeVisible();
        await expectNoVisibleJargon(tutorDialog, `Tutor online (${vpLabel} ${theme})`);
        const tutorDiag = tutorDialog.getByTestId('tutor-technical-details');
        await expect(tutorDiag).not.toHaveAttribute('open', '');
        await tutorDiag.locator('summary').click();
        await expect(tutorDiag).toContainText('Hybrid Vector + BM25');
        await tutorDiag.locator('summary').click();

        if (vpLabel === 'desktop' && theme === 'light') {
          // Manual Online AI -> Instant Offline toggle while online
          await tutorDialog.getByTestId('tutor-mode-offline').click();
          await expect(tutorDialog.getByTestId('tutor-mode-offline')).toHaveAttribute('aria-pressed', 'true');
          await expect(tutorDialog).toContainText('Offline · Searching saved lessons');
          await expect(tutorDialog.getByTestId('tutor-input')).toHaveAttribute(
            'placeholder',
            'Search saved lessons offline…',
          );
          await expectNoVisibleJargon(tutorDialog, 'Tutor manual offline (desktop light)');
          await tutorDiag.locator('summary').click();
          await expect(tutorDiag).toContainText('Local Rust/WASM BM25');
          await tutorDiag.locator('summary').click();
          await tutorDialog.getByTestId('tutor-mode-online').click();
          await expect(tutorDialog.getByTestId('tutor-mode-online')).toHaveAttribute('aria-pressed', 'true');

          // Browser network offline lock
          await context.setOffline(true);
          await page.evaluate(() => window.dispatchEvent(new Event('offline')));
          await expect(tutorDialog).toContainText('Offline · Searching saved lessons');
          await expect(tutorDialog.getByTestId('tutor-mode-online')).toBeDisabled();
          await expect(tutorDialog.getByTestId('tutor-input')).toHaveAttribute(
            'placeholder',
            'Search saved lessons offline…',
          );
          await expectNoVisibleJargon(tutorDialog, 'Tutor offline (desktop light)');
          await tutorDiag.locator('summary').click();
          await expect(tutorDiag).toContainText('Local Rust/WASM BM25');
          await tutorDiag.locator('summary').click();
          await context.setOffline(false);
          await page.evaluate(() => window.dispatchEvent(new Event('online')));
        }
        await page.keyboard.press('Escape');

        // Live Cohort — plain language by default, editable Cohort Server URL under accessible Advanced disclosure
        if (viewport.width >= 768) {
          await page.getByTestId('nav-cohort').click();
        } else {
          await page.getByTestId('mobile-nav-cohort').click();
        }
        const cohort = page.getByTestId('live-cohort-view');
        await expect(cohort).toBeVisible();
        await expectNoVisibleJargon(cohort, `Cohort (${vpLabel} ${theme})`);
        const advanced = cohort.getByTestId('cohort-advanced-settings');
        await expect(advanced).not.toHaveAttribute('open', '');
        await expect(page.getByTestId('cohort-server-url')).toBeHidden();
        await advanced.locator('summary').click();
        await expect(page.getByTestId('cohort-server-url')).toBeVisible();
        await page.getByTestId('cohort-server-url').fill('http://127.0.0.1:18080');
        await expect(page.getByTestId('cohort-server-url')).toHaveValue('http://127.0.0.1:18080');
        await advanced.locator('summary').click();
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
          `Cohort overflow (${vpLabel} ${theme})`,
        ).toBe(true);

        // Return to Today
        if (viewport.width >= 768) {
          await page.getByTestId('nav-today').click();
        } else {
          await page.getByTestId('mobile-nav-today').click();
        }
      }
    }
  });

  test('Upcoming Reviews renders real question stems, 7-day forecast, and 1-tap weak-card drill without overflow at 320px', async ({
    page,
  }) => {
    await setupCloudFixtures(page, { supabaseConfigured: false });
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    await expect(page.getByTestId('today-review-view')).toBeVisible();

    // Primary hero CTA must clear the floating mobile dock at 320×568 (at least 8px gap)
    const ctaBox = await page.getByTestId('start-adaptive-review-btn').boundingBox();
    const dockBox = await page.getByTestId('mobile-nav-today').boundingBox();
    expect(ctaBox).not.toBeNull();
    expect(dockBox).not.toBeNull();
    expect((ctaBox?.y ?? 0) + (ctaBox?.height ?? 0) + 8).toBeLessThanOrEqual(dockBox?.y ?? 0);

    // Start Adaptive Session, answer first card, check recall rating sits above explanation, rate Again (1), and exit back to Today
    await page.getByTestId('start-adaptive-review-btn').click();
    const quizPanel = page.getByTestId('fsrs-quiz-panel');
    await expect(quizPanel).toBeVisible();
    const firstQuestionHeading = await quizPanel.locator('h3').first().innerText();
    await page.keyboard.press('a');
    const gradeBtnBox = await page.getByTestId('fsrs-grade-1').boundingBox();
    const whyHeadingBox = await page.getByText('Why this answer?').boundingBox();
    expect(gradeBtnBox).not.toBeNull();
    expect(whyHeadingBox).not.toBeNull();
    expect((gradeBtnBox?.y ?? 0) + (gradeBtnBox?.height ?? 0)).toBeLessThanOrEqual(
      (whyHeadingBox?.y ?? 0) + 2,
    );
    await page.keyboard.press('1');
    await page.getByRole('button', { name: 'Exit' }).click();

    const scheduleSection = page.getByTestId('fsrs-schedule-list');
    await expect(scheduleSection).toBeVisible();
    await expect(page.getByTestId('review-forecast-strip')).toBeVisible();
    await expect(scheduleSection).toContainText('Rated Again');
    await expect(scheduleSection).toContainText(firstQuestionHeading.slice(0, 28));

    // Visible text hides raw q_... hashes inside collapsed Scheduler diagnostics
    const visibleScheduleText = await scheduleSection.innerText();
    expect(visibleScheduleText).not.toMatch(/\bq_[0-9a-f]{10,}\b/i);
    expect(visibleScheduleText).not.toMatch(/In 0\.\d+d/);
    await expectNoVisibleJargon(scheduleSection, 'Upcoming Reviews (320px)');
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
    ).toBe(true);

    // 1-tap weak-card drill launches an EXACT 1-card queue (01 / 01) labeled Practice focus (never Cited by Tutor)
    await page.getByTestId('drill-weak-cards-btn').click();
    await expect(quizPanel).toBeVisible();
    await expect(quizPanel.locator('h3').first()).toContainText(
      firstQuestionHeading.slice(0, 28),
    );
    await expect(quizPanel).toContainText('01 / 01');
    await expect(quizPanel).toContainText('Practice focus');
    await expect(quizPanel).not.toContainText('Cited by Tutor');
  });

  test('Bible drawer reflects returned edition honestly and shows Back to question from active quiz', async ({
    page,
  }) => {
    await setupCloudFixtures(page, { supabaseConfigured: false });
    await page.route('**/api/api-bible**', (route) =>
      route.fulfill({ status: 503, json: { error: 'unavailable' } }),
    );
    await page.unroute('**/api/bible**');
    await page.route('**/api/bible**', (route) =>
      route.fulfill({
        status: 200,
        json: {
          reference: 'Romans 5:12',
          text: 'Therefore, just as sin came into the world through one man...',
          version: { id: 1588, abbreviation: 'AMP' },
          copyright: 'Amplified® Bible (AMP)',
        },
      }),
    );

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await page.getByTestId('start-adaptive-review-btn').click();
    const quizPanel = page.getByTestId('fsrs-quiz-panel');
    await expect(quizPanel).toBeVisible();

    // Advance until a card exposes a Scripture § chip (card 1 usually does)
    let scriptureBtn = quizPanel.locator('button').filter({ hasText: '§' }).first();
    for (let step = 0; step < 5; step++) {
      await page.getByTestId('quiz-option-A').click();
      await expect(page.getByTestId('fsrs-grade-3')).toBeVisible();
      if ((await scriptureBtn.count()) > 0) break;
      await page.getByTestId('fsrs-grade-3').click();
    }
    await expect(scriptureBtn).toBeVisible();
    await scriptureBtn.click();

    const drawer = page.getByTestId('bible-passage-drawer');
    await expect(drawer).toBeVisible();
    await expect(drawer.getByTestId('bible-passage-edition')).toContainText('§ AMP');
    await expect(drawer.getByTestId('bible-edition-fallback-notice')).toContainText(
      /showing verified AMP/i,
    );
    await expect(drawer.getByRole('button', { name: 'Back to question' })).toBeVisible();
    await drawer.getByRole('button', { name: 'Back to question' }).click();
    await expect(drawer).toBeHidden();
  });

  test('PR 2: guest Sign-Up flow, Cohort 320px join clearance, Library search persistence, and Tutor default deck scope', async ({
    page,
  }) => {
    await setupCloudFixtures(page, { supabaseConfigured: true });
    await page.route('**/auth/v1/signup**', (route) =>
      route.fulfill({
        status: 200,
        json: {
          user: { id: 'user-new', email: 'new.disciple@example.invalid' },
          session: null,
        },
      }),
    );

    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    await expect(page.getByTestId('today-review-view')).toBeVisible();

    // 1. Record 1 local study review as a guest, then open Sync & Account -> no "Waiting to sync" row, and self-service Create account works
    await page.getByTestId('start-adaptive-review-btn').click();
    await expect(page.getByTestId('fsrs-quiz-panel')).toBeVisible();

    // 1a. Opening Tutor directly from an active quiz defaults scope to the active deck
    await page.getByTestId('open-tutor-btn').click();
    await expect(page.getByTestId('tutor-scope-label')).not.toHaveText('All lessons & decks');
    await page.keyboard.press('Escape');

    await page.keyboard.press('a');
    await page.keyboard.press('3');
    await page.getByRole('button', { name: 'Exit' }).click();

    await page.getByTestId('sync-status-pill').click();
    const syncPanel = page.getByTestId('sync-details-dialog');
    await expect(syncPanel).toBeVisible();
    await expect(syncPanel.getByTestId('sync-waiting-count')).toHaveCount(0);
    await expect(syncPanel).toContainText('Saved on this device');

    // Switch to Create account mode, test email confirmation path
    await syncPanel.getByTestId('toggle-auth-mode-btn').click();
    await syncPanel.getByPlaceholder('Email').fill('new.disciple@example.invalid');
    await syncPanel.getByPlaceholder('Password (8+ characters)').fill('strongpass123');
    await syncPanel.getByRole('button', { name: 'Create account' }).click();
    await expect(syncPanel.getByTestId('sync-auth-notice')).toContainText('Check your inbox');
    await syncPanel.getByRole('button', { name: 'Close' }).click();

    // 2. Cohort at 320×568: Room Code input appears above Display Name and Join CTA clears the mobile dock
    await page.getByTestId('mobile-nav-cohort').click();
    await expect(page.getByTestId('live-cohort-view')).toBeVisible();
    const codeBox = await page.getByTestId('cohort-join-code').boundingBox();
    const nameBox = await page.getByTestId('cohort-display-name').boundingBox();
    const joinBtnBox = await page.getByTestId('cohort-join-submit').boundingBox();
    const dockBox = await page.getByTestId('mobile-nav-cohort').boundingBox();
    expect(codeBox).not.toBeNull();
    expect(nameBox).not.toBeNull();
    expect(joinBtnBox).not.toBeNull();
    expect(dockBox).not.toBeNull();
    expect(codeBox!.y).toBeLessThan(nameBox!.y);
    expect(joinBtnBox!.y + joinBtnBox!.height + 8).toBeLessThanOrEqual(dockBox!.y);

    // 3. DeckLibrary preserves typed search query when switching between edition filters
    await page.getByTestId('mobile-nav-decks').click();
    const searchBox = page.getByRole('searchbox', { name: 'Search decks' });
    await searchBox.fill('Soteriology');
    await page.getByRole('button', { name: 'CCI Discipleship', exact: true }).click();
    await expect(searchBox).toHaveValue('Soteriology');
  });

  test('PR 3: Advanced Study Modes stays off by default, persists toggle, and runs Flashcards, Timed Exam, and Weak Spots at 320px', async ({
    page,
  }) => {
    await setupCloudFixtures(page, { supabaseConfigured: false });
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/');
    await expect(page.getByTestId('today-review-view')).toBeVisible();

    // 1. Default Simple v2 hides Advanced Study Modes rows on deck cards
    await page.getByTestId('mobile-nav-decks').click();
    await expect(page.getByTestId('deck-advanced-modes-row')).toHaveCount(0);

    // 2. Enable via Account & Backup switch, verify persistence across reload
    await page.getByTestId('sync-status-pill').click();
    const advSwitch = page.getByTestId('advanced-modes-switch');
    await expect(advSwitch).toHaveAttribute('aria-checked', 'false');
    await advSwitch.click();
    await expect(advSwitch).toHaveAttribute('aria-checked', 'true');
    await page.getByTestId('sync-details-dialog').getByRole('button', { name: 'Close' }).click();
    await expect(page.getByTestId('deck-advanced-modes-row').first()).toBeVisible();

    await page.reload();
    await page.getByTestId('mobile-nav-decks').click();
    await expect(page.getByTestId('deck-advanced-modes-row').first()).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
    ).toBe(true);

    // 3. Flashcards: flip card, mark "Still learning" (creates a weak spot in CRDT log), and exit
    const firstDeckRow = page.getByTestId('deck-advanced-modes-row').first();
    await firstDeckRow.getByRole('button', { name: 'Flashcards' }).click();
    await expect(page.getByTestId('flashcard-study-panel')).toBeVisible();
    await expect(page.getByTestId('flashcard-answer-face')).toHaveCount(0);
    await page.getByTestId('flashcard-flip-btn').click();
    await expect(page.getByTestId('flashcard-answer-face')).toBeVisible();
    await page.getByTestId('flashcard-still-learning').click();
    await expect(page.getByTestId('flashcard-counter')).toContainText('02 /');
    await page.getByTestId('flashcard-study-panel').getByRole('button', { name: 'Exit' }).click();

    // 4. Timed Exam: never reveals answers before submission; submitting reveals results cleanly
    await firstDeckRow.getByRole('button', { name: 'Timed Exam' }).click();
    await expect(page.getByTestId('timed-exam-panel')).toBeVisible();
    await page.getByTestId('timed-exam-start-btn').click();
    await expect(page.getByTestId('timed-exam-active')).toBeVisible();
    await page.getByTestId('exam-option-A').click();
    await expect(page.getByTestId('timed-exam-active')).not.toContainText('Why this answer?');
    await expect(page.getByTestId('timed-exam-results')).toHaveCount(0);
    await page.getByTestId('timed-exam-submit').click();
    const incompleteConfirm = page.getByTestId('timed-exam-incomplete-confirm');
    await expect(incompleteConfirm).toBeVisible();
    await expect(incompleteConfirm).toContainText('Submit with 9 unanswered?');
    await expect(page.getByTestId('timed-exam-results')).toHaveCount(0);
    await page.getByTestId('timed-exam-keep-working').click();
    await expect(incompleteConfirm).toBeHidden();
    await expect(page.getByTestId('timed-exam-active')).toBeVisible();
    await page.getByTestId('timed-exam-submit').click();
    await expect(incompleteConfirm).toBeVisible();
    await page.getByTestId('timed-exam-confirm-submit').click();
    await expect(page.getByTestId('timed-exam-results')).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
    ).toBe(true);
    await page.getByTestId('timed-exam-results').getByRole('button', { name: 'Back' }).click();

    // 5. Weak Spots launches an exact Practice focus quiz on the weak card(s)
    await firstDeckRow.getByRole('button', { name: 'Weak Spots' }).click();
    const quizPanel = page.getByTestId('fsrs-quiz-panel');
    await expect(quizPanel).toBeVisible();
    await expect(quizPanel).toContainText('Practice focus');
  });

  test('Lesson Studio 320px first-fold, Continue Watching resume, and video-scoped lesson quiz', async ({
    page,
  }) => {
    await setupCloudFixtures(page, { supabaseConfigured: false });
    await page.route('**/api/videos**', (r) => r.fulfill({ status: 403 }));
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/?deck=deck_3c5dcd65aed307d2&lesson=section-01-justification');

    await expect(page.getByTestId('mobile-lesson-select')).toBeVisible();
    await expect(page.getByTestId('lesson-video-fallback-bar')).toBeVisible();
    await expect(page.getByTestId('lesson-signin-to-watch-btn')).toBeVisible();
    await expect(page.getByText('Retry Video Stream')).toHaveCount(0);
    await expect(page.getByTestId('transcript-cue-list')).toBeVisible();

    // Verify 44px touch targets on lesson and sign-in actions at 320px
    const lessonQuizBtnInit = page.getByTestId('studio-lesson-quiz-btn');
    await expect(lessonQuizBtnInit).toBeVisible();
    await expect(lessonQuizBtnInit).toContainText('Quiz lesson (');
    for (const loc of [
      page.getByRole('button', { name: /Back to library/ }),
      page.getByRole('button', { name: /Start quiz/ }),
      lessonQuizBtnInit,
      page.getByTestId('mobile-lesson-select'),
      page.getByTestId('lesson-signin-to-watch-btn'),
    ]) {
      const box = await loc.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.height).toBeGreaterThanOrEqual(44);
    }

    // At least two complete transcript lines clear the bottom dock at 320x568
    const firstCueTextBox = await page
      .getByTestId('transcript-cue-list')
      .locator('> div')
      .first()
      .locator('p')
      .last()
      .boundingBox();
    const dockNavBox = await page.getByTestId('mobile-nav-decks').locator('..').boundingBox();
    expect(firstCueTextBox).not.toBeNull();
    expect(dockNavBox).not.toBeNull();
    expect(firstCueTextBox!.y + 40).toBeLessThanOrEqual(dockNavBox!.y);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
    ).toBe(true);

    // Seek to a later cue -> saves Continue Watching checkpoint -> appears on Today -> resumes cleanly
    await page.getByTestId('transcript-cue-list').getByRole('button').nth(4).click();
    await page.getByTestId('mobile-nav-today').click();
    const continueCard = page.getByTestId('continue-watching-card');
    await expect(continueCard).toBeVisible();
    await continueCard.getByTestId('continue-watching-resume-btn').click();
    await expect(page.getByTestId('lesson-resume-chip')).toBeVisible();

    // Video-scoped lesson quiz button launches ONLY questions for the active lesson
    const lessonQuizBtn = page.getByTestId('studio-lesson-quiz-btn');
    await expect(lessonQuizBtn).toBeVisible();
    const btnText = await lessonQuizBtn.innerText();
    const countMatch = /\((\d+)\)/.exec(btnText);
    expect(countMatch).not.toBeNull();
    const scopedCount = Number(countMatch![1]);
    expect(scopedCount).toBeGreaterThan(0);
    expect(scopedCount).toBeLessThan(91);

    await lessonQuizBtn.click();
    const quizPanel = page.getByTestId('fsrs-quiz-panel');
    await expect(quizPanel).toBeVisible();
    await expect(quizPanel).toContainText('This lesson');
    await expect(quizPanel).toContainText(`/ ${String(scopedCount).padStart(2, '0')}`);
  });

  test('Android safe-area top inset pads sticky header and Upcoming Reviews resolves stems without tutor-search-docs.json', async ({
    page,
  }) => {
    await setupCloudFixtures(page, { supabaseConfigured: false });
    await page.route('**/content/tutor-search-docs.json', (route) =>
      route.fulfill({ status: 503, body: '' }),
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await expect(page.getByTestId('today-review-view')).toBeVisible();

    // Verify Capacitor-injected --safe-area-inset-top pads <header> without crushing the 72px action row
    const beforeHeader = await page.locator('header').first().boundingBox();
    expect(beforeHeader).not.toBeNull();
    await page.evaluate(() => {
      document.documentElement.style.setProperty('--safe-area-inset-top', '44px');
    });
    await expect
      .poll(async () => {
        const box = await page.locator('header').first().boundingBox();
        return box ? Math.round(box.height - beforeHeader!.height) : -1;
      })
      .toBe(44);
    const brandBox = await page
      .getByRole('button', { name: /DiscipleOS — Go to Today's Study/ })
      .boundingBox();
    expect(brandBox).not.toBeNull();
    expect(brandBox!.y).toBeGreaterThanOrEqual(44);

    // Seed a real reviewed card from Section 1 while tutor-search-docs.json is unavailable (503)
    await seedEventsInIndexedDb(page, [
      {
        id: 'rev_fallback_stem_1',
        kind: 'review_rated',
        ts_ms: Date.now() - 60_000,
        device_id: 'android-fixture',
        card_id: 'q_df7f772ea5c59e79',
        lesson_id: 'deck_3c5dcd65aed307d2',
        grade: 3,
      },
    ]);
    await page.reload();
    const schedule = page.getByTestId('fsrs-schedule-list');
    await expect(schedule).toBeVisible();
    await expect(schedule).toContainText('Luke 24:47');
    await expect(schedule.innerText()).resolves.not.toMatch(/\bq_[0-9a-f]{10,}\b/i);
  });

  test('never shows Sync failed · Failed to fetch or hides Sign-in when /api/auth/config fails after a prior visit', async ({
    page,
  }) => {
    let failAuthConfig = false;
    let authConfigResponses = 0;
    await page.route('**/api/auth/config', (route) => {
      if (failAuthConfig) {
        return route.abort('failed');
      }
      authConfigResponses += 1;
      return route.fulfill({
        json: {
          configured: true,
          url: new URL(route.request().url()).origin,
          publishableKey: 'local-test-key',
        },
      });
    });
    await page.route('**/api/auth/session', (route) => route.fulfill({ json: { ok: true } }));
    await page.route('**/api/sync', (route) => route.abort('failed'));
    await page.route('**/api/bible**', (route) => route.fulfill({ status: 503 }));

    // First visit caches /api/auth/config (wait for WASM + controller.init() to persist it) and records study progress
    await page.goto('/');
    await expect(page.getByTestId('today-review-view')).toBeVisible();
    await expect
      .poll(async () => {
        return await page.evaluate(() => localStorage.getItem('discipleos-auth-config-v1'));
      })
      .toBeTruthy();
    expect(authConfigResponses).toBeGreaterThanOrEqual(1);
    await seedEventsInIndexedDb(page, [
      {
        id: 'rev_cached_cfg_1',
        kind: 'review_rated',
        ts_ms: Date.now() - 30_000,
        device_id: 'fixture-device',
        card_id: 'q_df7f772ea5c59e79',
        lesson_id: 'deck_3c5dcd65aed307d2',
        grade: 3,
      },
    ]);

    // Simulate transient edge/ISP failure on reload where /api/auth/config and /api/sync throw Failed to fetch
    failAuthConfig = true;
    await page.reload();
    await expect(page.getByTestId('today-review-view')).toBeVisible();

    const pill = page.getByTestId('sync-status-pill');
    await expect(pill).toHaveAttribute('data-sync-state', 'local-only');
    await expect(pill).toContainText('Saved on device');
    await expect(pill).not.toContainText('Sync failed');

    await pill.click();
    const panel = page.getByTestId('sync-details-dialog');
    await expect(panel.getByTestId('sync-details-heading')).toHaveText('Saved on this device');
    await expect(panel.getByTestId('sync-error-message')).toHaveCount(0);
    await expect(panel.getByPlaceholder('Email')).toBeVisible();
  });
});
