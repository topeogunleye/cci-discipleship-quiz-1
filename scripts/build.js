'use strict';

const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const outputDir = path.join(root, 'dist');
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
const manifest = JSON.parse(read('decks/manifest.json'));
const deckText = manifest.map(file => read(path.join('decks', file)).replace(/\r\n/g, '\n').trimEnd()).join('\n\n');
const inlineJson = JSON.stringify(deckText).replace(/</g, '\\u003c');
const devotionalsJson = JSON.stringify(JSON.parse(read('content/devotionals.json'))).replace(/</g, '\\u003c');
const lessonVideosJson = JSON.stringify(JSON.parse(read('content/lesson-videos.json'))).replace(/</g, '\\u003c');
const lessonTranscriptsJson = JSON.stringify(JSON.parse(read('content/lesson-transcripts.json'))).replace(/</g, '\\u003c');
let html = read('index.html');

function replaceOnce(source, search, replacement) {
  const index = source.indexOf(search);
  if (index < 0) throw new Error(`Build input is missing ${search}`);
  return source.slice(0, index) + replacement + source.slice(index + search.length);
}

function normalizeTextFile(file) {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const content = fs.readFileSync(file, 'utf8').replace(/[ \t]+$/gm, '');
      fs.writeFileSync(file, content);
      break;
    } catch (e) {
      if (attempt === 4) throw e;
      const start = Date.now();
      while (Date.now() - start < 150) {}
    }
  }
}

function normalizeTextFiles(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) normalizeTextFiles(file);
    else if (/\.(?:m?js|css)$/i.test(entry.name)) normalizeTextFile(file);
  }
}

normalizeTextFile(path.join(root, 'js/supabase.bundle.js'));

html = replaceOnce(html, '<link rel="stylesheet" href="brand.css">', `<style>\n${read('brand.css')}\n</style>`);
// The shared stylesheet is already copied into web/native packages and the
// offline core cache. Keep it external instead of duplicating it in the shell.
// Keep starter-fallback lightweight in dist/index.html to save 1.09 MB of payload bloat
// Decks are loaded dynamically via decks/manifest.json and decks/starter-decks.js
// html = replaceOnce(html, '<script type="application/json" id="starter-fallback">""</script>', `<script type="application/json" id="starter-fallback">${inlineJson}</script>`);
html = replaceOnce(html, '<script type="application/json" id="devotionals-fallback">[]</script>', `<script type="application/json" id="devotionals-fallback">${devotionalsJson}</script>`);
html = replaceOnce(html, '<script type="application/json" id="lesson-videos-fallback">{"schemaVersion":1,"videos":[]}</script>', `<script type="application/json" id="lesson-videos-fallback">${lessonVideosJson}</script>`);
html = replaceOnce(html, '<script type="application/json" id="lesson-transcripts-fallback">{"schemaVersion":1,"transcripts":[]}</script>', `<script type="application/json" id="lesson-transcripts-fallback">${lessonTranscriptsJson}</script>`);
html = replaceOnce(html, '<script src="js/native-bridge.bundle.js"></script>', `<script>\n${read('js/native-bridge.bundle.js')}\n</script>`);
html = replaceOnce(html, '<script src="js/progress-sync.js"></script>', `<script>\n${read('js/progress-sync.js')}\n</script>`);
html = replaceOnce(html, '<script src="js/account.js"></script>', `<script>\n${read('js/account.js')}\n</script>`);
html = replaceOnce(html, '<script src="js/parser.js"></script>', `<script>\n${read('js/parser.js')}\n</script>`);
html = replaceOnce(html, '<script src="js/study.js"></script>', `<script>\n${read('js/study.js')}\n</script>`);
html = replaceOnce(html, '<script src="js/storage.js"></script>', `<script>\n${read('js/storage.js')}\n</script>`);
html = replaceOnce(html, '<script src="js/mobile-study.js"></script>', `<script>\n${read('js/mobile-study.js')}\n</script>`);
html = replaceOnce(html, '<script src="js/transcripts.js"></script>', `<script>\n${read('js/transcripts.js')}\n</script>`);
html = replaceOnce(html, '<script src="js/app.js"></script>', `<script>\n${read('js/app.js')}\n</script>`);

// Copying over an old build otherwise leaves retired feature files deployable.
for (const retired of ['content/sermons', 'content/sermons.json', 'js/sermons.js', 'js/sermons-ui.js', 'js/sermon-audio.js']) {
  fs.rmSync(path.join(outputDir, retired), { recursive: true, force: true });
}
// Raw lesson transcripts are source material. Only the authenticated VTT
// function may serve mapped captions; never leave legacy Markdown/SRT files in
// an output directory reused by a later build.
fs.rmSync(path.join(outputDir, 'transcripts'), { recursive: true, force: true });
fs.mkdirSync(outputDir, { recursive: true });
fs.writeFileSync(path.join(outputDir, 'index.html'), read('landing.html'));
fs.mkdirSync(path.join(outputDir, 'app'), { recursive: true });
// Resolve shared assets at the same origin root. Accounts and browser storage
// keep their existing origin/keys; the native package keeps its root app entry.
fs.writeFileSync(path.join(outputDir, 'app', 'index.html'), html.replace('<head>', '<head>\n<base href="../">'));
const scriptJson = value => JSON.stringify(value).replace(/</g, '\\u003c');
const parseDecks = require('../js/parser.js').parseDecks;
const STANDALONE_SCRIPTS = ['native-bridge.bundle.js', 'parser.js', 'study.js', 'storage.js', 'progress-sync.js', 'account.js', 'mobile-study.js', 'transcripts.js', 'app.js'];

function buildStandaloneEdition({ slug, title, description, dataId, data, deckText }) {
  const dir = path.join(outputDir, slug);
  fs.mkdirSync(dir, { recursive: true });
  let editionHtml = read('index.html')
    .replace('<head>', '<head>\n<base href="../">')
    .replace(/<meta name="description"[^>]+>/, `<meta name="description" content="${description}">`)
    .replace('<title>Disciple — Study Decks</title>', `<title>${title}</title>`)
    .replace('<link rel="manifest" href="manifest.webmanifest">', '')
    .replace('<script src="js/supabase.bundle.js"></script>', '');
  editionHtml = replaceOnce(editionHtml, '<script type="application/json" id="starter-fallback">""</script>',
    `<script type="application/json" id="starter-fallback">${scriptJson(deckText)}</script>\n<script type="application/json" id="${dataId}">${scriptJson(data)}</script>`);
  for (const file of STANDALONE_SCRIPTS) {
    editionHtml = replaceOnce(editionHtml, `<script src="js/${file}"></script>`, `<script>\n${read('js/' + file)}\n</script>`);
  }
  fs.writeFileSync(path.join(dir, 'index.html'), editionHtml.replace(/[ \t]+$/gm, ''));
}

const podcastDeckText = read('curricula/plug-podcast/quiz.txt');
const podcastEpisodes = JSON.parse(read('curricula/plug-podcast/episodes.json'));
const podcastDecks = parseDecks(podcastDeckText);
const podcastData = {
  playlistId: 'PLjFKP_xkron9INbBXPi2NxhB49Zvp57YT',
  episodes: Object.fromEntries(podcastEpisodes.map(([id, title], index) => [`(Section ${index + 1}) ${title}`, id]))
};
if (podcastDecks.errors.length || podcastDecks.decks.length !== podcastEpisodes.length ||
    podcastDecks.decks.some(deck => !deck.questions.length || !/^[A-Za-z0-9_-]{11}$/.test(podcastData.episodes[deck.title] || ''))) {
  throw new Error('Plug Podcast decks must match the episode list and contain valid questions');
}
buildStandaloneEdition({
  slug: 'plug-podcast',
  title: 'Plug Podcast — Study Quiz',
  description: 'Study Apostle Stephanie Ike Okafor’s Plug Podcast with episode quizzes and flashcards.',
  dataId: 'plug-podcast-data',
  data: podcastData,
  deckText: podcastDeckText
});
const nationalsDeckText = read('curricula/discipleship-nationals/quiz.txt');
const nationalsEdition = JSON.parse(read('curricula/discipleship-nationals/edition.json'));
const nationalsDecks = parseDecks(nationalsDeckText);
if (nationalsDecks.errors.length || nationalsDecks.decks.length !== 3 ||
    nationalsDecks.decks[0].questions.length !== 32 || nationalsDecks.decks[1].questions.length !== 16 ||
    nationalsDecks.decks[2].questions.length !== 7 ||
    !/^[A-Za-z0-9_-]{11}$/.test(nationalsEdition.videoId || '')) {
  throw new Error('Discipleship Nationals must contain 32 Round 1, 16 Round 2, and 7 Theme Challenge questions and a valid video ID');
}
buildStandaloneEdition({
  slug: 'discipleship-nationals',
  title: 'Discipleship Nationals — Study Quiz',
  description: 'Study the Discipleship Nationals quiz rounds with multiple-choice questions and flashcards.',
  dataId: 'discipleship-nationals-data',
  data: { videoId: nationalsEdition.videoId },
  deckText: nationalsDeckText
});
const triumph30DeckText = read('curricula/triumph30/quiz.txt');
const triumph30Episodes = JSON.parse(read('curricula/triumph30/episodes.json'));
const triumph30Decks = parseDecks(triumph30DeckText);
const triumph30Data = {
  series: [...new Set(triumph30Episodes.map(([, , meta]) => meta && meta.series).filter(Boolean))],
  episodes: Object.fromEntries(triumph30Episodes.map(([id, title], index) => [`(Section ${index + 1}) ${title}`, id])),
  meta: Object.fromEntries(triumph30Episodes.map(([, title, meta], index) => [`(Section ${index + 1}) ${title}`, meta || {}]))
};
if (triumph30Decks.errors.length || triumph30Decks.decks.length !== triumph30Episodes.length ||
    triumph30Decks.decks.some(deck => !deck.questions.length || !/^[A-Za-z0-9_-]{11}$/.test(triumph30Data.episodes[deck.title] || ''))) {
  throw new Error('Triumph30 decks must match the episode list and contain valid questions');
}
buildStandaloneEdition({
  slug: 'triumph30',
  title: 'Triumph30 — Study Quiz',
  description: 'Study Triumph30 Morning Devotion Bible Study and Prophetic Teaching series (Hebrews 1–13, 1 Samuel, Genesis, and Psalms) with quizzes and flashcards.',
  dataId: 'triumph30-data',
  data: triumph30Data,
  deckText: triumph30DeckText
});
for (const file of ['manifest.webmanifest', 'service-worker.js', 'offline.html', '404.html', 'robots.txt', 'sitemap.xml', 'favicon.ico', 'style.css', 'brand.css', '_headers']) {
  if (file === 'favicon.ico') {
    fs.copyFileSync(path.join(root, file), path.join(outputDir, file));
  } else {
    fs.writeFileSync(path.join(outputDir, file), read(file));
  }
}
for (const directory of ['decks', 'icons', 'content', 'js']) {
  fs.cpSync(path.join(root, directory), path.join(outputDir, directory), { recursive: true });
}
const starterDecksJs = `window.CCI_STARTER_DECKS = ${inlineJson};\n`;
fs.writeFileSync(path.join(root, 'decks', 'starter-decks.js'), starterDecksJs);
fs.writeFileSync(path.join(outputDir, 'decks', 'starter-decks.js'), starterDecksJs);
require('./lesson-transcripts.js').writeLessonTranscripts(root);
normalizeTextFile(path.join(outputDir, 'style.css'));
normalizeTextFiles(path.join(outputDir, 'js'));
// Capacitor still opens directly into the offline study app, without web-only
// routing or a landing page. This generated output is not deployed to Pages.
const nativeOutputDir = path.join(root, 'dist-native');
fs.mkdirSync(nativeOutputDir, { recursive: true });
for (const directory of ['decks', 'icons', 'content', 'js']) {
  fs.cpSync(path.join(outputDir, directory), path.join(nativeOutputDir, directory), { recursive: true });
}
for (const file of ['favicon.ico', 'style.css', 'brand.css', 'offline.html']) {
  fs.copyFileSync(path.join(outputDir, file), path.join(nativeOutputDir, file));
}
fs.writeFileSync(path.join(nativeOutputDir, 'index.html'), html);
const nativeManifest = JSON.parse(read('manifest.webmanifest'));
nativeManifest.start_url = './';
fs.writeFileSync(path.join(nativeOutputDir, 'manifest.webmanifest'), JSON.stringify(nativeManifest, null, 2) + '\n');
fs.writeFileSync(path.join(nativeOutputDir, 'service-worker.js'), read('service-worker.js').replace(/^  '(?:app|plug-podcast|discipleship-nationals|triumph30)\/',\r?\n/gm, ''));
fs.writeFileSync(path.join(outputDir, 'offline.html'), read('offline.html').replace('href="./"', 'href="./app/"'));
console.log(`Built public landing, core, Plug Podcast, Discipleship Nationals, Triumph30, and native apps (${Buffer.byteLength(html)} bytes)`);
