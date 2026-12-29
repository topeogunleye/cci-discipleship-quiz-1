import { expect, test, type Page } from '@playwright/test';
import type { DeckArtifactPayload, PipelineManifest } from '../src/content';

const editions = [
  { id: null, name: 'CCI Discipleship', count: 12, title: 'Soteriology', video: '', lesson: 'section-01-justification' },
  { id: 'plug-podcast', name: 'Plug Podcast', count: 12, title: 'The Way, the Truth, and the Life', video: 'Bf7N0uCFomo' },
  { id: 'discipleship-nationals', name: 'Nationals', count: 3, title: 'Nationals - Round 1', video: 'fiuybzRgXvE' },
  { id: 'triumph30', name: 'Triumph30', count: 92, title: 'Hebrews 1', video: '_bQAR8NL89M' },
];

const widths = [...new Set([
  ...Array.from({length: 71}, (_, i) => 320 + i * 32),
  ...[360,640,768,1024,1280,1536].flatMap(w => [w-1,w,w+1]), 390,512,
])].sort((a,b) => a-b);

async function checkWidths(page: Page, label: string, sizes = widths) {
  const errors: string[] = [];
  for (const width of sizes) {
    await page.setViewportSize({ width, height: 844 });
    const problem = await page.evaluate(async () => {
      // Let Chromium paint the breakpoint change before measuring the new layout.
      await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
      const root = document.documentElement;
      if (root.scrollWidth > root.clientWidth + 1) return 'document ' + root.scrollWidth;
      for (const el of document.querySelectorAll('main button,main iframe,main video,main input,main select,main h2,main p,main [data-testid=lesson-video-time],main [data-testid=transcript-cue-list]')) {
        const r = el.getBoundingClientRect();
        if (r.width && (r.left < -1 || r.right > root.clientWidth + 1)) return el.outerHTML.slice(0, 90);
      }
      return null;
    });
    if (problem) errors.push(width + ': ' + problem);
  }
  expect(errors, label).toEqual([]);
}

async function enterLibrary(page: Page) {
  await page.setViewportSize({width:390,height:844});
  await page.goto('/');
  await page.getByTestId('mobile-nav-decks').click();
  await expect(page.getByRole('article')).toHaveCount(119);
  await expect(page.locator('main iframe,main video,main [data-testid=lesson-video-time]')).toHaveCount(0);
}

test.describe('Curriculum library and lesson studio', () => {
  test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });
  test.beforeEach(async ({page}) => {
    await page.route('**/api/auth/config', r => r.fulfill({json:{configured:false}}));
    await page.route('**/api/videos**', r => r.fulfill({status:403}));
    await page.route('https://www.youtube-nocookie.com/**', r => r.fulfill({contentType:'text/html',body:'Embedded lesson'}));
  });

  test('library, studio and quizzes fit without crossing curricula', async ({page, request}) => {
    test.setTimeout(240_000);
    const manifest: PipelineManifest = await (await request.get('/content/manifest.json')).json();
    await enterLibrary(page);
    await checkWidths(page,'Library');
    for (const edition of editions) {
      await page.setViewportSize({width:390,height:844});
      const filter = page.getByRole('button',{name:edition.name,exact:true});
      await filter.click();
      const cards = page.getByRole('article');
      await expect(cards).toHaveCount(edition.count);
      const expectedIds = manifest.decks.filter(d => d.curriculum === edition.id).map(d => d.id);
      expect(await cards.evaluateAll(els => els.map(el => el.getAttribute('data-deck-id')))).toEqual(expectedIds);
      const first = cards.first();
      const deckId = await first.getAttribute('data-deck-id');
      const { deck }: DeckArtifactPayload = await (await request.get('/content/decks/' + deckId + '.json')).json();
      expect(deck.curriculum).toBe(edition.id);
      await first.getByRole('button',{name:'Open lesson'}).click();
      await expect(page.locator('main h2')).toContainText(edition.title);
      expect(new URL(page.url()).searchParams.get('deck')).toBe(deckId);
      if (edition.video) {
        await expect(page.locator('iframe')).toHaveAttribute('src',new RegExp(edition.video));
        await expect(page.getByTestId('transcript-cue-list')).toHaveCount(0);
        await expect(page.getByText('No timed transcript is available',{exact:false})).toBeVisible();
      } else {
        await expect(page.getByTestId('lesson-signin-to-watch-btn')).toBeVisible();
        await expect(page.getByText('Retry Video Stream')).toHaveCount(0);
        await expect(page.getByTestId('transcript-cue-list')).toBeVisible();
      }
      await checkWidths(page,edition.name);
      await page.getByRole('button',{name:/Start quiz/}).click();
      const quiz = page.getByTestId('fsrs-quiz-panel');
      await expect(quiz.locator('h2')).toContainText(edition.title);
      await expect(quiz).toContainText(deck.questions[0].question);
      await expect(quiz.getByTestId('quiz-option-A')).toBeVisible();
      await checkWidths(page,edition.name+' quiz',[320,390,512,768,1024,1440]);
      await quiz.getByTestId('quiz-option-A').click();
      await expect(quiz.getByTestId('fsrs-grade-3')).toBeVisible();
      await checkWidths(page,edition.name+' feedback',[320,390,768]);
      await quiz.getByTestId('fsrs-grade-3').click();
      await expect(quiz.getByTestId('fsrs-reschedule-banner')).toBeVisible();
      const latest = await page.evaluate(() => new Promise<{lesson_id: string; card_id: string}[]>((resolve,reject)=>{
        const db = indexedDB.open('discipleos-study');
        db.onerror = () => reject(db.error);
        db.onsuccess = () => {
          const req=db.result.transaction('events').objectStore('events').getAll();
          req.onsuccess=()=>resolve(req.result.filter(e=>e.kind==='review_rated'));
          req.onerror=()=>reject(req.error);
          db.result.close();
        };
      }));
      expect(latest).toContainEqual(expect.objectContaining({ lesson_id: deckId, card_id: deck.questions[0].id }));
      expect(latest).toHaveLength(editions.indexOf(edition)+1);
      await quiz.getByText('Exit').click();
      await expect(page.locator('main h2')).toContainText(edition.title);
      await page.getByText('Back to library').click();
      await expect(filter).toHaveAttribute('aria-pressed','true');
      await expect(cards).toHaveCount(edition.count);
      await expect(page.locator('main video, main iframe, main [data-testid=transcript-cue-list]')).toHaveCount(0);
      await expect(page.getByTestId('fsrs-quiz-panel')).toHaveCount(0);
    }
  });

  test('Triumph30 chapter ranges, search, reset and browser history',async ({page})=>{
    await enterLibrary(page);
    await page.getByRole('button',{name:'Triumph30',exact:true}).click();
    const book=page.getByRole('combobox',{name:'Book'});
    const chapter=page.getByRole('combobox',{name:'Chapter'});
    const search=page.getByRole('searchbox',{name:'Search decks'});
    for (const query of ['Genesis 1', '1 Samuel 6', 'Psalms 24']) {
      await search.fill(query);
      await expect(page.getByRole('article')).toHaveCount(1);
    }
    await expect(page.getByRole('article')).toContainText('Psalm 24');
    await search.clear();
    await book.selectOption('1 Samuel');
    for(const number of ['5','6']){
      await chapter.selectOption(number);
      await expect(page.getByRole('article')).toHaveCount(1);
      await expect(page.getByRole('article')).toContainText('1 Samuel 5–6');
    }
    await search.fill('reverence');
    await page.reload();
    await expect(book).toHaveValue('1 Samuel');
    await expect(chapter).toHaveValue('6');
    await expect(search).toHaveValue('reverence');
    await page.getByText('Open lesson').click();
    await page.setViewportSize({width:1024,height:768});
    await page.goBack();
    await expect(book).toHaveValue('1 Samuel');
    await expect(chapter).toHaveValue('6');
    await expect(search).toHaveValue('reverence');
    await page.goForward();
    await expect(page.locator('main h2')).toContainText('1 Samuel 5–6');
    await page.getByText('Back to library').click();
    await search.fill('no-such-deck');
    await expect(page.getByText(/No decks match/)).toBeVisible();
    await page.getByText('Reset filters').click();
    await expect(page.getByRole('article')).toHaveCount(119);
    await page.getByRole('button',{name:'Triumph30',exact:true}).click();
    await book.selectOption('Genesis');
    const card=page.getByRole('article').filter({hasText:'Genesis 30 ·'});
    await card.evaluate(el=>el.scrollIntoView({block:'center'}));
    const y=await page.evaluate(()=>scrollY);
    expect(y).toBeGreaterThan(400);
    await card.getByText('Open lesson').click();
    await expect(page.locator('main h2')).toContainText('Genesis 30');
    await page.goBack();
    await expect(card).toBeInViewport();
    await expect.poll(()=>page.evaluate(()=>scrollY)).toBeCloseTo(y,0);
    await expect(card.getByRole('button').first()).toBeFocused();
    await page.getByTestId('nav-today').click();
    await page.getByTestId('nav-decks').click();
    await expect(book).toHaveValue('Genesis');
    await expect(card).toBeInViewport();
  });

  test('Tutor citations select only the cited lesson and clear on library return',async ({page})=>{
    test.setTimeout(90_000);
    await enterLibrary(page);
    for(const edition of editions){
      const filter=page.getByRole('button',{name:edition.name,exact:true});
      await filter.click();
      const deckId=await page.getByRole('article').first().getAttribute('data-deck-id');
      const label='[Lesson 1 · 05:03]';
      const citation={
        type:'lesson',deckId,lessonId:deckId,lessonNumber:1,
        lessonTitle:edition.lesson?'JUSTIFICATION — [05:03]':edition.title,label,timestampStart:303,
        timestampLabel:'05:03',chunkId:'fixture',chunkKind:'transcript'
      };
      const meta={mode:'online-hybrid',grounded:true,confidence:0.94,citations:[citation],suggestedLessons:[],quizDecks:[]};
      const answer='See this passage '+label;
      await page.route('**/api/tutor', r=>r.fulfill({
        contentType:'text/event-stream',
        body:[['metadata',meta],['token',{delta:answer}],['done',{...meta,answer}]]
          .map(([event,data])=>'event: '+event+'\ndata: '+JSON.stringify(data)+'\n\n').join('')
      }),{times:1});
      await page.getByTestId('open-tutor-btn').click();
      await page.getByTestId('tutor-input').fill('Show the lesson');
      await page.getByTestId('tutor-submit').click();
      await page.getByTestId('tutor-lesson-citation').first().click();
      await expect(page.getByTestId('lesson-jump-banner')).toContainText('05:03');
      await expect.poll(() => new URL(page.url()).searchParams.get('lesson')).toBe(edition.lesson ?? edition.video);
      await expect(page.getByRole('region',{name:/Lesson video/}).locator('h2')).toContainText(edition.title);
      if(edition.video){
        await expect(page.locator('iframe')).toHaveAttribute('src',new RegExp(edition.video+'\\?start=303'));
      } else {
        await expect(page.getByTestId('lesson-video-time')).toContainText('05:03');
        await expect(page.getByTestId('active-transcript-cue')).toBeVisible();
        await expect(page.getByTestId('mobile-lesson-select')).toHaveValue('section-01-justification');
      }
      await checkWidths(page,'citation '+edition.name,[320,390,512,768]);
      await page.getByText('Back to library').click();
      await expect(filter).toHaveAttribute('aria-pressed','true');
      await expect(page.getByTestId('lesson-jump-banner')).toHaveCount(0);
    }
  });

  test('keeps the selected lesson through tabs, quiz exit, library return and reload', async ({ page }) => {
    await enterLibrary(page);
    await page.getByRole('button', { name: 'CCI Discipleship', exact: true }).click();
    const search = page.getByRole('searchbox', { name: 'Search decks' });
    await search.fill('Soteriology');
    const open = page.getByText('Open lesson').first();
    await open.click();
    const mobilePicker = page.getByTestId('mobile-lesson-select');
    await mobilePicker.selectOption('section-01-justification');
    await page.getByTestId('mobile-nav-today').click();
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.getByTestId('nav-decks').click();
    const lesson = page.getByRole('button', { name: /JUSTIFICATION/ });
    await expect(lesson).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: /Start quiz/ }).click();
    await page.getByRole('button', { name: 'Exit' }).click();
    await expect(lesson).toHaveAttribute('aria-pressed', 'true');
    await page.getByText('Back to library').click();
    await expect(search).toHaveValue('Soteriology');
    await page.reload();
    await open.click();
    await expect(lesson).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('nav-today').click();
    await page.getByRole('button', { name: /View full library/ }).click();
    await expect(search).toHaveValue('Soteriology');
    await expect(page.getByRole('article')).toHaveCount(2);
  });

  test('a tutor quiz replaces the previous edition’s question queue', async ({ page, request }) => {
    await enterLibrary(page);
    await page.getByRole('button', { name: 'Quiz', exact: true }).first().click();
    const quiz = page.getByTestId('fsrs-quiz-panel');
    await expect(quiz).toContainText('Soteriology');
    const { deck }: DeckArtifactPayload = await (await request.get('/content/decks/deck_67ec45cea7207c02.json')).json();
    const question = deck.questions[1];
    const meta = {
      mode: 'online-hybrid', grounded: true, confidence: 1, citations: [], suggestedLessons: [],
      quizDecks: [{ deckId: deck.id, deckTitle: deck.title, lessonTitle: 'Hebrews 1', focusQuestionIds: [question.id] }],
    };
    await page.route('**/api/tutor', route => route.fulfill({
      contentType: 'text/event-stream',
      body: 'event: metadata\ndata: ' + JSON.stringify(meta) + '\n\nevent: done\ndata: ' +
        JSON.stringify({ ...meta, answer: 'Practice Hebrews.' }) + '\n\n',
    }));
    await page.getByTestId('open-tutor-btn').click();
    await page.getByTestId('tutor-input').fill('Practice Hebrews');
    await page.getByTestId('tutor-submit').click();
    await page.getByRole('button', { name: /Quiz me on this/ }).click();
    await expect(quiz).toContainText(deck.title);
    await expect(quiz).toContainText(question.question);
    await expect(quiz.getByTestId('quiz-option-A')).toContainText(question.options[0].text);
    await page.getByRole('button', { name: 'Exit' }).click();
    await expect(page.getByRole('article')).toHaveCount(119);
  });

  test('native video and transcript stack on phones and align side by side on desktop', async ({ page }) => {
    // Keep metadata pending to inspect the native player before the missing stream fallback.
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/videos**', async route => {
      await pending;
      await route.fulfill({ status: 404 });
    });
    await page.goto('/?deck=deck_3c5dcd65aed307d2&lesson=section-01-justification', { waitUntil: 'domcontentloaded' });
    const player = page.locator('main video');
    const transcript = page.getByTestId('transcript-cue-list');
    try {
      await expect(player).toBeVisible();
      await expect(transcript).toBeVisible();
      await checkWidths(page, 'native player', [320, 390, 768, 1023, 1024, 1440]);
      for (const width of [390, 1024, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        const video = (await player.boundingBox())!;
        const cues = (await transcript.boundingBox())!;
        if (width < 1024) {
          expect(cues.y).toBeGreaterThan(video.y + video.height);
        } else {
          expect(cues.x).toBeGreaterThan(video.x + video.width);
          expect(cues.y).toBeLessThan(video.y + video.height);
        }
      }
    } finally {
      release();
    }
    await expect(page.getByText('Transcript available', { exact: true })).toBeVisible();
    await expect(transcript).toBeVisible();
  });

  test('deep links, missing media, long titles and unknown decks',async ({page})=>{
    const long='An unusually long lesson '+ 'LongUnbrokenTitle'.repeat(10);
    await page.route('**/content/manifest.json',async r=>{
      const response=await r.fetch();
      const json=await response.json();
      json.decks[0].title=long;
      await r.fulfill({json});
    });
    await page.route('**/content/lesson-videos.json',r=>r.fulfill({json:{videos:[]}}));
    await page.goto('/?deck=deck_3c3edfINVALID');
    await expect(page.getByRole('alert')).toContainText('unavailable');
    await expect(page.locator('main video, main iframe')).toHaveCount(0);
    await page.route('**/content/decks/*.json', async route => {
      const json: DeckArtifactPayload = await (await route.fetch()).json();
      json.deck.title = long;
      json.deck.questions[0].question = long;
      json.deck.questions[0].options[0].text = long;
      await route.fulfill({ json });
    });
    await page.goto('/?deck=d-discipleship-experience-section-1-soteriology&lesson=section-01-justification&t=303');
    await expect(page.locator('main h2')).toHaveText(long);
    await expect(page.getByTestId('lesson-video-time')).toContainText('05:03');
    await expect(page.getByTestId('transcript-cue-list')).toBeVisible();
    await checkWidths(page,'missing media',[320,390,512,767,768,769,1023,1024,1025]);
    await page.getByText('Back to library').click();
    await expect(page.getByRole('article').first()).toContainText(long);
    await checkWidths(page,'long library',[320,390,768,1024]);
    await page.getByRole('button', { name: 'Quiz', exact: true }).first().click();
    await expect(page.getByTestId('quiz-option-A')).toContainText(long);
    await checkWidths(page, 'long quiz', [320, 390, 768, 1024]);
  });
});

test('cached transcript remains readable on a fresh offline navigation',async ({page,context})=>{
  test.setTimeout(60_000);
  await page.goto('/');
  await page.evaluate(async()=>{
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise<void>(resolve=>navigator.serviceWorker.addEventListener('controllerchange',()=>resolve(),{once:true}));
    }
  });
  const link='/?deck=deck_3c5dcd65aed307d2&lesson=section-01-justification&t=303';
  await page.goto(link);
  const cues=page.getByTestId('transcript-cue-list');
  await expect(cues).toBeVisible();
  const before=await cues.innerText();
  await page.waitForFunction(async()=>{
    const cache=await caches.open('discipleos-v2-content-v1');
    return (await cache.keys()).some(req=>req.url.includes('/content/transcripts/'));
  });
  await context.setOffline(true);
  await page.reload({waitUntil:'domcontentloaded'});
  await expect(cues).toBeVisible();
  expect(await cues.innerText()).toBe(before);
  await expect(page.getByTestId('lesson-video-time')).toContainText('05:03');
  await cues.getByRole('button').first().click();
  await expect(page.getByTestId('lesson-video-time')).not.toContainText('05:03');
});

test('first-visit online load survives immediate offline reload without 503 asset failures', async ({ page, context }) => {
  test.setTimeout(60_000);
  const failedAssets: string[] = [];
  page.on('response', (res) => {
    if (res.status() >= 400 && new URL(res.url()).pathname.startsWith('/assets/')) {
      failedAssets.push(`${res.status()} ${new URL(res.url()).pathname}`);
    }
  });
  await page.goto('/');
  await expect(page.getByTestId('today-review-view')).toBeVisible();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise<void>((resolve) =>
        navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true }),
      );
    }
  });
  await context.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('today-review-view')).toBeVisible();
  expect(failedAssets).toEqual([]);
  await page.getByTestId('nav-decks').click();
  await expect(page.getByRole('article')).toHaveCount(119);
  // Also verify offline reload on a query-string deep link never trips redirected-response errors.
  await page.getByRole('article').first().getByText('Open lesson').click();
  await expect(page.locator('main h2')).toBeVisible();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('main h2')).toBeVisible();
  expect(failedAssets).toEqual([]);
});
