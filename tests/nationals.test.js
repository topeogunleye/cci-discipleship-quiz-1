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

test('Discipleship Nationals curriculum has 32 + 16 complete, timestamped questions', () => {
  const source = read('curricula/discipleship-nationals/quiz.txt');
  const parsed = Parser.parseDecks(source);
  assert.deepEqual(parsed.errors, []);
  assert.deepEqual(parsed.decks.map(deck => deck.questions.length), [32, 16]);

  for (const deck of parsed.decks) {
    for (const question of deck.questions) {
      assert.ok(question.question, `${deck.title} ${question.id} needs a question`);
      assert.equal(question.options.length, 4);
      assert.ok(question.options.every(Boolean), `${deck.title} ${question.id} needs four option texts`);
      assert.ok(question.explanation, `${deck.title} ${question.id} needs an explanation`);
      const match = /^Nationals video - (\d{2}:\d{2}:\d{2})-(\d{2}:\d{2}:\d{2})$/.exec(question.ref);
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
