const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');
const parser = require(path.join(root, 'js', 'parser.js'));
const deckFiles = JSON.parse(fs.readFileSync(path.join(root, 'decks', 'manifest.json'), 'utf8'));
const starter = deckFiles.map(file => fs.readFileSync(path.join(root, 'decks', file), 'utf8')).join('\n\n');

test('bundled starter decks parse without errors', () => {
  const result = parser.parseDecks(starter);
  assert.equal(result.errors.length, 0, JSON.stringify(result.errors, null, 2));
  assert.equal(result.decks.length, (starter.match(/^DECK:/gm) || []).length);
  assert.ok(result.decks.reduce((n, deck) => n + deck.questions.length, 0) >= 300);
  assert.ok(result.decks.every(deck => deck.questions.every(question =>
    question.question && question.options.length === 4 && /^[ABCD]$/.test(question.answer)
  )));
});

test('parser reports incomplete questions instead of silently accepting them', () => {
  const result = parser.parseDecks(`DECK: Test\n\nQ1. Example?\nA. One\nB. Two\nANSWER: E`);
  assert.equal(result.decks[0].questions.length, 0);
  assert.ok(result.errors.some(error => /missing C, D/.test(error.message)));
  assert.ok(result.errors.some(error => /invalid ANSWER/.test(error.message)));
});

test('exported deck text can be parsed back without changing card content', () => {
  const source = `DECK: Round trip\n\nQ1. First question?\nA. Alpha\nB. Beta\nC. Gamma\nD. Delta\nANSWER: C\nEXPLANATION: Because gamma is stated in the lesson.\nREF: Lesson 1, slide 3\n\nQ2. Second question?\nA. Red\nB. Green\nC. Blue\nD. Gold\nANSWER: B\n`;
  const parsed = parser.parseDecks(source).decks[0];
  const exported = parser.serializeDeck(parsed);
  const restored = parser.parseDecks(exported).decks[0];
  assert.deepEqual(
    JSON.parse(JSON.stringify(restored.questions.map(({ question, options, answer, explanation, ref }) => ({ question, options, answer, explanation, ref })))),
    JSON.parse(JSON.stringify(parsed.questions.map(({ question, options, answer, explanation, ref }) => ({ question, options, answer, explanation, ref }))))
  );
  assert.match(exported, /ANSWER: C\nEXPLANATION: Because gamma is stated in the lesson\.\nREF: Lesson 1, slide 3/);
  assert.doesNotMatch(exported, /EXPLANATION:\s*\n|REF:\s*\n/);
});

test('optional BIBLE field round-trips through parse and export', () => {
  const source = `DECK: Bible refs\n\nQ1. First question?\nA. Alpha\nB. Beta\nC. Gamma\nD. Delta\nANSWER: C\nREF: Lesson 1 — 01:00\nBIBLE: Confirmed in lesson and deck: John 3:16 <https://www.esv.org/verses/John+3%3A16/>\n\nQ2. Second question?\nA. Red\nB. Green\nC. Blue\nD. Gold\nANSWER: B\n`;
  const parsed = parser.parseDecks(source);
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.warnings.length, 0);
  assert.equal(parsed.decks[0].questions[0].bible, 'Confirmed in lesson and deck: John 3:16 <https://www.esv.org/verses/John+3%3A16/>');
  assert.equal(parsed.decks[0].questions[1].bible, '');
  const exported = parser.serializeDeck(parsed.decks[0]);
  assert.match(exported, /REF: Lesson 1 — 01:00\nBIBLE: Confirmed in lesson and deck: John 3:16 <https:\/\/www\.esv\.org\/verses\/John\+3%3A16\/>/);
  assert.equal(parser.parseDecks(exported).decks[0].questions[0].bible, 'Confirmed in lesson and deck: John 3:16 <https://www.esv.org/verses/John+3%3A16/>');
});

test('starter BIBLE lines use the documented labels and link every passage directly to ESV', () => {
  const result = parser.parseDecks(starter);
  const withBible = result.decks.flatMap(deck => deck.questions.filter(question => question.bible));
  assert.equal(result.decks.length, deckFiles.length);
  assert.ok(withBible.length >= 700, `expected many BIBLE lines, found ${withBible.length}`);
  assert.ok(result.decks.every(deck => deck.questions.some(question => question.bible)), 'all 12 canonical decks should include linked Bible references');
  withBible.forEach(question => {
    assert.doesNotMatch(question.bible, /\(https?:\/\//, `${question.id} should not expose a URL in parentheses`);
    const segments = question.bible.split(' | ');
    segments.forEach(segment => assert.match(segment, /^(Confirmed in lesson and deck|Also cited in lesson segment|Added from online research): \S/));
    segments.forEach(segment => {
      const body = segment.slice(segment.indexOf(': ') + 2);
      assert.match(body, /^(.+? <https:\/\/www\.esv\.org\/verses\/[^\s>]+>)(; .+? <https:\/\/www\.esv\.org\/verses\/[^\s>]+>)*$/, `every Bible reference needs a direct ESV link: ${body}`);
    });
  });
});

test('generated deck copies match the canonical sources', () => {
  deckFiles.forEach(file => {
    const canonical = fs.readFileSync(path.join(root, 'decks', file), 'utf8');
    const generated = fs.readFileSync(path.join(root, 'dist', 'decks', file), 'utf8');
    assert.equal(generated, canonical, `${file} should match its generated copy`);
  });
});

test('Nationals SOURCE citations parse into source with zero extra-text warnings', () => {
  const nationalsText = fs.readFileSync(path.join(root, 'curricula', 'discipleship-nationals', 'quiz.txt'), 'utf8');
  const result = parser.parseDecks(nationalsText);
  assert.equal(result.errors.length, 0, JSON.stringify(result.errors));
  assert.equal(result.warnings.length, 0, JSON.stringify(result.warnings));
  const themeDeck = result.decks.find(d => /Theme Challenge/i.test(d.title));
  assert.ok(themeDeck, 'expected Theme Challenge deck');
  const sourced = themeDeck.questions.filter(q => /<https?:\/\//.test(q.source));
  assert.equal(sourced.length, 4, `expected 4 SOURCE-cited Nationals questions, got ${sourced.length}`);
});
