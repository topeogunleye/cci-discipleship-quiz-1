/**
 * studyCore.ts — thin typed wrapper around the study-core WASM module
 * (crates/study-core, compiled with wasm-pack --target web) with IndexedDB
 * persistence for the offline event log and search index.
 *
 * The WASM boundary is JSON strings only, so every function here is a typed
 * facade: parse once, call, return plain objects.
 */
import init, {
  canonicalize_event_log,
  fsrs_retrievability,
  fsrs_schedule,
  is_due,
  make_event,
  merge_event_logs,
  merge_event_logs_many,
  record_answer,
  reduce_event_log,
  summarize_event_log,
  version,
  WasmSearchIndex,
} from "../wasm/study_core_pkg/study_core.js";

// ---------------------------------------------------------------------------
// Types mirroring crates/study-core serde shapes
// ---------------------------------------------------------------------------

export type EventKind =
  | "answer_submitted"
  | "review_rated"
  | "streak_heartbeat"
  | "bookmark_toggled";

/** A single append-only study event (canonical serde shape). */
export interface StudyEvent {
  id: string;
  kind: EventKind;
  ts_ms: number;
  device_id: string;
  card_id?: string | null;
  lesson_id?: string | null;
  correct?: boolean | null;
  grade?: number | null;
  bookmarked?: boolean | null;
  day?: string | null;
}

export interface MemoryState {
  stability: number;
  difficulty: number;
}

export interface FsrsResult extends MemoryState {
  interval_days: number;
  due_at_ms: number;
  retrievability: number;
}

export interface CardSummary {
  attempts: number;
  correct: number;
  reviews: number;
  last_answer_ms?: number | null;
  last_review_ms?: number | null;
  last_grade?: number | null;
  stability?: number | null;
  difficulty?: number | null;
  due_at_ms?: number | null;
}

export interface StudyState {
  cards: Record<string, CardSummary>;
  bookmarks: Record<string, boolean>;
  streak_days: string[];
}

export interface StudySummary extends StudyState {
  current_streak: number;
  longest_streak: number;
}

export interface SearchDoc {
  lesson_id: string;
  deck_id?: string;
  title?: string;
  text: string;
  timestamp_s?: number;
}

export interface SearchHit {
  lesson_id: string;
  deck_id: string;
  title: string;
  snippet: string;
  snippet_start: number;
  score: number;
  timestamp_s: number;
}

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------

let initPromise: Promise<unknown> | null = null;
let wasmVersion: string | null = null;

/**
 * Initialise the WASM module exactly once (idempotent).
 *
 * In browsers the default call resolves `study_core_bg.wasm` relative to the
 * module URL and fetches it. Node/Vitest callers pass the compiled bytes (or
 * a precompiled `WebAssembly.Module`) explicitly, since Node cannot `fetch`
 * `file://` URLs.
 */
export async function initStudyCore(
  input?: BufferSource | WebAssembly.Module
): Promise<void> {
  if (!initPromise) {
    initPromise = (
      input !== undefined ? init({ module_or_path: input }) : init()
    ).then(() => {
      wasmVersion = version();
    });
  }
  await initPromise;
}

function assertReady(): void {
  if (!initPromise) throw new Error("study-core not initialised; call initStudyCore() first");
}

/** WASM crate version, after init. */
export async function studyCoreVersion(): Promise<string> {
  await initStudyCore();
  return wasmVersion as string;
}

// ---------------------------------------------------------------------------
// Events & CRDT merge
// ---------------------------------------------------------------------------

/** Build a canonical StudyEvent object (shape controlled by Rust). */
export function makeStudyEvent(
  fields: Omit<StudyEvent, "ts_ms"> & { ts_ms?: number }
): StudyEvent {
  assertReady();
  return JSON.parse(
    make_event(
      fields.id,
      fields.kind,
      fields.ts_ms ?? Date.now(),
      fields.device_id,
      fields.card_id ?? null,
      fields.lesson_id ?? null,
      fields.correct ?? null,
      fields.grade ?? null,
      fields.bookmarked ?? null,
      fields.day ?? null
    )
  ) as StudyEvent;
}

/** Merge two event logs (commutative / associative / idempotent). */
export function mergeLogs(a: StudyEvent[], b: StudyEvent[]): StudyEvent[] {
  assertReady();
  return JSON.parse(merge_event_logs(JSON.stringify(a), JSON.stringify(b))) as StudyEvent[];
}

/** Merge any number of event logs in one call. */
export function mergeManyLogs(logs: StudyEvent[][]): StudyEvent[] {
  assertReady();
  return JSON.parse(merge_event_logs_many(JSON.stringify(logs))) as StudyEvent[];
}

/** Canonicalise (dedupe + sort) a single log. */
export function canonicalizeLog(log: StudyEvent[]): StudyEvent[] {
  assertReady();
  return JSON.parse(canonicalize_event_log(JSON.stringify(log))) as StudyEvent[];
}

/** Reduce a log to materialised state. */
export function reduceLog(log: StudyEvent[]): StudyState {
  assertReady();
  return JSON.parse(reduce_event_log(JSON.stringify(log))) as StudyState;
}

/** Reduce + current/longest streak for `today` (YYYY-MM-DD). */
export function summarizeLog(log: StudyEvent[], today: string): StudySummary {
  assertReady();
  return JSON.parse(summarize_event_log(JSON.stringify(log), today)) as StudySummary;
}

// ---------------------------------------------------------------------------
// FSRS
// ---------------------------------------------------------------------------

/** Schedule one FSRS review; prior may be null for a first review. */
export function scheduleReview(
  prior: MemoryState | null,
  grade: 1 | 2 | 3 | 4,
  nowMs: number,
  lastReviewMs?: number | null
): FsrsResult {
  assertReady();
  return JSON.parse(
    fsrs_schedule(prior ? JSON.stringify(prior) : "null", grade, nowMs, lastReviewMs ?? null)
  ) as FsrsResult;
}

/** Predicted recall probability for a card after elapsedMs. */
export function retrievability(stability: number, elapsedMs: number): number {
  assertReady();
  return fsrs_retrievability(stability, elapsedMs);
}

/** Legacy Leitner helpers. */
export function recordAnswer(progressJson: string, correct: boolean, nowMs: number): string {
  assertReady();
  return record_answer(progressJson, correct, nowMs);
}

export function isCardDue(progressJson: string, nowMs: number): boolean {
  assertReady();
  return is_due(progressJson, nowMs);
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

let searchIndex: WasmSearchIndex | null = null;
let searchIndexSource: string | null = null;

/** Build (or reuse) the singleton BM25 index over `docs`. */
export function buildSearchIndex(docs: SearchDoc[]): void {
  assertReady();
  const json = JSON.stringify(docs);
  if (searchIndex && searchIndexSource === json) return;
  if (searchIndex) searchIndex.free();
  searchIndex = new WasmSearchIndex(json);
  searchIndexSource = json;
}

/** Ranked search over the singleton index. */
export function searchLessons(query: string, limit = 10): SearchHit[] {
  assertReady();
  if (!searchIndex) return [];
  return JSON.parse(searchIndex.search(query, limit)) as SearchHit[];
}

// ---------------------------------------------------------------------------
// IndexedDB persistence
// ---------------------------------------------------------------------------

const DB_NAME = "discipleos-study";
const DB_VERSION = 1;
const STORE_EVENTS = "events";
const STORE_META = "meta";

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_EVENTS)) {
          db.createObjectStore(STORE_EVENTS, { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error("IndexedDB open failed"));
    });
  }
  return dbPromise;
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

/** Persist events to IndexedDB (put is idempotent on event id). */
export async function saveEvents(events: StudyEvent[]): Promise<void> {
  if (events.length === 0) return;
  const db = await openDb();
  const tx = db.transaction(STORE_EVENTS, "readwrite");
  const store = tx.objectStore(STORE_EVENTS);
  for (const ev of events) store.put(ev);
  await txDone(tx);
}

/** Load all persisted events (unordered; canonicalise before use). */
export async function loadEvents(): Promise<StudyEvent[]> {
  const db = await openDb();
  const tx = db.transaction(STORE_EVENTS, "readonly");
  const req = tx.objectStore(STORE_EVENTS).getAll();
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result as StudyEvent[]);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB read failed"));
  });
}

/** Persist the search corpus (used to rebuild the index after restart). */
export async function saveSearchDocs(docs: SearchDoc[]): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORE_META, "readwrite");
  tx.objectStore(STORE_META).put(docs, "search_docs");
  await txDone(tx);
}

/** Load the persisted search corpus, if any. */
export async function loadSearchDocs(): Promise<SearchDoc[] | null> {
  return loadMeta<SearchDoc[]>("search_docs");
}

/** Persist an arbitrary metadata value in the `meta` IndexedDB object store. */
export async function saveMeta<T>(key: string, value: T): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORE_META, "readwrite");
  tx.objectStore(STORE_META).put(value, key);
  await txDone(tx);
}

/** Load an arbitrary metadata value from the `meta` IndexedDB object store. */
export async function loadMeta<T>(key: string): Promise<T | null> {
  const db = await openDb();
  const tx = db.transaction(STORE_META, "readonly");
  const req = tx.objectStore(STORE_META).get(key);
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB read failed"));
  });
}

/** Close and forget the cached DB handle (mainly for tests). */
export async function closeDb(): Promise<void> {
  if (dbPromise) {
    const db = await dbPromise;
    db.close();
    dbPromise = null;
  }
}

/** Delete the whole study database (logout / data reset). */
export async function deleteDb(): Promise<void> {
  await closeDb();
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error ?? new Error("IndexedDB delete failed"));
    req.onblocked = () => resolve(); // proceed when other handles close
  });
}
