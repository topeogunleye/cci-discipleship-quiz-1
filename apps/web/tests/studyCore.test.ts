/**
 * Vitest coverage for the study-core WASM module (loaded via the typed
 * wrapper) and its persistence layer. Node has no IndexedDB, so persistence
 * tests are skipped there; the pure WASM logic is fully covered everywhere.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { readFile } from "node:fs/promises";
import {
  initStudyCore,
  studyCoreVersion,
  makeStudyEvent,
  mergeLogs,
  mergeManyLogs,
  canonicalizeLog,
  reduceLog,
  summarizeLog,
  scheduleReview,
  retrievability,
  buildSearchIndex,
  searchLessons,
  saveEvents,
  loadEvents,
  saveSearchDocs,
  loadSearchDocs,
  deleteDb,
  type StudyEvent,
  type SearchDoc,
} from "../src/lib/studyCore.js";

const hasIndexedDb = typeof indexedDB !== "undefined";

beforeAll(async () => {
  // Node cannot fetch the wasm URL, so pass the compiled bytes explicitly.
  const wasmBytes = await readFile(
    new URL("../src/wasm/study_core_pkg/study_core_bg.wasm", import.meta.url)
  );
  await initStudyCore(wasmBytes);
});

describe("study-core wasm", () => {
  it("exposes a version", async () => {
    const v = await studyCoreVersion();
    expect(v).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("makeStudyEvent produces the canonical serde shape", () => {
    const ev = makeStudyEvent({
      id: "e1",
      kind: "answer_submitted",
      device_id: "dev-1",
      card_id: "c1",
      correct: true,
    });
    expect(ev.ts_ms).toBeGreaterThan(0);
    expect(ev).toMatchObject({ id: "e1", kind: "answer_submitted", correct: true });
    expect(ev.bookmarked).toBeUndefined(); // None is skipped in serde output
  });
});

describe("CRDT merge laws (via wasm)", () => {
  const ev = (id: string, ts: number, card = "c1"): StudyEvent => ({
    id,
    kind: "answer_submitted",
    ts_ms: ts,
    device_id: "d",
    card_id: card,
    correct: true,
  });

  it("is commutative", () => {
    const a = [ev("a", 1), ev("b", 3)];
    const b = [ev("b", 3), ev("c", 2), ev("a", 1)];
    expect(mergeLogs(a, b)).toEqual(mergeLogs(b, a));
  });

  it("is associative", () => {
    const a = [ev("a", 1)];
    const b = [ev("b", 2)];
    const c = [ev("c", 3)];
    expect(mergeManyLogs([mergeLogs(a, b), c])).toEqual(mergeLogs(a, mergeLogs(b, c)));
  });

  it("is idempotent", () => {
    const a = [ev("a", 1), ev("b", 2)];
    expect(mergeLogs(a, a)).toEqual(canonicalizeLog(a));
    expect(canonicalizeLog([...a, ...a])).toEqual(canonicalizeLog(a));
  });

  it("reduces out-of-order logs deterministically", () => {
    const review = (id: string, ts: number, grade: 1 | 2 | 3 | 4): StudyEvent => ({
      id,
      kind: "review_rated",
      ts_ms: ts,
      device_id: "d",
      card_id: "verse1",
      grade,
    });
    const shuffled = [review("r2", 10_000, 3), review("r1", 0, 3)];
    const ordered = [review("r1", 0, 3), review("r2", 10_000, 3)];
    expect(reduceLog(shuffled)).toEqual(reduceLog(ordered));
    const state = reduceLog(ordered);
    expect(state.cards["verse1"].reviews).toBe(2);
    // streak_days is a sorted set of unique active days; both reviews share one.
    expect(state.streak_days).toEqual(["1970-01-01"]);
  });
});

describe("streak summary", () => {
  it("counts consecutive days and tolerates a one-day gap", () => {
    const hb = (id: string, day: string): StudyEvent => ({
      id,
      kind: "streak_heartbeat",
      ts_ms: 0,
      device_id: "d",
      day,
    });
    const log = [
      hb("h1", "2026-12-18"),
      hb("h2", "2026-12-19"),
      hb("h3", "2026-12-20"),
      hb("h4", "2026-12-22"),
    ];
    const s = summarizeLog(log, "2026-12-22");
    expect(s.current_streak).toBe(1);
    expect(s.longest_streak).toBe(3);
    expect(s.streak_days).toEqual(["2026-12-18", "2026-12-19", "2026-12-20", "2026-12-22"]);
  });
});

describe("FSRS scheduling", () => {
  it("first review yields initial stability and a due date > now", () => {
    const now = 1_700_000_000_000;
    const r = scheduleReview(null, 3, now);
    expect(r.stability).toBeGreaterThan(0);
    expect(r.difficulty).toBeGreaterThanOrEqual(1);
    expect(r.difficulty).toBeLessThanOrEqual(10);
    expect(r.due_at_ms).toBeGreaterThan(now);
    expect(r.retrievability).toBeCloseTo(1, 5);
  });

  it("good reviews grow stability, again shrinks it", () => {
    const now = 1_700_000_000_000;
    const first = scheduleReview(null, 3, now);
    const day = 86_400_000;
    const good = scheduleReview(
      { stability: first.stability, difficulty: first.difficulty },
      3,
      now + 3 * day,
      now
    );
    expect(good.stability).toBeGreaterThan(first.stability);
    const again = scheduleReview(
      { stability: good.stability, difficulty: good.difficulty },
      1,
      now + 30 * day,
      now + 3 * day
    );
    expect(again.stability).toBeLessThan(good.stability);
    expect(again.due_at_ms).toBeGreaterThan(now + 30 * day);
  });

  it("retrievability decays with elapsed time", () => {
    const r0 = retrievability(10, 0);
    const r10 = retrievability(10, 10 * 86_400_000);
    expect(r0).toBeGreaterThan(r10);
    expect(r0).toBeLessThanOrEqual(1);
  });
});

describe("BM25 search", () => {
  const docs: SearchDoc[] = [
    {
      lesson_id: "lesson_psa24_01",
      deck_id: "triumph30",
      title: "Psalm 24 — The King of Glory",
      text: "The earth is the LORD's, and the fullness thereof; the world and those who dwell therein.",
      timestamp_s: 12,
    },
    {
      lesson_id: "lesson_john3_01",
      deck_id: "gospel",
      title: "John 3 — Born Again",
      text: "For God so loved the world that he gave his only Son.",
      timestamp_s: 30,
    },
  ];

  it("builds an index and returns ranked hits", () => {
    buildSearchIndex(docs);
    const hits = searchLessons("fullness of the world", 10);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].lesson_id).toMatch(/^lesson_/);
    expect(hits[0].score).toBeGreaterThan(0);
    expect(typeof hits[0].timestamp_s).toBe("number");
  });

  it("returns nothing for nonsense queries", () => {
    buildSearchIndex(docs);
    expect(searchLessons("zzzqqq wubble", 10)).toEqual([]);
  });

  it("keeps lesson ids and timestamps exact", () => {
    buildSearchIndex(docs);
    const hits = searchLessons("born again", 5);
    const john = hits.find((h) => h.lesson_id === "lesson_john3_01");
    expect(john).toBeDefined();
    expect(john!.timestamp_s).toBe(30);
  });
});

describe("IndexedDB persistence", () => {
  it.skipIf(!hasIndexedDb)("round-trips events and search docs", async () => {
    await deleteDb();
    const events: StudyEvent[] = [
      makeStudyEvent({ id: "p1", kind: "answer_submitted", device_id: "d", card_id: "c1", correct: true }),
      makeStudyEvent({ id: "p2", kind: "streak_heartbeat", device_id: "d", day: "2026-12-22" }),
    ];
    await saveEvents(events);
    const loaded = await loadEvents();
    expect(loaded.map((e) => e.id).sort()).toEqual(["p1", "p2"]);
    // Re-saving the same ids is idempotent.
    await saveEvents(events);
    expect((await loadEvents()).length).toBe(2);

    const docs: SearchDoc[] = [{ lesson_id: "l1", text: "hello world", timestamp_s: 1 }];
    await saveSearchDocs(docs);
    expect(await loadSearchDocs()).toEqual(docs);

    await deleteDb();
    expect(await loadEvents()).toEqual([]);
  }, 10_000);
});
