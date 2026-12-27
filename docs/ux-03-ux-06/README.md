# Deck library and responsive lesson verification

At a 390px viewport, the original document measured 530px. Selecting Triumph30 showed 92 decks while the CCI Soteriology studio remained open above the library. The updated library, studio, transcript and quiz measure 390px.

| Before | After |
| --- | --- |
| ![Original studio and Triumph30 filter](win32-original.png) | ![Triumph30 library](win32-triumph30.png) |

The original capture uses extra height to show the studio and curriculum filter together.

![Book and chapter discovery](win32-filtered.png)
![Mobile studio and controls](win32-stage.png)
![Mobile transcript](win32-transcript.png)
![Mobile quiz](win32-quiz.png)
![Desktop media and transcript](win32-desktop.png)

## Verification

- Production build passed on Windows and Ubuntu.
- All 20 Playwright tests passed, including the real Rust cohort flow.
- All 22 unit tests passed with `NODE_OPTIONS=--import=fake-indexeddb/auto`.
- New Playwright coverage type-checked and `git diff --check` passed.
- Curriculum counts matched CCI Discipleship 12, Plug Podcast 12, Nationals 3, Triumph30 92.
- All 119 deck IDs and 3,072 question IDs matched their existing legacy progress aliases.
- Each curriculum passed deck open, quiz start and grading, citation jump, and return-to-library checks.
- Checked book/chapter ranges, search, filter reload persistence, browser history, selected lesson restoration, and quiz switching through the tutor.
- Checked widths from 320px through 2560px, long titles and answers, missing video, and a cached transcript reloaded offline.
- Native media and transcript stacked at 390px and aligned side by side at 1024px and 1440px.

The app retains Today as its default landing page. Decks opens the library before a lesson. Tutor and video tests use controlled responses. Live authenticated streaming was not tested. The desktop screenshot shows the unavailable-stream fallback. No content or progress identifiers were changed.

Baseline revision `ca17d30`. Width measurements are saved alongside these screenshots.
