import { test, expect } from '@playwright/test';

const COHORT_URL = 'http://127.0.0.1:18080';

/**
 * Full unified DiscipleOS v2 Playwright E2E verification:
 * 1. Offline quiz completion (IndexedDB queue + Sync Status Pill offline badge)
 * 2. Reconnect sync (delta push to /api/sync + WASM CRDT merge of remote event -> Synced pill)
 * 3. FSRS reschedule (WASM FSRS interval + due count update + reload persistence)
 * 4. Live cohort join (real Rust axum cohort-server WebSockets: create -> join -> start -> answer -> reveal)
 * 5. Tutor citation click (SSE grounded citation -> Deck/Lesson Browser jump + video/transcript sync + Bible Drawer)
 * 6. Performance & Accessibility audit (landmarks, keyboard nav, Escape close, reduced-motion, CLS < 0.05)
 */
test.describe('Unified DiscipleOS v2 E2E', () => {
  test('offline quiz completion -> reconnect sync -> FSRS reschedule -> live cohort join -> tutor citation click', async ({
    page,
    context,
    request,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    // Track delta sync calls from the app's OfflineSyncController
    const syncPayloads: Array<{
      deviceId: string;
      baseVersion: number;
      deltaEvents: Array<{ id: string; kind: string; card_id?: string }>;
    }> = [];

    await context.route('**/api/auth/config', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ configured: false }),
      });
    });

    await context.route('**/api/sync', async (route) => {
      const body = route.request().postDataJSON();
      syncPayloads.push(body);
      // Return a remote CRDT event from another device to prove WASM merge() runs on reconnect
      const remoteEvent = {
        id: 'remote_peer_ev_1',
        kind: 'review_rated',
        ts_ms: Date.now() - 60_000,
        device_id: 'ios-peer-device',
        card_id: 'q_peer_synced_card',
        lesson_id: 'deck_3c5dcd65aed307d2',
        grade: 4,
      };
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          version: (body.baseVersion ?? 0) + 1,
          remoteEvents: [remoteEvent, ...(body.deltaEvents ?? [])],
        }),
      });
    });

    await context.route('**/api/bible**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          text: 'Who shall lay anything to the charge of God’s elect? It is God that justifieth; who is he that condemneth?',
          version: { abbreviation: 'ASV', copyright: 'American Standard Version (Public Domain)' },
        }),
      });
    });

    await context.route('**/api/tutor', async (route) => {
      const metadata = {
        mode: 'online-hybrid',
        grounded: true,
        confidence: 0.94,
        citations: [
          {
            type: 'lesson',
            label: '[Lesson 1 · 05:03]',
            chunkId: 'c_test_justification',
            deckId: 'deck_3c5dcd65aed307d2',
            legacyDeckId: 'd-discipleship-experience-section-1-soteriology',
            lessonId: 'section-01-justification',
            lessonNumber: 5,
            lessonTitle: 'JUSTIFICATION',
            timestampStart: 303,
            timestampLabel: '05:03',
            chunkKind: 'transcript',
            questionId: 'q_66bcf38b176d97c3',
            scriptureRefs: ['Romans 8:33–34'],
          },
          {
            type: 'scripture',
            label: '[Romans 8:33–34]',
            reference: 'Romans 8:33–34',
            cachedText: null,
            translation: null,
            copyright: null,
            groundedInChunkId: 'c_test_justification',
          },
        ],
        suggestedLessons: [
          {
            deckId: 'deck_3c5dcd65aed307d2',
            lessonId: 'section-01-justification',
            lessonNumber: 5,
            lessonTitle: 'JUSTIFICATION',
            timestampStart: 303,
            citation: '[Lesson 1 · 05:03]',
          },
        ],
        quizDecks: [
          {
            deckId: 'deck_3c5dcd65aed307d2',
            legacyDeckId: 'd-discipleship-experience-section-1-soteriology',
            deckTitle: 'Discipleship Experience (Section 1) Soteriology',
            lessonTitle: 'JUSTIFICATION',
            lessonNumber: 5,
            timestampStart: 303,
            focusQuestionIds: ['q_66bcf38b176d97c3'],
          },
        ],
      };

      const answer =
        'Justification is a legal declaration of acquittal grounded in Christ’s substitutionary work [Lesson 1 · 05:03] [Romans 8:33–34].';

      const sseBody =
        `event: metadata\ndata: ${JSON.stringify(metadata)}\n\n` +
        `event: token\ndata: ${JSON.stringify({ delta: answer })}\n\n` +
        `event: done\ndata: ${JSON.stringify({
          ...metadata,
          answer,
          invalidCitationsStripped: [],
          ungroundedQuotesBlocked: 0,
        })}\n\n`;

      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream; charset=utf-8',
        body: sseBody,
      });
    });

    // Inject CLS observer before page load to verify zero layout shift
    await page.addInitScript(() => {
      (window as unknown as { __clsScore: number }).__clsScore = 0;
      try {
        const obs = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            const ls = entry as PerformanceEntry & {
              hadRecentInput?: boolean;
              value?: number;
            };
            if (!ls.hadRecentInput && typeof ls.value === 'number') {
              (window as unknown as { __clsScore: number }).__clsScore += ls.value;
            }
          }
        });
        obs.observe({ type: 'layout-shift', buffered: true });
      } catch {
        // unsupported
      }
    });

    // -----------------------------------------------------------------------
    // 1. Load unified app & start Adaptive Review, then go OFFLINE
    // -----------------------------------------------------------------------
    await page.goto(`/?cohortUrl=${encodeURIComponent(COHORT_URL)}`);
    await expect(page.getByTestId('today-review-view')).toBeVisible();
    await expect(page.getByTestId('start-adaptive-review-btn')).toBeVisible();

    // Start Adaptive Review (loads first deck artifact into memory before going offline)
    await page.getByTestId('start-adaptive-review-btn').click();
    await expect(page.getByTestId('fsrs-quiz-panel')).toBeVisible();

    // Go offline!
    await context.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));

    const syncPill = page.getByTestId('sync-status-pill');
    await expect(syncPill).toContainText('Offline');

    // Answer first question via keyboard ('d') and rate with FSRS Good ('3') while OFFLINE
    await page.keyboard.press('d');
    await expect(page.getByTestId('fsrs-grade-3')).toBeVisible();
    await page.getByTestId('fsrs-grade-3').click();

    // Verify FSRS reschedule banner appears immediately from Rust/WASM FSRS!
    const rescheduleBanner = page.getByTestId('fsrs-reschedule-banner');
    await expect(rescheduleBanner).toBeVisible();
    await expect(rescheduleBanner).toContainText('Next review scheduled (Good)');
    await expect(rescheduleBanner).toContainText('days');

    // Sync pill shows queued offline deltas (answer_submitted + review_rated + streak_heartbeat = 3)
    await expect(syncPill).toHaveAttribute('data-sync-state', 'offline');
    await expect(syncPill).toContainText('3 queued');
    expect(syncPayloads.length).toBe(0);

    // -----------------------------------------------------------------------
    // 2. Reconnect -> verify automatic delta sync + WASM merge() -> Synced pill
    // -----------------------------------------------------------------------
    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));

    await expect(syncPill).toHaveAttribute('data-sync-state', 'synced', { timeout: 10_000 });
    await expect(syncPill).toHaveAttribute('data-pending-count', '0');
    await expect(syncPill).toContainText('Synced');

    expect(syncPayloads.length).toBeGreaterThanOrEqual(1);
    const pushedKinds = syncPayloads[0].deltaEvents.map((e) => e.kind);
    expect(pushedKinds).toContain('answer_submitted');
    expect(pushedKinds).toContain('review_rated');
    expect(pushedKinds).toContain('streak_heartbeat');

    // -----------------------------------------------------------------------
    // 3. Verify FSRS reschedule reflected in Today's Adaptive Queue & persists across reload
    // -----------------------------------------------------------------------
    await page.getByRole('button', { name: 'Exit' }).click();
    await expect(page.getByTestId('today-review-view')).toBeVisible();
    // Both our locally reviewed card AND the remote peer card (ts = now - 60s) merged via WASM!
    await expect(page.getByTestId('fsrs-reviewed-today')).toHaveText('2');
    await expect(page.getByTestId('fsrs-scheduled-ahead')).toHaveText('2');
    await expect(page.getByTestId('current-streak-value')).toContainText('1 day');
    await expect(page.getByTestId('fsrs-schedule-list')).toContainText('q_peer_synced_card');

    // Reload page and confirm IndexedDB persistence keeps FSRS schedule & streak intact
    await page.reload();
    await expect(page.getByTestId('today-review-view')).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(page.getByTestId('fsrs-scheduled-ahead')).toHaveText('2');
    await expect(page.getByTestId('current-streak-value')).toContainText('1 day');

    // -----------------------------------------------------------------------
    // 4. Live Cohort Join against REAL Rust `cohort-server` WebSockets
    // -----------------------------------------------------------------------
    // Create a room via the real cohort-server REST API, then join & play in the UI
    const createRes = await request.post(`${COHORT_URL}/api/rooms`, {
      data: {
        name: 'Playwright E2E Discipleship Room',
        question_ms: 2500,
        reveal_ms: 5000,
        questions: [
          {
            id: 'q_cohort_1',
            text: 'What does justification declare about the believer in Christ?',
            options: [
              'A temporary probation',
              'A legal declaration of righteousness on the basis of Christ',
              'A reward earned by rituals',
              'A future hope only after death',
            ],
            answer_index: 1,
            reference: 'Romans 8:33–34',
          },
        ],
      },
    });
    expect(createRes.ok()).toBeTruthy();
    const createdRoom = (await createRes.json()) as { code: string; host_token: string };

    // Navigate to Live Cohort tab
    await page.getByTestId('nav-cohort').click();
    await expect(page.getByTestId('live-cohort-view')).toBeVisible();

    // Join the real room as a player (configure server URL under Advanced settings)
    await page.getByTestId('cohort-display-name').fill('Tope (E2E)');
    await page.getByTestId('cohort-advanced-settings').locator('summary').click();
    await page.getByTestId('cohort-server-url').fill(COHORT_URL);
    await page.getByTestId('cohort-join-code').fill(createdRoom.code);
    await page.getByTestId('cohort-join-submit').click();

    await expect(page.getByTestId('cohort-active-room')).toBeVisible();
    await expect(page.getByTestId('cohort-active-code')).toHaveText(createdRoom.code);
    await expect(page.getByTestId('cohort-connection-status')).toContainText('connected');
    await expect(page.getByTestId('cohort-phase-lobby')).toBeVisible();

    // Connect a host WebSocket via browser context to start the session and verify live question + reveal!
    await page.evaluate(
      async ({ url, code, hostToken }) => {
        await new Promise<void>((resolve, reject) => {
          const ws = new WebSocket(`${url.replace(/^http/, 'ws')}/ws/rooms/${code}`);
          ws.onopen = () => {
            ws.send(JSON.stringify({ display_name: 'Pastor Host', host_token: hostToken }));
          };
          ws.onmessage = (ev) => {
            const msg = JSON.parse(String(ev.data));
            if (msg.type === 'joined') {
              ws.send(JSON.stringify({ type: 'host_start' }));
              (window as unknown as { __hostWs?: WebSocket }).__hostWs = ws;
              resolve();
            }
          };
          ws.onerror = () => reject(new Error('Host WS failed'));
        });
      },
      { url: COHORT_URL, code: createdRoom.code, hostToken: createdRoom.host_token },
    );

    // Live question arrives over WebSocket
    await expect(page.getByTestId('cohort-phase-question')).toBeVisible();
    await expect(page.getByTestId('cohort-phase-question')).toContainText(
      'What does justification declare about the believer in Christ?',
    );
    // Submit the correct answer (index 1) and wait for server-timed Reveal phase
    await page.getByTestId('cohort-option-1').click();
    await expect(page.getByTestId('cohort-phase-reveal')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('cohort-phase-reveal')).toContainText('✓ Correct');

    // Clean up host socket
    await page.evaluate(() => {
      const ws = (window as unknown as { __hostWs?: WebSocket }).__hostWs;
      ws?.close();
    });

    // -----------------------------------------------------------------------
    // 5. AI Tutor Side Drawer -> Citation Click -> Lesson Sync + Bible Drawer
    // -----------------------------------------------------------------------
    await page.getByTestId('open-tutor-btn').click();
    await expect(page.getByTestId('tutor-input')).toBeVisible();
    await page.getByTestId('tutor-input').fill('Explain justification from the lesson');
    await page.getByTestId('tutor-submit').click();

    // Clickable [Lesson 1 · 05:03] and [Romans 8:33–34] citations appear
    const lessonCitation = page.getByTestId('tutor-lesson-citation').first();
    await expect(lessonCitation).toBeVisible();
    await expect(lessonCitation).toContainText('[Lesson 1 · 05:03]');

    // Click Scripture citation first to open Bible Passage Drawer
    const scriptureCitation = page.getByTestId('tutor-scripture-citation').first();
    await expect(scriptureCitation).toBeVisible();
    await scriptureCitation.click();
    await expect(page.getByTestId('bible-passage-drawer')).toBeVisible();
    await expect(page.getByTestId('bible-passage-drawer')).toContainText('Romans 8:33–34');
    await expect(page.getByTestId('bible-passage-drawer')).toContainText(
      'God that justifieth',
    );
    // Escape closes the Bible Passage Drawer cleanly (keyboard accessibility)
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('bible-passage-drawer')).toBeHidden();

    // Now click the [Lesson 1 · 05:03] citation -> jumps into Deck/Lesson Browser & syncs video/transcript!
    await lessonCitation.click();
    await expect(page.getByTestId('deck-lesson-browser')).toBeVisible();
    await expect(page.getByTestId('lesson-jump-banner')).toBeVisible();
    await expect(page.getByTestId('lesson-jump-banner')).toContainText('05:03');
    await expect(page.getByTestId('lesson-video-time')).toContainText('05:03');
    await expect(page.getByTestId('transcript-cue-list')).toBeVisible();
    await expect(page.getByTestId('active-transcript-cue')).toBeVisible();

    // -----------------------------------------------------------------------
    // 6. Performance & A11y Checks
    // -----------------------------------------------------------------------
    expect(pageErrors).toEqual([]);

    // Verify CLS stayed near zero (< 0.05)
    const clsScore = await page.evaluate(
      () => (window as unknown as { __clsScore: number }).__clsScore,
    );
    expect(clsScore).toBeLessThan(0.05);

    // Verify essential landmarks exist
    await expect(page.locator('header')).toBeVisible();
    await expect(page.locator('nav[aria-label="Primary"]')).toBeVisible();
    await expect(page.locator('main#main-content')).toBeVisible();
    await expect(page.locator('a[href="#main-content"]')).toHaveCount(1);
  });

  test('respects prefers-reduced-motion and supports full keyboard tab navigation', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await expect(page.getByTestId('today-review-view')).toBeVisible();

    // Verify reduced-motion CSS collapses animation/transition duration
    const transitionDuration = await page.evaluate(() => {
      const btn = document.querySelector('[data-testid="open-tutor-btn"]') as HTMLElement | null;
      return btn ? getComputedStyle(btn).transitionDuration : '';
    });
    expect(Number.parseFloat(transitionDuration)).toBeLessThanOrEqual(0.001);

    // Keyboard tablist arrow navigation: Today -> Decks -> Cohort
    const todayTab = page.getByTestId('nav-today');
    await todayTab.focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('nav-decks')).toBeFocused();
    await expect(page.getByTestId('deck-lesson-browser')).toBeVisible();

    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('nav-cohort')).toBeFocused();
    await expect(page.getByTestId('live-cohort-view')).toBeVisible();

    // Ctrl+/ opens AI Tutor drawer and Escape closes it
    await page.keyboard.press('Control+/');
    await expect(page.getByTestId('tutor-input')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('tutor-input')).toBeHidden();
  });

  test('two-client live cohort updates Host lobby roster as soon as a participant joins', async ({
    browser,
  }) => {
    const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    const joinCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    try {
      const hostPage = await hostCtx.newPage();
      const joinPage = await joinCtx.newPage();
      for (const p of [hostPage, joinPage]) {
        await p.route('**/api/auth/config', (r) => r.fulfill({ json: { configured: false } }));
      }
      const targetUrl = `/?cohortUrl=${encodeURIComponent(COHORT_URL)}`;
      await hostPage.goto(targetUrl);
      await joinPage.goto(targetUrl);

      await hostPage.getByTestId('nav-cohort').click();
      await hostPage.getByTestId('cohort-mode-host').click();
      await hostPage.getByTestId('cohort-display-name').fill('Host Leader');
      await hostPage.getByTestId('cohort-advanced-settings').locator('summary').click();
      await hostPage.getByTestId('cohort-server-url').fill(COHORT_URL);
      await hostPage.getByTestId('cohort-host-submit').click();
      await expect(hostPage.getByTestId('cohort-active-room')).toBeVisible();
      await expect(hostPage.getByTestId('cohort-connection-status')).toContainText('connected');
      await expect(hostPage.getByTestId('cohort-active-room')).toContainText('Participants (1)');
      const roomCode = (await hostPage.getByTestId('cohort-active-code').innerText()).trim();

      await joinPage.getByTestId('mobile-nav-cohort').click();
      await joinPage.getByTestId('cohort-display-name').fill('Live Learner');
      await joinPage.getByTestId('cohort-advanced-settings').locator('summary').click();
      await joinPage.getByTestId('cohort-server-url').fill(COHORT_URL);
      await joinPage.getByTestId('cohort-join-code').fill(roomCode);
      await joinPage.getByTestId('cohort-join-submit').click();
      await expect(joinPage.getByTestId('cohort-active-room')).toBeVisible();
      await expect(joinPage.getByTestId('cohort-connection-status')).toContainText('connected');

      // Both clients must show Participants (2) and each other's names live in the Lobby before Start!
      await expect(hostPage.getByTestId('cohort-active-room')).toContainText('Participants (2)');
      await expect(hostPage.getByTestId('cohort-active-room')).toContainText('Live Learner');
      await expect(joinPage.getByTestId('cohort-active-room')).toContainText('Participants (2)');
      await expect(joinPage.getByTestId('cohort-active-room')).toContainText('Host Leader');
    } finally {
      await hostCtx.close();
      await joinCtx.close();
    }
  });
});
