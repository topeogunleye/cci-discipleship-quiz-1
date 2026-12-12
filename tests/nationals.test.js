'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const Parser = require('../js/parser.js');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

function seconds(time) {
  const [hours, minutes, secondsPart] = time.split(':').map(Number);
  return hours * 3600 + minutes * 60 + secondsPart;
}

test('Discipleship Nationals curriculum has 32 Round 1, 16 Round 2, and 7 Theme Challenge questions', () => {
  const source = read('curricula/discipleship-nationals/quiz.txt');
  const parsed = Parser.parseDecks(source);
  assert.deepEqual(parsed.errors, []);
  assert.deepEqual(parsed.decks.map(deck => deck.questions.length), [32, 16, 7]);

  for (const [deckIndex, deck] of parsed.decks.entries()) {
    for (const question of deck.questions) {
      assert.ok(question.question, `${deck.title} ${question.id} needs a question`);
      assert.equal(question.options.length, 4);
      assert.ok(question.options.every(Boolean), `${deck.title} ${question.id} needs four option texts`);
      assert.ok(question.explanation, `${deck.title} ${question.id} needs an explanation`);
      if (deckIndex === 2) {
        continue;
      }
      const match = /^Nationals video - (\d{2}:\d{2}:\d{2})-(\d{2}:\d{2}:\d{2})(?:; .+)?$/.exec(question.ref);
      assert.ok(match, `${deck.title} ${question.id} needs a video timestamp range`);
      assert.ok(seconds(match[1]) >= 3540 && seconds(match[2]) <= 5400);
      if (question.bible) {
        for (const reference of question.bible.split(/;\s*/)) {
          assert.match(reference, /^.+ <https:\/\/www\.esv\.org\/verses\/[^<>]+>$/);
        }
      }
    }
  }
});

test('only directly supported Nationals cards carry core-deck or lesson-video citations', () => {
  const parsed = Parser.parseDecks(read('curricula/discipleship-nationals/quiz.txt'));
  const expectedSources = new Map([
    ['0:0', 'Lesson video: Theodicy IV [15:28]'],
    ['0:1', 'Core deck: Section 10 Apologetics Q41 | Lesson video: Did Jesus Rise from the Dead III [04:08-05:06]'],
    ['0:7', 'Core deck: Section 12 Church History Q52 | Lesson video: Baptism II [09:17-10:18]'],
    ['0:18', 'Core deck: Section 9 Evangelism Q201 | Lesson video: New Age Spirituality V [00:42-01:29]'],
    ['0:20', 'Core deck: Section 10 Apologetics Q78 | Lesson video: Is the Bible True II [03:12-04:15]'],
    ['0:22', 'Core deck: Section 3 Predestination & Trinity Q17, Q63 | Lesson video: Trinity I [04:07-06:10]'],
    ['0:27', 'Core deck: Section 3 Predestination & Trinity Q63 | Lesson video: Trinity I [04:07]'],
    ['0:28', 'Core deck: Section 10 Apologetics Q49 | Lesson video: Is the Bible True II [01:10-02:15]'],
    ['0:29', 'Core deck: Section 7 Bible Experience I Q122 | Lesson video: Hermeneutics (Part 1) II [15:07]']
  ]);

  parsed.decks.forEach((deck, deckIndex) => {
    deck.questions.forEach((question, questionIndex) => {
      const separator = question.ref.indexOf('; ');
      const source = separator < 0 ? '' : question.ref.slice(separator + 2);
      assert.equal(source, expectedSources.get(`${deckIndex}:${questionIndex}`) || '', `${deck.title} ${question.id} citation`);
    });
  });

  const trinityPillars = parsed.decks[0].questions[22];
  assert.equal(trinityPillars.bible, 'John 1:1 <https://www.esv.org/verses/John+1%3A1/>');
});

test('Nationals edition keeps the 12 core decks and uses its own progress stores', () => {
  const coreManifest = JSON.parse(read('decks/manifest.json'));
  assert.equal(coreManifest.length, 12);
  assert.ok(coreManifest.every(file => !file.includes('nationals')));

  const app = read('js/app.js');
  assert.match(app, /KEY = 'discipleship-nationals\.study\.v1'/);
  assert.match(app, /databaseName: podcast \? 'plug-podcast-study-data' : nationals \? 'discipleship-nationals-study-data'/);
  assert.match(app, /getElementById\('discipleship-nationals-data'\)/);
  assert.match(read('scripts/build.js'), /discipleship-nationals/);
});
