# DiscipleOS v2 — Migration Guide (zero data loss)

This document is the operational contract for moving an existing v1 installation (`cci-discipleship-quiz-1`) onto DiscipleOS v2 without losing a single progress record, deck, streak, device counter, or mobile setting.

## 0. Rule zero

**Never delete or mutate** source files in `decks/`, `curricula/`, or `transcripts/`. The pipeline opens them read-only. Generated output goes exclusively to `.pipeline-out/`. The v1 app keeps working throughout the migration.

## 1. What changes in v2

| Concern | v1 | v2 |
| --- | --- | --- |
| Question identity | Composite `deckId + '.' + qN`, e.g. `d-discipleship-experience-section-6-prayer.q25` | `q_<16 hex>` deterministic content hash |
| Deck identity | `d-` + slug of title, truncated to 60 chars | `deck_<16 hex>` hash of source file + title; legacy ID retained as alias |
| Content source | Runtime `decks/starter-decks.js` generated from `.txt` files | `packages/content-pipeline` artifacts in `.pipeline-out/` |
| Cloud snapshot | `schemaVersion: 2` JSON in `public.user_progress.data` | Same envelope and version check; only card keys change |
| Study logic | `js/study.js` + `js/app.js` | `crates/study-core` compiled to WASM (same Leitner model) |
| Web client | `index.html` + `js/` | `apps/web` (Vite + React + TS + Tailwind) |

## 2. Build the alias map

```bash
npm run pipeline          # writes .pipeline-out/ with all artifacts
npm run pipeline:test     # 18 Vitest schema-validation tests
```

`.pipeline-out/legacy-aliases.json` has one entry per question (3,072 in the current repo):

```json
{
  "legacyDeckId": "d-discipleship-experience-section-6-prayer",
  "legacyCardId": "d-discipleship-experience-section-6-prayer.q25",
  "questionId": "q_0123456789abcdef",
  "deckId": "deck_0123456789abcdef",
  "title": "Discipleship Experience (Section 6) Prayer"
}
```

The map is generated from content, not stored manually. Regenerate it whenever source content changes.

## 3. Local progress migration (browser / device)

v1 local state lives in IndexedDB (`cci-study-data` / per-edition DBs, store `state`, key `current` or `account:<owner>`) and legacy `localStorage` keys (`flashdecks.v1`, `plug-podcast.study.v1`, `discipleship-nationals.study.v1`, `triumph30.study.v1`).

For each storage key:

1. Read the whole state object. Preserve **every field verbatim** except the ID re-keying below: `decks`, `progress`, `watchHistory`, `settings`, `onboarding`, `streak`, `devotions`, `completedToday`, `cloudSyncDeviceId`, `seeded`, `dataVersion`, `pausedSession`.
2. For each `progress[deckId].cards[cardId]` where `cardId` matches `<deckId>.qN`, look up `cardId` in `legacy-aliases.json`. Rename the key to `questionId`; copy the value unchanged (`{box, dueAt, attempts, misses, lastSeen}`, or legacy string `"known"`/`"unknown"`).
3. Re-key the same composite card IDs inside `watchHistory`, `pausedSession`, and `deviceCounters[*].progress[deckId].cards`. This is critical: `deviceCounters` includes a pseudo-device named `"legacy"`; losing it causes double-counting on the next merge.
4. Do not touch `completedToday` (date → count), `streak.lastStreakDate` (`YYYY-MM-DD`), or `best` records (`{pct, score, total, date}`).
5. Write the migrated state under the v2 storage key **atomically**; keep the v1 record until the first successful v2 load is confirmed, then archive (do not delete) it.

If an alias is missing for a card ID (e.g. an imported user-created deck or an historically renumbered q27/q9 card), **keep the original ID verbatim** rather than dropping it. Imported decks use `d<uid>()` IDs and user cards `deckId + '.n' + uid()` — these are not in the alias map and must survive as-is.

## 4. Cloud progress migration (Supabase)

The contract in `supabase/migrations/20261103000000_user_progress.sql` must remain in place:

- Table `public.user_progress`: `user_id uuid PK`, `version bigint`, `data jsonb`, `updated_at`.
- `get_user_progress()` returns `{version, data}` (or `{version: 0, data: null}`).
- `sync_user_progress(p_expected_version, p_data)` requires `p_data->>'schemaVersion' = '2'`, payload ≤ 5,242,880 bytes, and compares versions.
- Statement timeouts from `20261107000000_progress_statement_timeouts.sql` (5s get, 10s sync) remain.

**Do not bump `schemaVersion`** during v2 rollout — the RPC hard-rejects anything else, and changing the check requires a coordinated migration. v2 writes the same envelope:

```json
{
  "schemaVersion": 2,
  "progress": { "<deckId>": { "cards": { "<q_hash>": { ... } }, "best": null } },
  "completedToday": {},
  "streak": { "lastStreakDate": null },
  "deviceCounters": { "<deviceId>": { "progress": {}, "completedToday": {} } }
}
```

Migration procedure per user:

1. `get_user_progress()` → obtain `{version, data}`.
2. Re-key card IDs in `data.progress`, `data.deviceCounters`, and any nested vectors as in §3. Leave `deviceCounters.legacy` intact.
3. Call `sync_user_progress(version, migratedData)`. If it returns `{ok: false, version, data}` (another device won), re-merge using the v1 CRDT rules (max counters, known beats unknown, base-delta addition for attempts/misses) on the **returned server data**, re-apply re-keying, and retry with the fresh version.
4. Preserve the device ID stored in `localStorage['cci-study-sync-device-id']` (`device-<32 hex>`) and the base snapshot in `cci-study-progress-base.<userId>` — do not regenerate them, or counter vectors fork.

Keep a server-side backup of the original `data` JSON before the first v2 write (e.g. `user_progress_backup_v1` table or export). Rollback = restore original JSON with its original version.

## 5. Capacitor / mobile config mapping

Copy these settings into the v2 app config unchanged:

| v1 setting | Value | v2 destination |
| --- | --- | --- |
| `appId` | `com.cci.discipleshipstudy` | `capacitor.config.json` (iOS bundle ID / Android application ID must match to update in place) |
| `appName` | `Disciple` | same |
| `webDir` | `dist-native` | keep the separate offline native build path in `apps/web` build config |
| `ios.contentInset` | `automatic` | same |
| Android permissions | `INTERNET`, FileProvider authority `${applicationId}.fileprovider` | keep in `android/app/src/main/AndroidManifest.xml` |
| iOS orientation | portrait + iPad | keep in `ios/App/App/Info.plist` |
| Capacitor plugins | `@capacitor/app` 8.1.2, `@capacitor/filesystem` 8.1.5, `@capacitor/share` 8.0.3, core/android/ios 8.4.3 | keep versions aligned in v2 package manifest |
| PWA manifest | id `./`, start_url `./app/`, standalone, theme `#B5173A`, background `#F5F6FB` | `apps/web/public/manifest.webmanifest` |
| Service worker cache | `cci-study-pwa-v150`, precache `app/` | bump name only when the v2 shell is ready; keep offline fallback |
| CSP (`_headers`) | `script-src 'self' 'unsafe-inline' pkg.api.bible`; `connect-src *.supabase.co api.bible youversion esv` | preserve exactly in v2 hosting config |

The native bridge (`js/native-bridge.mjs`) uses Capacitor App/Filesystem/Share for offline backup/export; v2 must keep the same plugin surface so existing device exports remain readable. `cap sync` must run against the v2 web build only after the app shell is verified.

## 6. Verification checklist

- [ ] `npm run pipeline` → zero errors, zero duplicate IDs; counts match `manifest.json`.
- [ ] `npm run pipeline:test` → all Vitest schema tests pass.
- [ ] Compare alias-map length with total question count (3,072 today).
- [ ] On a staging account: snapshot before, migrate, snapshot after; diff field-by-field ignoring renamed card keys.
- [ ] Conflict-test: two devices write concurrently; verify CRDT merge and `ok:false` retry path.
- [ ] Offline test: airplane-mode study session still writes progress; reconnect and verify sync.
- [ ] Native: install v2 over v1 on Android and iOS using the same appId; verify local data survives.
