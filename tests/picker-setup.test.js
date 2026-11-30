'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

function pickerApp() {
  const handlers = {}, launches = [];
  let dialog = '';
  const elements = { app: {}, modal: { innerHTML: '' }, toast: {} };
  const window = {
    DeckParser: require('../js/parser.js'), StudyStorage: require('../js/storage.js'),
    StudyLogic: require('../js/study.js'), MobileStudy: require('../js/mobile-study.js'),
    location: { protocol: 'https:', origin: 'https://example.test', href: 'https://example.test/' }
  };
  const document = {
    activeElement: null, getElementById: id => elements[id], querySelector: () => null,
    addEventListener(name, fn) { (handlers[name] ||= []).push(fn); }
  };
  const source = fs.readFileSync(require.resolve('../js/app.js'), 'utf8').replace('  boot();', `
    render = function () {};
    openModal = function (html) { window.captureDialog(html); };
    begin = function (mode, cards, opts) { window.captureLaunch({ mode: mode, count: cards.length, opts: opts }); };
    window.pickerApi = { state: S, html: views.picker, selection: pickerSelection, setup: setup,
      setMode: function (mode) { V = { name: 'picker', mode: mode, pickerMulti: false, pickerMixed: false }; SEL.clear(); },
      setHome: function () { V = { name: 'home' }; }, ids: function () { return Array.from(SEL); } };
  `);
  window.captureDialog = html => { dialog = html; };
  window.captureLaunch = launch => launches.push(launch);
  vm.runInNewContext(source, { window, document, URL, setTimeout: () => 0, clearTimeout() {} });
  const api = window.pickerApi;
  const card = id => ({ id, question: id, answer: 'A', options: ['A', 'B', 'C', 'D'] });
  api.state.decks = [
    { id: 'one', title: 'Discipleship Experience (Section 1) Soteriology', cards: [card('a'), card('b')] },
    { id: 'custom', title: 'My <custom> deck', cards: [card('c')] },
    { id: 'empty', title: 'Empty deck', cards: [] }
  ];
  api.setMode('flash');
  return {
    api, launches, dialog: () => dialog,
    click(act, id) {
      const target = { dataset: { act, id }, closest: selector => selector === '[data-act]' ? target : null };
      for (const handler of handlers.click || []) handler({ target });
    }
  };
}

test('single selection waits for Continue and replaces All lessons without starting a session', () => {
  const app = pickerApp();
  app.click('picker-cover', '__all__');
  assert.deepEqual(Array.from(app.api.ids()), ['one', 'custom'], 'empty decks are excluded from All lessons');
  app.click('picker-cover', 'one');
  assert.deepEqual(Array.from(app.api.ids()), ['one']);
  assert.equal(app.dialog(), '');
  assert.equal(app.launches.length, 0);
  assert.equal(app.api.selection().count, 2);
  app.click('picker-start');
  assert.match(app.dialog(), /Set up flashcards/);
  assert.match(app.dialog(), /Lesson 1 · Soteriology/);
  assert.match(app.dialog(), /2 cards in this selection/);
  assert.equal(app.launches.length, 0, 'Continue opens setup; it must not launch or replace study');
});

test('multiple selections, summaries and switching back to single selection retain the latest lesson', () => {
  const app = pickerApp();
  app.click('picker-multi');
  app.click('picker-cover', 'one');
  app.click('picker-cover', 'custom');
  assert.equal(app.api.selection().count, 3);
  assert.match(app.api.selection().label, /All lessons/);
  app.click('picker-multi');
  assert.deepEqual(Array.from(app.api.ids()), ['custom']);
  assert.equal(app.api.selection().label, 'My <custom> deck');
  assert.match(app.api.html(), /My &lt;custom&gt; deck/);
  assert.doesNotMatch(app.api.html(), /Lesson 3 · Empty deck/);
});

test('mixed selection does not start until its explicit action and retains the existing fixed-round modes', () => {
  for (const mode of ['quiz', 'flash']) {
    const app = pickerApp(); app.api.setMode(mode);
    app.click('picker-cover', 'one');
    app.click('picker-cover', '__mixed__');
    assert.deepEqual(Array.from(app.api.ids()), []);
    assert.equal(app.launches.length, 0);
    assert.match(app.api.html(), /Fixed mixed round · 3/);
    assert.match(app.api.html(), /Start mixed review/);
    app.click('picker-start');
    assert.equal(app.launches.length, 1);
    assert.equal(app.launches[0].mode, mode);
    assert.equal(app.launches[0].count, 3);
    assert.equal(app.launches[0].opts.challenge, true);
  }
});

test('empty decks and empty libraries cannot continue; custom names are escaped', () => {
  const app = pickerApp();
  app.click('picker-cover', 'empty');
  assert.equal(app.api.selection().ready, false);
  assert.match(app.api.html(), /data-id="empty"[^>]* disabled/);
  app.click('picker-start');
  assert.equal(app.dialog(), '');
  app.api.state.decks = [];
  assert.match(app.api.html(), /No study cards yet/);
  assert.match(app.api.html(), /data-act="picker-start"[^>]* disabled/);
  assert.equal(app.api.selection().count, 0);
});

test('picker setup preserves form IDs/defaults and scopes More options to these flows', () => {
  const app = pickerApp();
  app.api.state.settings.shuffle = true;
  for (const mode of ['flash', 'quiz']) {
    app.api.setMode(mode); app.click('picker-cover', 'one'); app.click('picker-start');
    assert.match(app.dialog(), /class="sheet picker-setup"/);
    assert.match(app.dialog(), /<details class="picker-more-options"><summary>More options<\/summary><label[^>]*><input type="checkbox" id="s-unk"/);
    if (mode === 'flash') assert.match(app.dialog(), /id="s-shuf" checked/);
    else assert.match(app.dialog(), /<select id="s-len"><option value="0">All 2 questions/);
    assert.equal(app.api.state.settings.shuffle, true);
  }
  app.api.setHome(); app.api.setup('quiz', 'one');
  assert.doesNotMatch(app.dialog(), /picker-setup|More options/);
  assert.match(app.dialog(), /Start quiz/);
});
