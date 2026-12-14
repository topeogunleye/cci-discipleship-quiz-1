'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const StudyLogic = require('../js/study.js');
const source = fs.readFileSync(require.resolve('../js/app.js'), 'utf8');

function journeyFixture() {
  const S = {
    decks: [
      { id: 'one', title: 'Discipleship Experience (Section 1) Soteriology', cards: [{ id: 'a' }, { id: 'b' }] },
      { id: 'two', title: 'Discipleship Experience (Section 2) Soteriology II', cards: [{ id: 'c' }] },
      { id: 'three', title: 'My <custom> deck', cards: [{ id: 'd' }] },
      { id: 'empty', title: 'Recordings only', cards: [] }
    ], progress: {}, onboarding: {}, pausedSession: null
  };
  let watching = null;
  const ctx = { S, StudyLogic, views: {}, podcast: null, nationals: null, triumph30: null, window: { location: { protocol: 'https:' } }, MobileStudy: require('../js/mobile-study.js'),
    recentWatching: () => watching,
    prog: id => S.progress[id] || { cards: {} },
    homeFilter: '', esc: s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
    plural: (n, word) => n + ' ' + word + (n === 1 ? '' : 's'),
    studyIcon: name => '<img alt="" src="icons/ui/' + name + '.svg">', chapterSvgIllustration: () => ''
  };
  vm.createContext(ctx);
  vm.runInContext(source.slice(source.indexOf('  function renderStudySwitch('), source.indexOf('  function renderDesktopSidebar(')), ctx);
  vm.runInContext(source.slice(source.indexOf('  var journeyReturnDeckId ='), source.indexOf('  views.chapter =')), ctx);
  return { ctx, S, watch(value) { watching = value; }, snapshot: () => ctx.journeyProgress(), html: () => ctx.views.journey() };
}

test('Journey distinguishes mastery, an attempted quiz, available lessons and empty decks without changing progress', () => {
  const f = journeyFixture();
  f.S.progress = { one: { cards: { a: { box: 2 }, b: { box: 2, attempts: 2, lastSeen: 10 } } },
    two: { cards: {}, best: { pct: 100 } } };
  const before = JSON.stringify(f.S);
  const result = f.snapshot();
  assert.deepEqual(Array.from(result.entries, e => e.state), ['mastered', 'started', 'ready', 'empty']);
  assert.equal(result.masteredLessons, 1, 'a perfect quiz score alone does not count as lesson mastery');
  assert.equal(JSON.stringify(f.S), before);
  const html = f.html();
  assert.match(html, /Quiz best 100%/);
  assert.match(html, />In progress<|>In progress<\/span>/);
  assert.match(html, /No study cards/);
  assert.match(html, /My &lt;custom&gt; deck/);
  assert.match(html, /<button[^>]*class="btn primary"[^>]*>Explore<img/);
  assert.doesNotMatch(html, /\bdisabled\b|Locked/);
});

test('Journey follows the saved session current card instead of catalogue order and preserves the session', () => {
  const f = journeyFixture();
  f.S.pausedSession = { i: 1, cards: [{ deckId: 'one' }, { deckId: 'three' }], returnToVideo: { deckId: 'two' } };
  const saved = JSON.stringify(f.S.pausedSession);
  f.watch({ deck: f.S.decks[1], time: 45, record: { updatedAt: 100 } });
  assert.equal(f.snapshot().current.deck.id, 'three');
  assert.equal(f.snapshot().next.deck.id, 'three');
  assert.match(f.html(), /Current lesson/);
  assert.match(f.html(), /<button[^>]*class="btn primary"[^>]*>Continue<img/);
  assert.doesNotMatch(f.html(), /Continue lesson/);
  assert.equal(JSON.stringify(f.S.pausedSession), saved);
});

test('Journey compares valid watch and study recency without marking watched lessons mastered', () => {
  const f = journeyFixture();
  f.S.progress = { one: { cards: { a: { box: 1, attempts: 1, lastSeen: 30 } } } };
  f.watch({ deck: f.S.decks[1], time: 45, record: { updatedAt: 40 } });
  assert.equal(f.snapshot().current.deck.id, 'two');
  assert.equal(f.snapshot().masteredLessons, 0);
  f.watch({ deck: f.S.decks[1], time: 0, record: { updatedAt: 50 } });
  assert.equal(f.snapshot().current.deck.id, 'one', 'an ended recording offers no false ongoing position');
  f.S.pausedSession = { i: 0, cards: [{ deckId: 'removed' }] };
  assert.equal(f.snapshot().current.deck.id, 'one');
});

test('Journey keeps ordering and prefers the configured starting lesson, then the first unmastered lesson', () => {
  const f = journeyFixture();
  f.S.onboarding.startingLessonId = 'two';
  assert.equal(f.snapshot().next.deck.id, 'two');
  f.S.progress.two = { cards: { c: { box: 2 } } };
  assert.equal(f.snapshot().next.deck.id, 'one');
  assert.deepEqual(Array.from(f.snapshot().entries, e => e.deck.id), ['one', 'two', 'three', 'empty']);
  f.S.progress.one = { cards: { a: { box: 2 }, b: { box: 2 } } };
  f.S.progress.three = { cards: { d: { box: 2 } } };
  assert.equal(f.snapshot().next, undefined);
  assert.match(f.html(), /Every study card mastered/);
  f.S.decks = [];
  assert.equal(f.snapshot().masteredLessons, 0);
  assert.match(f.html(), /Add your first deck/);
});

test('a lesson-number search remains consistent when Journey renders again after returning from a lesson', () => {
  const f = journeyFixture();
  f.ctx.homeFilter = 'lesson 2';
  const html = f.html();
  assert.match(html, /data-deck-name="soteriology ii" data-id="two">/);
  assert.match(html, /data-deck-name="soteriology" data-id="one" hidden>/);
  assert.match(html, /id="deck-result-count"[^>]*>1 lesson<\/span>/);
});

test('Journey offers the other study edition and omits the web link in the native app', () => {
  const fixture = journeyFixture();
  assert.match(fixture.html(), /href="plug-podcast\/" aria-label="Switch to Plug Podcast"/);
  assert.match(fixture.html(), /href="discipleship-nationals\/" aria-label="Switch to D\.Nationals"/);
  assert.match(fixture.html(), /href="triumph30\/" aria-label="Switch to Triumph30"/);
  fixture.ctx.podcast = {};
  assert.match(fixture.html(), /href="app\/" aria-label="Switch to CCI Discipleship"/);
  assert.match(fixture.html(), /href="discipleship-nationals\/" aria-label="Switch to D\.Nationals"/);
  assert.match(fixture.html(), /href="triumph30\/" aria-label="Switch to Triumph30"/);
  fixture.ctx.podcast = null;
  fixture.ctx.nationals = {};
  assert.match(fixture.html(), /href="app\/" aria-label="Switch to CCI Discipleship"/);
  assert.match(fixture.html(), /href="plug-podcast\/" aria-label="Switch to Plug Podcast"/);
  assert.match(fixture.html(), /href="triumph30\/" aria-label="Switch to Triumph30"/);
  fixture.ctx.nationals = null;
  fixture.ctx.triumph30 = {};
  assert.match(fixture.html(), /href="app\/" aria-label="Switch to CCI Discipleship"/);
  assert.match(fixture.html(), /href="plug-podcast\/" aria-label="Switch to Plug Podcast"/);
  assert.match(fixture.html(), /href="discipleship-nationals\/" aria-label="Switch to D\.Nationals"/);
  fixture.ctx.window.CciNative = { isNative: true };
  assert.doesNotMatch(fixture.html(), /aria-label="Switch to/);
});
