'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

// Exercise the real menu, renderer and key listener without storage or network.
function menuApp(desktop = false) {
  const listeners = {};
  const scrolls = [];
  function style() {
    const values = new Map();
    return {
      getPropertyValue: name => values.get(name)?.[0] || '',
      getPropertyPriority: name => values.get(name)?.[1] || '',
      setProperty(name, value, priority = '') { values.set(name, [String(value), priority]); },
      removeProperty(name) { values.delete(name); },
      entries: () => [...values.entries()]
    };
  }
  const root = { style: style() };
  const body = { style: style(), tagName: 'BODY', closest: () => null };
  Object.defineProperty(root, 'clientWidth', { get: () => root.style.getPropertyValue('overflow') === 'hidden' ? 1000 : 980 });
  const document = {
    body, documentElement: root, activeElement: body,
    addEventListener(name, fn) { (listeners[name] ||= []).push(fn); },
    querySelector: () => null,
    getElementById: id => elements[id] || null
  };
  const window = {
    DeckParser: require('../js/parser.js'), StudyStorage: require('../js/storage.js'),
    StudyLogic: require('../js/study.js'), MobileStudy: require('../js/mobile-study.js'),
    location: { protocol: 'https:', origin: 'https://study.example', href: 'https://study.example/', pathname: '/', search: '', hash: '#/' },
    scrollX: 7, scrollY: 275,
    getComputedStyle: el => ({ paddingRight: el.style.getPropertyValue('padding-right') || '0px' }),
    scrollTo(x, y) {
      scrolls.push({ x, y, behavior: root.style.getPropertyValue('scroll-behavior') });
      this.scrollX = x; this.scrollY = y;
    }
  };
  function button(action, visible = true) {
    return {
      id: action === 'toggle-rocket' ? 'rocket-fab-btn' : '', action, tagName: 'BUTTON',
      getAttribute: name => name === 'data-act' ? action : null,
      getClientRects: () => visible ? [{}] : [],
      closest: () => null,
      focus(options) { document.activeElement = this; this.focusOptions = options; }
    };
  }
  let html = '', items = [], fab, opener;
  const elements = {
    app: {
      get innerHTML() { return html; },
      set innerHTML(value) {
        html = value; document.activeElement = body;
        items = value.includes('role="menu"') ? ['challenge', 'exam', 'quiz', 'flash'].map(name => button('rocket-' + name)) : [];
        fab = value.includes('id="rocket-fab-btn"') ? button('toggle-rocket', !desktop) : null;
        opener = button('toggle-rocket', desktop); opener.id = '';
      },
      querySelector(selector) {
        if (selector === '.rocket-pills button') return items[0] || null;
        if (selector === '#rocket-fab-btn') return fab;
        if (selector === '.start-practising-btn') return opener;
        return null;
      },
      querySelectorAll(selector) {
        if (selector === '.rocket-pills button, #rocket-fab-btn') return [...items, ...(fab ? [fab] : [])];
        if (selector === '[data-act="toggle-rocket"]') return [opener, ...(fab ? [fab] : [])];
        return [];
      }
    },
    modal: { innerHTML: '', querySelector: () => null },
    toast: { textContent: '', className: '' }
  };
  const source = fs.readFileSync(require.resolve('../js/app.js'), 'utf8').replace('  boot();', `
    window.menu = { open: openRocketMenu, close: closeRocketMenu, render: render,
      go: go, locationChanged: handleLocationChange, state: S };
  `);
  vm.runInNewContext(source, { window, document, URL });
  window.menu.render(true);
  return {
    menu: window.menu, root, body, window, document, scrolls,
    items: () => items, fab: () => fab, opener: () => opener,
    key(key, shiftKey = false) {
      const event = { key, shiftKey, target: document.activeElement, preventDefault() { this.defaultPrevented = true; } };
      for (const handler of listeners.keydown || []) handler(event);
      return event;
    }
  };
}

test('rocket locks at the current position and restores scroll and existing inline styles without changing study data', () => {
  const app = menuApp();
  app.root.style.setProperty('overflow', 'auto', 'important');
  app.root.style.setProperty('scroll-behavior', 'smooth', 'important');
  app.body.style.setProperty('position', 'relative');
  app.body.style.setProperty('top', '3px');
  app.body.style.setProperty('padding-right', '5px', 'important');
  const originalRoot = app.root.style.entries(), originalBody = app.body.style.entries();
  app.menu.state.progress.saved = { attempts: 4 };
  const originalStudy = JSON.stringify(app.menu.state);

  app.menu.open(app.fab());
  assert.equal(app.root.style.getPropertyValue('overflow'), 'hidden');
  assert.equal(app.body.style.getPropertyValue('position'), 'fixed');
  assert.equal(app.body.style.getPropertyValue('top'), '-275px');
  assert.equal(app.body.style.getPropertyValue('left'), '-7px');
  assert.equal(app.body.style.getPropertyValue('padding-right'), '25px');
  assert.equal(app.document.activeElement.action, 'rocket-challenge');
  // Renders while locked must not overwrite the saved document position.
  app.window.scrollX = 0; app.window.scrollY = 0;
  app.menu.render(true);
  app.key('Escape');

  assert.deepEqual(app.root.style.entries(), originalRoot);
  assert.deepEqual(app.body.style.entries(), originalBody);
  assert.deepEqual(app.scrolls.at(-1), { x: 7, y: 275, behavior: 'auto' });
  assert.equal(app.document.activeElement, app.fab());
  assert.equal(app.fab().focusOptions.preventScroll, true);
  assert.equal(JSON.stringify(app.menu.state), originalStudy);
  const restored = app.scrolls.length;
  app.menu.close();
  assert.equal(app.scrolls.length, restored, 'closing twice must not scroll again');
});

test('mobile keyboard focus cycles inside the rocket menu and supports arrow, Home and End navigation', () => {
  const app = menuApp();
  app.menu.open(app.fab());
  app.key('Tab', true);
  assert.equal(app.document.activeElement, app.fab());
  app.key('Tab');
  assert.equal(app.document.activeElement.action, 'rocket-challenge');
  app.key('ArrowUp');
  assert.equal(app.document.activeElement.action, 'rocket-flash');
  app.key('Home');
  assert.equal(app.document.activeElement.action, 'rocket-challenge');
  app.key('End');
  assert.equal(app.document.activeElement.action, 'rocket-flash');
  app.document.activeElement = app.body;
  assert.equal(app.key('Tab').defaultPrevented, true);
  assert.equal(app.document.activeElement.action, 'rocket-challenge');
});

test('desktop excludes the hidden rocket from Tab and restores focus to Study options', () => {
  const app = menuApp(true);
  app.menu.open(app.opener());
  app.key('Tab', true);
  assert.equal(app.document.activeElement.action, 'rocket-flash');
  app.key('Tab');
  assert.equal(app.document.activeElement.action, 'rocket-challenge');
  app.key('Escape');
  assert.equal(app.document.activeElement, app.opener());
  assert.equal(app.opener().focusOptions.preventScroll, true);
});

test('route navigation and browser history release the lock rather than stranding the next page', () => {
  for (const fromHistory of [false, true]) {
    const app = menuApp();
    app.menu.open(app.fab());
    if (fromHistory) {
      app.window.location.hash = '#/settings';
      app.menu.locationChanged();
    } else {
      app.menu.go({ name: 'settings' });
    }
    assert.equal(app.root.style.getPropertyValue('overflow'), '');
    assert.equal(app.body.style.getPropertyValue('position'), '');
    assert.equal(app.window.scrollY, 0, 'the destination owns its initial scroll position');
  }
});
