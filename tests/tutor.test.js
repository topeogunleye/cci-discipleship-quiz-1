'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const tutor = require('../functions/_lib/tutor.cjs');

const REPO = path.resolve(__dirname, '..');
const MANIFEST_PATH = path.join(REPO, '.pipeline-out/manifest.json');
const ENRICHED_PATH = path.join(REPO, '.pipeline-out/tutor-chunks-enriched.json');
const MIGRATION_PATH = path.join(REPO, 'supabase/migrations/20261222000000_tutor_content_chunks.sql');

if (!fs.existsSync(MANIFEST_PATH)) {
  execFileSync(
    process.execPath,
    [path.join(REPO, 'packages/content-pipeline/dist/cli.js'), '--repo', REPO],
    { cwd: REPO, stdio: 'pipe' },
  );
}
if (!fs.existsSync(ENRICHED_PATH)) {
  execFileSync(
    process.execPath,
    [
      path.join(REPO, 'packages/content-pipeline/dist/ingest-cli.js'),
      '--repo',
      REPO,
      '--provider',
      'local-hash',
      '--dry-run',
    ],
    { cwd: REPO, stdio: 'pipe' },
  );
}

const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
const enriched = JSON.parse(fs.readFileSync(ENRICHED_PATH, 'utf8'));
const validDeckIds = new Set(manifest.decks.map((d) => d.id));

// Build exact lookup of valid (deckId, lessonNumber, timestampStart) triples from pipeline chunks.
const validMomentsByDeckLesson = new Map();
for (const c of enriched.chunks) {
  const key = `${c.deck_id}:${c.lesson_number}`;
  if (!validMomentsByDeckLesson.has(key)) validMomentsByDeckLesson.set(key, new Set());
  validMomentsByDeckLesson.get(key).add(c.timestamp_start);
}

const CACHED_PASSAGES = [
  {
    reference: 'Romans 8:33-34',
    translation: 'ASV',
    text: 'Who shall lay anything to the charge of God’s elect? It is God that justifieth; who is he that condemneth?',
    copyright: 'Public Domain (American Standard Version 1901)',
  },
  {
    reference: 'Isaiah 32:17',
    translation: 'ASV',
    text: 'And the work of righteousness shall be peace; and the effect of righteousness, quietness and confidence for ever.',
    copyright: 'Public Domain (American Standard Version 1901)',
  },
];

const retriever = new tutor.LocalHybridRetriever(
  enriched.chunks,
  enriched.lessonCatalog,
  CACHED_PASSAGES,
);

async function parseSseResponse(response) {
  const text = await response.text();
  const events = [];
  for (const frame of text.split('\n\n')) {
    const trimmed = frame.trim();
    if (!trimmed) continue;
    let event = 'message';
    const dataLines = [];
    for (const line of trimmed.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    if (dataLines.length) {
      events.push({ event, data: JSON.parse(dataLines.join('\n')) });
    }
  }
  return events;
}

test('Supabase migration enables pgvector and creates content_chunks + match_content_chunks', () => {
  const sql = fs.readFileSync(MIGRATION_PATH, 'utf8');
  assert.match(sql, /create extension if not exists vector/i);
  assert.match(sql, /create table if not exists public\.content_chunks/i);
  for (const col of ['deck_id', 'lesson_title', 'timestamp_start', 'scripture_refs', 'embedding']) {
    assert.match(sql, new RegExp(`\\b${col}\\b`, 'i'), `missing column ${col}`);
  }
  assert.match(sql, /using hnsw\s*\(embedding/i);
  assert.match(sql, /using gin\s*\(fts\)/i);
  assert.match(sql, /create or replace function public\.match_content_chunks/i);
  assert.match(sql, /upper\(translation\)\s*<>\s*'ESV'/i);
});

test('Verification: 5 domain queries stream grounded answers with citations resolving to valid deck IDs and timestamps', async () => {
  const endpoint = await import(pathToFileURL(path.join(REPO, 'functions/api/tutor.js')).href);

  const domainQueries = [
    {
      query: 'How does the lesson use the criminal on the cross to explain justification?',
      expectedTopic: /justification/i,
      expectedRef: 'Romans 8:33-34',
    },
    {
      query: 'What does Isaiah 32:17 teach about assurance of salvation?',
      expectedTopic: /assurance/i,
      expectedRef: 'Isaiah 32:17',
    },
    {
      query: 'Why are Nicodemus and Cornelius discussed in the lesson on being born again?',
      expectedTopic: /born again/i,
      expectedRef: null,
    },
    {
      query: 'How does the lesson explain hermeneutics and interpreting the Bible?',
      expectedTopic: /hermeneutics|biblical interpretation/i,
      expectedRef: null,
    },
    {
      query: 'What does the lesson teach about casting out demons and believers authority?',
      expectedTopic: /demons|authority|who are you/i,
      expectedRef: null,
    },
  ];

  for (const tc of domainQueries) {
    const req = new Request('https://study.example.org/api/tutor', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: tc.query, topK: 8 }),
    });
    const res = await endpoint.onRequestPost({ request: req, env: {}, localRetriever: retriever });
    assert.equal(res.status, 200, `Query failed: ${tc.query}`);
    assert.match(res.headers.get('Content-Type') || '', /text\/event-stream/);
    assert.equal(res.headers.get('X-Tutor-Grounded'), '1', `Expected grounded=1 for: ${tc.query}`);

    const events = await parseSseResponse(res);
    const meta = events.find((e) => e.event === 'metadata');
    const tokens = events.filter((e) => e.event === 'token');
    const done = events.find((e) => e.event === 'done');

    assert.ok(meta, 'expected metadata event');
    assert.ok(tokens.length > 0, 'expected streamed token events');
    assert.ok(done, 'expected done event');
    assert.equal(done.data.grounded, true);
    assert.equal(done.data.invalidCitationsStripped.length, 0);
    assert.equal(done.data.ungroundedQuotesBlocked, 0);

    // Every domain answer must include inline [Lesson X · MM:SS] citations resolving to valid deck IDs & timestamps
    const lessonCites = done.data.citations.filter((c) => c.type === 'lesson');
    assert.ok(lessonCites.length >= 1, `Expected lesson citations for: ${tc.query}`);
    assert.match(done.data.answer, /\[Lesson\s+\d+\s*·\s*\d{2,3}:\d{2}\]/);

    for (const lc of lessonCites) {
      assert.ok(validDeckIds.has(lc.deckId), `Invalid deckId ${lc.deckId} for query: ${tc.query}`);
      assert.ok(Number.isInteger(lc.timestampStart) && lc.timestampStart >= 0);
      const validTs = validMomentsByDeckLesson.get(`${lc.deckId}:${lc.lessonNumber}`);
      assert.ok(
        validTs && validTs.has(lc.timestampStart),
        `Timestamp ${lc.timestampStart} not found in deck ${lc.deckId} lesson ${lc.lessonNumber}`,
      );
    }

    assert.match(
      lessonCites.map((c) => c.lessonTitle).join(' '),
      tc.expectedTopic,
      `Expected topic ${tc.expectedTopic} in citations for: ${tc.query}`,
    );

    if (tc.expectedRef) {
      const sCites = done.data.citations.filter((c) => c.type === 'scripture');
      assert.ok(
        sCites.some((s) => s.reference === tc.expectedRef),
        `Expected scripture citation [${tc.expectedRef}] for query: ${tc.query}`,
      );
    }

    // Quiz deck handoff metadata must also point to valid deck IDs
    assert.ok(done.data.quizDecks.length >= 1);
    for (const qd of done.data.quizDecks) {
      assert.ok(validDeckIds.has(qd.deckId), `Invalid quiz deckId ${qd.deckId}`);
    }
  }
});

test('Verification: 2 out-of-scope queries explicitly say transcripts do not cover topic and suggest valid closest lessons', async () => {
  const endpoint = await import(pathToFileURL(path.join(REPO, 'functions/api/tutor.js')).href);

  const outOfScopeQueries = [
    'What is the best recipe for Nigerian jollof rice with smoked turkey?',
    'How do you configure Kubernetes HorizontalPodAutoscaler custom metrics?',
  ];

  for (const query of outOfScopeQueries) {
    const req = new Request('https://study.example.org/api/tutor', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, topK: 8 }),
    });
    const res = await endpoint.onRequestPost({ request: req, env: {}, localRetriever: retriever });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('X-Tutor-Grounded'), '0', `Expected grounded=0 for: ${query}`);

    const events = await parseSseResponse(res);
    const done = events.find((e) => e.event === 'done');
    assert.ok(done);
    assert.equal(done.data.grounded, false);
    assert.match(done.data.answer, /do not cover/i);
    assert.ok(done.data.suggestedLessons.length >= 1, 'must suggest closest related lesson');

    for (const suggestion of done.data.suggestedLessons) {
      assert.ok(validDeckIds.has(suggestion.deckId), `Invalid suggested deckId ${suggestion.deckId}`);
      assert.ok(Number.isInteger(suggestion.timestampStart) && suggestion.timestampStart >= 0);
      assert.match(suggestion.citation, /^\[Lesson\s+\d+\s*·\s*\d{2,3}:\d{2}\]$/);
    }
  }
});

test('Invariant: Zero ungrounded/fabricated scripture quotes and bogus citations are blocked in LLM output', async () => {
  const endpoint = await import(pathToFileURL(path.join(REPO, 'functions/api/tutor.js')).href);

  const req = new Request('https://study.example.org/api/tutor', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: 'How does the lesson use the criminal on the cross to explain justification?',
    }),
  });

  // Mock LLM that mixes one real cached quote + real citation with a fabricated quote & fake citations
  const adversarialLlm = async function* ({ retrieval }) {
    const realChunk = retrieval.chunks[0];
    const realCite = tutor.formatLessonCitation(realChunk.lesson_number, realChunk.timestamp_start);
    yield `Justification is a legal declaration ${realCite} [Lesson 999 · 59:59]. `;
    yield `As cached in [Romans 8:33-34], "Who shall lay anything to the charge of God’s elect? It is God that justifieth". `;
    yield `Also fabricated [Hezekiah 4:12] says "Blessed are the fabricated verses that never existed in any transcript".`;
  };

  const res = await endpoint.onRequestPost({
    request: req,
    env: {},
    localRetriever: retriever,
    llmStreamFn: adversarialLlm,
  });
  const events = await parseSseResponse(res);
  const correction = events.find((e) => e.event === 'correction');
  const done = events.find((e) => e.event === 'done');

  assert.ok(correction, 'expected correction event when LLM fabricated quote/citations');
  assert.ok(done);
  assert.ok(done.data.invalidCitationsStripped.includes('[Lesson 999 · 59:59]'));
  assert.ok(done.data.invalidCitationsStripped.includes('[Hezekiah 4:12]'));
  assert.equal(done.data.ungroundedQuotesBlocked, 1);

  // Real cached quote preserved; fabricated quote removed!
  assert.match(done.data.answer, /Who shall lay anything to the charge of God/);
  assert.doesNotMatch(done.data.answer, /Blessed are the fabricated verses/);
  assert.doesNotMatch(done.data.answer, /Lesson 999/);
  assert.doesNotMatch(done.data.answer, /Hezekiah 4:12/);
});

test('Production adapter: GEMINI_API_KEY streams Gemini SSE tokens and enforces citation lock', async () => {
  const endpoint = await import(pathToFileURL(path.join(REPO, 'functions/api/tutor.js')).href);
  const sample = retriever.retrieve('criminal on the cross justification', { topK: 4 });
  const first = sample.chunks[0];
  const validCite = tutor.formatLessonCitation(first.lesson_number, first.timestamp_start);

  let calledUrl = '';
  let calledApiKey = '';
  const fakeFetcher = async (url, init) => {
    calledUrl = String(url);
    calledApiKey = init && init.headers ? init.headers['x-goog-api-key'] : '';
    const enc = new TextEncoder();
    const sse = [
      `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: `Justification is a legal declaration ${validCite}. ` }] } }] })}\n\n`,
      `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Scripture confirms this in [Romans 8:33-34].' }] } }] })}\n\n`,
    ].join('');
    return new Response(
      new ReadableStream({
        start(c) {
          c.enqueue(enc.encode(sse));
          c.close();
        },
      }),
      { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
    );
  };

  const req = new Request('https://study.example.org/api/tutor', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: 'How does the lesson use the criminal on the cross to explain justification?',
    }),
  });

  const res = await endpoint.onRequestPost({
    request: req,
    env: { GEMINI_API_KEY: 'test-gemini-key', TUTOR_LLM_MODEL: 'gemini-2.5-flash' },
    localRetriever: retriever,
    fetcher: fakeFetcher,
  });

  assert.equal(res.status, 200);
  assert.match(calledUrl, /generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-2\.5-flash:streamGenerateContent\?alt=sse$/);
  assert.equal(calledApiKey, 'test-gemini-key');

  const events = await parseSseResponse(res);
  const done = events.find((e) => e.event === 'done');
  assert.ok(done);
  assert.equal(done.data.grounded, true);
  assert.match(done.data.answer, /Justification is a legal declaration/);
  assert.equal(done.data.invalidCitationsStripped.length, 0);
});

test('Supabase keyword-only ts_rank_cd scores ground valid queries while rejecting out-of-scope queries', async () => {
  const sampleChunk = {
    id: 'c_pg_justification_1',
    chunk_kind: 'transcript',
    deck_id: 'deck_3c5dcd65aed307d2',
    legacy_deck_id: 'd-discipleship-experience-section-1-soteriology',
    lesson_id: 'section-01-justification',
    lesson_number: 5,
    lesson_title: 'Justification',
    source_file: 'transcript/JUSTIFICATION.srt',
    timestamp_start: 564,
    timestamp_end: 590,
    scripture_refs: ['Romans 8:1'],
    content: 'Justification is a legal term declaring the believer righteous by faith in Christ.',
    metadata: {},
    vector_score: 0,
    keyword_score: 0.77,
    hybrid_score: 0.2,
  };

  const fakeFetcher = async (url) => {
    if (String(url).includes('/rpc/match_content_chunks')) {
      return new Response(JSON.stringify([sampleChunk]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify([]), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const env = {
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
  };

  const inScope = await tutor.retrieveHybridFromSupabase({
    query: 'What is justification?',
    env,
    fetcher: fakeFetcher,
  });
  assert.equal(inScope.grounded, true);
  assert.ok(inScope.confidence >= 0.7, `expected high confidence, got ${inScope.confidence}`);

  const outOfScope = await tutor.retrieveHybridFromSupabase({
    query: 'How do you cook Nigerian jollof rice?',
    env,
    fetcher: fakeFetcher,
  });
  assert.equal(outOfScope.grounded, false);
});

test('Upstream Gemini failure (e.g. 404/429) falls back cleanly to grounded synthesis without error event', async () => {
  const endpoint = await import(pathToFileURL(path.join(REPO, 'functions/api/tutor.js')).href);
  let calledUrl = '';
  const failingFetcher = async (url) => {
    calledUrl = String(url);
    return new Response(JSON.stringify({ error: { code: 404, message: 'Model not found' } }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const req = new Request('https://study.example.org/api/tutor', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: 'How does the lesson use the criminal on the cross to explain justification?',
    }),
  });

  const res = await endpoint.onRequestPost({
    request: req,
    env: { GEMINI_API_KEY: 'test-gemini-key' },
    localRetriever: retriever,
    fetcher: failingFetcher,
  });

  assert.equal(res.status, 200);
  assert.match(calledUrl, /models\/gemini-flash-latest:streamGenerateContent\?alt=sse$/);

  const events = await parseSseResponse(res);
  assert.equal(events.some((e) => e.event === 'error'), false, 'should not emit SSE error on fallback');
  const done = events.find((e) => e.event === 'done');
  assert.ok(done);
  assert.equal(done.data.grounded, true);
  assert.equal(done.data.synthesisMode, 'extractive-fallback');
  assert.equal(done.data.fallbackReason, 'upstream-404');
  assert.ok(done.data.answer.length > 40);
  assert.equal(done.data.invalidCitationsStripped.length, 0);
});

test('Gemini Flash requests disable thinking latency and strip thought parts from streamed output', async () => {
  const endpoint = await import(pathToFileURL(path.join(REPO, 'functions/api/tutor.js')).href);
  const retrieved = retriever.retrieve('How does the lesson use the criminal on the cross to explain justification?');
  const first = retrieved.chunks[0];
  const validCite = tutor.formatLessonCitation(first.lesson_number, first.timestamp_start);

  let sentBody = null;
  const geminiFetcher = async (_url, init) => {
    sentBody = JSON.parse(init.body);
    const sseBody = [
      `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Internal chain of thought', thought: true }] } }] })}\n\n`,
      `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: `Justification is a legal declaration ${validCite}.` }] } }] })}\n\n`,
    ].join('');
    return new Response(sseBody, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' },
    });
  };

  const req = new Request('https://study.example.org/api/tutor', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: 'How does the lesson use the criminal on the cross to explain justification?',
    }),
  });

  const res = await endpoint.onRequestPost({
    request: req,
    env: { GEMINI_API_KEY: 'test-gemini-key' },
    localRetriever: retriever,
    fetcher: geminiFetcher,
  });

  assert.equal(res.status, 200);
  assert.deepEqual(sentBody.generationConfig.thinkingConfig, { thinkingBudget: 0 });

  const events = await parseSseResponse(res);
  const done = events.find((e) => e.event === 'done');
  assert.ok(done);
  assert.equal(done.data.synthesisMode, 'llm-stream');
  assert.equal(done.data.fallbackReason, null);
  assert.doesNotMatch(done.data.answer, /Internal chain of thought/);
  assert.match(done.data.answer, /legal declaration/);
});

test('Deck-scoped summary prompts retrieve diverse deck lessons and stay grounded even when FTS returns 0 rows', async () => {
  const deckChunk1 = {
    id: 'c_sot_1',
    chunk_kind: 'quiz-question',
    deck_id: 'deck_3c5dcd65aed307d2',
    legacy_deck_id: 'd-discipleship-experience-section-1-soteriology',
    lesson_id: 'section-01-original-sin',
    lesson_number: 1,
    lesson_title: 'Original Sin',
    source_file: 'decks/section-01-soteriology.txt',
    timestamp_start: 139,
    timestamp_end: 202,
    scripture_refs: ['Romans 5:12'],
    content: 'Explanation: Humanity receives mortality and a tendency to sin from Adam.',
    metadata: {},
  };
  const deckChunk2 = {
    ...deckChunk1,
    id: 'c_sot_2',
    lesson_id: 'section-01-justification',
    lesson_number: 5,
    lesson_title: 'Justification',
    timestamp_start: 303,
    timestamp_end: 367,
    scripture_refs: ['Romans 8:1'],
    content: 'Explanation: Justification is the legal declaration that the believer is not guilty.',
  };

  const fakeFetcher = async (url) => {
    const u = String(url);
    if (u.includes('/rpc/match_content_chunks')) {
      // Simulate Postgres AND-FTS returning 0 rows on a broad "Summarize ..." prompt
      return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.includes('deck_id=eq.deck_3c5dcd65aed307d2')) {
      return new Response(JSON.stringify([deckChunk1, deckChunk2]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (u.includes('chunk_kind=eq.transcript')) {
      return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.includes('/rest/v1/content_chunks')) {
      return new Response(JSON.stringify([deckChunk1]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  const env = { SUPABASE_URL: 'https://fake.supabase.co', SUPABASE_ANON_KEY: 'anon' };

  const summary = await tutor.retrieveHybridFromSupabase({
    query: 'Summarize the key teachings in Discipleship Experience (Section 1) Soteriology',
    deckId: 'deck_3c5dcd65aed307d2',
    env,
    fetcher: fakeFetcher,
  });
  assert.equal(summary.grounded, true);
  assert.equal(summary.chunks.length, 2);
  assert.deepEqual(
    summary.chunks.map((c) => c.lesson_title),
    ['Original Sin', 'Justification'],
  );

  // Out-of-scope query on the same deck still gets rejected, and fallback catalog still finds non-transcript chunks
  const outOfScope = await tutor.retrieveHybridFromSupabase({
    query: 'How do you cook Nigerian jollof rice?',
    deckId: 'deck_3c5dcd65aed307d2',
    env,
    fetcher: fakeFetcher,
  });
  assert.equal(outOfScope.grounded, false);
  assert.equal(outOfScope.closestLessons.length, 1);
  assert.equal(outOfScope.closestLessons[0].lessonTitle, 'Original Sin');
});

test('Transient primary Gemini 503 automatically retries with gemini-flash-lite-latest before extractive fallback', async () => {
  const endpoint = await import(pathToFileURL(path.join(REPO, 'functions/api/tutor.js')).href);
  const retrieved = retriever.retrieve('How does the lesson use the criminal on the cross to explain justification?');
  const first = retrieved.chunks[0];
  const validCite = tutor.formatLessonCitation(first.lesson_number, first.timestamp_start);

  const calledUrls = [];
  const flakyFetcher = async (url) => {
    const u = String(url);
    calledUrls.push(u);
    if (u.includes('models/gemini-flash-latest:')) {
      return new Response(JSON.stringify({ error: { code: 503, message: 'Overloaded' } }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const sseBody = `data: ${JSON.stringify({
      candidates: [{ content: { parts: [{ text: `Justification is by faith alone ${validCite}.` }] } }],
    })}\n\n`;
    return new Response(sseBody, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' },
    });
  };

  const req = new Request('https://study.example.org/api/tutor', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: 'How does the lesson use the criminal on the cross to explain justification?',
    }),
  });

  const res = await endpoint.onRequestPost({
    request: req,
    env: { GEMINI_API_KEY: 'test-gemini-key' },
    localRetriever: retriever,
    fetcher: flakyFetcher,
  });

  assert.equal(res.status, 200);

  const events = await parseSseResponse(res);
  assert.equal(calledUrls.length, 2);
  assert.match(calledUrls[0], /models\/gemini-flash-latest:streamGenerateContent\?alt=sse$/);
  assert.match(calledUrls[1], /models\/gemini-flash-lite-latest:streamGenerateContent\?alt=sse$/);
  const done = events.find((e) => e.event === 'done');
  assert.ok(done);
  assert.equal(done.data.synthesisMode, 'llm-stream');
  assert.equal(done.data.llmModel, 'gemini-flash-lite-latest');
  assert.equal(done.data.fallbackReason, null);
  assert.match(done.data.answer, /by faith alone/);
});

test('Unrelated client-cached Bible passages are filtered out and curly quotes are not doubled', async () => {
  const endpoint = await import(pathToFileURL(path.join(REPO, 'functions/api/tutor.js')).href);
  const req = new Request('https://study.example.org/api/tutor', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: 'How does the lesson use the criminal on the cross to explain justification?',
      cachedPassages: [
        {
          reference: 'Acts 9:23-25',
          translation: 'AMP',
          text: '“After considerable time had passed, the Jews plotted together to kill him.”',
        },
      ],
    }),
  });

  const res = await endpoint.onRequestPost({
    request: req,
    env: {},
    localRetriever: retriever,
  });

  assert.equal(res.status, 200);
  const events = await parseSseResponse(res);
  const done = events.find((e) => e.event === 'done');
  assert.ok(done);
  assert.doesNotMatch(done.data.answer, /Acts 9:23-25/);
  assert.doesNotMatch(done.data.answer, /Cached Scripture Passage/i);
  assert.doesNotMatch(done.data.answer, /"“/);
});

test('Supabase retrieval sends OR-ranked websearch terms while preserving scripture references', async () => {
  let sentBody = null;
  const fakeFetcher = async (url, init) => {
    if (String(url).includes('/rpc/match_content_chunks')) {
      sentBody = JSON.parse(init.body);
      return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  await tutor.retrieveHybridFromSupabase({
    query: 'What does Isaiah 32:17 teach about assurance of salvation?',
    env: { SUPABASE_URL: 'https://fake.supabase.co', SUPABASE_ANON_KEY: 'anon' },
    fetcher: fakeFetcher,
  });

  assert.ok(sentBody);
  assert.match(sentBody.query_text, /"Isaiah 32:17"/);
  assert.match(sentBody.query_text, /\bOR\b/);
  assert.match(sentBody.query_text, /\bassurance\b/);
  assert.doesNotMatch(sentBody.query_text, /\bteach\b/);
});
