# DiscipleOS v2 — Architecture

> Status: scaffolding stage. The v1 app (`index.html`, `js/`, `decks/`, `curricula/`, `transcripts/`) remains fully functional and is untouched by this monorepo.

## Goals

- **Migration safety**: every v1 progress row, deck ID, and mobile config maps into v2 with zero data loss.
- **Determinism**: all content identity is content-hash based, so offline progress sync survives deck/question reordering and content edits that don't change meaning.
- **Offline-first**: same constraints as v1 — the app works with no network; sync is opportunistic and CRDT-mergeable.

## Repository layout

```
cci-discipleship-quiz-1/
├── index.html, js/, decks/, curricula/, transcripts/, transcript/   # v1 app (frozen, read-only sources)
├── packages/
│   └── content-pipeline/        # TypeScript + Zod. Parses v1 sources → validated, versioned JSON artifacts
├── crates/
│   ├── study-core/              # Rust + wasm-bindgen: scheduling (Leitner boxes), progress model, content-hash IDs
│   ├── cohort-server/           # Rust + axum + tokio: cohort/leaderboard API, Supabase-compatible auth delegation
│   └── ...                      # future: study-core WASM consumed by apps/web
├── apps/
│   └── web/                     # Vite + React + TS + Tailwind — the v2 client (replaces index.html app eventually)
├── .pipeline-out/               # generated artifacts (gitignored) — decks/, curricula/, transcripts/, chunks.json, legacy-aliases.json, manifest.json
└── docs/                        # ARCHITECTURE.md, MIGRATION_GUIDE.md, plus v1 docs
```

## Content pipeline

**Location**: `packages/content-pipeline` (TypeScript, Zod-validated).

**Sources** (never mutated): `decks/*.txt` + `decks/manifest.json`, `curricula/<id>/{quiz.txt, episodes.json, edition.json}`, `transcripts/Section ... .md`, `transcript/*.srt`.

**Outputs** (in `.pipeline-out/`, all with `schemaVersion: 2`):

| Artifact | Contents |
| --- | --- |
| `decks/<deckId>.json` | Deck with questions, options, answer, explanation, REF/BIBLE metadata, `bodyHash` |
| `curricula/<id>.json` | Episode list (videoId, title, series/speaker/playlistId meta), edition video, deck ID list |
| `transcripts/<id>.json` | Cues with speaker + `startMs`/`endMs`, format (`srt` or `markdown-timestamped`) |
| `chunks.json` | Citation-ready text chunks with stable `c_<16hex>` IDs, lesson index, timestamps, speakers |
| `legacy-aliases.json` | v1 `deckId.qN` → v2 `q_<hash>` map for one-time progress migration |
| `manifest.json` | Per-curriculum/deck counts, totals, source fingerprint |

**ID scheme.** A question ID is `q_` + first 16 hex of `sha256(canonical JSON of {deckId, question, options, answer})`. Deck ID is `deck_` + hash of `{sourceFile, title}`. Canonical JSON sorts keys and collapses whitespace before hashing, so:

- Reordering questions or decks never changes an ID.
- Editing explanation/REF/BIBLE does not change a question ID (only `bodyHash` covers question+options+answer).
- Two decks with identical questions still get distinct IDs (deckId is in the hash).
- The legacy `qN` numbering is kept in `legacyId` and in `legacy-aliases.json`.

**Legacy deck IDs.** v1 used `'d-' + slug(title)` with slug = lowercase, non-alphanumerics → `-`, truncated to 60 chars. That truncation is reproduced exactly in `src/legacy-ids.ts`; do not "fix" it, or live progress rows orphan (e.g. `d-discipleship-experience-section-11-believers-authority-chari`).

## Progress & sync model

v1 cloud snapshots use `schemaVersion: 2` with `progress`, `completedToday`, `streak`, `deviceCounters` (including the `legacy` pseudo-device vector). The Supabase `sync_user_progress` RPC rejects any snapshot whose `schemaVersion` is not `'2'` (string check) and caps payloads at 5 MiB with optimistic concurrency (`version` compare-and-swap).

v2 keeps the same snapshot envelope and merge semantics; the only change is **card ID re-keying**: `progress[deckId].cards["<deckId>.qN"]` becomes `progress[deckId].cards["q_<hash>"]`, driven one-time by `legacy-aliases.json`. See MIGRATION_GUIDE.md.

## v2 app architecture (target)

- `apps/web` (Vite + React + TS + Tailwind) renders from pipeline artifacts, not from v1's runtime `decks/starter-decks.js`.
- `crates/study-core` compiles to WASM (wasm-bindgen) and owns the Leitner-box scheduler and progress record shape (`{box, dueAt, attempts, misses, lastSeen}`) so web and native clients share one implementation.
- `crates/cohort-server` (axum + tokio) serves cohort/leaderboard APIs; auth stays delegated to Supabase JWTs — no parallel identity system.
- The Supabase `user_progress` table and RPC contract are unchanged during migration; v2 clients write the same `schemaVersion: 2` envelope.
