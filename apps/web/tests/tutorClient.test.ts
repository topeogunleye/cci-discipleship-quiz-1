/**
 * Vitest verification for Tutor client streaming, clickable citation parsing,
 * graceful offline fallback to local Rust/WASM BM25 (studyCore.ts), and
 * "Quiz me on this" FSRS deck handoff against the full pipeline corpus.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { initStudyCore } from "../src/lib/studyCore.js";
import {
  askStudyTutor,
  buildFsrsQuizQueue,
  parseAnswerSegments,
  recordFsrsTutorReview,
  runOfflineTutorSearch,
  type DeckQuestion,
  type TutorSearchDoc,
} from "../src/lib/tutorClient.js";

const REPO = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../..");

let offlineDocs: TutorSearchDoc[] = [];
let validDeckIds = new Set<string>();
let sampleDeckQuestions: DeckQuestion[] = [];

beforeAll(async () => {
  const wasmBytes = await readFile(
    new URL("../src/wasm/study_core_pkg/study_core_bg.wasm", import.meta.url)
  );
  await initStudyCore(wasmBytes);

  const manifest = JSON.parse(
    await readFile(resolve(REPO, ".pipeline-out/manifest.json"), "utf8")
  ) as { decks: Array<{ id: string }> };
  validDeckIds = new Set(manifest.decks.map((d) => d.id));

  offlineDocs = JSON.parse(
    await readFile(resolve(REPO, ".pipeline-out/tutor-search-docs.json"), "utf8")
  ) as TutorSearchDoc[];

  const soteriologyDeck = JSON.parse(
    await readFile(resolve(REPO, ".pipeline-out/decks/deck_3c5dcd65aed307d2.json"), "utf8")
  ) as { deck: { questions: DeckQuestion[] } };
  sampleDeckQuestions = soteriologyDeck.deck.questions;
});

describe("Graceful offline fallback (Rust/WASM BM25)", () => {
  const domainQueries = [
    "criminal on the cross justification",
    "Isaiah 32:17 assurance of salvation",
    "Nicodemus and Cornelius born again",
    "hermeneutics biblical interpretation context",
    "casting out demons believers authority",
  ];

  const outOfScopeQueries = [
    "Nigerian jollof rice recipe with smoked turkey",
    "Kubernetes HorizontalPodAutoscaler custom metrics yaml",
  ];

  it("answers all 5 domain queries offline via Rust/WASM BM25 with valid deck IDs and timestamps", async () => {
    for (const query of domainQueries) {
      const res = await askStudyTutor({
        query,
        isOnline: false,
        offlineDocs,
      });

      expect(res.mode).toBe("offline-wasm-bm25");
      expect(res.grounded).toBe(true);
      expect(res.answer).toContain("Instant offline excerpts");

      const lessonCites = res.citations.filter((c) => c.type === "lesson");
      expect(lessonCites.length).toBeGreaterThan(0);
      for (const lc of lessonCites) {
        expect(validDeckIds.has(lc.deckId)).toBe(true);
        expect(lc.timestampStart).toBeGreaterThanOrEqual(0);
      }

      // Verify parseAnswerSegments turns inline citations into clickable chips
      const segments = parseAnswerSegments(res.answer, res.citations);
      expect(segments.some((s) => s.kind === "lesson-citation")).toBe(true);

      // Verify FSRS quiz deck handoff links resolve to valid decks
      expect(res.quizDecks.length).toBeGreaterThan(0);
      for (const qd of res.quizDecks) {
        expect(validDeckIds.has(qd.deckId)).toBe(true);
      }
    }
  });

  it("handles 2 out-of-scope queries offline cleanly with valid closest-lesson suggestions", async () => {
    for (const query of outOfScopeQueries) {
      const res = await askStudyTutor({
        query,
        isOnline: false,
        offlineDocs,
      });

      expect(res.mode).toBe("offline-wasm-bm25");
      expect(res.grounded).toBe(false);
      expect(res.answer.toLowerCase()).toContain("do not cover");
      expect(res.suggestedLessons.length).toBeGreaterThan(0);
      for (const l of res.suggestedLessons) {
        expect(validDeckIds.has(l.deckId)).toBe(true);
        expect(l.timestampStart).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it("switches automatically to local Rust/WASM BM25 when online fetch fails", async () => {
    const failingFetch: typeof fetch = async () => {
      throw new TypeError("Failed to fetch (network offline)");
    };
    const res = await askStudyTutor({
      query: "criminal on the cross justification",
      isOnline: true,
      offlineDocs,
      fetcher: failingFetch,
    });
    expect(res.mode).toBe("offline-wasm-bm25");
    expect(res.grounded).toBe(true);
    expect(res.citations.some((c) => c.type === "lesson")).toBe(true);
  });
});

describe("Online SSE streaming client", () => {
  it("streams metadata, tokens, and final citations cleanly", async () => {
    const ssePayload = [
      `event: metadata\ndata: ${JSON.stringify({
        mode: "online-hybrid",
        grounded: true,
        confidence: 0.91,
        citations: [
          {
            type: "lesson",
            label: "[Lesson 5 · 05:03]",
            chunkId: "c_66bcf38b176d97c3",
            deckId: "deck_3c5dcd65aed307d2",
            legacyDeckId: "d-discipleship-experience-section-1-soteriology",
            lessonId: "section-01-justification",
            lessonNumber: 5,
            lessonTitle: "Justification",
            timestampStart: 303,
            timestampLabel: "05:03",
            chunkKind: "quiz-question",
            questionId: "q_66bcf38b176d97c3",
            scriptureRefs: ["Romans 8:33-34"],
          },
          {
            type: "scripture",
            label: "[Romans 8:33-34]",
            reference: "Romans 8:33-34",
            cachedText: null,
            translation: null,
            copyright: null,
            groundedInChunkId: "c_66bcf38b176d97c3",
          },
        ],
        suggestedLessons: [],
        quizDecks: [
          {
            deckId: "deck_3c5dcd65aed307d2",
            legacyDeckId: "d-discipleship-experience-section-1-soteriology",
            deckTitle: "Discipleship Experience (Section 1) Soteriology",
            lessonTitle: "Justification",
            lessonNumber: 5,
            timestampStart: 303,
            focusQuestionIds: ["q_66bcf38b176d97c3"],
          },
        ],
      })}\n\n`,
      `event: token\ndata: ${JSON.stringify({ delta: "Justification is a legal declaration " })}\n\n`,
      `event: token\ndata: ${JSON.stringify({ delta: "[Lesson 5 · 05:03] [Romans 8:33-34]." })}\n\n`,
      `event: done\ndata: ${JSON.stringify({
        mode: "online-hybrid",
        grounded: true,
        confidence: 0.91,
        answer: "Justification is a legal declaration [Lesson 5 · 05:03] [Romans 8:33-34].",
        citations: [
          {
            type: "lesson",
            label: "[Lesson 5 · 05:03]",
            chunkId: "c_66bcf38b176d97c3",
            deckId: "deck_3c5dcd65aed307d2",
            legacyDeckId: "d-discipleship-experience-section-1-soteriology",
            lessonId: "section-01-justification",
            lessonNumber: 5,
            lessonTitle: "Justification",
            timestampStart: 303,
            timestampLabel: "05:03",
            chunkKind: "quiz-question",
            questionId: "q_66bcf38b176d97c3",
            scriptureRefs: ["Romans 8:33-34"],
          },
          {
            type: "scripture",
            label: "[Romans 8:33-34]",
            reference: "Romans 8:33-34",
            cachedText: null,
            translation: null,
            copyright: null,
            groundedInChunkId: "c_66bcf38b176d97c3",
          },
        ],
        suggestedLessons: [],
        quizDecks: [
          {
            deckId: "deck_3c5dcd65aed307d2",
            legacyDeckId: "d-discipleship-experience-section-1-soteriology",
            deckTitle: "Discipleship Experience (Section 1) Soteriology",
            lessonTitle: "Justification",
            lessonNumber: 5,
            timestampStart: 303,
            focusQuestionIds: ["q_66bcf38b176d97c3"],
          },
        ],
        invalidCitationsStripped: [],
        ungroundedQuotesBlocked: 0,
      })}\n\n`,
    ];

    const encoder = new TextEncoder();
    const mockFetch: typeof fetch = async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            for (const chunk of ssePayload) controller.enqueue(encoder.encode(chunk));
            controller.close();
          },
        }),
        { status: 200, headers: { "Content-Type": "text/event-stream" } }
      );

    const streamedDeltas: string[] = [];
    const res = await askStudyTutor({
      query: "What is justification?",
      isOnline: true,
      fetcher: mockFetch,
      onToken: (delta) => streamedDeltas.push(delta),
    });

    expect(streamedDeltas).toHaveLength(2);
    expect(res.mode).toBe("online-hybrid");
    const segments = parseAnswerSegments(res.answer, res.citations);
    expect(segments.some((s) => s.kind === "lesson-citation" && s.citation.timestampStart === 303)).toBe(true);
    expect(segments.some((s) => s.kind === "scripture-citation" && s.citation.reference === "Romans 8:33-34")).toBe(true);
  });

  it("answers deck-scoped summary prompts offline with diverse citations from that deck", () => {
    const firstDeckId = offlineDocs.find((d) => d.deck_id)?.deck_id;
    expect(firstDeckId).toBeTruthy();
    const res = runOfflineTutorSearch(
      "Summarize the key teachings in Discipleship Experience (Section 1) Soteriology",
      offlineDocs,
      { deckId: firstDeckId },
    );
    expect(res.mode).toBe("offline-wasm-bm25");
    expect(res.grounded).toBe(true);
    expect(res.citations.length).toBeGreaterThan(0);
    expect(res.answer).not.toMatch(/do not cover this topic/i);
  });
});

describe("Quiz me on this -> FSRS deck integration", () => {
  it("prioritizes tutor-cited question IDs and schedules FSRS reviews via study-core WASM", async () => {
    const offlineHit = runOfflineTutorSearch("criminal on the cross justification", offlineDocs);
    const focusIds = offlineHit.quizDecks.flatMap((d) => d.focusQuestionIds);
    const targetQid = focusIds[0] ?? sampleDeckQuestions[0].id;

    const queue = buildFsrsQuizQueue(sampleDeckQuestions, [], {
      focusQuestionIds: [targetQid],
      nowMs: 1_750_000_000_000,
      limit: 5,
    });
    expect(queue).toHaveLength(5);
    expect(queue[0].question.id).toBe(targetQid);
    expect(queue[0].isFocusCard).toBe(true);

    const review = await recordFsrsTutorReview({
      questionId: targetQid,
      lessonId: "deck_3c5dcd65aed307d2",
      correct: true,
      grade: 3,
      eventLog: [],
      deviceId: "test-device",
      nowMs: 1_750_000_000_000,
      persist: false,
    });

    expect(review.schedule.stability).toBeGreaterThan(0);
    expect(review.schedule.interval_days).toBeGreaterThan(0);
    expect(review.schedule.due_at_ms).toBeGreaterThan(1_750_000_000_000);
    expect(review.updatedLog).toHaveLength(2);
    expect(review.updatedState.cards[targetQid].reviews).toBe(1);
    expect(review.updatedState.cards[targetQid].attempts).toBe(1);
    expect(review.updatedState.cards[targetQid].correct).toBe(1);
  });

  it("returns only the exact requested cards when exactFocusOnly is true", () => {
    const targetQid = sampleDeckQuestions[2].id;
    const exactQueue = buildFsrsQuizQueue(sampleDeckQuestions, [], {
      focusQuestionIds: [targetQid],
      exactFocusOnly: true,
      nowMs: 1_750_000_000_000,
      limit: 10,
    });
    expect(exactQueue).toHaveLength(1);
    expect(exactQueue[0].question.id).toBe(targetQid);
    expect(exactQueue[0].isFocusCard).toBe(true);
  });
});
