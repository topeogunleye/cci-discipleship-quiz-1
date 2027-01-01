'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');
const parser = require(path.join(root, 'js', 'parser.js'));

function toSeconds(ts) {
  const [h, m, s] = ts.split(':').map(Number);
  return h * 3600 + m * 60 + s;
}

function normalizeWords(text) {
  return text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean);
}

test('Triumph30 Hebrews 1-13, 1 Samuel, Genesis, and Psalms curriculum is balanced, verified, and matches video metadata', () => {
  const episodes = JSON.parse(fs.readFileSync(path.join(root, 'curricula', 'triumph30', 'episodes.json'), 'utf8'));
  const deckText = fs.readFileSync(path.join(root, 'curricula', 'triumph30', 'quiz.txt'), 'utf8');
  const parsed = parser.parseDecks(deckText);

  assert.deepEqual(parsed.errors, [], 'Triumph30 quiz.txt must parse without errors');
  assert.equal(episodes.length, 98, 'All 98 Triumph30 sessions (13 Hebrews + 16 1 Samuel + 48 Genesis + 21 Psalms) must be present');
  assert.equal(parsed.decks.length, 98, 'Quiz decks must match all 98 Triumph30 sessions');

  const expectedIds = [
    '_bQAR8NL89M', 'F9mHuvqnZbw', 'Qt8nUXyll4o', 'KKa9iytFdjs', 'mOWf49gEnQA',
    'qLt81bDkpKU', 'oMDdboL-dMc', 'AdkVlMnzj8c', '082E5_tJajI', '45cQEbyOzdo',
    'sEWZTSaHtr8', 'Of0UkWHmzdc', 'mQN1TCLYWjk',
    'bY1pWfZRJpM', 'jZrA6dQf6JA', 'HU5X02lBtMU', 'fmPqgw3dMo4', 'Fit-5njfhJM',
    'aO-2B2rjjVI', 'gBWGFZDSOzI', 'EPHuoFHlGww', 'IG1nmgIBIuc', 'KxTbMAKF6gY',
    'SSmqOvl39TM', '2pg7LAuKR0g', 'Ia3XOR6I3Y8', '5wckHK5wGhU', 'HgWZ3NJXzeM',
    '1CnOTXZDZ78',
    '1LgWxqgFrXQ', 'CCMvlLEkuY0', 'FXjLSWuwpHE', 'EZplesSy6AY', 'xO8YDgLS-mo',
    'w7x4VfK5TG4', 'W2ir2VD5OVc', 'GH5roV8vQbo', '5vBHZ4c2I9Q', 'RXuFjR13jco',
    'w0PRv2_nzAs', 'Y330yfb9wYw', 'eqfED3az0Xw', 'ZulS-IQ99jo', '5LK23iFzwKQ',
    'hijfVmVspi0', 'Jifb0JN5Eys', 'sPIyYE8zk28', 'pO09I1ejxO0', 'FBgzV0YmUtY',
    'xFctjRwkLuk', 'GhF0eQQfHzE', 's0oJqIXjuA8', 'T-SnEfhT3bk', 'VDdBhBLXRis',
    'dyw1SFIoSMo', '64uxJ8aig48', 'mYNOmgEhEbg', 'tDIDHQHcK08', 'mypqXQZ1wFI',
    'V9-WfO2TLHE', 'SafN3VmqOKo', 'gdeI_arx5m4',
    'yx_IBGlgCOY', '7yAbKUA3ucU', 'YcxDpBjpNhc', '2i3aHXInxUU', 'RKLu98KiaSk', 'EeHWeR-eM3M', 'ohO8hePDKqk', 'iGbR8f_68N8', 'Z7mOZXputzk', 'c4KdOwaq_Ms', 'YG-_RyQdots', 'F2AXGty2TpI', 'kVUPlTEzA9A', 'UsNuVm31-ZQ', '3nGwpRWsBxs',
    "2w6nu0E6nRE", "FZMcy4mKteo", "9Hxcb4HyqEE", "I0O4UY650Oo", "s4K4I1xTqLA", "jp6v_FeeeRo", "ePloUKPw0X0", "RIy6phE3iNI", "6toLB9V4qvw", "Yn15GTbz1KU", "BBd2l_b3e_M", "RcPWPeHx-Q0", "D96FIM5xH4c", "KCpHj06hK8o",
    "IcqQ0bIpAzs",
    "xzQTRkY_6Wc", "MFq3a7yk4zU", "g4FV35CHWgs", "WfhLz4wlwes", "6AoSeFQq6mY", "ESkBa9S633Q"
  ];
  const expectedWindows = [
    ['00:24:38', '00:56:00'],
    ['00:18:30', '00:51:25'],
    ['00:19:17', '00:53:30'],
    ['00:16:28', '00:37:00'],
    ['00:20:30', '00:50:00'],
    ['00:20:53', '00:53:10'],
    ['00:22:49', '00:53:00'],
    ['00:24:40', '00:50:00'],
    ['00:22:41', '00:46:00'],
    ['00:23:31', '01:03:10'],
    ['00:18:09', '00:53:48'],
    ['00:24:48', '00:59:00'],
    ['00:19:13', '00:53:38'],
    ['00:00:00', '00:25:15'],
    ['00:00:00', '00:21:27'],
    ['00:00:00', '00:23:38'],
    ['00:00:00', '00:19:26'],
    ['00:00:00', '00:13:54'],
    ['00:00:00', '00:23:50'],
    ['00:00:00', '00:20:18'],
    ['00:00:00', '00:22:09'],
    ['00:00:00', '00:21:59'],
    ['00:00:00', '00:16:25'],
    ['00:00:00', '00:14:23'],
    ['00:00:00', '00:24:29'],
    ['00:00:00', '00:27:21'],
    ['00:00:00', '00:21:25'],
    ['00:00:00', '00:32:42'],
    ['00:00:00', '00:25:16'],
    ['00:38:51', '01:04:27'],
    ['00:27:16', '01:04:38'],
    ['00:21:26', '00:51:57'],
    ['00:23:47', '00:46:57'],
    ['00:24:58', '00:51:19'],
    ['00:25:41', '00:54:27'],
    ['00:26:31', '00:51:00'],
    ['00:31:26', '00:55:07'],
    ['00:19:53', '00:40:19'],
    ['00:26:30', '00:48:30'],
    ['00:31:44', '00:53:10'],
    ['00:25:48', '00:51:35'],
    ['00:24:21', '00:53:53'],
    ['00:23:08', '00:47:06'],
    ['00:20:38', '00:49:10'],
    ['00:21:16', '00:52:03'],
    ['00:27:42', '00:57:43'],
    ['00:25:07', '00:54:37'],
    ['00:20:17', '00:53:40'],
    ['00:25:57', '00:57:00'],
    ['00:25:49', '00:49:20'],
    ['00:21:46', '00:55:46'],
    ['00:24:14', '00:55:10'],
    { 'Part 1': ['00:23:06', '00:48:24'], 'Part 2': ['00:00:00', '00:09:46'] },
    ['00:23:42', '00:59:40'],
    ['00:29:52', '01:03:12'],
    ['00:25:08', '01:00:00'],
    ['00:25:03', '00:56:40'],
    ['00:25:11', '01:00:56'],
    ['00:19:35', '00:50:52'],
    ['00:22:13', '01:03:15'],
    ['00:19:14', '00:35:26'],
    ['00:19:02', '00:40:07'],
    ["00:12:28","00:47:00"],
    ["00:24:10","00:50:44"],
    ["00:22:20","01:00:00"],
    ["00:24:30","01:00:31"],
    ["00:18:00","00:49:30"],
    ["00:17:10","00:44:56"],
    ["00:16:54","00:44:50"],
    ["00:27:53","00:51:51"],
    ["00:20:36","00:50:24"],
    ["00:20:46","00:53:00"],
    ["00:18:55","00:50:30"],
    ["00:21:30","00:57:58"],
    ["00:35:00","01:17:30"],
    ["00:18:42","01:08:36"],
    ["00:24:30","01:04:00"],
    ["00:22:49","00:58:30"],
    ["00:27:07","00:50:51"],
    ["00:27:23","00:57:04"],
    ["00:25:30","00:59:05"],
    ["00:21:30","00:45:00"],
    ["00:17:15","00:33:22"],
    ["00:22:16","00:47:24"],
    ["00:22:13","00:53:10"],
    ["00:27:42","00:48:16"],
    ["00:28:23","01:04:00"],
    ["00:25:25","00:45:28"],
    ["00:25:31","00:48:51"],
    ["00:26:50","00:56:56"],
    ["00:25:28","00:56:07"],
    ["00:24:50","00:43:00"],
    ["00:23:00","00:47:31"],
    ["00:23:44","00:54:20"],
    ["00:17:00","00:37:59"],
    ["00:17:50","00:33:42"],
    ["00:14:20","00:33:15"],
    ["00:14:53","00:35:36"]
  ];

  const overall = { A: 0, B: 0, C: 0, D: 0 };
  const allQuestions = [];
  let total = 0;
  let totalProphetic = 0;
  let longestCorrect = 0;

  parsed.decks.forEach((deck, index) => {
    const [videoId, title, meta] = episodes[index];
    const windowSpec = expectedWindows[index];
    const isSamuel = index >= 13 && index < 29;
    const isGenesis = index >= 29 && index < 77;
    const isPsalm = index >= 77;
    assert.equal(videoId, expectedIds[index], `Session ${index + 1} video ID must match verified stream`);
    assert.equal(deck.title, `(Section ${index + 1}) ${title}`);
    assert.ok(meta && typeof meta === 'object', `Session ${index + 1} must carry metadata`);
    assert.equal(meta.series, isPsalm ? 'Psalms' : isGenesis ? 'Genesis' : isSamuel ? '1 Samuel' : 'Hebrews 1–13');
    const expectedSpeaker = isPsalm
      ? (index >= 92
        ? require('./fixtures/triumph30-psalms-batch2.json')[index - 92].speaker
        : index >= 91
          ? require('./fixtures/triumph30-psalm24.json')[index - 91].speaker
          : require('./fixtures/triumph30-psalms-batch1.json')[index - 77].speaker)
      : index === 17 ? 'Pastor Bisola' : (index === 60 || index === 61) ? 'Pastor Laju Iren' : 'Apostle Emmanuel Iren';
    assert.equal(meta.speaker, expectedSpeaker);
    if (index === 52) assert.deepEqual(meta.parts, { 'Part 1': 'T-SnEfhT3bk', 'Part 2': 'sIVgoLXNs2g' });
    else assert.ok(!meta.parts, `Session ${index + 1} must not carry multi-part metadata`);
    if (isSamuel) {
      assert.equal(meta.playlistId, 'PL9B1HM5dJGraEZhReUyQdfKbbFGuY9nJP');
      assert.ok(deck.questions.length >= 10, `${deck.title} must contain at least 10 questions`);
    } else if (isGenesis || isPsalm) {
      assert.ok(!meta.playlistId);
      assert.ok(deck.questions.length >= 13, `${deck.title} must contain at least 13 questions`);
    } else {
      assert.ok(!meta.playlistId);
      assert.ok(deck.questions.length >= 14, `${deck.title} must contain at least 14 questions`);
    }

    const counts = { A: 0, B: 0, C: 0, D: 0 };
    let bibleStudyCount = 0;
    let propheticCount = 0;

    deck.questions.forEach(question => {
      total++;
      counts[question.answer]++;
      overall[question.answer]++;

      const refMatch = /^(Bible Study|Prophetic Teaching)(?: \((Part [12])\))? — (\d{2}:[0-5]\d:[0-5]\d)$/.exec(question.ref);
      assert.ok(refMatch, `${deck.title} (${question.id}) must carry a valid Bible Study or Prophetic Teaching timestamp: ${question.ref}`);
      if (refMatch[1] === 'Bible Study') bibleStudyCount++;
      else {
        propheticCount++;
        totalProphetic++;
      }

      const part = refMatch[2];
      const ts = refMatch[3];
      let minTs, maxTs;
      if (Array.isArray(windowSpec)) {
        assert.ok(!part, `Session ${index + 1} (${question.id}) must not reference a part`);
        [minTs, maxTs] = windowSpec;
      } else {
        assert.ok(part && windowSpec[part], `Session ${index + 1} (${question.id}) must reference Part 1 or Part 2`);
        [minTs, maxTs] = windowSpec[part];
      }
      const sec = toSeconds(ts);
      assert.ok(sec >= toSeconds(minTs) && sec <= toSeconds(maxTs),
        `Session ${index + 1} (${question.id}) timestamp ${ts} must stay within ${minTs}–${maxTs}`);

      const maxLen = Math.max(...question.options.map(opt => opt.length));
      const answerIdx = ['A', 'B', 'C', 'D'].indexOf(question.answer);
      if (question.options[answerIdx].length === maxLen) longestCorrect++;

      question.options.forEach(opt => {
        assert.doesNotMatch(opt, /\b(?:all|none) of the above\b/i);
      });

      allQuestions.push({ deck: deck.title, id: question.id, tokens: new Set(normalizeWords(question.question)) });
    });

    assert.ok(bibleStudyCount >= (isSamuel ? 6 : (isGenesis || isPsalm) ? 9 : 10), `${deck.title} must include substantive Bible Study questions`);
    assert.ok(propheticCount >= ((isGenesis || isPsalm) ? 2 : 1), `${deck.title} must include in-window Prophetic Teaching questions`);
    for (const letter of ['A', 'B', 'C', 'D']) {
      const pct = (counts[letter] / deck.questions.length) * 100;
      assert.ok(pct > 0 && pct < 50, `${deck.title} letter ${letter} out of range: ${pct.toFixed(1)}%`);
    }
  });

  assert.ok(totalProphetic >= 95, `Total Prophetic Teaching questions too low: ${totalProphetic}`);

  for (const letter of ['A', 'B', 'C', 'D']) {
    const pct = (overall[letter] / total) * 100;
    assert.ok(pct >= 20 && pct <= 30, `Overall ${letter} percentage out of 20-30% band: ${pct.toFixed(1)}%`);
  }
  const longestPct = (longestCorrect / total) * 100;
  assert.ok(longestPct <= 35, `Longest-option-correct rate too high: ${longestPct.toFixed(1)}%`);

  for (let i = 0; i < allQuestions.length; i++) {
    for (let j = i + 1; j < allQuestions.length; j++) {
      const a = allQuestions[i].tokens;
      const b = allQuestions[j].tokens;
      const inter = [...a].filter(x => b.has(x)).length;
      const union = new Set([...a, ...b]).size;
      assert.ok(inter / union <= 0.8, `Near-duplicate questions: ${allQuestions[i].id} vs ${allQuestions[j].id}`);
    }
  }
});

test('built Triumph30 edition stays isolated, supports series filtering and Pastor Bisola credit, and links playlist timestamps properly', () => {
  const vm = require('node:vm');
  const htmlPath = path.join(root, 'dist', 'triumph30', 'index.html');
  const html = fs.readFileSync(htmlPath, 'utf8');
  assert.match(html, /<title>Triumph30 — Study Quiz<\/title>/);
  assert.match(html, /<script type="application\/json" id="triumph30-data">/);
  assert.match(html, /Pastor Bisola/);
  assert.match(html, /Pastor Laju Iren/);
  assert.match(html, /sIVgoLXNs2g/);
  assert.match(html, /PL9B1HM5dJGraEZhReUyQdfKbbFGuY9nJP/);
  assert.doesNotMatch(html, /<script type="application\/json" id="plug-podcast-data">/);
  assert.doesNotMatch(html, /<script type="application\/json" id="discipleship-nationals-data">/);
  assert.doesNotMatch(html, /manifest\.webmanifest/);
  assert.doesNotMatch(html, /supabase\.bundle\.js/);

  const appSource = fs.readFileSync(path.join(root, 'js', 'app.js'), 'utf8');
  assert.match(appSource, /KEY = 'triumph30\.study\.v1'/);
  assert.match(appSource, /triumph30 \? 'triumph30-study-data'/);
  assert.match(appSource, /journey-book-grid/);
  assert.match(appSource, /book-recording-list/);
  assert.match(appSource, /builder-book-group/);
  assert.match(appSource, /progress-book-details/);
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'dist', 'app', 'index.html'), 'utf8'), /<script[^>]*id="triumph30-data"/);

  const episodes = JSON.parse(fs.readFileSync(path.join(root, 'curricula', 'triumph30', 'episodes.json'), 'utf8'));
  const triumph30Data = {
    episodes: Object.fromEntries(episodes.map(([id, title], index) => [`(Section ${index + 1}) ${title}`, id])),
    meta: Object.fromEntries(episodes.map(([, title, meta], index) => [`(Section ${index + 1}) ${title}`, meta || {}]))
  };
  const deckMap = {
    'd-hebrews-1': { id: 'd-hebrews-1', title: `(Section 1) ${episodes[0][1]}` },
    'd-1-samuel-5-6': { id: 'd-1-samuel-5-6', title: `(Section 18) ${episodes[17][1]}` },
    'd-genesis-1': { id: 'd-genesis-1', title: `(Section 30) ${episodes[29][1]}` },
    'd-genesis-25': { id: 'd-genesis-25', title: `(Section 53) ${episodes[52][1]}` }
  };
  const ctx = {
    podcast: null,
    nationals: null,
    triumph30: triumph30Data,
    V: {},
    window: { location: { protocol: 'https:', origin: 'https://study.example' } },
    deck: id => deckMap[id] || deckMap['d-hebrews-1'],
    parseReferenceLinks: () => [],
    esc: s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  };
  vm.createContext(ctx);
  vm.runInContext(appSource.slice(appSource.indexOf('  function youtubeWatchUrl('), appSource.indexOf('  function nativeTicketUrl(')), ctx);

  const bsHtml = ctx.renderReferenceNote({ id: 'q1', ref: 'Bible Study — 00:34:35' }, 'd-hebrews-1');
  assert.match(bsHtml, /<strong>Bible Study:<\/strong>/);
  assert.match(bsHtml, /href="https:\/\/www\.youtube\.com\/watch\?v=_bQAR8NL89M&amp;t=2075"/);
  assert.doesNotMatch(bsHtml, /&amp;list=/);
  assert.match(bsHtml, /Watch on YouTube at 00:34:35/);

  const propHtml = ctx.renderReferenceNote({ id: 'q14', ref: 'Prophetic Teaching — 00:58:25' }, 'd-hebrews-1');
  assert.match(propHtml, /<strong>Prophetic Teaching:<\/strong>/);
  assert.match(propHtml, /href="https:\/\/www\.youtube\.com\/watch\?v=_bQAR8NL89M&amp;t=3505"/);
  assert.match(propHtml, /Watch on YouTube at 00:58:25/);

  const samuelHtml = ctx.renderReferenceNote({ id: 'q1', ref: 'Bible Study — 00:01:28' }, 'd-1-samuel-5-6');
  assert.match(samuelHtml, /<strong>Bible Study:<\/strong>/);
  assert.match(samuelHtml, /href="https:\/\/www\.youtube\.com\/watch\?v=Fit-5njfhJM&amp;list=PL9B1HM5dJGraEZhReUyQdfKbbFGuY9nJP&amp;t=88"/);
  assert.match(samuelHtml, /Watch on YouTube at 00:01:28/);

  const genesisHtml = ctx.renderReferenceNote({ id: 'q1', ref: 'Bible Study — 00:44:07' }, 'd-genesis-1');
  assert.match(genesisHtml, /<strong>Bible Study:<\/strong>/);
  assert.match(genesisHtml, /href="https:\/\/www\.youtube\.com\/watch\?v=1LgWxqgFrXQ&amp;t=2647"/);
  assert.doesNotMatch(genesisHtml, /&amp;list=/);
  assert.match(genesisHtml, /Watch on YouTube at 00:44:07/);

  const part1Html = ctx.renderReferenceNote({ id: 'q1', ref: 'Bible Study (Part 1) — 00:30:23' }, 'd-genesis-25');
  assert.match(part1Html, /href="https:\/\/www\.youtube\.com\/watch\?v=T-SnEfhT3bk&amp;t=1823"/);
  const part2Html = ctx.renderReferenceNote({ id: 'q7', ref: 'Bible Study (Part 2) — 00:01:43' }, 'd-genesis-25');
  assert.match(part2Html, /href="https:\/\/www\.youtube\.com\/watch\?v=sIVgoLXNs2g&amp;t=103"/);
});


test('Genesis Batch 3 keeps approved source windows, transcript anchors, and balanced question design', () => {
  const fixtures = require('./fixtures/triumph30-genesis-batch3.json');
  const text = fs.readFileSync(path.join(root, 'curricula/triumph30/quiz.txt'), 'utf8');
  const decks = parser.parseDecks(text).decks;
  const batch = decks.slice(62, 77);
  assert.equal(batch.length, 15);
  assert.equal(batch.reduce((n, d) => n + d.questions.length, 0), 195);
  assert.doesNotMatch(text.slice(text.indexOf('DECK: (Section 63)')), /[*`]|->|[ \t]+$/m);
  const ranks = [0, 0, 0, 0];
  batch.forEach((deck, i) => {
    const source = fixtures[i];
    assert.equal(deck.questions.length, 13);
    assert.ok(deck.title.includes('Genesis ' + source.chapter + ' '));
    deck.questions.forEach((q, j) => {
      const seconds = toSeconds(q.ref.match(/(\d{2}:\d{2}:\d{2})$/)[1]);
      assert.ok(seconds >= toSeconds(source.window[0]) && seconds <= toSeconds(source.window[1]));
      const anchor = source.evidence[j];
      assert.equal(anchor.question, j + 1);
      assert.ok(Math.abs(seconds - anchor.cueSeconds) <= 15, deck.title + ' ' + q.id);
      assert.doesNotMatch([q.question, ...q.options].join(' ').replace(/\b(?:Proverbs|1 Peter|Acts)\s+\d+:\d+\b/g, ''), /\b\d{1,2}:\d{2}(?::\d{2})?\b/);
      assert.equal(new Set(q.options).size, 4);
      const length = q.options['ABCD'.indexOf(q.answer)].length;
      ranks[q.options.map(s => s.length).sort((a, b) => a - b).indexOf(length)]++;
      const a = new Set(normalizeWords(q.question));
      decks.forEach(other => other.questions.forEach(candidate => {
        if (candidate === q) return;
        const b = new Set(normalizeWords(candidate.question));
        const intersection = [...a].filter(word => b.has(word)).length;
        assert.ok(intersection / new Set([...a, ...b]).size <= 0.75, deck.title + ' ' + q.id + ' duplicates ' + other.title + ' ' + candidate.id);
      }));
    });
  });
  ranks.forEach(n => assert.ok(n / 195 >= 0.20 && n / 195 <= 0.30, 'Answer length ranks: ' + ranks));
});

test('Triumph30 Book Hubs group Hebrews, 1 Samuel, Genesis, and Psalms under 4 Lessons while preserving chapter decks, search, Practice, and Progress', () => {
  const vm = require('node:vm');
  const episodes = JSON.parse(fs.readFileSync(path.join(root, 'curricula', 'triumph30', 'episodes.json'), 'utf8'));
  const deckText = fs.readFileSync(path.join(root, 'curricula', 'triumph30', 'quiz.txt'), 'utf8');
  const parsed = parser.parseDecks(deckText);
  const triumph30Data = {
    series: [...new Set(episodes.map(([, , meta]) => meta && meta.series).filter(Boolean))],
    episodes: Object.fromEntries(episodes.map(([id, title], index) => [`(Section ${index + 1}) ${title}`, id])),
    meta: Object.fromEntries(episodes.map(([, title, meta], index) => [`(Section ${index + 1}) ${title}`, meta || {}]))
  };
  const appSource = fs.readFileSync(path.join(root, 'js', 'app.js'), 'utf8');
  const handlers = {};
  let dialogHtml = '';
  const elements = {
    app: { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] },
    modal: { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] },
    toast: { textContent: '', className: '' },
    'triumph30-data': { textContent: JSON.stringify(triumph30Data) }
  };
  const win = {
    location: { protocol: 'https:', origin: 'https://study.example', pathname: '/triumph30/', search: '', hash: '' },
    history: { pushState() {}, replaceState() {} },
    addEventListener() {},
    DeckParser: parser,
    StudyStorage: require(path.join(root, 'js', 'storage.js')),
    CCITranscripts: require(path.join(root, 'js', 'transcripts.js')),
    MobileStudy: require(path.join(root, 'js', 'mobile-study.js')),
    StudyLogic: require(path.join(root, 'js', 'study.js')),
    CCIAccount: null,
    innerHeight: 844,
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    scrollTo: () => {},
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    indexedDB: null
  };
  const doc = {
    body: { appendChild: n => n, removeChild: n => n },
    getElementById: id => elements[id] || null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener(name, fn) { (handlers[name] ||= []).push(fn); },
    activeElement: null,
    documentElement: { clientWidth: 1280, setAttribute() {}, removeAttribute() {} },
    contains: () => true
  };
  const wrapped = appSource.replace('  boot();', `
    render = function () {};
    openModal = function (html) { window._t30.dialog = html; };
    window._t30 = {
      S: S,
      setV: v => { V = v; },
      setFilter: q => { homeFilter = q; },
      views: views,
      openPracticeCoverage: openPracticeCoverage,
      Routing: Routing,
      dialog: '',
      SEL: SEL,
      triumph30Books: triumph30BookEntries
    };
  `);
  vm.runInNewContext(wrapped, { window: win, document: doc, URL, setTimeout: () => 0, clearTimeout() {} });
  const t30 = win._t30;
  t30.S.decks = parsed.decks.map((d, i) => ({
    id: 'd-' + d.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
    title: d.title,
    cards: d.questions.map((q, j) => ({ id: 'q' + (j + 1), question: q.question, options: q.options, answer: q.answer, ref: q.ref, explanation: q.explanation, bible: q.bible }))
  }));

  t30.setV({ name: 'journey' });
  const journeyHtml = t30.views.journey();
  assert.match(journeyHtml, /4 lessons · 98 sessions · 1349 cards/);
  assert.match(journeyHtml, />Hebrews 1–13</);
  assert.match(journeyHtml, />1 Samuel</);
  assert.match(journeyHtml, />Genesis</);
  assert.match(journeyHtml, />Psalms</);
  assert.match(journeyHtml, /with Pastor Bisola/);
  assert.match(journeyHtml, /with Pastor Laju Iren/);
  assert.equal((journeyHtml.match(/class="chapter-card journey-card journey-book-card/g) || []).length, 4);

  t30.setFilter('Genesis 25');
  const searchHtml = t30.views.journey();
  assert.match(searchHtml, /Matching sessions/);
  assert.match(searchHtml, /The Rehoboth Principle/);

  t30.setV({ name: 'book', id: 'book-genesis' });
  const genesisHtml = t30.views.book();
  assert.match(genesisHtml, /Take whole-book quiz/);
  assert.match(genesisHtml, /Whole-book flashcards/);
  assert.match(genesisHtml, /Watch Part 1/);
  assert.match(genesisHtml, /Watch Part 2/);
  assert.match(genesisHtml, /Pastor Laju Iren/);
  assert.match(genesisHtml, /Genesis 10 and Genesis 40/);

  const parsedBookRoute = t30.Routing.hashToView('#/book/book-genesis');
  assert.equal(parsedBookRoute.name, 'book');
  assert.equal(parsedBookRoute.id, 'book-genesis');
  assert.equal(t30.Routing.viewToHash({ name: 'book', id: 'book-genesis' }), '#/book/book-genesis');

  t30.setV({ name: 'progress' });
  const progressHtml = t30.views.progress();
  assert.match(progressHtml, /<b>4<\/b><span>Lessons<\/span>/);
  assert.match(progressHtml, /progress-book-details/);

  t30.setV({ name: 'practice', practiceMode: 'quiz', practiceMulti: true });
  t30.openPracticeCoverage();
  assert.match(t30.dialog, /builder-book-group/);
  assert.match(t30.dialog, /Select entire book \(13\)/);
});

test('Selected Psalms keep approved source windows, transcript anchors, and balanced question design', () => {
  const fixtures = require('./fixtures/triumph30-psalms-batch1.json');
  const text = fs.readFileSync(path.join(root, 'curricula/triumph30/quiz.txt'), 'utf8');
  const decks = parser.parseDecks(text).decks;
  const batch = decks.slice(77, 91);
  assert.equal(batch.length, 14);
  assert.equal(batch.reduce((n, d) => n + d.questions.length, 0), 182);
  assert.doesNotMatch(text.slice(text.indexOf('DECK: (Section 78)')), /[*`]|->|[ \t]+$/m);
  const ranks = [0, 0, 0, 0];
  batch.forEach((deck, i) => {
    const source = fixtures[i];
    assert.equal(deck.questions.length, 13);
    assert.ok(deck.title.includes('Psalm ' + source.psalm + ' '));
    deck.questions.forEach((q, j) => {
      const seconds = toSeconds(q.ref.match(/(\d{2}:\d{2}:\d{2})$/)[1]);
      assert.ok(seconds >= toSeconds(source.window[0]) && seconds <= toSeconds(source.window[1]));
      const anchor = source.evidence[j];
      assert.equal(anchor.question, j + 1);
      assert.ok(Math.abs(seconds - anchor.cueSeconds) <= 15, deck.title + ' ' + q.id);
      assert.doesNotMatch([q.question, ...q.options].join(' ').replace(/\b(?:[1-3]\s+)?[A-Z][a-z]+\s+\d+:\d+\b/g, ''), /\b\d{1,2}:\d{2}(?::\d{2})?\b/);
      assert.equal(new Set(q.options).size, 4);
      const length = q.options['ABCD'.indexOf(q.answer)].length;
      ranks[q.options.map(s => s.length).sort((a, b) => a - b).indexOf(length)]++;
      const a = new Set(normalizeWords(q.question));
      decks.forEach(other => other.questions.forEach(candidate => {
        if (candidate === q) return;
        const b = new Set(normalizeWords(candidate.question));
        const intersection = [...a].filter(word => b.has(word)).length;
        assert.ok(intersection / new Set([...a, ...b]).size <= 0.75, deck.title + ' ' + q.id + ' duplicates ' + other.title + ' ' + candidate.id);
      }));
    });
  });
  ranks.forEach(n => assert.ok(n / 182 >= 0.20 && n / 182 <= 0.30, 'Answer length ranks: ' + ranks));
});

test('Psalms 25-31 keep approved source windows, transcript anchors, and balanced question design', () => {
  const fixtures = require('./fixtures/triumph30-psalms-batch2.json');
  const episodes = require('../curricula/triumph30/episodes.json');
  const text = fs.readFileSync(path.join(root, 'curricula/triumph30/quiz.txt'), 'utf8');
  const decks = parser.parseDecks(text).decks;
  const batch = decks.slice(92, 98);
  assert.equal(fixtures.length, 6);
  assert.equal(batch.length, 6);
  assert.equal(batch.reduce((n, d) => n + d.questions.length, 0), 78);
  assert.doesNotMatch(text.slice(text.indexOf('DECK: (Section 93)')), /[*`]|->|[ \t]+$/m);
  assert.doesNotMatch(
    text,
    /(?<!Emmanuel )(?<!Laju )(?<!Apostle )(?<!Pastor )\bIren\b/,
    'Never refer to Apostle Emmanuel Iren or Pastor Laju Iren by bare surname "Iren"',
  );
  const ranks = [0, 0, 0, 0];
  const letters = { A: 0, B: 0, C: 0, D: 0 };
  batch.forEach((deck, i) => {
    const source = fixtures[i];
    assert.equal(episodes[92 + i][0], source.id);
    assert.equal(episodes[92 + i][2].series, 'Psalms');
    assert.equal(episodes[92 + i][2].speaker, source.speaker);
    assert.equal(deck.questions.length, 13);
    assert.ok(deck.title.includes('Psalm ' + source.psalm + ' '));
    let prophetic = 0;
    deck.questions.forEach((q, j) => {
      letters[q.answer]++;
      if (/^Prophetic Teaching/.test(q.ref)) prophetic++;
      const seconds = toSeconds(q.ref.match(/(\d{2}:\d{2}:\d{2})$/)[1]);
      assert.ok(seconds >= toSeconds(source.window[0]) && seconds <= toSeconds(source.window[1]), deck.title + ' ' + q.id);
      const anchor = source.evidence[j];
      assert.equal(anchor.question, j + 1);
      assert.ok(Math.abs(seconds - anchor.cueSeconds) <= 15, deck.title + ' ' + q.id);
      assert.ok(q.bible && q.bible.length > 0, deck.title + ' ' + q.id + ' needs Bible references');
      assert.doesNotMatch([q.question, ...q.options].join(' ').replace(/\b(?:[1-3]\s+)?[A-Z][a-z]+\s+\d+:\d+\b/g, ''), /\b\d{1,2}:\d{2}(?::\d{2})?\b/);
      assert.equal(new Set(q.options).size, 4);
      const length = q.options['ABCD'.indexOf(q.answer)].length;
      ranks[q.options.map(s => s.length).sort((a, b) => a - b).indexOf(length)]++;
    });
    assert.ok(prophetic >= 2, deck.title + ' needs Prophetic Teaching questions');
  });
  ranks.forEach(n => assert.ok(n / 78 >= 0.20 && n / 78 <= 0.30, 'Answer length ranks: ' + ranks));
  Object.values(letters).forEach(n => assert.ok(n / 78 >= 0.20 && n / 78 <= 0.30, 'Answer letters: ' + JSON.stringify(letters)));
});

test('Psalm 24 keeps approved source window, transcript anchors, and balanced question design', () => {
  const fs = require('fs');
  const path = require('path');
  const fixture = require('./fixtures/triumph30-psalm24.json');
  const episodes = require('../curricula/triumph30/episodes.json');
  const rawQuiz = fs.readFileSync(path.join(__dirname, '..', 'curricula', 'triumph30', 'quiz.txt'), 'utf8');

  assert.equal(fixture.length, 1);
  const entry = fixture[0];
  assert.equal(episodes[91][0], entry.id);
  assert.equal(episodes[91][2].series, 'Psalms');
  assert.equal(episodes[91][2].speaker, entry.speaker);

  const toSec = (hms) => {
    const parts = hms.split(':').map(Number);
    return parts.length === 3 ? parts[0] * 3600 + parts[1] * 60 + parts[2] : parts[0] * 60 + parts[1];
  };
  const tokenize = (s) => new Set((s.toLowerCase().match(/[a-z0-9']+/g) || []));
  const jaccard = (a, b) => {
    let inter = 0;
    for (const tok of a) if (b.has(tok)) inter++;
    const union = a.size + b.size - inter;
    return union === 0 ? 0 : inter / union;
  };

  const marker = 'DECK: (Section 92)';
  const idx92 = rawQuiz.indexOf(marker);
  assert.ok(idx92 > 0, 'Section 92 deck must exist in quiz.txt');
  const priorText = rawQuiz.slice(0, idx92);
  const sec92Text = rawQuiz.slice(idx92, rawQuiz.indexOf('DECK: (Section 93)'));

  const priorPrompts = [...priorText.matchAll(/^Q\d+\.\s+(.+)$/gm)].map(m => tokenize(m[1]));
  const blocks = sec92Text.trim().split(/\r?\n(?=Q\d+\.)/).filter(b => /^Q\d+\./.test(b));
  assert.equal(blocks.length, 13);
  assert.equal(blocks.length, entry.evidence.length);

  const minSec = toSec(entry.window[0]);
  const maxSec = toSec(entry.window[1]);
  const keys = { A: 0, B: 0, C: 0, D: 0 };
  const ranks = [0, 0, 0, 0];
  let ptCount = 0;
  const localPrompts = [];

  blocks.forEach((block, i) => {
    const lines = block.split(/\r?\n/);
    const prompt = lines.find(l => /^Q\d+\.\s+/.test(l)).replace(/^Q\d+\.\s+/, '');
    const opts = ['A', 'B', 'C', 'D'].map(L => lines.find(l => l.startsWith(L + '. ')).slice(3));
    const ans = lines.find(l => l.startsWith('ANSWER: ')).slice(8).trim();
    const exp = lines.find(l => l.startsWith('EXPLANATION: ')).slice(13);
    const ref = lines.find(l => l.startsWith('REF: ')).slice(5);
    const bible = lines.find(l => l.startsWith('BIBLE: '));

    assert.ok(bible && bible.length > 7, `Q${i + 1} must include BIBLE reference`);
    assert.ok(['A', 'B', 'C', 'D'].includes(ans), `Q${i + 1} invalid answer key`);
    keys[ans]++;
    if (ref.startsWith('Prophetic Teaching')) ptCount++;

    const ev = entry.evidence[i];
    assert.equal(ev.question, i + 1);
    const tsMatch = ref.match(/(\d{2}:\d{2}:\d{2})$/);
    assert.ok(tsMatch, `Q${i + 1} must include HH:MM:SS timestamp in REF`);
    const refSec = toSec(tsMatch[1]);
    assert.equal(refSec, ev.refSeconds);
    assert.ok(refSec >= minSec && refSec <= maxSec, `Q${i + 1} outside approved window`);
    assert.ok(Math.abs(refSec - ev.cueSeconds) <= 15, `Q${i + 1} cue delta exceeded 15s`);

    [prompt, ...opts, exp].forEach(txt => {
      assert.doesNotMatch(txt, /[*`]|->/, `No raw markdown or ASCII arrow in Q${i + 1}`);
      const stripped = txt.replace(/\b(?:[1-3]\s+)?[A-Z][a-z]+\s+\d+:\d+\b/g, '');
      assert.doesNotMatch(stripped, /\b\d{1,2}:\d{2}(?::\d{2})?\b/, `Leaked timestamp in Q${i + 1}`);
    });
    opts.forEach(opt => {
      assert.doesNotMatch(opt, /\b(all|none) of the above\b|\bboth [a-d] and [a-d]\b/i, `Disallowed composite option in Q${i + 1}`);
    });

    const ansIdx = 'ABCD'.indexOf(ans);
    const ansLen = opts[ansIdx].length;
    const rank = opts.filter((o, idx) => idx !== ansIdx && o.length < ansLen).length;
    ranks[rank]++;

    const tokPrompt = tokenize(prompt);
    priorPrompts.forEach((p, j) => {
      assert.ok(jaccard(tokPrompt, p) <= 0.75, `Q${i + 1} too similar to prior Q${j + 1}`);
    });
    localPrompts.forEach((p, j) => {
      assert.ok(jaccard(tokPrompt, p) <= 0.75, `Q${i + 1} too similar to local Q${j + 1}`);
    });
    localPrompts.push(tokPrompt);
  });

  ['A', 'B', 'C', 'D'].forEach(k => assert.ok(keys[k] >= 3, `Unbalanced key ${k}: ${keys[k]}`));
  ranks.forEach(n => assert.ok(n >= 2 && n <= 4, 'Psalm 24 answer length ranks: ' + ranks));
  assert.equal(ptCount, 2);
});
