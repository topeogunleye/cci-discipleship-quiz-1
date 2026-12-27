'use strict';

// Citation-locked hybrid RAG study tutor core logic.
// Shared by Cloudflare Pages Function (functions/api/tutor.js) and Node/Vitest test suites.

const EMBEDDING_DIM = 1536;
const BM25_K1 = 1.2;
const BM25_B = 0.75;
const RRF_K = 60;

const STOPWORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'of', 'with',
  'by', 'from', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had',
  'do', 'does', 'did', 'will', 'would', 'shall', 'should', 'may', 'might', 'can', 'could',
  'this', 'that', 'these', 'those', 'it', 'its', 'they', 'them', 'their', 'we', 'us', 'our',
  'you', 'your', 'he', 'him', 'his', 'she', 'her', 'i', 'me', 'my', 'not', 'no', 'so', 'as',
  'if', 'then', 'than', 'about', 'into', 'what', 'which', 'who', 'whom', 'how', 'why', 'when',
  'where', 'there', 'here', 'just', 'like', 'know', 'also', 'very', 'more', 'most', 'some',
  'lesson', 'lessons', 'teach', 'teaches', 'explain', 'explains', 'say', 'says', 'does',
  'discussed', 'using', 'use', 'mean', 'means', 'best', 'good',
]);

const BIBLE_BOOK_LIST = [
  'Song of Solomon', 'Song of Songs',
  '1 Thessalonians', '2 Thessalonians',
  '1 Corinthians', '2 Corinthians',
  '1 Chronicles', '2 Chronicles',
  'Deuteronomy', 'Ecclesiastes', 'Philippians', 'Lamentations', 'Revelation',
  '1 Timothy', '2 Timothy', 'Colossians', '1 Samuel', '2 Samuel',
  'Ephesians', 'Galatians', 'Leviticus', 'Nehemiah', 'Proverbs',
  'Habakkuk', 'Zephaniah', 'Zechariah', 'Jeremiah', 'Philemon',
  '1 Kings', '2 Kings', '1 Peter', '2 Peter', 'Ezekiel',
  'Genesis', 'Hebrews', 'Malachi', 'Matthew', 'Numbers', 'Obadiah',
  '1 John', '2 John', '3 John', 'Daniel', 'Exodus', 'Esther', 'Haggai',
  'Isaiah', 'Joshua', 'Judges', 'Psalms', 'Psalm', 'Romans',
  'Hosea', 'James', 'Jonah', 'Micah', 'Nahum', 'Titus',
  'Acts', 'Amos', 'Ezra', 'Joel', 'John', 'Jude', 'Luke', 'Mark', 'Ruth', 'Job',
];

const BOOK_CANONICAL = new Map(
  BIBLE_BOOK_LIST.map((b) => [
    b.toLowerCase(),
    b === 'Psalms' ? 'Psalm' : b === 'Song of Songs' ? 'Song of Solomon' : b,
  ]),
);

const BOOK_PATTERN = BIBLE_BOOK_LIST.map((b) => b.replace(/\s+/g, '\\s+')).join('|');
const SCRIPTURE_CITATION_RE = new RegExp(
  `\\[(${BOOK_PATTERN})\\s+(\\d{1,3}:\\d{1,3}(?:\\s*[–—-]\\s*\\d{1,3})?)\\]`,
  'gi',
);
const SCRIPTURE_TEXT_RE = new RegExp(
  `\\b(${BOOK_PATTERN})\\s+(\\d{1,3})\\s*:\\s*(\\d{1,3}(?:\\s*[–—-]\\s*\\d{1,3})?)`,
  'gi',
);
const GENERIC_SCRIPTURE_CITATION_RE =
  /\[((?:[1-3]\s+)?[A-Za-z][A-Za-z\s]{1,28}?)\s+(\d{1,3}:\d{1,3}(?:\s*[–—-]\s*\d{1,3})?)\]/g;
const LESSON_CITATION_RE = /\[Lesson\s+(\d+)\s*[·•\-:]\s*(\d{1,3}):(\d{2})\]/gi;
const DECK_OVERVIEW_RE =
  /\b(?:summarize|summarise|summary|overview|key\s+teachings?|main\s+(?:points?|themes?|ideas?)|takeaways?|recap|highlights?|what\s+(?:is|are)\s+(?:this|the)\s+(?:deck|lesson|section|chapter)\s+(?:about|covering|teaching))\b/i;

function isDeckOverviewQuery(query) {
  return DECK_OVERVIEW_RE.test(String(query || ''));
}

function selectDiverseDeckChunks(deckChunks, limit = 8) {
  if (!Array.isArray(deckChunks) || deckChunks.length === 0) return [];
  const lim = Math.max(1, Math.min(Number(limit) || 8, 24));
  const sorted = [...deckChunks].sort(
    (a, b) =>
      (a.lesson_number || 0) - (b.lesson_number || 0) ||
      (a.timestamp_start || 0) - (b.timestamp_start || 0),
  );
  const picked = [];
  const pickedIds = new Set();
  const seenLessons = new Set();

  // First pass: pick one representative chunk per distinct lesson across the deck.
  for (const c of sorted) {
    if (!c || pickedIds.has(c.id)) continue;
    const lessonKey = String(c.lesson_id || c.lesson_title || c.lesson_number || c.id);
    if (seenLessons.has(lessonKey)) continue;
    seenLessons.add(lessonKey);
    pickedIds.add(c.id);
    picked.push(c);
    if (picked.length >= lim) return picked;
  }

  // Second pass: fill remaining slots chronologically.
  for (const c of sorted) {
    if (!c || pickedIds.has(c.id)) continue;
    pickedIds.add(c.id);
    picked.push(c);
    if (picked.length >= lim) break;
  }
  return picked;
}

function formatTimestamp(seconds) {
  const safe = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function parseTimestamp(mmss) {
  const m = /^(\d{1,3}):(\d{2})$/.exec(String(mmss || '').trim());
  if (!m) return null;
  const mins = Number(m[1]);
  const secs = Number(m[2]);
  if (secs > 59) return null;
  return mins * 60 + secs;
}

function formatLessonCitation(lessonNumber, timestampStart) {
  return `[Lesson ${lessonNumber} · ${formatTimestamp(timestampStart)}]`;
}

function normalizeScriptureRef(ref) {
  if (typeof ref !== 'string') return '';
  const trimmed = ref.trim().replace(/\s+/g, ' ').replace(/[–—]/g, '-');
  const m = new RegExp(`^(${BOOK_PATTERN})\\s+(\\d{1,3})\\s*:\\s*(\\d{1,3}(?:-\\d{1,3})?)$`, 'i').exec(trimmed);
  if (!m) return trimmed;
  const canonicalBook = BOOK_CANONICAL.get(m[1].toLowerCase().replace(/\s+/g, ' ')) || m[1];
  return `${canonicalBook} ${Number(m[2])}:${m[3].replace(/\s+/g, '')}`;
}

function extractScriptureRefsFromText(text) {
  if (typeof text !== 'string' || !text) return [];
  const refs = new Set();
  for (const m of text.matchAll(SCRIPTURE_TEXT_RE)) {
    const normalized = normalizeScriptureRef(`${m[1]} ${m[2]}:${m[3]}`);
    if (normalized) refs.add(normalized);
  }
  return [...refs];
}

function stemLite(word) {
  if (word.length <= 4) return word;
  return word.replace(/(?:ing|tion|sion|ment|ness|able|ible|ally|ed|es|s)$/i, '') || word;
}

function tokenize(text, { dropStopwords = false } = {}) {
  const raw = String(text || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2);
  if (!dropStopwords) return raw;
  return raw.filter((t) => !STOPWORDS.has(t));
}

function fnv1a32(str, seed = 2166136261) {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

function computeLocalHashEmbedding(text, dim = EMBEDDING_DIM) {
  const vec = new Float64Array(dim);
  const tokens = tokenize(text, { dropStopwords: true });

  const addFeature = (feat, weight) => {
    const h = fnv1a32(feat);
    const idx = h % dim;
    const sign = (fnv1a32(feat, 0x811c9dc5 ^ 0x9e3779b9) & 1) === 0 ? 1 : -1;
    vec[idx] += sign * weight;
  };

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const stem = stemLite(tok);
    addFeature(`w:${tok}`, 2.0);
    if (stem !== tok) addFeature(`s:${stem}`, 1.5);
    if (i + 1 < tokens.length) {
      addFeature(`b:${stem}_${stemLite(tokens[i + 1])}`, 1.25);
    }
    if (tok.length >= 4) {
      for (let j = 0; j <= tok.length - 3; j++) {
        addFeature(`c:${tok.slice(j, j + 3)}`, 0.35);
      }
    }
  }

  let normSq = 0;
  for (let i = 0; i < dim; i++) normSq += vec[i] * vec[i];
  const norm = Math.sqrt(normSq);
  const out = new Array(dim);
  for (let i = 0; i < dim; i++) {
    out[i] = norm > 0 ? vec[i] / norm : 0;
  }
  return out;
}

function dotProduct(a, b) {
  const len = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < len; i++) sum += a[i] * b[i];
  return sum;
}

// ---------------------------------------------------------------------------
// Local Hybrid Retriever (Okapi BM25 + 1536-dim Cosine Vector Similarity + RRF)
// ---------------------------------------------------------------------------

class LocalHybridRetriever {
  constructor(chunks, lessonCatalog = [], cachedBiblePassages = []) {
    this.chunks = Array.isArray(chunks) ? chunks : [];
    this.lessonCatalog = Array.isArray(lessonCatalog) ? lessonCatalog : [];
    this.cachedBiblePassages = new Map();
    for (const p of cachedBiblePassages || []) {
      if (p && p.reference && p.text && String(p.translation || '').toUpperCase() !== 'ESV') {
        this.cachedBiblePassages.set(normalizeScriptureRef(p.reference), p);
      }
    }

    // Build BM25 inverted index and lazy/cached embeddings.
    this.postings = new Map();
    this.docLens = new Uint32Array(this.chunks.length);
    this.vectors = new Array(this.chunks.length);
    let totalLen = 0;

    for (let i = 0; i < this.chunks.length; i++) {
      const c = this.chunks[i];
      const refsText = Array.isArray(c.scripture_refs) ? c.scripture_refs.join(' ') : '';
      const indexed = `${c.lesson_title || ''} ${c.lesson_title || ''} ${refsText} ${refsText} ${c.content || ''}`;
      const tokens = tokenize(indexed);
      this.docLens[i] = tokens.length;
      totalLen += tokens.length;

      const tf = new Map();
      for (const tok of tokens) {
        tf.set(tok, (tf.get(tok) || 0) + 1);
        const st = stemLite(tok);
        if (st !== tok) tf.set(`~${st}`, (tf.get(`~${st}`) || 0) + 1);
      }
      for (const [term, count] of tf) {
        let list = this.postings.get(term);
        if (!list) {
          list = [];
          this.postings.set(term, list);
        }
        list.push([i, count]);
      }

      if (Array.isArray(c.embedding) && c.embedding.length === EMBEDDING_DIM) {
        this.vectors[i] = c.embedding;
      } else {
        this.vectors[i] = null; // computed lazily on candidates to keep startup instant
      }
    }
    this.avgdl = this.chunks.length > 0 ? totalLen / this.chunks.length : 1;
  }

  getVector(index) {
    if (!this.vectors[index]) {
      const c = this.chunks[index];
      const refsText = Array.isArray(c.scripture_refs) ? c.scripture_refs.join(', ') : '';
      this.vectors[index] = computeLocalHashEmbedding(
        `${c.lesson_title || ''}\n${refsText}\n${c.content || ''}`,
      );
    }
    return this.vectors[index];
  }

  bm25Scores(query, filterDeckId) {
    const qTokens = tokenize(query, { dropStopwords: true });
    const rawTokens = qTokens.length ? qTokens : tokenize(query);
    if (!rawTokens.length || !this.chunks.length) return new Map();

    const qRefs = new Set(extractScriptureRefsFromText(query).map(normalizeScriptureRef));
    const n = this.chunks.length;
    const scores = new Map();

    const queryTerms = [];
    for (const tok of rawTokens) {
      queryTerms.push({ term: tok, weight: 1.0 });
      const st = stemLite(tok);
      if (st !== tok) queryTerms.push({ term: `~${st}`, weight: 0.45 });
    }

    for (const { term, weight } of queryTerms) {
      const list = this.postings.get(term);
      if (!list) continue;
      const df = list.length;
      const idf = Math.log((n - df + 0.5) / (df + 0.5) + 1.0);
      for (const [docIdx, tf] of list) {
        if (filterDeckId && this.chunks[docIdx].deck_id !== filterDeckId) continue;
        const dl = this.docLens[docIdx];
        const s =
          weight *
          idf *
          ((tf * (BM25_K1 + 1)) / (tf + BM25_K1 * (1 - BM25_B + BM25_B * (dl / this.avgdl))));
        scores.set(docIdx, (scores.get(docIdx) || 0) + s);
      }
    }

    // Exact scripture reference match bonus
    if (qRefs.size > 0) {
      for (let i = 0; i < this.chunks.length; i++) {
        const c = this.chunks[i];
        if (filterDeckId && c.deck_id !== filterDeckId) continue;
        const refs = Array.isArray(c.scripture_refs) ? c.scripture_refs : [];
        if (refs.some((r) => qRefs.has(normalizeScriptureRef(r)))) {
          scores.set(i, (scores.get(i) || 0) + 8.0);
        }
      }
    }

    return scores;
  }

  retrieve(query, { topK = 8, filterDeckId = null, vectorWeight = 0.6, keywordWeight = 0.4 } = {}) {
    const lim = Math.max(1, Math.min(Number(topK) || 8, 24));
    const kwMap = this.bm25Scores(query, filterDeckId);
    const kwSorted = [...kwMap.entries()].sort((a, b) => b[1] - a[1]);
    const topKwSlice = kwSorted.slice(0, Math.max(lim * 12, 80));

    const qVec = computeLocalHashEmbedding(query);

    // Candidate pool for vector scoring: top BM25 candidates + sampled coverage if BM25 pool is small.
    const candidateIndices = new Set(topKwSlice.map(([idx]) => idx));
    if (candidateIndices.size < 60) {
      const stride = Math.max(1, Math.floor(this.chunks.length / 200));
      for (let i = 0; i < this.chunks.length; i += stride) {
        if (!filterDeckId || this.chunks[i].deck_id === filterDeckId) {
          candidateIndices.add(i);
        }
      }
    }

    const vecScored = [];
    for (const idx of candidateIndices) {
      const vScore = Math.max(0, dotProduct(qVec, this.getVector(idx)));
      if (vScore > 0) vecScored.push([idx, vScore]);
    }
    vecScored.sort((a, b) => b[1] - a[1]);

    const kwRank = new Map();
    const maxKw = topKwSlice.length > 0 ? topKwSlice[0][1] : 1;
    topKwSlice.forEach(([idx], rank) => kwRank.set(idx, rank + 1));

    const vecRank = new Map();
    const vecMap = new Map();
    vecScored.slice(0, Math.max(lim * 12, 80)).forEach(([idx, score], rank) => {
      vecRank.set(idx, rank + 1);
      vecMap.set(idx, score);
    });

    const fusedIds = new Set([...kwRank.keys(), ...vecRank.keys()]);
    const fused = [];
    for (const idx of fusedIds) {
      const vr = vecRank.get(idx);
      const kr = kwRank.get(idx);
      const vScore = vecMap.get(idx) || 0;
      const kScore = kwMap.get(idx) || 0;
      const kNorm = maxKw > 0 ? kScore / maxKw : 0;
      const hybrid =
        (vr ? vectorWeight / (RRF_K + vr) : 0) +
        (kr ? keywordWeight / (RRF_K + kr) : 0) +
        vScore * vectorWeight * 0.25 +
        kNorm * keywordWeight * 0.25;
      fused.push({
        ...this.chunks[idx],
        vector_score: Number(vScore.toFixed(6)),
        keyword_score: Number(kScore.toFixed(6)),
        hybrid_score: Number(hybrid.toFixed(6)),
      });
    }

    fused.sort(
      (a, b) =>
        b.hybrid_score - a.hybrid_score ||
        (a.lesson_number || 0) - (b.lesson_number || 0) ||
        (a.timestamp_start || 0) - (b.timestamp_start || 0),
    );

    let results = fused.slice(0, lim);
    let deckOverviewMatch = false;
    if (filterDeckId && isDeckOverviewQuery(query)) {
      const deckChunks = this.chunks.filter((c) => c.deck_id === filterDeckId);
      if (deckChunks.length > 0) {
        results = selectDiverseDeckChunks(deckChunks, lim).map((c) => ({
          ...c,
          vector_score: 0,
          keyword_score: 0,
          hybrid_score: 0.85,
        }));
        deckOverviewMatch = true;
      }
    }
    const grounding = assessGrounding(query, results, this.lessonCatalog, this.chunks, {
      deckOverviewMatch,
    });

    // Collect any cached Bible passages matching scripture refs in retrieved chunks.
    const matchedPassages = [];
    const seenRef = new Set();
    for (const r of results) {
      for (const ref of r.scripture_refs || []) {
        const norm = normalizeScriptureRef(ref);
        if (seenRef.has(norm)) continue;
        const hit = this.cachedBiblePassages.get(norm);
        if (hit) {
          seenRef.add(norm);
          matchedPassages.push(hit);
        }
      }
    }

    return {
      chunks: results,
      cachedPassages: matchedPassages,
      grounded: grounding.grounded,
      confidence: grounding.confidence,
      termCoverage: grounding.termCoverage,
      closestLessons: grounding.closestLessons,
    };
  }
}

// ---------------------------------------------------------------------------
// Out-of-scope & grounding detection
// ---------------------------------------------------------------------------

function pickClosestLessons(chunks, lessonCatalog, allChunks = [], maxLessons = 3) {
  const seen = new Set();
  const out = [];

  for (const c of chunks || []) {
    if (!c || !c.deck_id || c.deck_id === 'bible-cache') continue;
    const key = `${c.deck_id}:${c.lesson_number}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      deckId: c.deck_id,
      lessonId: c.lesson_id,
      lessonNumber: c.lesson_number,
      lessonTitle: c.lesson_title,
      timestampStart: c.timestamp_start || 0,
      citation: formatLessonCitation(c.lesson_number, c.timestamp_start || 0),
    });
    if (out.length >= maxLessons) return out;
  }

  for (const l of lessonCatalog || []) {
    const key = `${l.deck_id}:${l.lesson_number}`;
    if (seen.has(key)) continue;
    seen.add(key);
    // Find earliest real timestamp for this lesson in allChunks if available.
    const matchingChunk = allChunks.find(
      (c) => c.deck_id === l.deck_id && c.lesson_number === l.lesson_number,
    );
    const ts = matchingChunk ? matchingChunk.timestamp_start || 0 : 0;
    out.push({
      deckId: l.deck_id,
      lessonId: l.lesson_id,
      lessonNumber: l.lesson_number,
      lessonTitle: l.lesson_title,
      timestampStart: ts,
      citation: formatLessonCitation(l.lesson_number, ts),
    });
    if (out.length >= maxLessons) return out;
  }

  return out;
}

function assessGrounding(
  query,
  retrievedChunks,
  lessonCatalog = [],
  allChunks = [],
  { keywordScale = 'bm25', deckOverviewMatch = false } = {},
) {
  const contentTerms = [...new Set(tokenize(query, { dropStopwords: true }))];
  const qRefs = extractScriptureRefsFromText(query).map(normalizeScriptureRef);
  const closestLessons = pickClosestLessons(retrievedChunks, lessonCatalog, allChunks, 3);

  if (!retrievedChunks || retrievedChunks.length === 0) {
    return { grounded: false, confidence: 0, termCoverage: 0, closestLessons };
  }

  if (deckOverviewMatch) {
    return {
      grounded: true,
      confidence: 0.88,
      termCoverage: 1,
      closestLessons,
    };
  }

  const topSlice = retrievedChunks.slice(0, 5);
  const retrievedRefs = new Set();
  let bestChunkMatched = 0;
  let bestChunkStrongHits = 0;

  for (const c of topSlice) {
    const text = `${c.lesson_title || ''} ${(c.scripture_refs || []).join(' ')} ${c.content || ''}`;
    const cTokens = new Set();
    const cStems = new Set();
    for (const tok of tokenize(text)) {
      cTokens.add(tok);
      cStems.add(stemLite(tok));
    }
    let matched = 0;
    let strong = 0;
    for (const term of contentTerms) {
      const stem = stemLite(term);
      if (cTokens.has(term) || cStems.has(stem)) {
        matched += 1;
        if (term.length >= 4) strong += 1;
      }
    }
    if (matched > bestChunkMatched || (matched === bestChunkMatched && strong > bestChunkStrongHits)) {
      bestChunkMatched = matched;
      bestChunkStrongHits = strong;
    }
    for (const ref of c.scripture_refs || []) {
      retrievedRefs.add(normalizeScriptureRef(ref));
    }
  }

  const refMatched = qRefs.length > 0 && qRefs.some((r) => retrievedRefs.has(r));
  const termCoverage = contentTerms.length > 0 ? bestChunkMatched / contentTerms.length : 0;
  const topVector = Math.max(...topSlice.map((c) => c.vector_score || 0), 0);
  const topKeyword = Math.max(...topSlice.map((c) => c.keyword_score || 0), 0);
  const hasVectorScores = topSlice.some((c) => (c.vector_score || 0) > 0);

  // Compute combined grounding confidence (0..1).
  // Local Okapi BM25 scores are unbounded (~3..15), while Supabase Postgres
  // `ts_rank_cd(..., 32)` normalizes scores into [0, 1).
  const isNormalizedPgRank = keywordScale === 'pg_ts_rank';
  const keywordDivisor = isNormalizedPgRank ? 1.0 : 8.0;
  const keywordMinThreshold = isNormalizedPgRank ? 0.05 : 2.5;
  const confidence = Math.min(
    1,
    (refMatched ? 0.5 : 0) +
      termCoverage * 0.55 +
      Math.min(1, topVector / 0.35) * 0.25 +
      Math.min(1, topKeyword / keywordDivisor) * 0.2,
  );

  // Strict single-chunk grounding gate:
  // A query is grounded iff:
  //   - It explicitly matches a scripture ref in the retrieved chunks, OR
  //   - A single top chunk covers >= 45% of meaningful query terms (with >= 2 strong terms
  //     when query has >= 3 meaningful terms) AND has vector support (>= 0.18 when vectors
  //     are present) or strong keyword support (keyword-only mode), OR
  //   - Strong vector similarity (>= 0.40) with at least 1 strong keyword match.
  const minStrongNeeded = contentTerms.length >= 3 ? 2 : 1;
  const vectorOk = !hasVectorScores || topVector >= 0.18;
  const grounded =
    refMatched ||
    (termCoverage >= 0.45 &&
      bestChunkStrongHits >= minStrongNeeded &&
      vectorOk &&
      (topKeyword >= keywordMinThreshold || topVector >= 0.2)) ||
    (topVector >= 0.4 && bestChunkStrongHits >= 1);

  return {
    grounded,
    confidence: Number(confidence.toFixed(4)),
    termCoverage: Number(termCoverage.toFixed(4)),
    closestLessons,
  };
}

// ---------------------------------------------------------------------------
// Prompt builder (strict citation-locked system prompt)
// ---------------------------------------------------------------------------

function buildTutorSystemPrompt() {
  return [
    'You are the DiscipleOS Citation-Locked Study Tutor for Celebration Church International (CCI) discipleship lessons.',
    '',
    'NON-NEGOTIABLE RULES:',
    '1. STRICT GROUNDING: Answer ONLY using the facts present in <retrieved_context> (lesson transcripts, deck explanations, and cached Bible passages). Do NOT use outside knowledge, general theology not in the excerpts, or assumptions.',
    '2. INLINE CLICKABLE CITATIONS: Attach an inline citation in the exact format [Lesson X · MM:SS] (copied verbatim from the chunk header) to EVERY substantive claim. Whenever referencing a Bible verse mentioned in a chunk or cached passage, attach [Book Ch:V] using the exact reference listed in <retrieved_context>.',
    '3. ZERO FABRICATED SCRIPTURE QUOTES: Never quote Bible verse text from memory. You may ONLY quote Bible verse words inside quotation marks if those EXACT words appear verbatim in <cached_bible_passages> or inside a retrieved <lesson_chunk>. If verse text is not provided verbatim, cite [Book Ch:V] as referenced by the lesson without quoting it.',
    '4. OUT-OF-SCOPE HANDLING: If <retrieved_context> does not cover the user’s question, explicitly state: "Our lesson transcripts and study decks do not cover this topic." Then suggest the closest related lesson from <closest_lessons> using its exact [Lesson X · MM:SS] citation.',
    '5. CONCISE & FAITHFUL: Keep answers clear, structured, and faithful to the lesson speaker and deck explanations.',
  ].join('\n');
}

function buildTutorContextBlock(chunks, cachedPassages, closestLessons) {
  const chunkLines = (chunks || []).map((c, idx) => {
    const tag = formatLessonCitation(c.lesson_number, c.timestamp_start || 0);
    const refs = (c.scripture_refs || []).map((r) => `[${normalizeScriptureRef(r)}]`).join(', ');
    return [
      `<lesson_chunk index="${idx + 1}" citation="${tag}" deck_id="${c.deck_id}" lesson_title="${c.lesson_title}" kind="${c.chunk_kind}" scripture_refs="${refs || 'none'}">`,
      c.content,
      '</lesson_chunk>',
    ].join('\n');
  });

  const bibleLines = (cachedPassages || []).map((p) => {
    const ref = normalizeScriptureRef(p.reference);
    return [
      `<bible_passage reference="[${ref}]" translation="${p.translation || 'cached'}" copyright="${p.copyright || ''}">`,
      p.text,
      '</bible_passage>',
    ].join('\n');
  });

  const closestLines = (closestLessons || []).map(
    (l) => `- ${l.citation} ${l.lessonTitle} (deck_id: ${l.deckId})`,
  );

  return [
    '<retrieved_context>',
    ...chunkLines,
    '<cached_bible_passages>',
    ...(bibleLines.length ? bibleLines : ['(No cached Bible passage text available for verbatim quoting unless quoted inside a lesson_chunk above.)']),
    '</cached_bible_passages>',
    '<closest_lessons>',
    ...closestLines,
    '</closest_lessons>',
    '</retrieved_context>',
  ].join('\n');
}

// ---------------------------------------------------------------------------
// Citation metadata builder & strict post-generation citation lock verifier
// ---------------------------------------------------------------------------

function buildCitationRegistry(chunks, cachedPassages, closestLessons) {
  const lessonCitations = new Map(); // "[Lesson X · MM:SS]" -> ResolvedCitation
  const scriptureCitations = new Map(); // "[Book Ch:V]" -> ResolvedScriptureCitation
  const quizDecksMap = new Map(); // deck_id -> QuizDeckSuggestion

  for (const c of chunks || []) {
    if (c.deck_id && c.deck_id !== 'bible-cache') {
      const label = formatLessonCitation(c.lesson_number, c.timestamp_start || 0);
      if (!lessonCitations.has(label)) {
        lessonCitations.set(label, {
          type: 'lesson',
          label,
          chunkId: c.id,
          deckId: c.deck_id,
          legacyDeckId: c.legacy_deck_id || null,
          lessonId: c.lesson_id,
          lessonNumber: c.lesson_number,
          lessonTitle: c.lesson_title,
          timestampStart: c.timestamp_start || 0,
          timestampLabel: formatTimestamp(c.timestamp_start || 0),
          chunkKind: c.chunk_kind,
          questionId: (c.metadata && c.metadata.questionId) || null,
          scriptureRefs: (c.scripture_refs || []).map(normalizeScriptureRef),
        });
      }
      if (!quizDecksMap.has(c.deck_id)) {
        quizDecksMap.set(c.deck_id, {
          deckId: c.deck_id,
          legacyDeckId: c.legacy_deck_id || null,
          deckTitle: (c.metadata && c.metadata.deckTitle) || c.lesson_title,
          lessonTitle: c.lesson_title,
          lessonNumber: c.lesson_number,
          timestampStart: c.timestamp_start || 0,
          focusQuestionIds: [],
        });
      }
      const qid = c.metadata && c.metadata.questionId;
      if (qid) {
        const entry = quizDecksMap.get(c.deck_id);
        if (!entry.focusQuestionIds.includes(qid)) entry.focusQuestionIds.push(qid);
      }
    }

    for (const rawRef of c.scripture_refs || []) {
      const ref = normalizeScriptureRef(rawRef);
      if (!ref) continue;
      const label = `[${ref}]`;
      if (!scriptureCitations.has(label)) {
        scriptureCitations.set(label, {
          type: 'scripture',
          label,
          reference: ref,
          cachedText: null,
          translation: null,
          copyright: null,
          groundedInChunkId: c.id,
        });
      }
    }
  }

  for (const l of closestLessons || []) {
    const label = l.citation || formatLessonCitation(l.lessonNumber, l.timestampStart || 0);
    if (!lessonCitations.has(label)) {
      lessonCitations.set(label, {
        type: 'lesson',
        label,
        chunkId: null,
        deckId: l.deckId,
        legacyDeckId: null,
        lessonId: l.lessonId,
        lessonNumber: l.lessonNumber,
        lessonTitle: l.lessonTitle,
        timestampStart: l.timestampStart || 0,
        timestampLabel: formatTimestamp(l.timestampStart || 0),
        chunkKind: 'lesson-suggestion',
        questionId: null,
        scriptureRefs: [],
      });
    }
    if (!quizDecksMap.has(l.deckId)) {
      quizDecksMap.set(l.deckId, {
        deckId: l.deckId,
        legacyDeckId: null,
        deckTitle: l.lessonTitle,
        lessonTitle: l.lessonTitle,
        lessonNumber: l.lessonNumber,
        timestampStart: l.timestampStart || 0,
        focusQuestionIds: [],
      });
    }
  }

  for (const p of cachedPassages || []) {
    if (!p || !p.reference || !p.text) continue;
    if (String(p.translation || '').toUpperCase() === 'ESV') continue;
    const ref = normalizeScriptureRef(p.reference);
    const label = `[${ref}]`;
    const existing = scriptureCitations.get(label);
    scriptureCitations.set(label, {
      type: 'scripture',
      label,
      reference: ref,
      cachedText: p.text.trim(),
      translation: p.translation || 'cached',
      copyright: p.copyright || '',
      groundedInChunkId: existing ? existing.groundedInChunkId : null,
    });
  }

  return {
    lessonCitations,
    scriptureCitations,
    quizDecks: [...quizDecksMap.values()].slice(0, 4),
  };
}

function normalizeForQuoteCheck(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[“”"'`’‘]/g, '')
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Verifies every citation and quotation in an answer against retrieved chunks & cached passages.
 * - Strips any invented [Lesson X · MM:SS] or [Book Ch:V] not in the retrieved context.
 * - Strips/redacts any fabricated scripture quote not appearing verbatim in retrieved chunks
 *   or cached Bible passages.
 * - Returns only verified citations actually used in the final answer.
 */
function verifyAndLockAnswer(answer, chunks, cachedPassages, closestLessons) {
  const { lessonCitations, scriptureCitations, quizDecks } = buildCitationRegistry(
    chunks,
    cachedPassages,
    closestLessons,
  );

  const normalizedCorpus = normalizeForQuoteCheck(
    [
      ...(chunks || []).map((c) => c.content || ''),
      ...(cachedPassages || []).map((p) => p.text || ''),
    ].join(' \n '),
  );

  const invalidCitationsStripped = [];
  let ungroundedQuotesBlocked = 0;

  let sanitized = String(answer || '');

  // 1. Validate & canonicalize every [Lesson X · MM:SS] citation
  sanitized = sanitized.replace(LESSON_CITATION_RE, (full, numStr, minStr, secStr) => {
    const ts = parseTimestamp(`${minStr}:${secStr}`);
    if (ts === null) {
      invalidCitationsStripped.push(full);
      return '';
    }
    const canonical = formatLessonCitation(Number(numStr), ts);
    if (lessonCitations.has(canonical)) {
      return canonical;
    }
    invalidCitationsStripped.push(full);
    return '';
  });

  // 2. Validate & canonicalize every [Book Ch:V] citation (including unknown/fabricated books)
  sanitized = sanitized.replace(GENERIC_SCRIPTURE_CITATION_RE, (full, book, refSpec) => {
    if (/^lesson\b/i.test(book.trim())) return full;
    const canonical = `[${normalizeScriptureRef(`${book} ${refSpec}`)}]`;
    if (scriptureCitations.has(canonical)) {
      return canonical;
    }
    invalidCitationsStripped.push(full);
    return '';
  });

  // 3. Enforce Zero Ungrounded / Fabricated Scripture Quotes:
  // Any quoted string (>= 20 chars) must appear in the normalized retrieved corpus
  // (lesson chunks or cached Bible passages). If not grounded, strip the fabricated quote text!
  sanitized = sanitized.replace(/(?:["“])([^"”\n]{20,})(?:["”])/g, (full, inner) => {
    const normQuote = normalizeForQuoteCheck(inner);
    if (!normQuote) return full;
    if (normalizedCorpus.includes(normQuote)) {
      return full;
    }
    // Check if the quote is a close partial excerpt (every 5-word shingle matches) — still strictly verbatim
    const words = normQuote.split(' ');
    if (words.length >= 6) {
      const sub = words.slice(0, Math.min(words.length, 8)).join(' ');
      if (normalizedCorpus.includes(sub) && normalizedCorpus.includes(words.slice(-6).join(' '))) {
        return full;
      }
    }
    ungroundedQuotesBlocked += 1;
    return '[quote omitted: not verbatim in retrieved lesson or cached Bible passage]';
  });

  // Collapse stray double spaces left after stripping invalid citations.
  sanitized = sanitized.replace(/[ \t]{2,}/g, ' ').replace(/ +([.,;:])/g, '$1').trim();

  // Collect resolved citations actually referenced in the verified answer.
  const usedLessonCitations = [];
  const seenLesson = new Set();
  for (const m of sanitized.matchAll(LESSON_CITATION_RE)) {
    const ts = parseTimestamp(`${m[2]}:${m[3]}`);
    const canonical = formatLessonCitation(Number(m[1]), ts || 0);
    if (!seenLesson.has(canonical) && lessonCitations.has(canonical)) {
      seenLesson.add(canonical);
      usedLessonCitations.push(lessonCitations.get(canonical));
    }
  }

  const usedScriptureCitations = [];
  const seenScripture = new Set();
  for (const m of sanitized.matchAll(SCRIPTURE_CITATION_RE)) {
    const canonical = `[${normalizeScriptureRef(`${m[1]} ${m[2]}`)}]`;
    if (!seenScripture.has(canonical) && scriptureCitations.has(canonical)) {
      seenScripture.add(canonical);
      usedScriptureCitations.push(scriptureCitations.get(canonical));
    }
  }

  return {
    answer: sanitized,
    citations: [...usedLessonCitations, ...usedScriptureCitations],
    allAvailableCitations: [...lessonCitations.values(), ...scriptureCitations.values()],
    invalidCitationsStripped,
    ungroundedQuotesBlocked,
    quizDecks,
  };
}

// ---------------------------------------------------------------------------
// Grounded extractive synthesis (deterministic fallback when no LLM key is set)
// ---------------------------------------------------------------------------

function extractExplanationSentence(chunk) {
  const text = String(chunk.content || '').trim();
  if (chunk.chunk_kind === 'quiz-question') {
    const expMatch = /Explanation:\s*(.+?)(?:\s+Ref:|\s+Bible:|$)/i.exec(text);
    if (expMatch && expMatch[1].trim()) {
      return expMatch[1].trim().replace(/\s+/g, ' ');
    }
    // Fallback to question + correct answer text
    const ansMatch = /Answer:\s*([A-D])\./i.exec(text);
    if (ansMatch) {
      const optRe = new RegExp(`\\b${ansMatch[1]}\\.\\s*(.+?)(?=\\s+[A-D]\\.\\s|\\s+Answer:|$)`);
      const om = optRe.exec(text);
      if (om && om[1].trim()) return om[1].trim();
    }
  }

  // For transcript chunks, pick the 1-2 sentences with best query/content signal
  const sentences = text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 25);
  if (!sentences.length) return text.slice(0, 260).trim();
  return sentences.slice(0, 2).join(' ').slice(0, 320).trim();
}

function pickBestTranscriptSnippet(chunk, query) {
  const text = String(chunk.content || '').trim();
  if (chunk.chunk_kind === 'quiz-question') {
    return extractExplanationSentence(chunk);
  }
  const qTerms = tokenize(query, { dropStopwords: true }).map(stemLite);
  const sentences = text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 20);
  if (!sentences.length) return text.slice(0, 280).trim();

  const scored = sentences.map((s, idx) => {
    const sTokens = new Set(tokenize(s).map(stemLite));
    let hits = 0;
    for (const qt of qTerms) if (sTokens.has(qt)) hits += 1;
    return { s, idx, hits };
  });
  scored.sort((a, b) => b.hits - a.hits || a.idx - b.idx);
  const best = scored.slice(0, 2).sort((a, b) => a.idx - b.idx);
  return best.map((x) => x.s).join(' ').slice(0, 340).trim();
}

function synthesizeGroundedAnswer({ query, chunks, cachedPassages, grounded, closestLessons }) {
  if (!grounded || !chunks || chunks.length === 0) {
    const suggestions = (closestLessons || []).slice(0, 3);
    const suggestionLines = suggestions.map(
      (l) => `- **${l.lessonTitle}** ${l.citation}`,
    );
    return [
      'Our lesson transcripts and study decks do not cover this topic directly.',
      '',
      suggestions.length > 0
        ? 'Closest related lessons you can explore:'
        : 'No closely matching lessons were found in the current curriculum.',
      ...suggestionLines,
    ].join('\n');
  }

  // Deduplicate by (lesson_number, timestamp_start) so we cite distinct lesson moments.
  const selected = [];
  const seenKeys = new Set();
  for (const c of chunks) {
    if (c.deck_id === 'bible-cache') continue;
    const key = `${c.lesson_number}:${c.timestamp_start || 0}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    selected.push(c);
    if (selected.length >= 3) break;
  }

  const lines = [];
  const primary = selected[0];
  const primaryCite = formatLessonCitation(primary.lesson_number, primary.timestamp_start || 0);
  const primaryRefs = (primary.scripture_refs || [])
    .slice(0, 2)
    .map((r) => `[${normalizeScriptureRef(r)}]`)
    .join(' ');

  lines.push(
    `From **${primary.lesson_title}**: ${pickBestTranscriptSnippet(primary, query)} ${primaryCite}${primaryRefs ? ` ${primaryRefs}` : ''}`,
  );

  for (const c of selected.slice(1)) {
    const cite = formatLessonCitation(c.lesson_number, c.timestamp_start || 0);
    const refs = (c.scripture_refs || [])
      .slice(0, 2)
      .map((r) => `[${normalizeScriptureRef(r)}]`)
      .join(' ');
    lines.push(
      `- **${c.lesson_title}**: ${pickBestTranscriptSnippet(c, query)} ${cite}${refs ? ` ${refs}` : ''}`,
    );
  }

  if (cachedPassages && cachedPassages.length > 0) {
    lines.push('');
    lines.push('**Scripture Passage:**');
    for (const p of cachedPassages.slice(0, 2)) {
      const ref = normalizeScriptureRef(p.reference);
      const cleanText = String(p.text || '')
        .trim()
        .replace(/^["“‘]+|["”’]+$/g, '')
        .trim();
      if (!cleanText) continue;
      lines.push(`> "${cleanText}" [${ref}] (${p.translation})`);
    }
  }

  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Supabase Hybrid Retrieval Client (Production path)
// ---------------------------------------------------------------------------

const EMBEDDING_CONNECT_TIMEOUT_MS = 5000;
const DEFAULT_LLM_CONNECT_TIMEOUT_MS = 7000;
const FALLBACK_LLM_CONNECT_TIMEOUT_MS = 4500;
const DEFAULT_GEMINI_PRIMARY_MODEL = 'gemini-flash-latest';
const DEFAULT_GEMINI_FALLBACK_MODEL = 'gemini-flash-lite-latest';

function resolveLlmTimeoutMs(env) {
  const raw = Number(env && env.TUTOR_LLM_TIMEOUT_MS);
  if (Number.isFinite(raw) && raw > 0) {
    return Math.max(1000, Math.min(20000, Math.floor(raw)));
  }
  return DEFAULT_LLM_CONNECT_TIMEOUT_MS;
}

function resolveGeminiFallbackModel(env, primaryModel) {
  if (env && env.TUTOR_LLM_URL) return null;
  const configured = env && typeof env.TUTOR_LLM_FALLBACK_MODEL === 'string'
    ? env.TUTOR_LLM_FALLBACK_MODEL.trim()
    : '';
  if (configured) {
    if (/^(?:none|false|off)$/i.test(configured)) return null;
    return configured === primaryModel ? null : configured;
  }
  if (primaryModel === DEFAULT_GEMINI_PRIMARY_MODEL) {
    return DEFAULT_GEMINI_FALLBACK_MODEL;
  }
  return null;
}

function isRetryableLlmReason(reason) {
  return (
    reason === 'timeout' ||
    reason === 'upstream-429' ||
    reason === 'upstream-503' ||
    reason === 'upstream-504'
  );
}

async function fetchWithConnectTimeout(fetcher, url, init, timeoutMs) {
  if (typeof AbortController !== 'function' || !timeoutMs || timeoutMs <= 0) {
    return fetcher(url, init);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetcher(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function computeQueryEmbedding(query, env, fetcher = fetch) {
  if (env && String(env.TUTOR_EMBEDDING_PROVIDER || '').toLowerCase() === 'local-hash') {
    return computeLocalHashEmbedding(query, EMBEDDING_DIM);
  }
  try {
    if (env && env.OPENAI_API_KEY) {
      const url = (env.EMBEDDING_API_URL || 'https://api.openai.com/v1/embeddings').replace(/\/$/, '');
      const model = env.EMBEDDING_MODEL || 'text-embedding-3-small';
      const res = await fetchWithConnectTimeout(
        fetcher,
        url,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${env.OPENAI_API_KEY}`,
          },
          body: JSON.stringify({ model, input: query, dimensions: EMBEDDING_DIM }),
        },
        EMBEDDING_CONNECT_TIMEOUT_MS,
      );
      if (res.ok) {
        const data = await res.json();
        const vec = data && data.data && data.data[0] && data.data[0].embedding;
        if (Array.isArray(vec) && vec.length === EMBEDDING_DIM) return vec;
      }
    }
    if (env && env.GEMINI_API_KEY) {
      const model = env.EMBEDDING_MODEL || 'gemini-embedding-001';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:embedContent`;
      const res = await fetchWithConnectTimeout(
        fetcher,
        url,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': env.GEMINI_API_KEY,
          },
          body: JSON.stringify({
            model: `models/${model}`,
            content: { parts: [{ text: query }] },
            outputDimensionality: EMBEDDING_DIM,
          }),
        },
        EMBEDDING_CONNECT_TIMEOUT_MS,
      );
      if (res.ok) {
        const data = await res.json();
        const vec = data && data.embedding && data.embedding.values;
        if (Array.isArray(vec) && vec.length === EMBEDDING_DIM) return vec;
      }
    }
  } catch (_) {
    // Non-fatal: fall back to Postgres FTS keyword retrieval if embedding API times out.
  }
  if (env && env.TUTOR_EMBEDDING_PROVIDER === 'local-hash') {
    return computeLocalHashEmbedding(query, EMBEDDING_DIM);
  }
  return null;
}

function buildPgWebsearchQuery(query) {
  const raw = String(query || '').trim();
  if (!raw) return '';
  const parts = [];
  const seen = new Set();
  for (const ref of extractScriptureRefsFromText(raw)) {
    const norm = normalizeScriptureRef(ref);
    const key = norm.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      parts.push(`"${norm}"`);
    }
  }
  for (const tok of tokenize(raw, { dropStopwords: true })) {
    if (seen.has(tok)) continue;
    seen.add(tok);
    parts.push(tok);
    if (parts.length >= 12) break;
  }
  return parts.length > 0 ? parts.join(' OR ') : raw;
}

async function retrieveHybridFromSupabase({ query, deckId = null, topK = 8, env, fetcher = fetch }) {
  const supabaseUrl = String(env.SUPABASE_URL || '').trim().replace(/\/$/, '');
  const apiKey = String(
    env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_ANON_KEY || env.SUPABASE_PUBLISHABLE_KEY || '',
  ).trim();
  if (!supabaseUrl || !apiKey) {
    throw new Error('Supabase configuration missing for tutor retrieval');
  }

  const embedding = await computeQueryEmbedding(query, env, fetcher);
  const rpcRes = await fetcher(`${supabaseUrl}/rest/v1/rpc/match_content_chunks`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: apiKey,
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      query_text: buildPgWebsearchQuery(query),
      query_embedding: embedding ? `[${embedding.join(',')}]` : null,
      match_count: Math.max(1, Math.min(Number(topK) || 8, 24)),
      filter_deck_id: deckId || null,
      vector_weight: 0.6,
      keyword_weight: 0.4,
    }),
  });
  if (!rpcRes.ok) {
    throw new Error(`Supabase match_content_chunks failed (${rpcRes.status})`);
  }
  let chunks = (await rpcRes.json()) || [];
  const lim = Math.max(1, Math.min(Number(topK) || 8, 24));
  let deckOverviewMatch = false;

  // Deck-scoped overview/summary prompts ("Summarize the key teachings in ...")
  // often fail strict Postgres AND-FTS because chunks don't contain meta-words or deck titles.
  // Fetch diverse representative chunks directly from the scoped deck when overview intent is detected.
  if (deckId && isDeckOverviewQuery(query)) {
    try {
      const deckRes = await fetcher(
        `${supabaseUrl}/rest/v1/content_chunks?select=id,chunk_kind,deck_id,legacy_deck_id,lesson_id,lesson_number,lesson_title,source_file,timestamp_start,timestamp_end,scripture_refs,content,metadata&deck_id=eq.${encodeURIComponent(deckId)}&order=lesson_number.asc,timestamp_start.asc&limit=32`,
        {
          headers: {
            apikey: apiKey,
            Authorization: `Bearer ${apiKey}`,
            Accept: 'application/json',
          },
        },
      );
      if (deckRes.ok) {
        const deckRows = await deckRes.json();
        if (Array.isArray(deckRows) && deckRows.length > 0) {
          chunks = selectDiverseDeckChunks(deckRows, lim).map((c) => ({
            ...c,
            vector_score: 0,
            keyword_score: 0,
            hybrid_score: 0.85,
          }));
          deckOverviewMatch = true;
        }
      }
    } catch (_) {
      /* Non-fatal: continue with RPC chunks if direct deck overview query fails */
    }
  }

  // Fetch cached Bible passages matching scripture_refs in retrieved chunks.
  const refs = new Set();
  for (const c of chunks || []) {
    for (const r of c.scripture_refs || []) refs.add(normalizeScriptureRef(r));
  }
  let cachedPassages = [];
  if (refs.size > 0) {
    const encodedRefs = [...refs]
      .slice(0, 12)
      .map((r) => `"${r.replace(/"/g, '')}"`)
      .join(',');
    try {
      const bRes = await fetcher(
        `${supabaseUrl}/rest/v1/cached_bible_passages?select=reference,translation,passage_text,copyright&reference=in.(${encodeURIComponent(encodedRefs)})`,
        {
          headers: {
            apikey: apiKey,
            Authorization: `Bearer ${apiKey}`,
            Accept: 'application/json',
          },
        },
      );
      if (bRes.ok) {
        const rows = await bRes.json();
        cachedPassages = (rows || [])
          .filter((r) => String(r.translation || '').toUpperCase() !== 'ESV')
          .map((r) => ({
            reference: r.reference,
            translation: r.translation,
            text: r.passage_text,
            copyright: r.copyright || '',
          }));
      }
    } catch (_) {
      /* Non-fatal: continue without cached Bible text */
    }
  }

  // Fallback closest lessons if RPC returned empty (e.g., purely out-of-scope query)
  let fallbackCatalog = [];
  if (!chunks || chunks.length === 0) {
    try {
      const fRes = await fetcher(
        `${supabaseUrl}/rest/v1/content_chunks?select=deck_id,lesson_id,lesson_number,lesson_title,timestamp_start&chunk_kind=eq.transcript&order=lesson_number.asc,timestamp_start.asc&limit=3`,
        {
          headers: {
            apikey: apiKey,
            Authorization: `Bearer ${apiKey}`,
            Accept: 'application/json',
          },
        },
      );
      if (fRes.ok) fallbackCatalog = await fRes.json();
      if (!Array.isArray(fallbackCatalog) || fallbackCatalog.length === 0) {
        const anyRes = await fetcher(
          `${supabaseUrl}/rest/v1/content_chunks?select=deck_id,lesson_id,lesson_number,lesson_title,timestamp_start&order=lesson_number.asc,timestamp_start.asc&limit=3`,
          {
            headers: {
              apikey: apiKey,
              Authorization: `Bearer ${apiKey}`,
              Accept: 'application/json',
            },
          },
        );
        if (anyRes.ok) fallbackCatalog = await anyRes.json();
      }
    } catch (_) {}
  }

  const grounding = assessGrounding(query, chunks, fallbackCatalog, chunks, {
    keywordScale: 'pg_ts_rank',
    deckOverviewMatch,
  });
  return {
    chunks: chunks || [],
    cachedPassages,
    grounded: grounding.grounded,
    confidence: grounding.confidence,
    termCoverage: grounding.termCoverage,
    closestLessons: grounding.closestLessons,
  };
}

// ---------------------------------------------------------------------------
// SSE streaming helper & LLM stream adapter
// ---------------------------------------------------------------------------

function formatSseEvent(eventName, payload) {
  return `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
}

async function* streamOpenAiTokens({ systemPrompt, userPrompt, env, fetcher = fetch, timeoutMs = null }) {
  const url = (env.TUTOR_LLM_URL || 'https://api.openai.com/v1/chat/completions').replace(/\/$/, '');
  const model = env.TUTOR_LLM_MODEL || 'gpt-4o-mini';
  const connectTimeoutMs = timeoutMs || resolveLlmTimeoutMs(env);
  const res = await fetchWithConnectTimeout(
    fetcher,
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.OPENAI_API_KEY}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.1,
        max_tokens: 600,
        stream: true,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    },
    connectTimeoutMs,
  );
  if (!res.ok || !res.body) {
    throw new Error(`Upstream LLM stream failed (${res.status})`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const payload = trimmed.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      try {
        const parsed = JSON.parse(payload);
        const delta = parsed.choices && parsed.choices[0] && parsed.choices[0].delta && parsed.choices[0].delta.content;
        if (typeof delta === 'string' && delta.length > 0) {
          yield delta;
        }
      } catch (_) {}
    }
  }
}

async function* streamGeminiTokens({
  systemPrompt,
  userPrompt,
  env,
  fetcher = fetch,
  modelOverride = null,
  timeoutMs = null,
}) {
  const model = modelOverride || env.TUTOR_LLM_MODEL || DEFAULT_GEMINI_PRIMARY_MODEL;
  const connectTimeoutMs = timeoutMs || resolveLlmTimeoutMs(env);
  const url = (
    (!modelOverride && env.TUTOR_LLM_URL) ||
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`
  );
  const baseBody = {
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
    generationConfig: { temperature: 0.1, maxOutputTokens: 600 },
  };
  const supportsZeroThinkingBudget = /gemini-(?:2\.5|flash-latest|flash-lite-latest)/i.test(model);
  const requestBody = supportsZeroThinkingBudget
    ? {
        ...baseBody,
        generationConfig: {
          ...baseBody.generationConfig,
          thinkingConfig: { thinkingBudget: 0 },
        },
      }
    : baseBody;

  let res = await fetchWithConnectTimeout(
    fetcher,
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': env.GEMINI_API_KEY,
      },
      body: JSON.stringify(requestBody),
    },
    connectTimeoutMs,
  );
  // If an updated alias rejects thinkingBudget (HTTP 400), retry once without thinkingConfig.
  if (res.status === 400 && supportsZeroThinkingBudget) {
    res = await fetchWithConnectTimeout(
      fetcher,
      url,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': env.GEMINI_API_KEY,
        },
        body: JSON.stringify(baseBody),
      },
      connectTimeoutMs,
    );
  }
  if (!res.ok || !res.body) {
    throw new Error(`Upstream Gemini LLM stream failed (${res.status})`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const payload = trimmed.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      try {
        const parsed = JSON.parse(payload);
        const parts =
          parsed &&
          parsed.candidates &&
          parsed.candidates[0] &&
          parsed.candidates[0].content &&
          parsed.candidates[0].content.parts;
        if (Array.isArray(parts)) {
          const delta = parts
            .filter((p) => p && !p.thought && typeof p.text === 'string')
            .map((p) => p.text)
            .join('');
          if (delta.length > 0) {
            yield delta;
          }
        }
      } catch (_) {}
    }
  }
}

async function* streamTextChunks(text, chunkSize = 36) {
  for (let i = 0; i < text.length; i += chunkSize) {
    yield text.slice(i, i + chunkSize);
  }
}

function classifyLlmFallbackReason(err) {
  if (!err) return 'stream-error';
  if (err.name === 'AbortError' || /abort|timeout/i.test(String(err.message || ''))) {
    return 'timeout';
  }
  const statusMatch = /\((\d{3})\)/.exec(String(err.message || ''));
  if (statusMatch) {
    return `upstream-${statusMatch[1]}`;
  }
  return 'stream-error';
}

/**
 * Create a streaming SSE ReadableStream for a tutor query.
 * Supports:
 * - Production Supabase pgvector + FTS hybrid retrieval + streaming LLM
 * - LocalHybridRetriever + grounded extractive streaming (zero hallucinations, fully verifiable)
 */
function createTutorSseStream({
  query,
  retrieval,
  clientCachedPassages = [],
  env = {},
  fetcher = fetch,
  llmStreamFn = null,
}) {
  const referencedRefs = new Set();
  for (const r of extractScriptureRefsFromText(query)) {
    referencedRefs.add(normalizeScriptureRef(r));
  }
  for (const c of retrieval.chunks || []) {
    for (const r of c.scripture_refs || []) {
      referencedRefs.add(normalizeScriptureRef(r));
    }
  }

  const mergedPassages = [...(retrieval.cachedPassages || [])];
  const seenRefs = new Set(mergedPassages.map((p) => normalizeScriptureRef(p.reference)));
  for (const cp of clientCachedPassages || []) {
    if (!cp || !cp.reference || !cp.text) continue;
    if (String(cp.translation || '').toUpperCase() === 'ESV') continue;
    const norm = normalizeScriptureRef(cp.reference);
    if (referencedRefs.size > 0 && !referencedRefs.has(norm)) continue;
    if (!seenRefs.has(norm)) {
      seenRefs.add(norm);
      mergedPassages.push({
        reference: norm,
        translation: cp.translation || 'cached',
        text: cp.text,
        copyright: cp.copyright || '',
      });
    }
  }

  const registry = buildCitationRegistry(
    retrieval.chunks,
    mergedPassages,
    retrieval.closestLessons,
  );
  const encoder = new TextEncoder();

  return new ReadableStream({
    async start(controller) {
      const emit = (eventName, payload) => {
        controller.enqueue(encoder.encode(formatSseEvent(eventName, payload)));
      };

      try {
        emit('metadata', {
          mode: 'online-hybrid',
          grounded: retrieval.grounded,
          confidence: retrieval.confidence,
          citations: [...registry.lessonCitations.values(), ...registry.scriptureCitations.values()],
          suggestedLessons: retrieval.closestLessons,
          quizDecks: registry.quizDecks,
        });

        let rawAnswer = '';
        let synthesisMode = 'extractive-fallback';
        let fallbackReason = null;
        let usedLlmModel = null;
        const hasGeminiKey = Boolean(env && env.GEMINI_API_KEY);
        const hasOpenAiKey = Boolean(env && env.OPENAI_API_KEY);
        const preferredProvider = String((env && env.TUTOR_LLM_PROVIDER) || '').toLowerCase();
        const useGemini =
          preferredProvider === 'gemini'
            ? hasGeminiKey
            : preferredProvider === 'openai'
              ? false
              : hasGeminiKey;
        const llmModel = useGemini
          ? (env && env.TUTOR_LLM_MODEL) || DEFAULT_GEMINI_PRIMARY_MODEL
          : (env && env.TUTOR_LLM_MODEL) || 'gpt-4o-mini';
        const shouldUseLlm =
          retrieval.grounded &&
          (typeof llmStreamFn === 'function' ||
            ((hasGeminiKey || hasOpenAiKey) && env.TUTOR_USE_LLM !== 'false'));

        if (shouldUseLlm) {
          const systemPrompt = buildTutorSystemPrompt();
          const userPrompt = [
            buildTutorContextBlock(retrieval.chunks, mergedPassages, retrieval.closestLessons),
            '',
            `Student question: ${query}`,
          ].join('\n');

          const connectTimeoutMs = resolveLlmTimeoutMs(env);
          const tokenIter =
            typeof llmStreamFn === 'function'
              ? llmStreamFn({ systemPrompt, userPrompt, retrieval })
              : useGemini
                ? streamGeminiTokens({ systemPrompt, userPrompt, env, fetcher, timeoutMs: connectTimeoutMs })
                : streamOpenAiTokens({ systemPrompt, userPrompt, env, fetcher, timeoutMs: connectTimeoutMs });

          try {
            for await (const delta of tokenIter) {
              rawAnswer += delta;
              emit('token', { delta });
            }
            if (rawAnswer.trim()) {
              synthesisMode = 'llm-stream';
              usedLlmModel = typeof llmStreamFn === 'function' ? 'custom' : llmModel;
            } else {
              fallbackReason = 'empty-stream';
            }
          } catch (llmError) {
            fallbackReason = classifyLlmFallbackReason(llmError);
            if (typeof console !== 'undefined' && typeof console.warn === 'function') {
              console.warn('[tutor] LLM stream fallback', {
                provider: typeof llmStreamFn === 'function' ? 'custom' : useGemini ? 'gemini' : 'openai',
                model: llmModel,
                reason: fallbackReason,
              });
            }
          }

          // If primary Gemini model hit transient overload (429/503/504) or connect timeout
          // before emitting any tokens, immediately try the lightweight fallback model.
          if (
            !rawAnswer.trim() &&
            typeof llmStreamFn !== 'function' &&
            useGemini &&
            isRetryableLlmReason(fallbackReason)
          ) {
            const fallbackModel = resolveGeminiFallbackModel(env, llmModel);
            if (fallbackModel) {
              const fallbackTimeoutMs = Math.min(
                connectTimeoutMs,
                fallbackReason === 'timeout' ? 3500 : FALLBACK_LLM_CONNECT_TIMEOUT_MS,
              );
              try {
                const retryIter = streamGeminiTokens({
                  systemPrompt,
                  userPrompt,
                  env,
                  fetcher,
                  modelOverride: fallbackModel,
                  timeoutMs: fallbackTimeoutMs,
                });
                for await (const delta of retryIter) {
                  rawAnswer += delta;
                  emit('token', { delta });
                }
                if (rawAnswer.trim()) {
                  synthesisMode = 'llm-stream';
                  fallbackReason = null;
                  usedLlmModel = fallbackModel;
                }
              } catch (retryError) {
                fallbackReason = classifyLlmFallbackReason(retryError);
                if (typeof console !== 'undefined' && typeof console.warn === 'function') {
                  console.warn('[tutor] Gemini fallback model failed', {
                    provider: 'gemini',
                    model: fallbackModel,
                    reason: fallbackReason,
                  });
                }
              }
            }
          }

          if (!rawAnswer.trim()) {
            const fallbackText = synthesizeGroundedAnswer({
              query,
              chunks: retrieval.chunks,
              cachedPassages: mergedPassages,
              grounded: retrieval.grounded,
              closestLessons: retrieval.closestLessons,
            });
            for await (const delta of streamTextChunks(fallbackText)) {
              rawAnswer += delta;
              emit('token', { delta });
            }
          }
        } else {
          if (!retrieval.grounded) {
            fallbackReason = 'ungrounded';
          } else if (env && env.TUTOR_USE_LLM === 'false') {
            fallbackReason = 'disabled';
          } else {
            fallbackReason = 'no-llm-key';
          }
          const groundedText = synthesizeGroundedAnswer({
            query,
            chunks: retrieval.chunks,
            cachedPassages: mergedPassages,
            grounded: retrieval.grounded,
            closestLessons: retrieval.closestLessons,
          });
          for await (const delta of streamTextChunks(groundedText)) {
            rawAnswer += delta;
            emit('token', { delta });
          }
        }

        const verified = verifyAndLockAnswer(
          rawAnswer,
          retrieval.chunks,
          mergedPassages,
          retrieval.closestLessons,
        );

        if (
          verified.invalidCitationsStripped.length > 0 ||
          verified.ungroundedQuotesBlocked > 0
        ) {
          emit('correction', {
            answer: verified.answer,
            invalidCitationsStripped: verified.invalidCitationsStripped,
            ungroundedQuotesBlocked: verified.ungroundedQuotesBlocked,
          });
        }

        emit('done', {
          mode: 'online-hybrid',
          synthesisMode,
          llmModel: usedLlmModel,
          fallbackReason,
          grounded: retrieval.grounded,
          confidence: retrieval.confidence,
          answer: verified.answer,
          citations: verified.citations,
          invalidCitationsStripped: verified.invalidCitationsStripped,
          ungroundedQuotesBlocked: verified.ungroundedQuotesBlocked,
          suggestedLessons: retrieval.closestLessons,
          quizDecks: verified.quizDecks,
        });
      } catch (err) {
        emit('error', {
          message: err && err.message ? err.message : 'Tutor stream error',
        });
      } finally {
        controller.close();
      }
    },
  });
}

module.exports = {
  EMBEDDING_DIM,
  formatTimestamp,
  parseTimestamp,
  formatLessonCitation,
  normalizeScriptureRef,
  extractScriptureRefsFromText,
  tokenize,
  computeLocalHashEmbedding,
  LocalHybridRetriever,
  assessGrounding,
  buildTutorSystemPrompt,
  buildTutorContextBlock,
  buildCitationRegistry,
  verifyAndLockAnswer,
  synthesizeGroundedAnswer,
  retrieveHybridFromSupabase,
  formatSseEvent,
  createTutorSseStream,
};
