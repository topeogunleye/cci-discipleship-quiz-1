# Rocket menu scroll and focus — local QA, 30 November 2026

Status: locally verified and approved for commit, push, merge and deployment on 30 November 2026.
Preview: http://localhost:8037/app/#/
Branch: codex/rocket-menu-scroll-lock. Starting commit: 49a6e70.

## Behavior

- While the rocket menu is open, fix the body at the saved horizontal/vertical scroll position and hide root overflow. Compensate for the removed scrollbar gutter. Restore the previous inline styles, priorities and position immediately when the menu closes; normal smooth scrolling resumes afterward.
- The menu retains its own bounded vertical scrolling at all widths, including short landscape windows. Its backdrop covers the complete viewport; desktop reading-width rules now exclude the fixed rocket overlays.
- X/rocket, outside click and Escape close the menu. Focus returns without scrolling to the original visible opener, or the visible equivalent after a breakpoint change. Desktop uses Study options, since its rocket button is hidden.
- Tab and Shift+Tab cycle through visible menu controls. Arrow keys, Home and End navigate menu options. Hidden desktop controls are excluded; Tab recovers focus into the menu after a background rerender.
- Navigation/history releases the scroll lock, allowing the new route to set its own scroll position. Study state and session safeguards are unchanged.
- Touch-action rules block backdrop panning and permit vertical menu panning and pinch zoom. These are implementation rules, not a claim of physical-device testing.

## Verification

- Build passed: node scripts/build.js. PWA cache prepared as v125.
- Full Node suite: 391 tests; 389 passed, 0 failed, 2 existing content-lint TODOs. Four new regression tests cover restoration of scroll/styles/study state, menu keyboard containment, desktop focus return, and route/history cleanup. The extracted video-render test fixture also verifies that non-Home rendering releases the lock.
- Browser checks: 320x640, 390x844, 568x320 landscape, 768x1024 tablet, and 1440x540 desktop. No authenticated account or study answers used.
- At 390px, Home was scrolled to y=147.333328px. Opening retained the hero's visual position (within 0.02 CSS px), PageDown did not move the background, and Escape, outside click and X each restored exactly y=147.333328px and rocket focus. Original root/body inline properties were removed again.
- In 568x320 landscape, the menu viewport was 210px with 228px content. End moved focus to Flashcards and independently scrolled the menu by 18px; the focused option remained visible. Closing restored the original background position.
- Desktop Tab wrapping excluded the hidden rocket. Escape returned to Study options, including when the viewport changed from mobile while the menu was open. Backdrop bounds were exactly 0,0,1440,540; tablet bounds were 0,0,768,1024.
- The Flashcards shortcut opened its existing lesson picker with body scrolling unlocked. The picker was closed without starting/replacing a study session.
- Browser console: no warnings or errors in the final checks.

## Evidence and limits

Evidence folder: C:/Users/topeo/.codex/visualizations/2026/11/15/01a1dfae-20cf-7502-99f7-41a2380f76cd/rocket-scroll-2026-11-30/
Screenshots: before-open-390.jpg, menu-open-390-final.jpg, menu-open-320.jpg, menu-landscape-568.jpg, menu-open-tablet-768.jpg, menu-open-desktop.jpg.
DOM measurements: scroll-observations.json. Test output: node-tests.log.

Checks used the in-app browser with the existing local guest profile, preserving its paused study. Physical iOS/Android swipe/pinch gestures, VoiceOver/TalkBack and axe were not tested. Fixed-body locking is designed to support mobile Safari, but native-device behavior still needs a device check. No dependencies installed and no deployment performed.

---

# Home and Practice visual restoration — local review, 29 November 2026

Status: locally verified and approved for commit, push, merge and deployment on 29 November 2026.
Preview: http://localhost:8037/app/#/

## Direction and comparison

Historical reference: 7cde998, immediately before Quiet Study PR #65 (b9f71ca). Starting implementation: 95859ad. The checkout was clean before this task. Changes are on codex/restore-home-practice-style.

The user selected restoration of the earlier visual character while retaining current navigation and functionality, then selected Journey-style neutral cards with coloured accents and a softer Home banner. The intermediate full-colour restoration is superseded by the final neutral treatment.

1. Historical Home and Practice: captured in light mode from a separate read-only archive of 7cde998. Strong gradient cards, larger icons, illustrated Home hero and rounded surfaces provided personality. Historical Home listed the full lesson catalogue; that old information structure was not restored.
2. Current baseline: captured from an unchanged archive of 95859ad. Home used a flat grey study card and short neutral recording rows; Practice used small white coverage rows. These are design preferences, not functional defects.
3. Final Home: healthy at 320, 390, 768, 1024 and 1440 CSS px. Soft lavender study banner, original historical landscape illustration, larger session icon, burgundy primary action and neutral recording cards with chapter accent borders. Existing next-recording recommendations, header navigation, Home rocket, session context and End session controls remain. Before/final mobile Home evidence uses the same paused flashcard state, Card 1 of 5; no answers were recorded.
4. Final Practice: healthy at all five widths. Larger mode icons, rounded neutral coverage cards, chapter accent borders, selected tint/check/border and current session summary. Current two-section setup, helper text and single/multiple selection remain. Larger tiles require more vertical scrolling than the compact baseline. At 768px, two columns avoid awkward word breaks; desktop uses four lesson columns.
5. Keyboard and themes: a real Practice focus-loss defect was found during selection refresh. Focus is now restored to the same mode, coverage tile or multi-select control, and Tab continues to the next control. Enter/Space, single/multiple selection, All lessons, Mixed practice and summaries were manually checked. Saved Dark preference survived a reload; review preview returned to Light. Default theme and stored preferences were not migrated or rewritten.

## Validation

- Build passed: node scripts/build.js.
- Full Node suite: 387 tests, 385 passed, 0 failed, 2 pre-existing content-lint TODOs (answer distribution and longest-option bias).
- Targeted PWA/accessibility/session-switching suite: 54 passed after the focus fix; final build and PWA tests checked separately.
- Final responsive DOM checks: no horizontal overflow on either page at 320, 390, 768, 1024 and 1440 CSS px. Practice controls sampled at narrow widths met 44px minimum dimensions.
- Practice title, stats and mode-description text: minimum sampled solid-surface contrast 5.14:1 Light and 6.73:1 Dark. This is a component check, not a conformance claim.
- No browser console errors or warnings in the final preview.
- New landscape asset reused the original SVG from 7cde998; included in the PWA v124 precache. Generated web/native assets updated.

## Scope and limits

No authenticated account, private media or server settings were touched. Browser QA used isolated loopback origins and guest state; an unanswered flashcard session was opened and paused to match comparison screenshots. Existing user-origin sessions were not reset. Study storage, account separation, quiz scoring, playback, onboarding and public landing source were not changed. No dependencies installed.

Browser screenshots and DOM/keyboard checks were used. No axe extension scan, screen-reader session, physical-device/native runtime or full WCAG conformance assessment was performed. The browser could not capture full-page images; accepted evidence uses viewport captures, including a separate scrolled session-summary state. Scrollbars and browser capture density can make raster dimensions differ from requested CSS widths.

## Files

- js/app.js:2388 — decorative historical hero asset.
- js/app.js:2435 — chapter identity on current recording links.
- js/app.js:3767,3838 — Practice focus retention across rendering.
- style.css:10915 — scoped visual restoration and responsive rules.
- icons/home-study-landscape.svg — reused historical illustration.
- service-worker.js and tests/pwa.test.js — v124 and offline asset coverage.
- dist/ — corresponding generated assets.

Evidence and comparison gallery: review.html in this folder. Requested-width DOM records: responsive-checks.json.

---

# Native playback controls and landscape fitting — 28 November 2026

final result: passed

This is the current local implementation. It supersedes the separate playback-button approaches recorded below. The earlier Home End session placement remains in place.

## Target and visual comparison

- Approved direction: native controls inside the video, no duplicate row below it, complete player visible in short landscape screens, keyboard focus returned to the native player after study/transcript use.
- Evidence root: `C:/Users/topeo/.codex/visualizations/2026/11/15/01a1dfae-20cf-7502-99f7-41a2380f76cd/`.
- Mobile source: `playback-placement-audit-2026-11-28/02b-paused-mobile-390.jpg`; implementation: `native-playback-implementation-2026-11-28/watch-390-final.jpg`. Both use 390 × 844 CSS pixels, Auto/dark theme, Original Sin paused at 2:54, collapsed watching tools. The saved images are 390 × 844 pixels. `mobile-comparison.jpg` combines matching captures at their original size; no density normalization was needed.
- Landscape source: `playback-placement-audit-2026-11-28/12-inline-landscape-844.jpg`; implementation: `native-playback-implementation-2026-11-28/watch-landscape-ended-844.jpg`. Both use 844 × 390 CSS pixels, the same theme and ended recording at 12:33. Both saved images are 829 × 383 pixels from the browser capture surface; the pair is compared at equal capture density rather than assuming CSS-to-raster identity. `landscape-comparison.jpg` combines those captures without rescaling.
- Both combined images were opened and inspected. The mobile comparison shows the intended removal of the redundant row and earlier title/tools/practice positions. The landscape comparison shows the full centered player and native transport bar fitting in view. These full views are sufficient to inspect the changed component and geometry; the separate `transcript-keyboard-return-320.jpg` checks the focused player directly.
- Fonts/typography, existing colors/tokens, lesson names, icons and real video/caption assets are preserved. Layout changes are limited to removing the extra row and restoring landscape fitting. No replacement artwork or new dependency was introduced.

## Findings and resolution history

- P2: duplicate native and external playback controls. Removed the external markup, state synchronization and action handler. Removed the three temporary playback SVG assets and their offline-cache entries.
- P2: short landscape player extended below the viewport. Restored the existing `--lesson-video-fit-width` calculation through a later, appropriately specific rule; centered the fitted frame. At 844 × 390, the final frame is approximately 418 × 235 CSS pixels, starts at y=143 and ends at y=378, leaving its native controls visible.
- P2 regression risk: return paths depended on the removed button. Closing recording practice and Back to video now scroll the player into view and focus the mounted native video without autoplay, with a heading fallback when private video is unavailable. Added an inset keyboard-focus outline so the rounded frame does not clip it.
- The initial fitted landscape preview was left aligned. This was corrected before final comparison. No actionable P0/P1/P2 issues remain in the sampled implementation.

## Validation

- `node scripts/build.js` passed and generated web/native packages. Offline cache is v120. The native package still opens the study interface directly.
- `npm test`: 374 tests, 372 passed, 0 failed, 2 existing content TODOs. New focused checks exercise both actual return handlers, unfinished-session preservation, mounted-player identity, paused position and heading fallback.
- Browser Settings confirmed `test2@gmail.com` and private video availability before playback checks. The existing loopback-only QA transport was used; authentication policies and production services were not changed.
- Browser layouts sampled at 320, 390, 768, 1024 and 1440 CSS pixels, plus 844 × 390 landscape. No horizontal overflow in those samples. Captures: `watch-320.jpg`, `watch-390-final.jpg`, `watch-768.jpg`, `watch-1024.jpg`, `watch-1440.jpg`, `watch-landscape-ended-844.jpg` in the implementation evidence folder.
- Native keyboard Play/Pause, native fullscreen entry/exit, native seeking to the end and native Replay were verified. Replay restarted from zero. Fullscreen retains the browser-owned transport controls.
- Transcript search returned two salvation matches. Seeking remained paused at 16.4 seconds. Activating Back to video with Enter focused `lesson-video-player`, preserved readiness and paused state, and displayed the blue inset outline.
- The already-saved six-card daily session was preserved. No quiz answers, card ratings or completion records were submitted. Closing an active recording-practice session was exercised through the automated event-handler test; live QA did not replace the existing unfinished session.
- Final preview was restored to the original route and paused at 174 seconds, readyState 4, no media error, zero duplicate playback controls and no captured browser warning/error entries. Temporary viewport overrides were reset.
- No axe scans or physical Android/iPhone, screen-reader or real-touch checks were performed. Native control presentation varies by platform; these remain release follow-ups. This result does not claim WCAG conformance.
- Changes remain local on `codex/visible-study-controls`; not pushed or deployed.

---

# Icon-only playback control — 28 November 2026

final result: passed

- Updated the local control below the player to use licensed Feather Play/Pause/Replay icons with no visible action text. The button has a state-specific accessible name (for example, `Pause: Original Sin`) and title. It remains 48 × 48 CSS pixels and retains visible keyboard focus.
- A shared state updater changes only the image source and accessible labels, preserving the focused button and avoiding repeated image updates on unchanged playback events. Closing recording practice uses the same updater.
- Authenticated QA confirmed paused Resume → Enter → playing Pause → Space → paused Resume, with focus retained. No answers or ratings were submitted. The existing loopback QA transport was restarted after account services were found unavailable; the signed-in QA account and protected-video access were then confirmed through Settings.
- Rendered checks at 320, 390 and 1024px found no horizontal overflow and confirmed the 48px control directly below the player. Dark-theme icon visibility was inspected; light-theme styling uses the established study-icon rules. Replay state is covered by the automated state check rather than a full-duration live video run.
- `node scripts/build.js` passed; `npm test`: 373 tests, 371 passed, 0 failed, 2 existing content TODOs. Play, Pause and Replay SVGs are packaged in web/native builds and the v118 offline cache. No new dependencies.
- Evidence: external `release-qa-2026-11-28/playback-icon-resume-390.png` and `playback-icon-pause-390.png`. Changes remain local on `codex/visible-study-controls`; not pushed or deployed.

---

# Visible playback and session controls — 28 November 2026

final result: passed

- Local correction on `codex/visible-study-controls`, based on main `49e06a6`; not pushed or deployed.
- Replaced the bottom-of-page Playback options disclosure with a visible Play/Resume/Pause button immediately below the video. Native video controls remain available. Authenticated QA playback and the changing action label were checked; playback was left paused.
- Moved End session into the Home resume card beside Resume study, with secondary styling. Removed the duplicate action from the Home navigation menu and bottom Study details. The existing confirmation preserves completed progress; Cancel retained the saved session and returned focus to End session.
- Home sampled at 320, 390, 768 and 1440px; watching at 320 and 1024px. No horizontal overflow in these samples; controls remain at least 48px tall. The 1440px screenshot capture was clipped by the browser surface, so desktop placement was checked through rendered DOM bounds rather than that image.
- `node scripts/build.js` passed; `npm test`: 372 tests, 370 passed, 0 failed, 2 existing content TODOs. PWA cache updated to v117 with matching generated web/native assets.
- Evidence: external `release-qa-2026-11-28/visible-controls-home-390.png`, `visible-controls-home-320.png`, `visible-controls-watch-320.png`, `visible-controls-watch-1024.png`.
- No quiz answers or card ratings were submitted. One unanswered local QA session was opened and saved to exercise the Home controls. This sampled check does not establish WCAG conformance.

---

# Learner continuity release QA — 28 November 2026

final result: passed

This passes the sampled implementation/release checks below. It is not a certification of literal raster equivalence, every account/video/state, physical-device behavior or WCAG conformance.

## Scope and environment

- Repository branch: `codex/learner-continuity-concept`, based on latest main `36d765d1478b9b28d6d16b8113d0fb1a3f94ca31` before this release commit.
- Web app shell: 560,464 bytes; external stylesheet and all12 licensed study icon assets included in web/native/offline packages. Cache version `v116`.
- The old8026 preview is a static-only host. Authenticated QA used a separate loopback-only8027 preview serving the same local dist assets and forwarding only auth config/session, protected video and transcript requests to CCI's existing production backend. It enforces local Host/Origin restrictions, streams media, and does not log credentials/tokens. No auth policy, database, R2 binding or production configuration was modified.
- User signed in personally; the authorized QA identity and private-video-ready message were confirmed before playback. The initially visible non-QA account was not used for media testing.
- No quiz answers, ratings, assessments, enrollment or completion actions were submitted. Brief muted playback saved only a device-local position. Original theme preference Auto was restored.

## Confirmed checks and evidence

1. Real Original Sin media: readyState4, no media error, duration753.139s (12:33). Native controls started/paused muted playback. `captions-playing-390.png` shows actual captions during playback; the English text track reached readyState2.
2. Protected transcript loaded123 segments. Search for a known word returned2 matches. Cue selection sought to16.4s while remaining paused. Back to video restored focus to `lesson-video-title`. Evidence: `transcript-search-and-seek-390.png`, `caption-position-390.png`.
3. Returning Home offered Continue watching at0:30. Following it restored30.249s paused, without autoplay or replacing study state.
4. Signed-in1024px showed overly narrow transcript text and horizontal scrolling. Corrected the side-panel minimum to280px; added switchable Transcript/Recordings tabs, stacked cue time/text, bounded vertical scrolling and wrapping. After fix, both document and transcript scrollWidth fit client width. `watch-auth-light-1024.png`.
5. Tab switching retained search text/results and player readyState4. ArrowLeft moved focus/selection back from Recordings to Transcript, with correct aria-selected/tabindex. A desktop resize opens the selected panel even if its mobile disclosure was closed; final1440px capture confirms the panel and paused player remain available. `watch-auth-auto-1440.png`.
6. Mobile390/320 retain paired disclosures and exact visible Flashcards/Quiz labels, without prefixes/counts. Tablet/desktop show truthful card counts while keeping recording practice scope. No horizontal overflow observed. `watch-auth-light-390.png`, `watch-auth-light-320.png`.
7. Automatic dark mode initially left dark icons on dark surfaces. Corrected its inversion rules as well as the explicit dark theme. Final computed header icon filter invert(1); final console read returned0 warning/error entries.
8. Release review found a CSS class collision between the new page menu and the pre-existing flashcard navigation. Namespaced the menu to `study-page-navigation`, retaining the flashcard controls' original styling/behavior. Full tests pass after this correction.
9. Unauthenticated protected-video request through the QA transport returned401 with Cache-Control:no-store. No private-media access control was bypassed; server-side endpoint tests remain passing.

## Source comparison and remaining fidelity boundaries

User-approved references: Image2 for mobile Home/lesson/watching, Images3/4 for tablet watching and desktop quiz; five-destination navigation. Source app interiors and current implementation were compared together in `authenticated-reference-comparison.png`, plus the earlier Home/lesson/quiz and focused practice comparisons under `fidelity-implementation-2026-11-28/`.

Real video imagery/timing, true mastery/attempt data and unknown watch-history/duration labels replace illustrative values. Flashcards does not display a fabricated quiz result. Recording practice keeps truthful recording wording and Recordings rather than silently adopting the older tablet illustration's full-lesson scope. Standard licensed icon assets approximate raster silhouettes; original font/vector/CSS specifications were not provided. These are documented implementation boundaries, not a claim that every pixel is identical.

## Automated/build validation

- `npm run build` passed, including existing native bridge and Supabase bundling; final static build rerun after changes.
- Final Node suite:372 tests,370 passed,0 failed,2 pre-existing content-distribution TODOs. Saved `tests-final.log` in this evidence folder.
- Added behavioral regression coverage for catalogue continuation, owner-isolated device watch history, selected chapter step, tab switching/search preservation and mobile-to-desktop panel opening. Existing saved-session, navigation, private endpoint and PWA package checks pass.
- `git diff --check` passes; only existing LF/CRLF conversion notices appear.
- No dependency installation or auth/backend schema changes were needed. Temporary QA helper is outside the repository and is not published.

Remaining unverified: exhaustive screen-reader announcements, physical touch, the full zoom/theme/error-state matrix, every recording, and native device playback. Android/iOS build checks are delegated to the repository's normal CI workflows; results are recorded with the PR/deployment.


---

# Previous implementation QA (historical; superseded)

# CCI concept implementation — 28 November 2026

final result: blocked

Implementation is in place locally and the sampled guest/study layouts have been browser-checked. The complete authenticated visual comparison is blocked: Settings reports “Account services could not be reached,” so the private player, captions and loaded transcript cannot be tested against the authenticated reference. This report does not certify an exact raster copy or WCAG conformance.

Preview: http://localhost:8026/app/
Branch: `codex/learner-continuity-concept`; base/HEAD `36d765d1478b9b28d6d16b8113d0fb1a3f94ca31`. Existing uncommitted concept work was preserved. No commit, push, PR or deployment was performed in this implementation.

## Reference and evidence

The user-approved map is Image 2 for mobile Home/lesson/watching, Images 3/4 for tablet watching/desktop quiz, and Home/Journey/Practice/Progress/Settings navigation. Reference images are the user-supplied attachments from this audit, not newly invented concepts.

- Mobile source: `C:/Users/topeo/AppData/Local/Temp/codex-clipboard-90d033b3-8d73-447d-8928-f9b9a27e4470.png` (1536×1024).
- Tablet/desktop source: `C:/Users/topeo/AppData/Local/Temp/codex-clipboard-28a71a2e-6a11-40aa-9d46-a3c0f14d970e.png` (1774×887).
- Combined comparison inputs, reopened and inspected: `mobile-source-and-implementation.png`, `tablet-source-and-implementation.png`, `quiz-source-and-implementation.png`.
- Focused comparison, reopened and inspected: `practice-controls-focused.png`; wording/icons are readable here rather than inferred from a small overview.

Reference crops reuse the audit's app-interior crops. Presentation-board titles, device frames and simulated system bars are excluded. Remaining overlapping red source annotations are ignored. Images use proportional contain scaling without warping. Current screenshots retain real content and the actual guest gate. CSS viewports sampled: 320×812, 390×844, 768×1024, 1024×768 and 1440×1000. Browser raster dimensions vary with scrollbars/chrome; `image-dimensions.json` records them. No pixel similarity score or font-identity claim is made.

## Implemented corrections

| Audit items | Change | Current evidence |
|---|---|---|
| H1 | Shared CCI header with licensed menu/back icons and native navigation disclosure. Mobile Home/lesson/watch use that five-destination menu instead of competing bottom navigation. | home-390-final.png; home-menu-390.png |
| H2–H3 | Compact lesson/recording context, title case, card position, full-width Resume study, centered Continue watching. End session and statistics remain in the navigation disclosure/Study details; desktop keeps a collapsed details section. | home-390-final.png; home-320-final.png |
| H4 | Next lessons now exposes actual next recordings (Born Again, Repentance, Righteousness for the saved Original Sin session), with play icons and trailing chevrons. Non-video custom libraries retain chapter fallback. | home-390-final.png; helper regression test |
| L1–L3 | Compact title/count, bordered recording sequence, selected-step Current badge, compact flashcard summary and weak-spot control. Quiz/exam/other modes remain under More practice, and lesson information/management remain in navigation. | lesson-390-final.png; lesson-current-selection-390.png; browser expansion check |
| W1–W3 | Player/gate → title/position → paired Transcript/Recordings disclosures → recording practice → next link. Saved-session Resume moved into the navigation disclosure. Whole-lesson practice and playback controls remain in secondary disclosures; no player remount added. | watch-390-final.png; watch-320-final.png |
| T1–T2 | Compact CCI/Journey sidebar and player/context columns from1024px. At768px the duplicate sidebar is removed and tools collapse into the single content column. | watch-1024-final.png; watch-768-final.png |
| D1–D3 | Visible centered lesson/mode heading, Close/save action, question count, one feedback instance below choices, separate centered Next question, burgundy selection while retaining correctness text/icon cues. Legacy green-fill, hidden-heading and two-column CSS overrides corrected. | quiz-1440-final.png; quiz-320-final.png |
| A1 | Locally packaged licensed menu, chevrons and filled correct/incorrect icons; existing study/play icons enlarged and aligned. All12 icon assets are copied into web/native packages and cached. | focused comparison; no broken images observed |

## Decisions required by contradictory/illustrative source content

- Keep actual recording-scoped practice truthful at all widths: “Practise this recording,” “Flashcards,” “Quiz,” and “Recordings.” The older tablet image's full-lesson wording/counts/“Lessons” tabs were not used to silently change card sets. This default was stated before implementation; it remains a visual difference from that older panel.
- The compact Flashcards summary shows actual flashcard mastery. The source's “Quiz attempted · Best40%” beneath Flashcards was not copied as misleading data. Quiz attempt data remains with Quiz under More practice.
- Unknown history remains “Available,” and unknown duration is “Duration unavailable.” “Current” means the selected sequence step (`aria-current="step"` on the chapter list), not playing/watched/completed. It follows the last recording visited, independently of saved study.
- Empty weak spots cannot launch a meaningful session: Review weak spots stays visible but disabled, with an accessible explanation. No fake40% result or watch completion was created.
- Source icons/fonts are raster illustrations, not supplied vector/font specifications. Closest licensed standard icons and existing CCI typography/tokens are used. Icon silhouettes, exact typography, whitespace and gradients are not certified identical. A small desktop options/menu affordance remains for saved-session access.
- Private access gates remain real; no placeholder player or public media path was introduced to imitate an authenticated screenshot.

## Verification and iteration history

1. Initial implementation captured Home/lesson/watch. Confirmed the compact hierarchy and recording destinations. Menu opened to all five destinations plus preserved controls; Escape closed it and restored focus to its summary.
2. Desktop quiz comparison exposed inherited green correct-answer background and an oversized outer panel. Fixed specificity, centered heading with symmetric columns,920px outer/840px reading width, neutral feedback surface and separate260px Next button. Final selected fill measured `rgb(253,232,237)`, and the heading's bounds are centered at720px within1440px.
3. Lesson comparison exposed an inherited white header patch. Corrected its existing `!important` override. Final computed header background is transparent.
4. Portrait checking exposed a more-specific legacy sidebar selector. Matched specificity and recaptured768px: sidebar `display:none`, shell `display:block`, no document overflow. 1024px retains the164px navigation sidebar and player/context columns.
5. Tested Next recording → Born Again → Back to lesson. Current selection changed to Born Again without a watch/completion claim. Restored Original Sin for final comparison and returned Home; the saved flashcard session still shows Card1 of20.
6. Sampled Home in dark theme; restored Light afterward. Local account unavailability is shown in `account-unavailable-390.png`. Final console read returned no warning/error entries for the final local tab.
7. Existing127 quiz was opened in a separate temporary tab, its normal Update now flow activated, and the existing answered question was inspected. No answer, rating or Next question was submitted. The original study tab was left intact. Temporary quiz tab closed afterward.
8. During repeated local builds, one update briefly remained in Saving progress; a normal refresh settled the final update. Accepted final captures have no update banner. Earlier captures with stale styles, duplicate portrait navigation or the old selected fill are superseded.

No document horizontal overflow observed in sampled Home320/390, lesson320/390, watch320/390/768/1024 and quiz320/1440 states. At320px practice buttons measured clientWidth=scrollWidth=141px. This is sampled reflow evidence, not exhaustive zoom/touch or accessibility certification.

## Automated/build checks

- `node scripts/build.js`: web and native packages generated; app shell557,758bytes, within the existing budget. The external shared stylesheet remains packaged/offline cached.
- Final full Node suite:371 tests,369 passed,0 failures,2 pre-existing content-distribution TODOs. Saved output: `tests-final.log` (the final371-test run supersedes the earlier370-test log if copied separately).
- Added regression checks: next-recording sequence remains catalogue-based and state-preserving; chapter Current follows a visit without recording watch history or replacing paused study.
- Existing tests updated for the intended player/title order, selected-step semantics, stable recording-navigation position, new sidebar renderer and saved-session disclosure focus fallback.
- Security/private-media endpoint tests remain passing. No auth API, R2 binding, database, storage policy, credentials or account implementation was changed.
- PWA cache is `v112`; new icon assets are in core cache and web/native output. No dependencies installed.
- `git diff --check`: no whitespace errors (Git emits existing LF/CRLF conversion notices).

## Remaining gate

Complete authenticated playback/transcript visual QA needs working local account/backend services and the user's QA login. Until that exists, do not certify the entire concept as an exact copy or mark the full authenticated design gate passed. Dark theme was sampled, not exhaustively tested; screen-reader announcements, every incorrect/empty/error state, physical touch and the full zoom matrix remain unverified.


---

# Historical QA reports (superseded by the status above)

# Learner continuity concept — current implementation QA

Branch: `codex/learner-continuity-concept`
Preview: http://localhost:8026/app/

final result: passed

This result covers the sampled Home, chapter, guest watching and study interactions below. Authenticated video playback and transcript loading are unverified because the local preview's account service is unavailable. This is not a WCAG conformance assessment or a certification of private-media behavior.

## Source, implementation and normalization

Source visual truth:
`C:/Users/topeo/.codex/visualizations/2026/11/15/01a1dfae-20cf-7502-99f7-41a2380f76cd/lms-comparison-2026-11-27/proposed-concept.png`

Implementation evidence directory:
`C:/Users/topeo/.codex/visualizations/2026/11/15/01a1dfae-20cf-7502-99f7-41a2380f76cd/learner-continuity-concept/`

Both the source and rendered implementation were opened and inspected together in `concept-comparison.png` (1536 × 1960) and `context-focused-comparison.png` (1100 × 510). These are contact sheets of actual saved captures, not replacement mockups.

Latest icon correction: `icons-revision/comparison.png` compares the same source board with updated Home, recording-list and guest-watching captures. The initial implementation followed the layout direction but omitted the concept's content icons; it was not an exact recreation. The missing icons are now restored using locally packaged standard vector assets. Existing navigation, real data and private-video gating remain intentional adaptations, so no pixel-for-pixel equivalence is claimed.

The source board is 1536 × 1024 and illustrates three phone interiors rather than specifying a CSS viewport. Main comparison captures use a 390 × 844 CSS viewport; the browser captured 375 × 812 raster images. The contact sheet fits them proportionally to 390px wide. The focused comparison crops the source resume card at x163/y328/331×282 and the implementation at x11/y70/338×280, scaling each proportionally to 480px wide. This is a composition/content comparison, not a pixel-difference claim. Device frames and fake status bars from the mock were not implemented.

State differences are intentional: the implementation contains real guest study data, the existing bottom navigation, mastery summaries, real recording titles, saved-session safeguards and a private-video sign-in gate. The mock's generic menu, sample duration placeholders and misplaced quiz subtitle under Flashcards were not copied. A saved zero-second position is labelled “Open recording”; “Continue watching” with a timestamp is reserved for a saved positive position. Missing watch history is labelled “Available,” not an assertion that a recording was never watched.

## Implemented flow

1. Home shows the study mode, lesson/recording context and a separate card/question position. An active practice session retains the primary Resume action. A secondary recording action uses a saved playback position or the practice session's return-to-video context.
2. Chapter details expose direct recording rows, with grouped lessons using native disclosures. The first/recent group opens; other groups remain available without expanding a long catalogue. Practice choices are compact; explanatory copy and timed exams remain available through disclosures.
3. Watching keeps the player/gate first, transcript/recording tools nearby, recording-specific practice together, and next/previous navigation available. Desktop uses a 320px recording column; tablet/mobile stack the tools. Existing private access checks and caption loading remain in place.
4. Playback positions persist in the existing device-local profile state, separate from mastery and cloud progress. Only stable catalogue IDs, numeric position/duration and update time are retained. History is bounded to 200 records, invalid/imported fields are discarded and stale callbacks cannot write across an account/loading boundary. Position does not claim course completion. No autoplay is added to continuation.

## Comparison history and corrections

- **P2 — reference button copy drift (fixed after user feedback).** Recording-specific actions now display exactly “Flashcards” and “Quiz,” with no “Video” prefix or visible counts. Their existing recording IDs, setup actions and accessible scope/counts are preserved. The visible recording tool, practice heading, resume action and within-lesson destination read “Recordings,” “Practise this recording,” “Resume study” and “Next recording: Born Again.” Transcript is labelled “Transcript” in the authenticated renderer; that state remains covered by source/tests rather than a successful live authenticated preview. All-uppercase recording titles are presented in title case while retaining recognized acronyms and Roman numerals. `copy-revision/watch-390.png` and `watch-320.png` show the corrected guest state with the actual sign-in gate. A 320px icon/label fit issue was corrected with narrower padding; DOM inspection confirmed each button's scroll width equals its client width and no document overflow. These captures supersede older watching copy. This verifies these visible labels, not pixel equivalence for the entire app.
- **P2 — missing concept icons (fixed after user feedback).** Added stacked-card icons to Home continuation, play-circle icons to lesson/recording rows, mode icons to chapter practice, and icons to watching tools/practice buttons. Previously hidden chapter mode icons are visible again. `icons-revision/home-390.png`, `chapter-390.png`, `practice-320.png`, `watch-guest-390.png` and `home-dark-390.png` show the correction. Browser inspection confirmed loaded image assets, retained accessible text names and no horizontal overflow at 320/390px. A later watching capture stalled, then was recovered through the documented screenshot API; no successful capture was invented for the failed attempt.
- **P1 — invisible light-theme session context (fixed).** `home-390-initial.png` showed white copy on the white resume card. An older mobile selector overrode the theme colour. The new rule uses `--ink-secondary` at matching specificity. `home-390-final.png`, `home-320-final.png` and `home-dark-390-final.png` show readable context and position. DOM inspection confirmed the visible paragraphs use the light-theme secondary colour rather than white.
- **P2 — practice cards too tall (fixed).** The first pass retained a full descriptive paragraph and separate action row. Cards were around 226px high in the sampled tablet layout. Actions now sit alongside the mode/status, explanatory text is in a native “About …” disclosure, and the timed exam is optional disclosure content. `practice-dark-390-final.png` demonstrates the revised compact arrangement. All original setup actions remain available.
- **P2 — long grouped recording catalogue (fixed).** A first-pass chapter renderer flattened all recordings. Grouped chapters now retain their catalogue groups in native disclosures with stable global indices. `grouped-lesson-320-final.png` shows the 15-recording lesson with one group open, two closed and no horizontal overflow. Automated coverage verifies chapter disclosures do not imply an actively playing recording.
- Rejected temporary captures: resizing/navigation initially produced clipped or stale frames for chapter/watch at 390px. Those files were overwritten only after DOM and viewport checks confirmed the settled route and layout. No findings were inferred from those capture artifacts.

The final combined comparison and focused context comparison were inspected after these corrections. No actionable P0/P1/P2 visual mismatch remains in the tested states. Authenticated media remains outside this passing visual scope.

## Required fidelity surfaces

- **Typography:** existing CCI/system sans-serif tokens are retained. Mode and recording titles have clear hierarchy; long chapter/group names wrap at 320px. Real catalogue capitalization is preserved. Session context and counts remain readable in both themes.
- **Spacing/layout:** compact recording rows and aligned mode/actions follow the concept's hierarchy. Useful mastery information and actual navigation introduce additional content compared with the illustration. The 320/390px samples have no document horizontal overflow. Tablet samples at 768/1024px use one-column practice rows; the 1440px watch sample uses the player/gate plus a 320px outline. Additional text scaling combinations are not certified.
- **Colours/tokens:** primary actions use CCI burgundy; neutral surfaces, existing theme text and borders define secondary controls. The light-theme regression was corrected. Both current light and dark captures were inspected; a full numeric contrast audit was not performed.
- **Assets:** existing navigation/brand assets are retained. Standard Feather and Heroicons SVG assets supply the previously omitted study, play and tool icons; source/license notices are in `icons/ui/README.md`. Their images are decorative (`alt=""`, `aria-hidden="true"`), while actual text supplies accessible names. Recording numbers remain in the row metadata. Icons were inspected in light/dark themes and at 320/390px; they are packaged for native use and cached for offline PWA use. No fake device chrome or imitation media thumbnail was added. The protected guest gate is real app content, not a placeholder player. Authenticated video/caption rendering still needs a connected environment.
- **Copy/content:** titles and scopes are real, durations only appear when known from media metadata, attempts remain separate from mastery, and missing history never becomes fabricated completion data. Recording-specific and whole-lesson practice retain distinct labels.

## Browser checks

Environment: isolated `http://localhost:8026` origin in the in-app browser, separate from the user's existing `127.0.0.1` study session. Light/dark choices and sample practice state were created only in this isolated QA profile. Existing user study tabs were left intact.

- CSS widths sampled: 320, 390, 768, 1024 and 1440px. Viewport overrides were reset afterward.
- Saved recording-scoped flashcards: started a 20-card guest session, closed it, returned Home, and verified mode/context/card position were retained.
- Practice safeguards: requested a different video quiz, verified the unfinished-session confirmation, cancelled it and confirmed focus returned to “Take Video Quiz, 20 questions.” The original flashcard session remained saved.
- Recording navigation: expanded the recording disclosure with Enter, selected Born Again, and verified the title, recording-scoped card counts and focus on `lesson-video-title`. The saved Original Sin practice remained distinct.
- Optional controls: opened/closed the timed exam disclosure using Enter. Existing flashcard/quiz setup remains available.
- Long names/groups: the 15-recording lesson wrapped its heading and group names at 320px, with one group open and no document horizontal overflow.
- Console diagnostics: no warning/error entries were returned by the browser log read for the final isolated Home session. Settings visibly reports that local account services are unavailable; this must not be interpreted as successful authenticated-media testing.

Evidence includes `home-390-final.png`, `home-320-final.png`, `chapter-390-final.png`, `chapter-320-final.png`, `chapter-768-final.png`, `chapter-1024-final.png`, `watch-guest-390-final.png`, `watch-guest-1440-final.png`, `home-dark-390-final.png`, `practice-dark-390-final.png`, `grouped-lesson-320-final.png` and `saved-session-guard-1440.png` in the directory above. Some earlier screenshots predate the final grouped-catalogue refinement; the final main comparison uses the settled current 390px captures.

## Build and automated checks

- `npm run build` completed for web/native asset outputs.
- Full Node suite: 369 tests; 367 passed, 0 failures, 2 existing content-distribution TODOs.
- Additional integration coverage verifies that Home continuation preserves unfinished practice and never adds autoplay; playback history handles catalogue reordering/removal, imports, bounds and profile switches.
- The shared stylesheet remains a packaged/pre-cached external file instead of being duplicated in the HTML shell. The shell is about 553KB and passes the existing 800KB limit. This does not claim a reduced total first-load transfer or measured performance improvement.
- PWA cache version is v103 for the reviewed local build; previous app caches are retired by the existing activation logic. Seven local icon files are included in the core cache and standalone web/native packages. No production deployment was performed.
- Copy correction validation: full Node suite 369 tests, 367 passed, 0 failures, 2 pre-existing TODOs; subsequent recording/navigation/session checks passed 62/62 and final PWA/bundle checks passed 11/11 after the responsive padding change. The initially stale preview was running from its offline cache because the local server had stopped; restarting the static server and accepting its normal update prompt loaded the verified current assets.

## Remaining verification and follow-up

- Authenticated playback, transcript seeking/loading, real media timestamp restoration, network interruption and native-device playback need a connected QA preview before release. The persistence/owner logic is unit-tested, but these end-to-end media scenarios are not claimed as verified.
- Screen readers, physical touch, every zoom/text-scaling combination and full accessibility conformance remain unverified.
- Cross-device video-history sync, dated quiz history, data-saver renditions and official LMS integration are separate work; this implementation stores playback positions on the device.
- P3: real catalogue titles remain uppercase in recording rows to preserve existing content. A later content/style review can standardize capitalization without altering IDs or ordering.

## Historical QA from the previous quiet-study release

The following section is retained as historical evidence for the earlier implementation; its result does not expand the current scope above.

# Quiet study workspace — implementation QA

Date: 26 November 2026 (Africa/Lagos)
Branch: design/quiet-study-workspace
Preview: http://127.0.0.1:8026/app/

final result: passed

This result covers the implemented responsive UI changes and the sampled guest study flows below. It is not a WCAG conformance claim or authenticated-media certification.

## Source visual truth and comparison scope

Approved visual direction:
C:/Users/topeo/.codex/visualizations/2026/11/15/01a1dfae-20cf-7502-99f7-41a2380f76cd/responsive-design-audit-2026-11-25/wireframes-quiet-study.png

The user approved the recommended direction, not replacement of functioning study content with the wireframe's generic examples. Real chapter names, quiz questions, progress, native controls and existing navigation icons are retained. The wireframe board is 1774 × 887px and represents three differently sized concepts; it is not a 1:1 pixel specification.

Implementation evidence directory:
C:/Users/topeo/.codex/visualizations/2026/11/15/01a1dfae-20cf-7502-99f7-41a2380f76cd/quiet-study-implementation-2026-11-26/

Combined full-view comparison: design-comparison.png (1800 × 1900px).
Focused study comparison: study-focused-comparison.png (1260 × 1000px).
Both reference and implementation were opened together and inspected. Contact sheets fit each image proportionally without stretching. No pixel-difference score is asserted for a conceptual board with different real content.

Captured sizes:
- Mobile Home: 390 × 844 CSS viewport; 28-home-mobile-final.png is 375 × 812 raster pixels.
- Tablet watching: 1024 × 768 CSS viewport; 23-video-gate-1024-light.png is 1024 × 768 raster pixels.
- Desktop study: 1440 × 900 CSS viewport; 20-quiz-desktop-light-final.png is 1425 × 891 raster pixels.
- Browser screenshot raster sizes differ from CSS geometry due to capture sizing/scrollbars. Layout measurements use DOM CSS pixels rather than assuming raster pixels equal CSS pixels.

The local preview uses a static server without account/Bible API functions. The watch comparison therefore shows the honest guest sign-in gate rather than a fabricated video. Existing immersive video navigation is retained instead of adding the concept's sidebar to the player. Authenticated playback needs a smoke test on a preview deployment.

## Findings and iteration history

- [P1, fixed] Desktop video-study dialog inherited translate(-50%, -50%) while using inset/margin centring.
  Fix: explicit transform:none in the video-study positioning rules.
  Evidence: 04-quiz-desktop-feedback.png, 20-quiz-desktop-light-final.png and modal-layout-matrix.json. Headers and Close remain in bounds.

- [P1, fixed] Desktop feedback split a 720px modal into narrow columns, with a 36px question.
  Fix: the actual study container governs splitting; the modal stays one column with 20–28px question text.
  Evidence: quiz-layout-matrix.json. All sampled modal widths have one readable column.

- [P1, fixed] Mobile fixed feedback covered the focused question.
  Fix: one feedback instance follows the choices in document flow. Supporting references use native details.
  Evidence: 05-quiz-320-reading-flow.png and 06-quiz-320-feedback-focus.png. Feedback position is static; the question remains its own hit-test owner.

- [P2, fixed in first visual iteration] The new CTA used an undefined legacy --primary token.
  Fix: use the shared --cci-burgundy token. 01-home-mobile-first.png documents the initial issue; 28-home-mobile-final.png shows the filled primary action.

- [P2, fixed in second visual iteration] Desktop Settings inherited a wider direct-child max-width.
  Fix: a named Settings wrapper and 48rem content cap.
  Evidence: 08-settings-desktop-light.png versus 12-settings-1440-light-final.png and 13-settings-1440-light-final.png. Measured group width is 768px at a 1440px viewport.

- [P2, fixed in third visual iteration] Legacy absolute study-progress positioning overlapped the desktop question.
  Fix: progress is in normal document flow.
  Evidence: 19-quiz-desktop-light-final.png (before) versus 20-quiz-desktop-light-final.png (after). Measured progress bottom 124.07px precedes question top 140.07px.

- [P2, fixed] A legacy results selector could leave Retake quiz in dark ink on a dark surface.
  Fix: scoped secondary-action token overrides.
  Evidence: 24-results-desktop-dark-final.png. Return and Retake use rgb(242,241,253) on rgb(22,19,70); Review uses white on CCI burgundy.

No actionable P0/P1/P2 findings remain in the sampled implementation scope.

## Required visual surfaces

- Typography: existing system font retained; readable body/metadata hierarchy; questions scale with their container; long real questions and chapter titles checked.
- Spacing/layout: compact mobile lesson rows, full-width tablet lesson grid, constrained Settings, single study-body scroll, no feedback overlay.
- Colours/tokens: CCI burgundy actions; neutral theme surfaces; chapter identity retained through accent borders. Info controls use readable theme tokens.
- Images/assets: decorative hero/result landscapes removed from these surfaces. Existing CCI identity and navigation icons retained. No generated placeholder media added.
- Copy/content: real study content and scoring preserved. Home offers three unmastered lessons with direct access to the complete Journey catalogue.
- Dialogs/focus: Close visible; Escape works; setup focus containment, reference disclosures, Space flipping and session-switch confirmation tested.
- Results: missed-question review receives primary styling and initial focus; Return to video and Retake remain available.

## Implementation checklist

- [x] Preserve existing uncommitted neutral-card CSS work.
- [x] Fix modal positioning and container-aware study layout.
- [x] Render one inline answer-feedback region, including timed-exam confidentiality.
- [x] Group supporting Scripture/video references and repeated-question context without deleting them.
- [x] Curate Home; preserve all 12 Journey lessons and import access.
- [x] Remove the persistent tablet plan rail; keep the daily plan available through keyboard-operable disclosure.
- [x] Harmonise Home, Journey and chapter surfaces with chapter accent identity.
- [x] Cap Settings width and allow narrow control rows to wrap.
- [x] Simplify results and retain all study actions.
- [x] Tighten onboarding summary/commitment spacing without removing steps.
- [x] Rebuild web/native outputs and advance the PWA cache to v95.

## Browser verification

Viewports: 320 × 568, 390 × 844, 768 × 1024, 1024 × 768, 1440 × 900; additionally 901px for the inherited desktop-dialog breakpoint.
Sampled light and dark themes.
No horizontal document overflow in measured Home/Journey/study states.

Key evidence:
- 10-home-mobile-390-light-final.png / 28-home-mobile-final.png
- 11-journey-768-light.png (all 12 chapters)
- 14-home-desktop-1440-light-final.png
- 15-chapter-390-light-final.png
- 17-flash-answer-390-light-final.png / 18-flash-modal-tablet-768-light.png
- 20-quiz-desktop-light-final.png
- 21-results-390-light-final.png / 22-results-desktop-1440-light-final.png
- 24-results-desktop-dark-final.png
- 25-home-320-dark-final.png / 26-home-tablet-768-dark-final.png / 27-home-tablet-1024-dark-final.png
- modal-layout-matrix.json / quiz-layout-matrix.json / browser-console.json

Interactions: Home → View all lessons → Journey; lesson entry; guest video gate; quiz setup, answering, references and 10-question completion; flashcard Space flip in both directions; Review question and Scripture/video disclosures without accidental flipping; saved-session replacement confirmation; Escape; setup and study focus containment; Home plan disclosure with Enter; Settings theme changes.
Captured browser warnings/errors: none in the final inspected session.

## Automated validation

- npm run build: passed.
- node scripts/build.js: passed after the final source changes; generated web/native outputs refreshed.
- node --test: 363 tests, 361 passed, 0 failed, 2 pre-existing TODO content checks.
- Added/updated behavioral coverage for single feedback rendering, exam answer confidentiality, Home curation and result-action priorities.
- git diff --check: passed (Git emits existing CRLF conversion notices).

## Open questions and coverage limits

- Authenticated playback, captions and live Bible API responses need a smoke test on a preview deployment. No credentials were copied into the local preview.
- Actual 200%/400% browser zoom, screen-reader announcements, physical touch/safe areas, native-device launch and live reduced-motion behavior were not certified by this pass.
- Onboarding steps were preserved; only summary/commitment spacing changed. No new conversion claim is made.
- Full-catalogue Journey remains intentionally more detailed than Home.
- Wireframe generic content and exact panel proportions are not production copy or a pixel specification.

## Follow-up polish

- Optional learner testing can refine whether the daily focus should name a particular next recording instead of the existing spaced-repetition session.
- Existing app-wide CSS can be consolidated separately; this implementation intentionally avoids an unrelated wholesale stylesheet rewrite.

## Onboarding quick-start implementation — 28 November 2026

final result: passed

### Target and scope

- Approved visual: `C:/Users/topeo/.codex/generated_images/01a1dfae-20cf-7502-99f7-41a2380f76cd/exec-f03e4bad-f856-4b1e-b384-cd7d6cea8065.png` (1466 × 1073 design board; two illustrative mobile screens, not a pixel specification).
- Local implementation: http://localhost:8029/app/ (fresh isolated guest profile). Original QA account/tab on port 8027 was not used or changed. Production was not deployed.
- Evidence folder: `C:/Users/topeo/.codex/visualizations/2026/11/15/01a1dfae-20cf-7502-99f7-41a2380f76cd/onboarding-implementation/`.
- Full-view comparison: source board and `12-final-welcome-390.jpg` / `13-final-optional-390.jpg` were opened together in the same comparison input after the final build. Controls and copy were legible at those sizes; a separate focused crop was not needed. DOM inspection supplemented names, dimensions, focus and selected state.
- CSS viewports: 320 × 740, 390 × 844, 768 × 1024, 1024 × 768, 1440 × 1000. In-app capture surface scaling/scrollbars vary: final welcome is 375 × 812 pixels, optional390 is 390 × 844, optional320 is 305 × 705, optional768 is 768 × 926, optional1024 is 1024 × 768, optional1440 is 1440 × 926. Comparisons use content regions and verified CSS geometry, not a numerical pixel-difference score. No device bezel/chrome was recreated.
- States: fresh welcome, optional choices, interrupted/reloaded choices, first unanswered Christology flashcard, saved-session Home, guest account entry/return, Settings edit/cancel/save, light and dark themes.

### Comparison history and resolved findings

1. Initial review: mobile content inset was 28px and heading 27px at390. This left less useful width and weakened the reference hierarchy (P2). Initial captures: `01-quick-start-390.jpg`, `02-optional-390.jpg`. Scoped CSS changed inner padding so the combined mobile inset is20px, and heading sizing to26–32px (30.03px at390). Post-fix captures: `12-final-welcome-390.jpg`, `13-final-optional-390.jpg`, `14-final-optional-320.jpg`. No horizontal overflow; primary control52px, links/back48px high.
2. Final responsive review: the source's narrow optional form remains a560px maximum container at768,1024 and1440. Evidence: `14-final-optional-768.jpg`, `14-final-optional-1024.jpg`, `14-final-optional-1440.jpg`. No actionable P0/P1/P2 differences remain.

### Required fidelity surfaces

- Fonts/typography: existing CCI system-ui stack; body16px, helper14px, mobile heading approximately30px at390 and26px at320. Natural wrapping at320; no truncation of labels. App content retains the reference's title, contextual study details and primary-action hierarchy.
- Spacing/layout: one column; lightweight separators; no gradients, decorative art, nested cards, pledge screen or full-height bottom-pinned actions. Mobile inset20px; max560px container on larger viewports. One prominent burgundy primary action per screen.
- Colors/tokens: existing theme tokens, navy dark background rgb(18,16,58), secondary text rgb(200,197,230), burgundy action rgb(181,23,58), white action text. Light theme checked in `08-edit-light-390.jpg`; that state preceded the final spacing-only adjustment. No new palette or forced theme preference.
- Image quality/assets/icons: no raster assets needed by this concept. Existing `icons/ui/chevron-left.svg` is used for Back. Native radios and select replace the illustrated check/dropdown controls; this preserves keyboard behavior and avoids custom control maintenance. No placeholder imagery, device frame or fake icons.
- Copy/content: matches the approved quick-start purpose, first recording context, optional lesson/count setup and guest benefits. Added the explicit online requirement for protected media. Lesson options include real lesson numbers/titles. Omitted the mock's implementation-oriented sentence about questions/ratings; no user action records answers until a card is actually rated/answered. No timed-study or reminder promise.

### Behavior and safeguards verified

- Welcome Start5cards directly launches five matching Original Sin practice cards in automated integration coverage. Browse lessons finishes onboarding and opens Journey without a pledge or study completion.
- Live browser: Christology +10 opened Christology card1/10. No answer/review rating was submitted. Close and save returned Home with Resume study and the recording context. Reload did not repeat completed onboarding.
- Choice-to-behavior mapping: startingLessonId selects the real lesson/first recording practice pool and prioritizes the corresponding new-lesson plan item; sessionSize controls the actual clamped card count and the existing daily card-count consumers. The old dailyMinutes field remains a compatibility alias for cards, with truthful UI labels. Legacy goal/preferredTime/committed values remain stored, but no longer gate setup or imply reminders.
- Interrupted setup: Christology +10 was restored after browser reload. Drafts save inside the active profile's existing owner-scoped state, not a shared localStorage key.
- Keyboard: heading focused on screen changes; changing the select and Space-selecting10 retained focus on the replacement control. Native fieldset/radio semantics and named select are present. Settings Save/Cancel restores focus to Edit study preferences.
- Live Settings: Cancel after choosing Prayer retained10cards/Christology. Saving5 changed preferences without replacing the existing10-card unfinished session. Account entry provided Back to setup; no credentials entered.
- Automated coverage: selected lesson/count and recording scope; small/unmapped/empty card pools; draft normalization/reload; legacy preference retention; Save/Cancel; Browse; incomplete/completed account switching; blocked writes during profile loading; unfinished-session confirmation and cross-owner invalidation. Existing session/progress/auth/media regression tests remain passing.
- Build: npm run build passed; final node scripts/build.js refreshed web/native generated outputs. Final node --test:386tests,384passed,0failed,2pre-existing TODOs. git diff --check passed.
- No console warnings/errors in the inspected onboarding/guest paths. Existing uncommitted playback, Home, session and PWA work was retained. New service-worker shell version isv121.

### Limits and follow-up acceptance

- No axe automation was available through this browser surface. Manual DOM/keyboard checks do not establish WCAG conformance.
- Screen-reader announcements, physical-device touch, browser text-only zoom, live OS reduced-motion toggling, offline network interruption and fresh authenticated onboarding were not live-tested in this implementation run. Owner isolation, offline cache exclusions and legacy behavior have automated coverage; reduced-motion source rules are retained. No changes to auth permissions, private media APIs, cloud schema or enrollment policy.
- P3: verify the optional form's live selection summary with VoiceOver/TalkBack and review native select/radio appearance on physical iOS/Android. Preserve native study entry and existing completed-user bypass.
- Acceptance checklist: [x] one-action quick start; [x] meaningful optional choices; [x] truthful card counts; [x] draft recovery; [x] owner separation; [x] saved-session safeguards; [x] Settings Save/Cancel; [x] responsive layouts; [x] light/dark sampling; [x] local build/tests; [ ] physical-device/screen-reader follow-up.

## Onboarding visual restoration — 29 November 2026

final result: passed

### Direction, reference and evidence

- Approved direction: restore the visual style before PR #68 while retaining quick start. Local changes only; release awaits user approval.
- Reference source: commit 49e06a6. Its onboarding renderer and styles were captured in an external light-mode viewer. Current baseline bdae637 was captured from an immutable built-app copy in a separate guest origin. No existing learner profile was reset.
- Preview: http://localhost:8033/app/. This isolated guest preview leaves account services unconfigured; existing backend-enabled previews and QA accounts were not changed.
- Evidence directory: `C:/Users/topeo/.codex/visualizations/2026/11/15/01a1dfae-20cf-7502-99f7-41a2380f76cd/onboarding-restore-2026-11-29/`.
- Source truth: `03-reference-splash-390.jpg`, `04-reference-welcome-390.jpg`, `05-reference-choices-390.jpg` (374 × 940px each, 390px CSS viewport).
- Baseline: `01-before-welcome-390.jpg` (374 × 912px), `02-before-choices-390.jpg` (390 × 844px). Implementation: `10-final-welcome-390.jpg` (374 × 948px), `11-final-choices-390.jpg` (374 × 875px).
- Full-view comparison: `reference-vs-restored.jpg` places the pre-68 reference and restored quick start in the same image. `before-after-welcome.jpg` and `before-after-choices.jpg` show baseline versus implementation. All were opened and inspected before passing QA.
- Density normalization: paired screenshots preserve aspect ratio at 390px display width; originals remain intact. In-app capture surface scaling and scrollbars explain differing pixel dimensions. No pixel-difference score or exact-match claim applies across these intentionally different flows.

### Fidelity and deliberate differences

- Typography: existing CCI system-ui stack, headings 26–30px, body 16px, card counts 16px, helper 13px, secondary captions 12px. Natural wrapping was inspected at 320px.
- Spacing/layout: centred welcome copy, original 96px illustration surround, rounded white feature surfaces, clearer choice cards, soft elevation and burgundy pill actions. Maximum column remains 560px on tablet/desktop. Actions remain beside their content rather than pinned to the bottom.
- Color: existing light background, surface, ink, burgundy and rose tokens. Saved Dark mode was sampled; selection uses native radio state and borders as well as color. No global palette was replaced.
- Focused asset review: the original splash SVG was extracted with unchanged paths, circle and gradient; only a namespace was added for external-image use. `icons/onboarding-welcome.svg` is packaged and precached. Existing Feather icons replace platform-dependent emoji; no replacement logo, generated imagery or placeholder art was introduced.
- Copy/content: the earlier welcome heading returns. General feature-description cards become actual first-session context and truthful guest/offline guidance. The optional lesson/count setup remains. The previous goal/time questionnaire, time promises and pledge were intentionally excluded, as selected by the user.
- All important labels and controls were readable in the paired captures, so no additional region crop was needed. No actionable P0/P1/P2 visual differences remain.

### Iteration and responsive verification

1. Initial restoration: `06-after-welcome-390.jpg`, `07-after-choices-390.jpg`. At 320 × 740 the optional Start action reached 741px, just beyond the viewport (P2).
2. Fix: reduced narrow-screen intro/form gaps and card padding without shrinking type or controls. Final `12-final-choices-320.jpg`: action bottom 717px. Welcome action bottom 546px at 320. No horizontal overflow.
3. Tablet/desktop: `13-final-choices-768.jpg`, `13-final-choices-1024.jpg`, `13-final-choices-1440.jpg` and corresponding `14-final-welcome-*` captures. Tested CSS sizes: 768 × 1024, 1024 × 768, 1440 × 1000. Column 560px; no horizontal overflow; short landscape screens scroll normally.
4. Final pixel sizes: choices 320: 304 × 869; 768: 768 × 1024; 1024: 1008 × 799; 1440: 1440 × 1000. Welcome 320: 304 × 1040; 768: 768 × 1024; 1024: 1008 × 886; 1440: 1440 × 1000. Full-page images include content beyond viewport height.

### Functional checks and limits

- New profiles start in Light. Existing saved Light/Dark/Auto preferences remain authoritative, and legacy profiles without a theme retain the previous Auto fallback. A regression test verifies these cases without losing saved progress.
- Browser: Christology plus 10 cards survives reload; keyboard Space retains focus on the selected radio; Start opens Christology card 1/10; Close and save returns Home with Resume study and recording context. No answer, rating or completion was submitted.
- Settings Cancel preserves the lesson/count and unfinished study. Saved Dark survives reload and editing (`09-saved-dark-preference-390.jpg`). Source comparisons confirm unchanged selection, draft saving, saved-state loading, owner switching, session confirmation/start, onboarding completion and native-player focus logic.
- Existing styles outside onboarding are unchanged. Source/built assets and necessary PWA cache v122 are prepared locally. No dependency was installed or upgraded.
- Build passed (`npm run build`). Full suite: 387 tests, 385 passed, zero failures, two existing TODOs. Final guest preview reported no console errors/warnings.
- No axe scan, screen-reader session, physical-device touch test or fresh authenticated test was performed. Manual keyboard/DOM and visual checks do not establish WCAG conformance. Artwork is static; existing reduced-motion rules remain intact.
- Acceptance: visual reference comparison, responsive layouts, light first run, saved-theme retention, quick-start behavior, owner/session safeguards and asset packaging passed. User release approval remains pending.

## Rocket Flashcards / Quiz pickers and setup — 30 November 2026

final result: passed for the scoped local implementation and manual checks below

- Reference: the approved Home, Practice and Journey neutral surfaces with chapter accents. Baseline is main `15c6a3b` (PR #72, PWA v125); implementation is local branch `codex/refine-rocket-pickers`, PWA v126. No dependency was installed; no commit, push, merge or deployment was performed.
- User choices: compact readable cards, two phone columns where titles fit; sticky summary/action; essential setup first with less-used options under More options. Scope excludes active flashcards, questions, feedback and results.
- Evidence: `C:/Users/topeo/.codex/visualizations/2026/11/15/01a1dfae-20cf-7502-99f7-41a2380f76cd/picker-setup-2026-11-30/`. `review.html` contains baseline/final screenshots for both pickers and dialogs, desktop samples, dark samples and responsive evidence. Captures were opened and inspected. In-app screenshots use JPEG and may be scaled/cropped by the host capture surface; CSS viewport geometry was checked independently. No pixel-match claim applies.
- Preview: http://localhost:8038/app/. Baseline archive is served on 8039. These are isolated guest origins with account services unconfigured. The original 8037 tab and its active study session were left untouched.

### Design and deliberate interaction changes

- Removed whole-card gradients in these pickers; retained chapter-colour rails, shared SVG icons, neutral surfaces, clear counts and labelled mastery. Selected cards use a border, tinted surface, check icon and `aria-pressed`, not colour alone.
- All lessons and Mixed review are separated from individual lessons. Empty decks are disabled; an empty library provides an explicit Journey action. Quiz counts now say questions rather than cards.
- A single choice now selects a card first; Continue opens setup. This adds one confirmation tap compared with the former immediate setup. Single/multiple selection, All lessons and custom deck titles are retained. Mixed review remains the existing fixed mixed round; its count and explicit Start mixed review action appear before launch.
- The sticky footer remains in document flow; the final lesson clears it by 16 CSS pixels at the bottom of every tested viewport. Long selection names truncate in the compact summary but remain complete in its title/accessibility text and wrap in setup.
- Setup shows the selected lesson(s) and count. Flashcards retains the saved Shuffle default; Quiz retains its existing question-count choices/default. Skip mastered is disclosed under More options. Back to lessons preserves selection. Non-picker setup flows retain their previous renderer.
- Initial picker focus lands on its heading, selection/toggle focus survives rerenders, dialog focus starts on a real form control, Tab/Shift+Tab stay inside setup, Escape/Back restore Continue, and closing the picker returns focus to the visible rocket/Study options control.

### Verification

- Both flows: 320×740, 390×844, 768×1024, 1024×768 and 1440×900 CSS viewports. Columns: 1 / 2 / 3 / 4 / 4. One column at 320 deliberately protects long lesson names. No horizontal overflow; setup remained within the viewport, centred above 600px and bottom-aligned on phones. Expanded More options was checked at 320.
- Sticky footer and final-row geometry are saved in `responsive-checks.json` and `quiz-responsive-checks.json`. Buttons measured at least 44×44 CSS px; primary actions at least 48px high. Keyboard checks near the footer kept focused lesson cards visible.
- Light and Dark were sampled for both pickers and setup dialogs in the isolated guest profile. Source changes do not rewrite theme preferences. Sample computed text contrast: light helper text 8.58:1 on white; dark helper text 9.45:1 on its surface; white primary text 6.67:1 (picker) and 5.11:1 (dark setup). Off-toggle thumb/track 5.14:1. These are sampled colours, not an exhaustive automated audit.
- Browser: single and multiple selection, 185-question summary, switching back to single, All lessons count, Mixed fixed count, More options, disabled Continue, Back/Escape/focus return, and final-row clearance. No Start action or study answer was submitted. No saved session was replaced.
- Five regression tests exercise real selection/setup handlers: single selection and All replacement; multiple selection/custom titles; Mixed explicit launch and existing modes; empty decks/library; setup IDs/defaults and renderer scoping. Full suite: 396 tests, 394 passed, zero failures, two existing content-lint TODOs. `node scripts/build.js` and `git diff --check` passed. No browser console warnings/errors were captured in the final review.
- Existing progress/account/offline/saved-session regression tests passed; the underlying persistence, owner switching, session guard, rocket locking and active-study logic were not changed. Source/built app, CSS and PWA cache assets match the local implementation.

### Limits

- No axe scan was available in the in-app browser; no tools were installed. Manual DOM/keyboard/colour checks do not establish WCAG conformance.
- Screen-reader announcements, physical touch, native builds and authenticated account switching were not tested in this pass. Empty/unavailable/custom states were tested through the real handlers in a fixture, not by editing a learner's library in the browser.
- Actual session launch/replacement was intentionally omitted from live browser QA. Existing session safeguards and launch arguments are covered by automated tests. User approval of the local result is required before release.

## Journey — softened visual restoration, 30 November 2026

final result: passed for the selected local design and the scoped checks below

### Reference and selected direction

- Checkout started clean on main `2b942f5` (PR #73). Work remains local on `codex/restore-journey-character`; nothing committed, pushed, merged or deployed.
- Historical reference: `7cde998`, immediately before Quiet Study PR #65 (`b9f71ca`). Its Journey renderer was substantially the same; the redesign hid the original landscapes and replaced coloured card surfaces with neutral ones. Source history and fresh browser captures were compared before editing.
- Initial choice: restore visual character while retaining current navigation/functionality. The user then chose a middle ground: keep neutral Journey cards with coloured accents, restore a small softly tinted landscape in the lower corner, strengthen chapter-coloured progress bars and retain larger accessible controls. Full-card gradients are intentionally excluded from the final design.
- Evidence: `C:/Users/topeo/.codex/visualizations/2026/11/15/01a1dfae-20cf-7502-99f7-41a2380f76cd/journey-restore-2026-11-30/`. Working guest preview: http://localhost:8042/app/#/journey. Comparison: http://localhost:8043/review.html.
- Fresh source/baseline captures: `01-current-journey-390.jpg`, `02-reference-journey-390.jpg`, `03-reference-journey-1440.jpg`, `04-current-journey-1440.jpg`. Final implementation: `22-soft-journey-390.jpg`, `23-soft-journey-320.jpg`, `24-soft-journey-768.jpg`, `25-soft-journey-1024.jpg`, `26-soft-journey-1440.jpg`, `27-soft-journey-dark-390.jpg`. The combined reference/baseline/final input is `29-comparison-390.jpg`; all three images were confirmed loaded and inspected together.
- Captures use the same Light theme, 390px CSS width, catalogue and zero-mastery state for the main comparison. In-app JPEG scaling/scrollbars affect raster dimensions (375×812 captures for 390×844 CSS viewports); images preserve aspect ratio. No pixel-difference or exact-copy claim applies to the deliberately adapted design. Individual captures were inspected at readable size for labels, fonts and icons; no additional detail crop was needed.

### Fidelity surfaces and deliberate adaptations

- Typography/content: retained the existing system-ui stack, readable 1.2–1.5rem lesson titles, explicit lesson names and numeric mastery counts. Repeated generic subtitles become meaningful state labels. Canonical lesson numbers and custom-deck labels remain distinct. Quiz best scores are explicitly labelled; a quiz attempt or watching position does not mark a lesson mastered.
- Spacing/layout: original rounded lesson-card structure and current navigation remain. Cards retain soft elevation, 20px desktop / 18px phone padding and sufficient height for 44px icon controls and wrapping state labels. They are taller than the historical cards to preserve target size and readable information. Phones use one column; tablet/desktop retain two columns with the existing sidebar rules.
- Colours/tokens: neutral `--surface` and theme text tokens remain authoritative, with chapter-coloured 5px rails, softly tinted number pills, 10px progress tracks and solid chapter-coloured fills/outlines. A subtle 4% tint, burgundy outline, text and icon identify the recommended/current card. Existing Light/Dark/Auto preferences are not rewritten; first-time Light remains the existing default.
- Image quality: original `chapterSvgIllustration` paths are reused unchanged and remain decorative/aria-hidden. Journey-only CSS tints them using the chapter token at 16% opacity, sized 120×70 in the lower corner. No new illustration or icon assets were generated. Existing Feather/Heroicons assets provide state and chevron icons. These overrides do not restyle chapter details or other pages.
- Next action/state: compact summary opens the existing chapter route. Current position prioritizes the saved session's current card, then valid recent watching/study activity; otherwise the configured starting lesson or first unmastered lesson is suggested. Mastered requires all study cards to meet the existing box ≥2 rule. The renderer reads these facts and does not advance progress or resume/start sessions automatically.
- States remain understandable without colour: Current lesson / Start here, Mastered + check, In progress + clock, Ready to start + document, and No study cards. There are no sequential lesson locks in the current app; none were invented. Private media gates remain separate and unchanged.

### QA iterations and verification

1. Source capture: plain neutral baseline and historical full-colour cards captured in isolated origins (8040/8041). Current navigation, search and access rules were retained.
2. Early layout review found an oversized mobile summary and wrapped tablet action row. Reduced the summary, used a width-aware grid and kept lesson content prominent. The selected softer direction then replaced full-card colour with neutral surfaces and low-opacity landscapes.
3. Keyboard review found an inset focus outline crossing text. Moved the outline outside the content by 4px; `21-soft-fixture-focus-320.jpg` and `28-soft-keyboard-focus-390.jpg` show the corrected state. Enlarged the existing search field to 48px and header action to at least 44px. Final controls measured at least 44px at every requested width.
4. Tested 320×740, 390×844, 768×1024, 1024×768 and 1440×900 CSS viewports. No horizontal overflow; long titles wrap; final phone card clears fixed navigation by about 52px. Measurements are saved in `responsive-checks.json`. These are browser-emulated widths, not physical touch-device tests.
5. Light/Dark checks: existing Dark preference survives reload; new guest started Light. Calculated card-count contrast, including the tinted artwork, is at least 6.25:1 in Light and 7.01:1 in Dark. Progress outline vs card surface is at least 4.51:1 Light and 4.30:1 Dark. Full per-card colour calculations are in `light-contrast.json` and `dark-contrast.json`; these calculations do not establish conformance for the whole page.
6. Search by topic, no-results state, clearing search, keyboard chapter navigation/return, lesson details/Escape/focus return, and opening/cancelling existing Flashcards setup were tested without starting sessions or submitting answers. Search counts announce politely. Added a regression fix so a lesson-number query remains consistent after returning from a lesson.
7. Generated visual states use the real Journey renderer and actual catalogue with synthetic progress, clearly labelled as fixtures. `20-soft-fixture-states-390.jpg` and `21-soft-fixture-focus-320.jpg` show mastered, current, in-progress and available states; a 100% quiz score alone still leaves card mastery at zero. No learner storage was edited to create these states.
8. Five new tests cover mastery versus quiz attempts, saved-session current-card priority, watch/study recency, ordering and starting preferences, empty/custom decks, non-mutation and persistent number searches. Full suite: 401 tests, 399 passed, zero failures, two pre-existing content-lint TODOs. Build and `git diff --check` passed. PWA v127 and generated assets are prepared locally.

### Preserved behavior and limits

- Lesson order, existing destinations and study/practice actions remain. Storage, migrations, completion/marking, ownership, auth, saved-session guards, onboarding and playback logic are unchanged. Existing regressions covering those areas passed. Original learner tabs and authenticated sessions were not used or reset; isolated previews expose guest access only.
- No axe scan, screen-reader session, physical touch/native build test, authenticated account-switching session or new live offline/network-loss exercise was performed. Reduced-motion rules disable the added card/bar transitions. Existing offline and ownership tests passed, but this is not an end-to-end conformance or native-device certification.
- Final scoped visual comparison: no actionable P0/P1/P2 issues remain. The softer neutral treatment, small recoloured illustrations, explicit states and larger controls are intentional differences from the historical reference. User approval of the local result remains required before release.

## Shared Practice builder — selected option 1 (2026-11-30)

**final result: passed**

### Visual truth, version and evidence

- Selected truth is the **first displayed** ideation result, the compact single-page builder: `C:/Users/topeo/.codex/generated_images/01a1dfae-20cf-7502-99f7-41a2380f76cd/exec-3572acd2-4657-43fd-994f-3c2ae586f22a.png`. It was opened before implementation. No other option governed this build.
- Starting checkout was clean `main` at `75772f0`. Work is isolated on `codex/shared-practice-builder`; no commit, push, merge or deployment was performed. Source, generated web assets and PWA v128 are prepared locally.
- Artifact directory: `C:/Users/topeo/.codex/visualizations/2026/11/15/01a1dfae-20cf-7502-99f7-41a2380f76cd/shared-practice-builder/`.
- Baseline: `before-390.jpg`, served from an untouched copy of the starting `dist` at port 8044. It shows fresh, unselected Practice. Final: `after-390.jpg`, served from the local build at port 8045, showing a real disposable guest's unfinished quiz, two selected lessons, Timed exam, 185 available questions, 20 selected questions and 30 minutes. `before-after.png` labels these different selection states; it is not a pixel-difference score.
- Full matched reference/implementation comparison: `comparison-final.png`; focused coverage/settings comparison: `comparison-details.png`. Both were opened together and inspected after fixes. `comparison-iteration-1.png` records the first comparison.
- Reference raster: 851×1847, representing approximately 390×844 CSS px. Final 390×844 browser override captured 375×812 raster pixels in this host. The comparison scales each complete image to 390×844 without cropping. Browser scrollbar and JPEG/host scaling are visible environmental differences, not source assets. This is a visual comparison, not a numerical pixel-fidelity claim.
- Other light captures: `after-320.jpg` (320×844 CSS; 305×804 raster), `after-768.jpg` (768×1024 CSS; 753×1004 raster), `after-1024.jpg` (1024×768 CSS/raster), `after-1440.jpg` (1440×1000 CSS/raster). `responsive-evidence.png` groups the inspected captures. Dark samples: `dark-390.jpg`, `dark-1440.jpg`; final-row access: `coverage-last-lesson-dark-390.jpg`. Short landscape: `landscape-844x390.jpg`.

### Findings resolved and comparison history

1. **[P1] Selected lesson text inherited white chapter text.** The first matched comparison showed blank-looking selected cards on white surfaces. Scoped `.builder-selected-card` foreground to `var(--ink)`. The final full-view and detail comparisons show both lesson names clearly.
2. **[P2] Coverage dialog exceeded the viewport.** Early geometry showed a roughly 1510px-high sheet extending above the phone. Bounded and scrolled only the builder sheet, preserved scroll/focus across selection updates, and retained footer clearance. The final phone sheet measured y=32, height=740 at 390×844. Lesson 12 ended at y≈630, above its footer at y≈646; it was selectable by keyboard. No learner preferences or progress were reset.
3. **[P2] Desktop builder stretched too wide.** Initial 1440px capture showed a 1160px form. Scoped the width rule to `.desktop-main > .practice-builder`; final measured maximum and width are 920px. Final desktop capture shows coverage/settings columns with a bounded action row.
4. **[P2] Sticky actions could cover settings on short landscape screens.** At 844×390 the original sticky footer occupied the settings area. At heights ≤640px both builder and chooser footers now remain in document flow; the modal uses the available height. The final live test measured `position: static`, no horizontal overflow, and keyboard access through time input to Start. At 390×844 the action footer remains sticky, matching the chosen direction.
5. Repeated same-state comparison after the visual corrections found no further actionable P0/P1/P2 issues. Final source/build consistency checks passed for JavaScript, CSS and service worker. No new raster assets were needed.

### Fidelity surfaces and intentional adaptations

- **Typography:** uses the existing CCI system-ui stack. 32px page title, 21px section headings, 16px selected lesson names, readable supporting text; long titles wrap. The source's labels and hierarchy are retained. A visible heading outline in the final capture records keyboard focus after route arrival and is intentional.
- **Spacing/layout:** compact mode row, selected-coverage rows, inline settings and one primary Start action follow option 1. Coverage opens a cancellable chooser rather than another permanent grid. Existing 44px controls take slightly more vertical space than the mock's text links. Tablet/desktop retain the existing navigation shell; short screens use scrolling footers to keep fields accessible.
- **Colour/tokens:** existing neutral surfaces, burgundy action/selection accents, soft resume strip and chapter rails are retained. Rails use the existing chapter identity palette instead of introducing a separate blue for Lesson 1. Dark uses existing preference tokens. Measured light pairs: card text/white 17.85:1, secondary text/background 7.95:1, white/action 6.67:1. Form borders are stronger than the mock for visibility.
- **Assets/icons:** existing licensed Feather/Heroicons files provide clock, file, list, target and selection icons. No invented illustration, inline SVG, emoji or screenshot-as-UI was introduced. Decorative images have empty alternatives; accompanying text names every action/state.
- **Copy:** Practice, Build a study session, Coverage, Change lessons, Session settings and Start exam match the concept. Resume appears only for actual saved work. Time remains a labelled numeric field accepting 1–180 whole minutes, preserving the existing custom-time capability instead of limiting it to the mock's dropdown. Mode-specific settings and empty/mixed explanations are real, not sample content.

### Interaction and regression verification

- Live, isolated guest preview only. Original tabs, authenticated accounts and production data were not used. A new disposable quiz was started and paused without submitting any answer, rating or completion, to test real Resume and protection behavior.
- Confirmed: four modes, radio single selection, checkbox multiple selection, All, Mixed, apply/cancel separation, selecting the final lesson, keyboard ArrowDown, focus restoration, More options remaining open through updates, invalid 181-minute feedback/disabled Start, correction to 30, and unavailable mixed-exam guidance.
- Starting the prepared exam opened the real unfinished-session guard, with exact requested/saved scopes. Cancel retained the original quiz and focused Start. Resume reopened the same first question with the same choices, with no answer submitted.
- Rocket Flashcards opens the shared builder with Flashcards preselected and its lesson chooser open; rocket scroll locking was released. Exam preselects All; Quiz preselects Quiz. Quick Challenge retains direct launch through the shared guard. Legacy picker URLs remain compatible; lesson/video-specific setup is unchanged.
- Browser Back closed the new chooser and returned to Settings. The primary title receives focus on route arrival; settings changes retain input focus. Main controls measured ≥44px high at 320px. No horizontal overflow at the five target widths or short landscape. Final console error log was empty. Temporary viewport override was reset and the working preview was left open.
- Full suite: **410 tests, 408 passed, 0 failed, 2 pre-existing content-lint TODOs**. Eight new builder tests cover real selection/launch/routing/rocket behavior; one additional guard test exercises every builder mode against saved work and profile loading. After the final CSS-only short-screen refinement, targeted builder/guard/PWA tests passed (54/54). Build, syntax and source/dist checks passed.

### Scope, limits and remaining polish

- Changed: `js/app.js` builder/render/routing/handlers; scoped `style.css`; PWA cache version; generated `dist/app/index.html`, `dist/js/app.js`, `dist/style.css`, `dist/service-worker.js`; relevant tests and this QA record. Storage schemas, authentication, progress marking, active quiz/flashcard screens, playback, onboarding and Journey were not redesigned.
- Existing tests cover ownership, storage, offline caching and video practice. No new live offline/network-loss exercise, authenticated account-switching session, axe scan, screen-reader session, physical touch test or native iOS/Android run was performed. These checks do not establish WCAG conformance. Dark was sampled at 390px and 1440px; not every mode/theme/viewport permutation was visually inspected.
- Draft builder configuration is temporary, as before: it does not overwrite stored preferences, and reload resets lesson selections. Real unfinished sessions persist. The isolated preview's authentication is intentionally unconfigured; use it to review guest study/setup, not protected media.
- P3 only: exact font rasterisation, host scrollbar, minor source shadow/rail hue differences. These are documented adaptations/environmental differences; no P0/P1/P2 remains. Local approval is still required before any release.

**final result: passed**
