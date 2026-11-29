'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const MobileStudy = require('../js/mobile-study.js');
const source = fs.readFileSync(require.resolve('../js/app.js'), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
function harness() {
  const listeners = {}, elements = {}, saves = [];
  const document = { activeElement: null, getElementById: id => elements[id] || null, querySelector: () => null,
    contains: () => true, addEventListener(name, fn) { (listeners[name] ||= []).push(fn); } };
  const button = { focus() { document.activeElement = button; }, disabled: false };
  for (const id of ['app', 'modal', 'toast']) elements[id] = { innerHTML: '', querySelector: () => button, querySelectorAll: () => [] };
  const window = { DeckParser: require('../js/parser.js'), StudyLogic: require('../js/study.js'), StudyStorage: require('../js/storage.js'), MobileStudy,
    CCITranscripts: require('../js/transcripts.js'), location: { protocol: 'https:', origin: 'https://test.invalid', hash: '#/onboarding' } };
  vm.runInNewContext(source.replace('  boot();', `
    render = function () {}; syncHashWithView = function () {}; applyTheme = function () {};
    seed = function () {}; applyDataMigrations = function () { return Promise.resolve(); };
    syncCloudProgress = function () {}; scheduleCloudProgressSync = function () {};
    save = function () { saves.push(JSON.parse(JSON.stringify(S))); return Promise.resolve(); };
    window.qa = { state: () => S, view: () => V, setView: v => { V=v; },
      setVideos: videos => { LESSON_VIDEOS=videos; }, setOwner: (active,requested) => { activeStorageOwnerId=active; requestedStorageOwnerId=requested; },
      setAdapter: a => { storageAdapter=a; }, switchStorageOwner, quickStartSelection, onboardingView, saveOnboardingDraft,
      loadSavedState, startOnboardingStudy, finishOnboarding, updateOnboardingChoice, onboarding: views.onboarding,
      pending: () => pendingSessionStart, hashToView };
  `), { document, window, URL, saves, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {} });
  const app = window.qa;
  const card = (id,ref) => ({ id, question: id, options: ['A','B','C','D'], answer: 'A', ref });
  app.state().decks = [
    { id: 'soteriology', title: 'Section 1 Soteriology', cards: Array.from({length:8}, (_,i) => card('s'+i, i<6?'Original Sin':'Born Again')) },
    { id: 'christology', title: 'Section 4 Christology', cards: Array.from({length:14}, (_,i) => card('c'+i, 'Deity of Christ')) },
    { id: 'small', title: 'Small custom lesson', cards: [card('x1',''),card('x2','')] }
  ];
  app.setVideos([{ id: 'original-sin', deckId: 'soteriology', title: 'ORIGINAL SIN' },
    { id: 'born-again', deckId: 'soteriology', title: 'BORN AGAIN' },
    { id: 'deity', deckId: 'christology', title: 'DEITY OF CHRIST' }]);
  app.setView(app.onboardingView(false));
  const click = act => {
    const target = { dataset: {act}, matches: () => false, closest: selector => selector === '[data-act]' ? target : null };
    listeners.click.forEach(fn => fn({target}));
  };
  return { app, click, saves, document, elements };
}

test('first-time onboarding starts in light mode without replacing saved theme preferences', () => {
  const {app} = harness();
  assert.equal(app.state().settings.theme, 'light');
  for (const theme of ['light', 'dark', 'auto']) {
    const data = plain(app.state());
    data.settings.theme = theme;
    data.progress = { soteriology: { cards: { s0: 'known' }, best: null } };
    app.loadSavedState(JSON.stringify(data));
    assert.equal(app.state().settings.theme, theme);
    assert.equal(app.state().progress.soteriology.cards.s0, 'known');
  }
  const legacy = plain(app.state());
  delete legacy.settings.theme;
  app.loadSavedState(JSON.stringify(legacy));
  assert.equal(app.state().settings.theme, 'auto', 'legacy profiles without a theme retain their previous system default');
});

test('quick start opens exactly five matching recording cards and records no answers or mastery', () => {
  const {app} = harness();
  const progress = plain(app.state().progress);
  app.startOnboardingStudy();
  const v=app.view();
  assert.equal(v.name,'flash'); assert.equal(v.cards.length,5); assert.equal(v.i,0);
  assert.ok(v.cards.every(it=>it.deckId==='soteriology' && it.card.ref==='Original Sin'));
  assert.equal(v.opts.videoId,'original-sin'); assert.equal(v.opts.studySource,'video');
  assert.deepEqual(plain(app.state().progress),progress);
  assert.equal(app.state().onboarding.completed,true); assert.equal(app.state().onboarding.committed,false);
  assert.equal(app.state().pausedSession.cards.length,5);
  assert.equal(app.state().onboarding.sessionSize,5);
});

test('the chosen lesson and available card count control the actual first session', () => {
  const {app} = harness();
  app.setView({name:'onboarding',step:1,answers:{startingLessonId:'christology',sessionSize:10}});
  app.startOnboardingStudy();
  assert.equal(app.view().cards.length,10);
  assert.ok(app.view().cards.every(it=>it.deckId==='christology'));
  assert.equal(app.view().opts.videoId,'deity');
  assert.equal(app.state().onboarding.startingLessonId,'christology');
  assert.equal(app.state().onboarding.dailyMinutes,10, 'legacy field remains a card-count alias');
});

test('small and unmapped lessons disclose whole-lesson cards and clamp the displayed/start count', () => {
  const {app} = harness();
  app.setView({name:'onboarding',step:1,answers:{startingLessonId:'small',sessionSize:20}});
  const selected=app.quickStartSelection(app.view().answers);
  assert.equal(selected.count,2); assert.equal(selected.video,null);
  assert.deepEqual(plain(selected.sizes),[2]);
  assert.match(app.onboarding(),/Whole-lesson flashcards/);
  assert.match(app.onboarding(),/>Start 2 cards<\/button>/);
  app.startOnboardingStudy(); assert.equal(app.view().cards.length,2); assert.equal(app.view().opts.videoId,null);
});

test('an interrupted draft survives normalization/reload without changing committed preferences', () => {
  const {app} = harness();
  const before=plain(app.state().onboarding);
  app.setView({name:'onboarding',step:1,answers:{startingLessonId:'christology',sessionSize:10}});
  app.saveOnboardingDraft();
  const raw=JSON.stringify(app.state());
  app.loadSavedState(raw); app.setView(app.onboardingView(false));
  assert.equal(app.view().step,1); assert.equal(app.view().answers.startingLessonId,'christology');
  assert.equal(app.view().answers.sessionSize,10);
  assert.deepEqual(plain(app.state().onboarding),before);
  assert.equal(app.state().onboardingDraft.editing,false);
});

test('native lesson/radio choice rerenders restore focus to the changed control', () => {
  const {app,document,elements} = harness();
  app.setView({name:'onboarding',step:1,answers:{startingLessonId:'christology',sessionSize:5}});
  const lesson={id:'onboarding-lesson',value:'christology',focus(){document.activeElement=this;}};
  elements[lesson.id]=lesson; app.updateOnboardingChoice(lesson); assert.equal(document.activeElement,lesson);
  const radio={id:'onboarding-size-10',value:'10',focus(){document.activeElement=this;}};
  elements[radio.id]=radio; app.updateOnboardingChoice(radio); assert.equal(document.activeElement,radio);
  assert.equal(app.state().onboardingDraft.sessionSize,10);
});

test('Settings Cancel preserves preferences and progress; Save changes never launches study', () => {
  const {app,click}=harness();
  app.state().onboarding=MobileStudy.normalizeOnboarding({completed:true,goal:'exam',dailyMinutes:15,startingTopic:'bible',preferredTime:'evening',committed:true},true);
  const before=plain(app.state());
  click('retake-onboarding'); app.view().answers={startingLessonId:'christology',sessionSize:10}; app.saveOnboardingDraft();
  click('onboarding-cancel');
  assert.deepEqual(plain(app.state().onboarding),before.onboarding);
  assert.equal(app.state().onboardingDraft,null); assert.equal(app.view().name,'settings');
  click('retake-onboarding'); app.view().answers={startingLessonId:'christology',sessionSize:10}; click('onboarding-save');
  assert.equal(app.view().name,'settings'); assert.equal(app.state().pausedSession,null);
  assert.equal(app.state().onboarding.goal,'exam'); assert.equal(app.state().onboarding.preferredTime,'evening');
  assert.equal(app.state().onboarding.committed,true, 'historical values retained without adding a pledge');
  assert.equal(app.state().onboarding.sessionSize,10); assert.equal(app.state().onboarding.startingLessonId,'christology');
  assert.deepEqual(plain(app.state().progress),before.progress);
});

test('Browse lessons completes setup with no pledge or study-progress change', () => {
  const {app,click}=harness(); const before=plain(app.state().progress);
  click('onboarding-browse');
  assert.equal(app.view().name,'journey'); assert.equal(app.state().onboarding.completed,true);
  assert.equal(app.state().onboarding.committed,false); assert.equal(app.state().pausedSession,null);
  assert.deepEqual(plain(app.state().progress),before);
  assert.equal(app.hashToView('#/onboarding').name,'home','completed setup is not repeated');
});

test('quick start preserves an unfinished session until explicit replacement and cannot cross owners', () => {
  const {app,elements}=harness();
  app.state().pausedSession={name:'flash',cards:[{deckId:'small',cardId:'x1'}],i:0,opts:{},ids:['small']};
  const saved=plain(app.state().pausedSession);
  app.startOnboardingStudy();
  assert.match(elements.modal.innerHTML,/unfinished session/);
  assert.deepEqual(plain(app.state().pausedSession),saved);
  assert.equal(app.state().onboarding.completed,false);
  const launch=app.pending(); app.setOwner('different','different'); launch();
  assert.equal(app.state().onboarding.completed,false);
  assert.deepEqual(plain(app.state().pausedSession),saved);
});

test('sign-in entry retains guest draft, and a profile switch resolves only the new owner choices', async () => {
  const {app,click}=harness();
  app.view().answers={startingLessonId:'christology',sessionSize:10}; click('onboarding-signin');
  assert.equal(app.view().name,'settings'); assert.equal(app.view().returnToOnboarding,true);
  assert.equal(app.state().onboardingDraft.accountReturn,true);
  app.setView({name:'onboarding',step:1,answers:{startingLessonId:'christology',sessionSize:10}});
  app.setAdapter({load:async()=>({ok:true,backend:'localStorage',raw:JSON.stringify({onboarding:{completed:false},onboardingDraft:{step:1,startingLessonId:'soteriology',sessionSize:5}})})});
  await app.switchStorageOwner('qa-owner');
  assert.equal(app.view().answers.startingLessonId,'soteriology');
  assert.equal(app.view().answers.sessionSize,5); assert.equal(app.view().step,1);
});

test('empty materials cannot complete or launch study; hostile draft fields are normalized', () => {
  const {app}=harness(); app.state().decks=[];
  assert.match(app.onboarding(),/Retry loading/); assert.match(app.onboarding(),/data-act="onboarding-start" disabled/);
  app.startOnboardingStudy(); assert.equal(app.state().onboarding.completed,false);
  assert.deepEqual(plain(MobileStudy.normalizeOnboardingDraft({step:900,editing:'true',sessionSize:Infinity,startingLessonId:'<script>'})),
    {step:0,editing:false,accountReturn:false,startingLessonId:null,sessionSize:5});
});

test('existing completed accounts keep their preferences and bypass guest setup on a profile switch', async () => {
  const {app}=harness();
  app.setView({name:'onboarding',step:1,answers:{startingLessonId:'christology',sessionSize:10}});
  app.setAdapter({load:async()=>({ok:true,backend:'localStorage',raw:JSON.stringify({onboarding:{completed:true,dailyMinutes:15,startingTopic:'bible',startingLessonId:'account-lesson'},progress:{}})})});
  await app.switchStorageOwner('existing-owner');
  assert.equal(app.view().name,'home');
  assert.equal(app.state().onboarding.sessionSize,15);
  assert.equal(app.state().onboarding.startingLessonId,'account-lesson');
  assert.equal(app.state().onboardingDraft,null);
});

test('a profile-loading boundary blocks preference cancellation and setup navigation', () => {
  const {app,click}=harness(); app.saveOnboardingDraft();
  const before=plain(app.state()); const view=app.view();
  app.setOwner(null,'loading-owner');
  for (const action of ['onboarding-cancel','onboarding-browse','onboarding-customize','retake-onboarding']) click(action);
  assert.deepEqual(plain(app.state()),before);
  assert.equal(app.view(),view);
});
