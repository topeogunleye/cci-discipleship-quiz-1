'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

function builder() {
  const handlers = {}, launches = [];
  let dialog = '';
  const elements = { app: {}, modal: { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] }, toast: {} };
  const window = {
    DeckParser: require('../js/parser.js'), StudyStorage: require('../js/storage.js'),
    StudyLogic: require('../js/study.js'), MobileStudy: require('../js/mobile-study.js'),
    location: { protocol: 'https:', origin: 'https://example.test', href: 'https://example.test/' }
  };
  const document = {
    activeElement: null, contains: () => false,
    getElementById: id => elements[id], querySelector: () => null,
    addEventListener(name, fn) { (handlers[name] ||= []).push(fn); }
  };
  const source = fs.readFileSync(require.resolve('../js/app.js'), 'utf8').replace('  boot();', `
    render = function () {};
    openModal = function (html) { window.captureDialog(html); };
    begin = function (mode, cards, opts, ids) { window.captureLaunch({ mode: mode, cards: cards, opts: opts, ids: ids }); };
    window.builder = { state: S, html: views.practice, selection: practiceSelection, coverage: openPracticeCoverage,
      set: function (mode, ids, mixed) { V = { name: 'practice', practiceMode: mode, practiceMixed: !!mixed }; SEL = new Set(ids || []); },
      ids: function () { return Array.from(SEL); }, view: function () { return V; },
      toHash: viewToHash, fromHash: hashToView };
  `);
  window.captureDialog = html => { dialog = html; };
  window.captureLaunch = launch => launches.push(launch);
  vm.runInNewContext(source, { window, document, URL, setTimeout: () => 0, clearTimeout() {} });
  const api = window.builder;
  const cards = (prefix, count) => Array.from({ length: count }, (_, i) => ({ id: prefix + i, question: 'Question', answer: 'A', options: ['A', 'B', 'C', 'D'] }));
  api.state.decks = [
    { id: 'one', title: '(Section 1) Soteriology', cards: cards('a', 25) },
    { id: 'two', title: 'My <custom> deck', cards: cards('b', 8) },
    { id: 'empty', title: 'Empty deck', cards: [] }
  ];
  api.set('quiz');
  function dispatch(event, extra) {
    const target = { dataset: {}, ...extra };
    target.closest = selector => selector === '[data-act]' ? target : null;
    for (const fn of handlers[event] || []) fn({ target });
  }
  return { api, launches, dialog: () => dialog,
    click: (act, id, mode) => dispatch('click', { dataset: { act, id, mode } }),
    change: (id, value, checked, dataset) => dispatch('change', { id, value, checked, dataset: dataset || {} }) };
}

test('builder drafts never change learner data; cancel and reopen retain committed coverage', () => {
  const app = builder(); app.api.set('quiz', ['one']);
  const before = JSON.stringify(app.api.state);
  app.click('practice-choose-lessons');
  app.change('', '', true, { practiceLesson: 'two' });
  assert.equal(app.api.view().practiceCoverage.ids.length, 2);
  assert.deepEqual(Array.from(app.api.ids()), ['one']);
  app.click('close'); app.click('practice-choose-lessons');
  assert.deepEqual(Array.from(app.api.view().practiceCoverage.ids), ['one']);
  app.click('practice-draft-scope', 'all'); app.click('practice-use-lessons');
  assert.deepEqual(Array.from(app.api.ids()), ['one', 'two'], 'empty decks stay excluded');
  assert.equal(JSON.stringify(app.api.state), before);
  assert.equal(app.launches.length, 0);
});

test('single selection replaces All, multiple selection persists until Apply and custom titles escape', () => {
  const app = builder(); app.click('practice-choose-lessons');
  app.change('practice-coverage-multi', '', false);
  app.click('practice-draft-scope', 'all');
  app.change('', '', true, { practiceLesson: 'two' });
  app.click('practice-use-lessons');
  assert.deepEqual(Array.from(app.api.ids()), ['two']);
  assert.match(app.api.html(), /My &lt;custom&gt; deck/);
  assert.equal(app.api.selection().count, 8);
  assert.equal(app.api.view().practiceMulti, false);
});

test('Quiz and Flashcards launch the displayed scope, limit and mastery filter', () => {
  const app = builder(); app.api.set('quiz', ['one']);
  app.api.state.progress.one = { cards: { a0: { box: 2 } } };
  app.change('practice-count', '10'); app.change('practice-skip', '', true);
  assert.equal(app.api.selection().count, 24);
  assert.equal(app.api.selection().size, 10);
  app.click('practice-start');
  assert.equal(app.launches[0].mode, 'quiz');
  assert.equal(app.launches[0].opts.limit, 10);
  assert.equal(app.launches[0].opts.studySource, 'chapter');
  assert.ok(app.launches[0].cards.every(item => item.deckId === 'one' && item.card.id !== 'a0'));
  app.api.set('flash', ['two']);
  app.change('practice-shuffle', '', true); app.click('practice-start');
  assert.equal(app.launches[1].cards.length, 8);
  assert.equal(app.launches[1].opts.shuf, true);
  assert.equal(app.api.state.settings.shuffle, false, 'pre-start drafts do not save preferences');
});

test('exam uses exact selected pool and rejects empty, fractional or out-of-range time', () => {
  const app = builder(); app.api.set('exam', ['one', 'two']);
  let p = app.api.selection();
  assert.equal(p.size, 20); assert.equal(p.minutes, 30);
  for (const minutes of ['', '0', '181', '1.5']) {
    p.options.minutes = minutes; app.click('practice-start');
  }
  assert.equal(app.launches.length, 0);
  p.options.minutes = '15'; app.change('practice-count', '30'); app.click('practice-start');
  const launch = app.launches[0];
  assert.equal(launch.mode, 'exam'); assert.equal(launch.cards.length, 33);
  assert.equal(launch.opts.limit, 30); assert.equal(launch.opts.duration, 900000);
  assert.equal(launch.opts.saveBest, false);
});

test('choosing coverage after an empty exam keeps its 20-question quick-start default', () => {
  const app = builder(); app.api.set('exam');
  app.api.html();
  app.click('practice-choose-lessons');
  app.change('', '', true, { practiceLesson: 'one' });
  app.click('practice-use-lessons');
  assert.equal(app.api.selection().size, 20);
});

test('mixed exams exclude unseen cards; fixed mixed and scoped challenges retain their round policy', () => {
  const app = builder(); app.api.set('exam', [], true);
  assert.equal(app.api.selection().ready, false);
  app.click('practice-start'); assert.equal(app.launches.length, 0);
  app.api.state.progress.one = { cards: { a0: { box: 0, due: 1, attempts: 1, misses: 1 } } };
  assert.equal(app.api.selection().count, 1);
  app.click('practice-start'); assert.equal(app.launches[0].cards.length, 1);
  app.api.set('flash', [], true); app.click('practice-start');
  assert.equal(app.launches[1].mode, 'flash');
  assert.equal(app.launches[1].cards.length, 10);
  assert.equal(app.launches[1].opts.entryPoint, 'mixed-practice');
  app.api.set('challenge', ['two']); app.click('practice-start');
  assert.equal(app.launches[2].cards.length, 8);
  assert.ok(app.launches[2].cards.every(item => item.deckId === 'two'));
});

test('mode links round-trip without breaking the plain Practice or legacy picker routes', () => {
  const app = builder();
  for (const mode of ['flash', 'exam', 'challenge']) {
    const hash = app.api.toHash({ name: 'practice', practiceMode: mode });
    assert.equal(hash, '#/practice?mode=' + mode);
    assert.equal(app.api.fromHash(hash).practiceMode, mode);
  }
  assert.equal(app.api.toHash({ name: 'practice' }), '#/practice');
  assert.equal(app.api.fromHash('#/practice?mode=bad').practiceMode, undefined);
  assert.equal(app.api.fromHash('#/picker/quiz').name, 'picker');
});

test('rocket entries prefill the shared builder; Quick Challenge keeps its fast start', () => {
  for (const mode of ['flash', 'quiz', 'exam']) {
    const app = builder();
    app.click('rocket-' + mode);
    assert.equal(app.api.view().name, 'practice');
    assert.equal(app.api.selection().mode, mode);
    assert.equal(app.launches.length, 0);
    if (mode === 'exam') {
      assert.equal(app.api.selection().allSelected, true);
      assert.equal(app.api.selection().size, 20);
    } else {
      assert.equal(app.api.view().practiceMulti, false);
      assert.match(app.dialog(), /Choose lessons/);
    }
  }
  const app = builder(); app.click('rocket-challenge');
  assert.equal(app.launches.length, 1);
  assert.equal(app.launches[0].opts.challenge, true);
  assert.equal(app.launches[0].cards.length, 10);
});

test('practice builder sheet stays centered and bounded on short and wide desktop viewports', () => {
  const path = require('node:path');
  const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
  const sheetStart = css.indexOf('/* Shared Practice builder:');
  assert.notEqual(sheetStart, -1);
  const builderCss = css.slice(sheetStart);
  assert.match(
    builderCss,
    /@media \(min-width: 768px\) \{[\s\S]*?#modal \.practice-builder-sheet \{[^}]*inset:\s*0;[^}]*margin:\s*auto;[^}]*transform:\s*none;[^}]*\}/
  );
  const shortMedia = builderCss.match(/@media \(max-height: 640px\) \{([\s\S]*?)\n\}/);
  assert.ok(shortMedia, 'Expected @media (max-height: 640px) block for practice builder');
  assert.doesNotMatch(
    shortMedia[1],
    /transform:\s*none|top:\s*auto|bottom:\s*16px/,
    'Short-viewport rule must not reset desktop transform without scoping to mobile width'
  );
  assert.match(
    builderCss,
    /@media \(max-width: 767px\) and \(max-height: 640px\) \{[\s\S]*?#modal \.practice-builder-sheet \{[^}]*top:\s*auto;[^}]*bottom:\s*16px;[^}]*transform:\s*none;[^}]*\}/
  );
});
