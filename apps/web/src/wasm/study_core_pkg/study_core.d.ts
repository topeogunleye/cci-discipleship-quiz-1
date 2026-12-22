/* tslint:disable */
/* eslint-disable */

/**
 * Opaque handle to a BM25 index built from JSON docs.
 */
export class WasmSearchIndex {
    free(): void;
    [Symbol.dispose](): void;
    /**
     * Re-export the indexed docs as JSON (for persistence/debugging).
     */
    docs_json(): string;
    is_empty(): boolean;
    /**
     * Number of indexed chunks.
     */
    len(): number;
    /**
     * Build from a JSON array of `{lesson_id, deck_id, title, text, timestamp_s}`.
     */
    constructor(docs_json: string);
    /**
     * Ranked results JSON for `query`, at most `limit` hits.
     */
    search(query: string, limit: number): string;
}

/**
 * Canonicalise and deduplicate a JSON event log.
 */
export function canonicalize_event_log(log_json: string): string;

/**
 * Retrievability of a card with `stability` days after `elapsed_ms`.
 */
export function fsrs_retrievability(stability: number, elapsed_ms: number): number;

/**
 * Schedule one FSRS review.
 *
 * `prior_json` is `null` (or empty) for a card's first long-term review, or
 * `{"stability":s,"difficulty":d}` from the previous `fsrs_schedule`/`reduce_event_log`
 * result. `grade` is 1 Again / 2 Hard / 3 Good / 4 Easy. `now_ms` and
 * `last_review_ms` are epoch milliseconds; `last_review_ms` may be `0`/absent
 * for a first review, otherwise `delta_t` is derived as `(now_ms - last)/day`.
 */
export function fsrs_schedule(prior_json: string, grade: number, now_ms: number, last_review_ms?: number | null): string;

export function is_due(progress_json: string, now_ms: number): boolean;

/**
 * Create a `StudyEvent` JSON string with the canonical field shape, so JS
 * callers do not have to know the Rust serde representation.
 */
export function make_event(id: string, kind: string, ts_ms: number, device_id: string, card_id?: string | null, lesson_id?: string | null, correct?: boolean | null, grade?: number | null, bookmarked?: boolean | null, day?: string | null): string;

/**
 * Merge two JSON-encoded event logs. Returns the canonical merged JSON.
 * The operation is commutative, associative and idempotent.
 */
export function merge_event_logs(a_json: string, b_json: string): string;

/**
 * Merge any number of JSON-encoded event logs in one call.
 */
export function merge_event_logs_many(logs_json: string): string;

/**
 * Canonical-hash question ID. `canonical_json` must be produced by the same
 * stable-stringify rule as packages/content-pipeline (sorted keys, no spaces).
 */
export function question_content_hash(canonical_json: string): string;

export function record_answer(progress_json: string, correct: boolean, now_ms: number): string;

/**
 * Reduce a JSON event log to materialised study state
 * (`cards`, `bookmarks`, `streak_days`).
 */
export function reduce_event_log(log_json: string): string;

/**
 * One-shot search over JSON docs without retaining an index handle.
 */
export function search_docs(docs_json: string, query: string, limit: number): string;

/**
 * Reduce plus derived streak summary for `today` (YYYY-MM-DD).
 */
export function summarize_event_log(log_json: string, today: string): string;

export function version(): string;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_wasmsearchindex_free: (a: number, b: number) => void;
    readonly canonicalize_event_log: (a: number, b: number) => [number, number, number, number];
    readonly fsrs_retrievability: (a: number, b: number) => number;
    readonly fsrs_schedule: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number, number];
    readonly is_due: (a: number, b: number, c: number) => [number, number, number];
    readonly make_event: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number, m: number, n: number, o: number, p: number) => [number, number, number, number];
    readonly merge_event_logs: (a: number, b: number, c: number, d: number) => [number, number, number, number];
    readonly merge_event_logs_many: (a: number, b: number) => [number, number, number, number];
    readonly question_content_hash: (a: number, b: number) => [number, number];
    readonly record_answer: (a: number, b: number, c: number, d: number) => [number, number, number, number];
    readonly reduce_event_log: (a: number, b: number) => [number, number, number, number];
    readonly search_docs: (a: number, b: number, c: number, d: number, e: number) => [number, number, number, number];
    readonly summarize_event_log: (a: number, b: number, c: number, d: number) => [number, number, number, number];
    readonly version: () => [number, number];
    readonly wasmsearchindex_docs_json: (a: number) => [number, number];
    readonly wasmsearchindex_is_empty: (a: number) => number;
    readonly wasmsearchindex_len: (a: number) => number;
    readonly wasmsearchindex_new: (a: number, b: number) => [number, number, number];
    readonly wasmsearchindex_search: (a: number, b: number, c: number, d: number) => [number, number, number, number];
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
