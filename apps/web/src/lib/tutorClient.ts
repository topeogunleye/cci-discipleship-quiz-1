/**
 * tutorClient.ts — Streaming client for the citation-locked AI study tutor,
 * with automatic offline fallback to local Rust/WASM BM25 search (studyCore.ts)
 * and direct FSRS deck quiz handoff.
 */
import {
  buildSearchIndex,
  makeStudyEvent,
  reduceLog,
  retrievability,
  saveEvents,
  scheduleReview,
  searchLessons,
  type FsrsResult,
  type SearchDoc,
  type SearchHit,
  type StudyEvent,
  type StudyState,
} from "./studyCore";
import { apiUrl } from "./apiBase";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface LessonCitation {
  type: "lesson";
  label: string;
  chunkId: string | null;
  deckId: string;
  legacyDeckId: string | null;
  lessonId: string;
  lessonNumber: number;
  lessonTitle: string;
  timestampStart: number;
  timestampLabel: string;
  chunkKind: string;
  questionId: string | null;
  scriptureRefs: string[];
}

export interface ScriptureCitation {
  type: "scripture";
  label: string;
  reference: string;
  cachedText: string | null;
  translation: string | null;
  copyright: string | null;
  groundedInChunkId: string | null;
}

export type ResolvedCitation = LessonCitation | ScriptureCitation;

export interface LessonSuggestion {
  deckId: string;
  lessonId: string;
  lessonNumber: number;
  lessonTitle: string;
  timestampStart: number;
  citation: string;
}

export type QuizLaunchOrigin = "tutor" | "due" | "weak" | "deck" | "lesson";

export interface QuizDeckSuggestion {
  deckId: string;
  legacyDeckId: string | null;
  deckTitle: string;
  lessonTitle: string;
  lessonNumber: number;
  timestampStart: number;
  focusQuestionIds: string[];
  origin?: QuizLaunchOrigin;
  exactFocusOnly?: boolean;
}

export interface CachedBiblePassage {
  reference: string;
  translation: string;
  text: string;
  copyright?: string;
}

export interface TutorSearchDoc extends SearchDoc {
  chunk_id?: string;
  chunk_kind?: "transcript" | "quiz-question" | "bible-passage";
  lesson_number?: number;
  lesson_title?: string;
  scripture_refs?: string[];
  question_id?: string | null;
}

export type TutorMode = "online-hybrid" | "offline-wasm-bm25";

export interface TutorResponse {
  mode: TutorMode;
  grounded: boolean;
  confidence: number;
  answer: string;
  citations: ResolvedCitation[];
  suggestedLessons: LessonSuggestion[];
  quizDecks: QuizDeckSuggestion[];
  invalidCitationsStripped: string[];
  ungroundedQuotesBlocked: number;
}

export type AnswerSegment =
  | { kind: "text"; text: string }
  | { kind: "lesson-citation"; raw: string; citation: LessonCitation }
  | { kind: "scripture-citation"; raw: string; citation: ScriptureCitation };

export interface AskTutorOptions {
  query: string;
  deckId?: string | null;
  endpoint?: string;
  topK?: number;
  cachedPassages?: CachedBiblePassage[];
  offlineDocs?: TutorSearchDoc[];
  isOnline?: boolean;
  signal?: AbortSignal;
  fetcher?: typeof fetch;
  onMetadata?: (meta: {
    mode: TutorMode;
    grounded: boolean;
    citations: ResolvedCitation[];
    suggestedLessons: LessonSuggestion[];
    quizDecks: QuizDeckSuggestion[];
  }) => void;
  onToken?: (delta: string, accumulated: string) => void;
  onCorrection?: (correctedAnswer: string) => void;
}

// ---------------------------------------------------------------------------
// Formatting & inline citation parsing
// ---------------------------------------------------------------------------

export function formatTimestamp(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function formatLessonCitation(lessonNumber: number, timestampStart: number): string {
  return `[Lesson ${lessonNumber} · ${formatTimestamp(timestampStart)}]`;
}

const COMBINED_CITATION_RE =
  /(\[Lesson\s+\d+\s*[·•\-:]\s*\d{1,3}:\d{2}\]|\[(?:[1-3]\s+)?[A-Za-z]+(?:\s+[A-Za-z]+){0,3}\s+\d{1,3}:\d{1,3}(?:[–—-]\d{1,3})?\])/g;

function normalizeCitationKey(raw: string): string {
  return raw
    .trim()
    .replace(/[–—]/g, "-")
    .replace(/\s*[·•\-:]\s*(\d{1,3}:\d{2})\]$/, " · $1]")
    .replace(/\s+/g, " ");
}

/**
 * Split a tutor response into text segments and clickable citation chips
 * resolved against the citation metadata returned by the tutor or offline search.
 */
export function parseAnswerSegments(
  answer: string,
  citations: ResolvedCitation[]
): AnswerSegment[] {
  if (!answer) return [];
  const byKey = new Map<string, ResolvedCitation>();
  for (const c of citations) {
    byKey.set(normalizeCitationKey(c.label), c);
    byKey.set(c.label, c);
  }

  const segments: AnswerSegment[] = [];
  let cursor = 0;

  for (const match of answer.matchAll(COMBINED_CITATION_RE)) {
    const raw = match[0];
    const start = match.index ?? 0;
    if (start > cursor) {
      segments.push({ kind: "text", text: answer.slice(cursor, start) });
    }
    const resolved = byKey.get(raw) ?? byKey.get(normalizeCitationKey(raw));
    if (resolved) {
      if (resolved.type === "lesson") {
        segments.push({ kind: "lesson-citation", raw, citation: resolved });
      } else {
        segments.push({ kind: "scripture-citation", raw, citation: resolved });
      }
    } else {
      segments.push({ kind: "text", text: raw });
    }
    cursor = start + raw.length;
  }

  if (cursor < answer.length) {
    segments.push({ kind: "text", text: answer.slice(cursor) });
  }

  return segments;
}

// ---------------------------------------------------------------------------
// Offline Rust/WASM BM25 fallback
// ---------------------------------------------------------------------------

const OFFLINE_STOPWORDS = new Set([
  "a", "an", "the", "and", "or", "but", "in", "on", "at", "to", "for", "of", "with",
  "by", "from", "is", "are", "was", "were", "be", "been", "being", "have", "has", "had",
  "do", "does", "did", "will", "would", "shall", "should", "may", "might", "can", "could",
  "this", "that", "these", "those", "it", "its", "they", "them", "their", "we", "us", "our",
  "you", "your", "he", "him", "his", "she", "her", "i", "me", "my", "not", "no", "so", "as",
  "if", "then", "than", "about", "into", "what", "which", "who", "whom", "how", "why", "when",
  "where", "there", "here", "just", "like", "know", "also", "very", "more", "most", "some",
  "lesson", "lessons", "teach", "teaches", "explain", "explains", "say", "says", "best", "good",
]);

function tokenizeOffline(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2 && !OFFLINE_STOPWORDS.has(t));
}

function stemOffline(w: string): string {
  if (w.length <= 4) return w;
  return w.replace(/(?:ing|tion|sion|ment|ness|able|ible|ally|ed|es|s)$/i, "") || w;
}

function parseLessonNumberFromTitle(title: string, fallbackIdx: number): number {
  const m = /^Lesson\s+(\d+)\b/i.exec(title);
  return m ? Number(m[1]) : fallbackIdx;
}

function cleanLessonTitle(title: string): string {
  return title
    .replace(/^Lesson\s+\d+\s*:\s*/i, "")
    .replace(/\s*\([^)]+\)\s*$/, "")
    .trim() || title;
}

/**
 * Run instant offline study search through the Rust/WASM BM25 index in `studyCore.ts`.
 * Produces citation-locked excerpts with clickable [Lesson X · MM:SS] and [Book Ch:V]
 * metadata and FSRS quiz deck links — zero network calls, zero fabricated quotes.
 */
export function runOfflineTutorSearch(
  query: string,
  docs: TutorSearchDoc[],
  opts: { deckId?: string | null; limit?: number; cachedPassages?: CachedBiblePassage[] } = {}
): TutorResponse {
  const filteredDocs = opts.deckId
    ? docs.filter((d) => d.deck_id === opts.deckId)
    : docs;
  const activeDocs = filteredDocs.length > 0 ? filteredDocs : docs;

  if (activeDocs.length === 0) {
    return {
      mode: "offline-wasm-bm25",
      grounded: false,
      confidence: 0,
      answer:
        "You are currently offline and the local lesson search bundle has not been loaded yet.",
      citations: [],
      suggestedLessons: [],
      quizDecks: [],
      invalidCitationsStripped: [],
      ungroundedQuotesBlocked: 0,
    };
  }

  // Build (or reuse) the Rust/WASM BM25 index.
  buildSearchIndex(
    activeDocs.map((d) => ({
      lesson_id: d.lesson_id,
      deck_id: d.deck_id ?? "",
      title: d.title ?? "",
      text: d.text,
      timestamp_s: d.timestamp_s ?? 0,
    }))
  );

  const limit = Math.max(1, Math.min(opts.limit ?? 6, 12));
  const isOverview =
    Boolean(opts.deckId) &&
    filteredDocs.length > 0 &&
    /\b(?:summarize|summarise|summary|overview|key\s+teachings?|main\s+(?:points?|themes?|ideas?)|takeaways?|recap|highlights?)\b/i.test(
      query,
    );

  let rawHits: SearchHit[] = searchLessons(query, limit * 2);
  if (isOverview) {
    // Pick diverse excerpts across lessons inside the scoped deck for summary prompts.
    const seenLesson = new Set<string>();
    const diverse: TutorSearchDoc[] = [];
    for (const d of filteredDocs) {
      const k = d.lesson_id || d.title || `${d.deck_id}:${d.timestamp_s ?? 0}`;
      if (seenLesson.has(k)) continue;
      seenLesson.add(k);
      diverse.push(d);
      if (diverse.length >= limit) break;
    }
    for (const d of filteredDocs) {
      if (diverse.length >= limit) break;
      if (!diverse.includes(d)) diverse.push(d);
    }
    rawHits = diverse.map((d) => ({
      lesson_id: d.lesson_id,
      deck_id: d.deck_id ?? "",
      title: d.title ?? "",
      snippet: d.text.slice(0, 260),
      snippet_start: 0,
      timestamp_s: d.timestamp_s ?? 0,
      score: 10,
    }));
  }

  // Lookup original enriched metadata by (lesson_id, timestamp_s)
  const docByKey = new Map<string, TutorSearchDoc>();
  for (const d of activeDocs) {
    const key = `${d.lesson_id}:${Math.floor(d.timestamp_s ?? 0)}`;
    if (!docByKey.has(key)) docByKey.set(key, d);
  }

  // Assess grounding against query terms using best single-hit coverage
  const qTerms = [...new Set(tokenizeOffline(query))];
  const topHits = rawHits.slice(0, 5);
  let bestMatched = 0;
  let bestStrong = 0;
  for (const h of topHits) {
    const ts = Math.max(0, Math.floor(h.timestamp_s));
    const doc = docByKey.get(`${h.lesson_id}:${ts}`);
    const fullText = `${h.title} ${doc?.text ?? h.snippet}`;
    const hTokens = new Set<string>();
    const hStems = new Set<string>();
    for (const tok of fullText.toLowerCase().split(/[^a-z0-9]+/)) {
      if (tok.length >= 2) {
        hTokens.add(tok);
        hStems.add(stemOffline(tok));
      }
    }
    let matched = 0;
    let strong = 0;
    for (const t of qTerms) {
      if (hTokens.has(t) || hStems.has(stemOffline(t))) {
        matched += 1;
        if (t.length >= 4) strong += 1;
      }
    }
    if (matched > bestMatched || (matched === bestMatched && strong > bestStrong)) {
      bestMatched = matched;
      bestStrong = strong;
    }
  }
  const termCoverage = qTerms.length > 0 ? bestMatched / qTerms.length : 0;
  const topScore = topHits[0]?.score ?? 0;
  const minStrong = qTerms.length >= 3 ? 2 : 1;
  const grounded =
    isOverview ||
    (topHits.length > 0 &&
      ((termCoverage >= 0.45 && bestStrong >= minStrong && topScore >= 4.0) ||
        (termCoverage >= 0.6 && topScore >= 2.5)));

  const passageMap = new Map<string, CachedBiblePassage>();
  for (const p of opts.cachedPassages ?? []) {
    if (p.reference && p.text && p.translation.toUpperCase() !== "ESV") {
      passageMap.set(p.reference.trim().replace(/[–—]/g, "-"), p);
    }
  }

  const citations: ResolvedCitation[] = [];
  const seenCite = new Set<string>();
  const suggestedLessons: LessonSuggestion[] = [];
  const seenSuggest = new Set<string>();
  const quizDeckMap = new Map<string, QuizDeckSuggestion>();

  const hitToMeta = (hit: SearchHit, fallbackIdx: number) => {
    const ts = Math.max(0, Math.floor(hit.timestamp_s));
    const doc = docByKey.get(`${hit.lesson_id}:${ts}`);
    const lessonNumber =
      doc?.lesson_number ?? parseLessonNumberFromTitle(hit.title, fallbackIdx + 1);
    const lessonTitle = doc?.lesson_title ?? cleanLessonTitle(hit.title);
    const deckId = doc?.deck_id || hit.deck_id;
    const refs = doc?.scripture_refs ?? [];
    const label = formatLessonCitation(lessonNumber, ts);
    return { ts, doc, lessonNumber, lessonTitle, deckId, refs, label };
  };

  if (!grounded) {
    // Suggest closest related lessons from top BM25 hits or first available docs.
    const suggestionSource =
      rawHits.length > 0
        ? rawHits.slice(0, 3).map((h, i) => hitToMeta(h, i))
        : activeDocs.slice(0, 3).map((d, i) => {
            const ts = Math.max(0, Math.floor(d.timestamp_s ?? 0));
            const lessonNumber =
              d.lesson_number ?? parseLessonNumberFromTitle(d.title ?? "", i + 1);
            const lessonTitle = d.lesson_title ?? cleanLessonTitle(d.title ?? "Lesson");
            return {
              ts,
              doc: d,
              lessonNumber,
              lessonTitle,
              deckId: d.deck_id ?? "",
              refs: d.scripture_refs ?? [],
              label: formatLessonCitation(lessonNumber, ts),
            };
          });

    for (const s of suggestionSource) {
      if (!s.deckId) continue;
      const key = `${s.deckId}:${s.lessonNumber}`;
      if (seenSuggest.has(key)) continue;
      seenSuggest.add(key);
      suggestedLessons.push({
        deckId: s.deckId,
        lessonId: s.doc?.lesson_id ?? `lesson-${s.lessonNumber}`,
        lessonNumber: s.lessonNumber,
        lessonTitle: s.lessonTitle,
        timestampStart: s.ts,
        citation: s.label,
      });
      if (!seenCite.has(s.label)) {
        seenCite.add(s.label);
        citations.push({
          type: "lesson",
          label: s.label,
          chunkId: s.doc?.chunk_id ?? null,
          deckId: s.deckId,
          legacyDeckId: null,
          lessonId: s.doc?.lesson_id ?? `lesson-${s.lessonNumber}`,
          lessonNumber: s.lessonNumber,
          lessonTitle: s.lessonTitle,
          timestampStart: s.ts,
          timestampLabel: formatTimestamp(s.ts),
          chunkKind: "lesson-suggestion",
          questionId: s.doc?.question_id ?? null,
          scriptureRefs: s.refs,
        });
      }
      if (!quizDeckMap.has(s.deckId)) {
        quizDeckMap.set(s.deckId, {
          deckId: s.deckId,
          legacyDeckId: null,
          deckTitle: s.lessonTitle,
          lessonTitle: s.lessonTitle,
          lessonNumber: s.lessonNumber,
          timestampStart: s.ts,
          focusQuestionIds: [],
        });
      }
    }

    const answerLines = [
      "Offline local search: our lesson transcripts and study decks do not cover this topic directly.",
      "",
      suggestedLessons.length > 0
        ? "Closest related lessons available offline:"
        : "Try searching for a biblical topic covered in your study decks.",
      ...suggestedLessons.map((l) => `- **${l.lessonTitle}** ${l.citation}`),
    ];

    return {
      mode: "offline-wasm-bm25",
      grounded: false,
      confidence: Number(Math.min(0.35, termCoverage * 0.4).toFixed(4)),
      answer: answerLines.join("\n"),
      citations,
      suggestedLessons,
      quizDecks: [...quizDeckMap.values()],
      invalidCitationsStripped: [],
      ungroundedQuotesBlocked: 0,
    };
  }

  // Grounded offline BM25 excerpts
  const dedupedHits: Array<{ hit: SearchHit; meta: ReturnType<typeof hitToMeta> }> = [];
  const seenMom = new Set<string>();
  for (let i = 0; i < rawHits.length; i++) {
    const hit = rawHits[i];
    const meta = hitToMeta(hit, i);
    const key = `${meta.lessonNumber}:${meta.ts}`;
    if (seenMom.has(key)) continue;
    seenMom.add(key);
    dedupedHits.push({ hit, meta });
    if (dedupedHits.length >= 4) break;
  }

  const lines: string[] = ["Instant offline excerpts:"];
  for (const { hit, meta } of dedupedHits) {
    const refTags = meta.refs.slice(0, 2).map((r) => `[${r}]`);
    lines.push(
      `- **${meta.lessonTitle}**: ${hit.snippet} ${meta.label}${refTags.length ? ` ${refTags.join(" ")}` : ""}`
    );

    if (!seenCite.has(meta.label)) {
      seenCite.add(meta.label);
      citations.push({
        type: "lesson",
        label: meta.label,
        chunkId: meta.doc?.chunk_id ?? null,
        deckId: meta.deckId,
        legacyDeckId: null,
        lessonId: hit.lesson_id,
        lessonNumber: meta.lessonNumber,
        lessonTitle: meta.lessonTitle,
        timestampStart: meta.ts,
        timestampLabel: formatTimestamp(meta.ts),
        chunkKind: meta.doc?.chunk_kind ?? "transcript",
        questionId: meta.doc?.question_id ?? null,
        scriptureRefs: meta.refs,
      });
    }

    for (const ref of meta.refs.slice(0, 2)) {
      const rLabel = `[${ref}]`;
      if (!seenCite.has(rLabel)) {
        seenCite.add(rLabel);
        const cached = passageMap.get(ref);
        citations.push({
          type: "scripture",
          label: rLabel,
          reference: ref,
          cachedText: cached?.text ?? null,
          translation: cached?.translation ?? null,
          copyright: cached?.copyright ?? null,
          groundedInChunkId: meta.doc?.chunk_id ?? null,
        });
      }
    }

    if (meta.deckId) {
      if (!quizDeckMap.has(meta.deckId)) {
        quizDeckMap.set(meta.deckId, {
          deckId: meta.deckId,
          legacyDeckId: null,
          deckTitle: meta.lessonTitle,
          lessonTitle: meta.lessonTitle,
          lessonNumber: meta.lessonNumber,
          timestampStart: meta.ts,
          focusQuestionIds: [],
        });
      }
      if (meta.doc?.question_id) {
        const qEntry = quizDeckMap.get(meta.deckId)!;
        if (!qEntry.focusQuestionIds.includes(meta.doc.question_id)) {
          qEntry.focusQuestionIds.push(meta.doc.question_id);
        }
      }
      const sKey = `${meta.deckId}:${meta.lessonNumber}`;
      if (!seenSuggest.has(sKey)) {
        seenSuggest.add(sKey);
        suggestedLessons.push({
          deckId: meta.deckId,
          lessonId: hit.lesson_id,
          lessonNumber: meta.lessonNumber,
          lessonTitle: meta.lessonTitle,
          timestampStart: meta.ts,
          citation: meta.label,
        });
      }
    }
  }

  return {
    mode: "offline-wasm-bm25",
    grounded: true,
    confidence: Number(Math.min(1, termCoverage * 0.65 + Math.min(1, topScore / 10) * 0.35).toFixed(4)),
    answer: lines.join("\n"),
    citations,
    suggestedLessons,
    quizDecks: [...quizDeckMap.values()].slice(0, 4),
    invalidCitationsStripped: [],
    ungroundedQuotesBlocked: 0,
  };
}

// ---------------------------------------------------------------------------
// SSE parser & unified streaming client with automatic offline fallback
// ---------------------------------------------------------------------------

export async function consumeTutorSseStream(
  body: ReadableStream<Uint8Array>,
  hooks: Pick<AskTutorOptions, "onMetadata" | "onToken" | "onCorrection"> = {}
): Promise<TutorResponse> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let accumulated = "";
  let finalResponse: TutorResponse | null = null;
  let lastMeta: {
    mode: TutorMode;
    grounded: boolean;
    confidence: number;
    citations: ResolvedCitation[];
    suggestedLessons: LessonSuggestion[];
    quizDecks: QuizDeckSuggestion[];
  } = {
    mode: "online-hybrid",
    grounded: true,
    confidence: 0,
    citations: [],
    suggestedLessons: [],
    quizDecks: [],
  };

  const processFrame = (frame: string) => {
    const lines = frame.split("\n");
    let eventName = "message";
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith("event:")) eventName = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
    }
    if (!dataLines.length) return;
    const payload = JSON.parse(dataLines.join("\n"));

    if (eventName === "metadata") {
      lastMeta = {
        mode: payload.mode ?? "online-hybrid",
        grounded: Boolean(payload.grounded),
        confidence: Number(payload.confidence ?? 0),
        citations: payload.citations ?? [],
        suggestedLessons: payload.suggestedLessons ?? [],
        quizDecks: payload.quizDecks ?? [],
      };
      hooks.onMetadata?.(lastMeta);
    } else if (eventName === "token") {
      const delta = String(payload.delta ?? "");
      if (delta) {
        accumulated += delta;
        hooks.onToken?.(delta, accumulated);
      }
    } else if (eventName === "correction") {
      accumulated = String(payload.answer ?? accumulated);
      hooks.onCorrection?.(accumulated);
    } else if (eventName === "done") {
      finalResponse = {
        mode: payload.mode ?? lastMeta.mode,
        grounded: Boolean(payload.grounded),
        confidence: Number(payload.confidence ?? lastMeta.confidence),
        answer: String(payload.answer ?? accumulated),
        citations: payload.citations ?? lastMeta.citations,
        suggestedLessons: payload.suggestedLessons ?? lastMeta.suggestedLessons,
        quizDecks: payload.quizDecks ?? lastMeta.quizDecks,
        invalidCitationsStripped: payload.invalidCitationsStripped ?? [],
        ungroundedQuotesBlocked: Number(payload.ungroundedQuotesBlocked ?? 0),
      };
    } else if (eventName === "error") {
      throw new Error(String(payload.message ?? "Tutor stream error"));
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx = buffer.indexOf("\n\n");
    while (idx !== -1) {
      const frame = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 2);
      if (frame) processFrame(frame);
      idx = buffer.indexOf("\n\n");
    }
  }
  if (buffer.trim()) processFrame(buffer.trim());

  if (finalResponse) return finalResponse;
  return {
    ...lastMeta,
    answer: accumulated,
    invalidCitationsStripped: [],
    ungroundedQuotesBlocked: 0,
  };
}

/**
 * Ask the study tutor a question.
 * - Online: streams grounded answers from `POST /api/tutor` (hybrid pgvector + BM25).
 * - Offline (or network/5xx error): automatically switches to local Rust/WASM BM25
 *   search with instant matching excerpts.
 */
export async function askStudyTutor(opts: AskTutorOptions): Promise<TutorResponse> {
  const isOnline =
    opts.isOnline !== undefined
      ? opts.isOnline
      : typeof navigator === "undefined"
        ? true
        : navigator.onLine;

  const fallbackOffline = (): TutorResponse => {
    const result = runOfflineTutorSearch(opts.query, opts.offlineDocs ?? [], {
      deckId: opts.deckId,
      limit: opts.topK ?? 6,
      cachedPassages: opts.cachedPassages,
    });
    opts.onMetadata?.({
      mode: result.mode,
      grounded: result.grounded,
      citations: result.citations,
      suggestedLessons: result.suggestedLessons,
      quizDecks: result.quizDecks,
    });
    opts.onToken?.(result.answer, result.answer);
    return result;
  };

  if (!isOnline) {
    return fallbackOffline();
  }

  const fetcher = opts.fetcher ?? fetch;
  const endpoint = opts.endpoint ?? apiUrl("/api/tutor");

  try {
    const res = await fetcher(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify({
        query: opts.query,
        deckId: opts.deckId ?? undefined,
        topK: opts.topK ?? 8,
        cachedPassages: opts.cachedPassages ?? [],
      }),
      signal: opts.signal,
    });

    if (!res.ok || !res.body) {
      if (opts.offlineDocs && opts.offlineDocs.length > 0 && res.status >= 500) {
        return fallbackOffline();
      }
      throw new Error(`Tutor endpoint failed (${res.status})`);
    }

    return await consumeTutorSseStream(res.body, {
      onMetadata: opts.onMetadata,
      onToken: opts.onToken,
      onCorrection: opts.onCorrection,
    });
  } catch (err) {
    if (opts.signal?.aborted) throw err;
    if (opts.offlineDocs && opts.offlineDocs.length > 0) {
      return fallbackOffline();
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// FSRS Deck Handoff ("Quiz me on this" buttons -> Rust/WASM FSRS scheduler)
// ---------------------------------------------------------------------------

export interface DeckQuestion {
  id: string;
  deckId: string;
  deckTitle: string;
  question: string;
  options: Array<{ letter: "A" | "B" | "C" | "D"; text: string }>;
  answer: "A" | "B" | "C" | "D";
  explanation: string;
  ref: string;
  bible: string;
}

export interface PrioritizedQuizCard {
  question: DeckQuestion;
  isFocusCard: boolean;
  isDue: boolean;
  retrievability: number;
  priorStability: number | null;
  priorDifficulty: number | null;
  lastReviewMs: number | null;
}

/**
 * Order a deck's questions for an FSRS "Quiz me on this" session:
 * 1. Questions explicitly cited by the tutor (`focusQuestionIds`) come first.
 * 2. Due cards & unseen cards come next.
 * 3. Remaining cards ordered by lowest predicted FSRS retrievability.
 */
export function buildFsrsQuizQueue(
  questions: DeckQuestion[],
  eventLog: StudyEvent[],
  opts: {
    focusQuestionIds?: string[];
    exactFocusOnly?: boolean;
    nowMs?: number;
    limit?: number;
  } = {}
): PrioritizedQuizCard[] {
  const nowMs = opts.nowMs ?? Date.now();
  const focusIds = opts.focusQuestionIds ?? [];
  const focusSet = new Set(focusIds);
  const focusOrder = new Map(focusIds.map((id, idx) => [id, idx]));
  const state: StudyState = reduceLog(eventLog);

  const cards: PrioritizedQuizCard[] = questions.map((q) => {
    const summary = state.cards[q.id];
    const priorStability = summary?.stability ?? null;
    const priorDifficulty = summary?.difficulty ?? null;
    const lastReviewMs = summary?.last_review_ms ?? null;
    const dueAtMs = summary?.due_at_ms ?? null;
    const isDue = dueAtMs === null ? true : dueAtMs <= nowMs;
    const r =
      priorStability && lastReviewMs !== null
        ? retrievability(priorStability, Math.max(0, nowMs - lastReviewMs))
        : 0;
    return {
      question: q,
      isFocusCard: focusSet.has(q.id),
      isDue,
      retrievability: Number(r.toFixed(4)),
      priorStability,
      priorDifficulty,
      lastReviewMs,
    };
  });

  cards.sort((a, b) => {
    if (a.isFocusCard !== b.isFocusCard) return a.isFocusCard ? -1 : 1;
    if (a.isFocusCard && b.isFocusCard) {
      return (focusOrder.get(a.question.id) ?? 0) - (focusOrder.get(b.question.id) ?? 0);
    }
    if (a.isDue !== b.isDue) return a.isDue ? -1 : 1;
    return a.retrievability - b.retrievability;
  });

  if (opts.exactFocusOnly && focusSet.size > 0) {
    const exactCards = cards.filter((c) => c.isFocusCard);
    if (exactCards.length > 0) {
      return opts.limit ? exactCards.slice(0, opts.limit) : exactCards;
    }
  }

  return opts.limit ? cards.slice(0, opts.limit) : cards;
}

/**
 * Record an answer + FSRS rating (1 Again / 2 Hard / 3 Good / 4 Easy) from a
 * tutor-launched quiz session into the CRDT event log and compute the next FSRS schedule.
 */
export async function recordFsrsTutorReview(params: {
  questionId: string;
  lessonId?: string | null;
  correct: boolean;
  grade: 1 | 2 | 3 | 4;
  eventLog: StudyEvent[];
  deviceId: string;
  nowMs?: number;
  persist?: boolean;
}): Promise<{
  schedule: FsrsResult;
  newEvents: StudyEvent[];
  updatedLog: StudyEvent[];
  updatedState: StudyState;
}> {
  const nowMs = params.nowMs ?? Date.now();
  const state = reduceLog(params.eventLog);
  const priorCard = state.cards[params.questionId];
  const prior =
    priorCard?.stability && priorCard?.difficulty
      ? { stability: priorCard.stability, difficulty: priorCard.difficulty }
      : null;

  const schedule = scheduleReview(
    prior,
    params.grade,
    nowMs,
    priorCard?.last_review_ms ?? null
  );

  const suffix = `${nowMs}_${Math.random().toString(36).slice(2, 8)}`;
  const answerEv = makeStudyEvent({
    id: `ans_${params.questionId}_${suffix}`,
    kind: "answer_submitted",
    ts_ms: nowMs,
    device_id: params.deviceId,
    card_id: params.questionId,
    lesson_id: params.lessonId ?? null,
    correct: params.correct,
  });
  const ratingEv = makeStudyEvent({
    id: `rev_${params.questionId}_${suffix}`,
    kind: "review_rated",
    ts_ms: nowMs + 1,
    device_id: params.deviceId,
    card_id: params.questionId,
    lesson_id: params.lessonId ?? null,
    grade: params.grade,
  });

  const newEvents = [answerEv, ratingEv];
  const updatedLog = [...params.eventLog, ...newEvents];
  const updatedState = reduceLog(updatedLog);

  if (params.persist !== false && typeof indexedDB !== "undefined") {
    await saveEvents(newEvents);
  }

  return { schedule, newEvents, updatedLog, updatedState };
}
