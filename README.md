# CCI Discipleship Quiz

A lightweight, offline-first study app for CCI discipleship lessons. The web app includes bundled lesson decks, and Capacitor packages the same experience for iPhone and Android.

## Run locally

For the production layout, including the public home page, indexing headers,
404 responses, and Pages Functions, run:

```bash
npm run dev
```

Then visit <http://localhost:8000>.

To build the offline app package, run:

```bash
npm run build
```

The build creates the public home at `dist/index.html` and the study app at
`dist/app/index.html`. Share the complete `dist/` folder, or open
`dist-native/index.html` directly for standalone offline study. Guest study
works without an account or backend. Capacitor uses `dist-native/` so native
apps open directly into study rather than the public home page.

## Plug Podcast study edition

Run `npm run dev` and open <http://localhost:8000/plug-podcast/>. The web
build includes 12 episode decks in listening order, with links to the original
YouTube videos. Study progress is saved locally for this edition. The
[episode list](curricula/plug-podcast/episodes.json) and
[question bank](curricula/plug-podcast/quiz.txt) are the curriculum sources.

## Discipleship Nationals study edition

Run `npm run dev` and open <http://localhost:8000/discipleship-nationals/>. This
standalone edition contains the two quiz rounds transcribed from the Nationals
video segment at 59:00–1:30:00. Card references link to the corresponding
video timestamps; Scripture references link to ESV passages. Some answers or
names are marked as uncertain where the video captions did not state or clearly
capture them. Progress is stored separately from both the core curriculum and
Plug Podcast editions. The [question bank](curricula/discipleship-nationals/quiz.txt)
and [edition metadata](curricula/discipleship-nationals/edition.json) are its
curriculum sources.

## Search indexing

Only `https://cci-discipleship-quiz.pages.dev/` is intended for search. The
public landing page declares that canonical URL, social metadata, and `WebSite`
structured data. `robots.txt` allows crawling so search engines can read the
`noindex` directives on `/app/`, `/offline`, and supporting content/deck files.
The sitemap contains only the public home URL. A top-level `404.html` disables
Cloudflare Pages' fallback that previously served the app for unknown URLs.

Existing `/#/...` bookmarks and root authentication callbacks forward to
`/app/`, preserving query parameters and fragments. The web app retains its
origin, storage keys, root API routes, and service-worker scope. The manifest
retains its installation ID and opens `/app/`; its native copy opens `./`.
Private video/transcript authentication is unchanged: indexing directives
never replace access control. If the production hostname changes, update the
landing canonical/social/structured-data URLs, robots sitemap URL, and sitemap
together. After deployment, verify headers and status codes on Pages and use
Search Console to inspect indexing; repository changes cannot remove existing
Google results immediately.

## Build for iPhone and Android

The phone apps use Capacitor to package the same offline-first HTML/CSS/JavaScript app in native iOS and Android shells. Install the pinned dependencies and rebuild the web bundle before opening a native project:

```bash
npm ci
npm run sync
npx cap open android
npx cap open ios
```

Android builds require Android Studio and its Android SDK (or JDK 17+ and command-line build tools). iOS builds and simulator testing require macOS and Xcode. Native exports use the platform share sheet, while study data and bundled lesson decks remain on the device. The mobile app does not require an account or network connection for core study features. In environments without local native toolchains (e.g. standard developer workstations without Android Studio or macOS), `npm run sync` synchronizes the verified web bundle and plugins into `android/` and `ios/`, and the GitHub Actions CI workflow compiles the native artifacts. Store signing and submission are separate release steps.

### Cloud builds

The [Mobile CI workflow](.github/workflows/mobile-build.yml) runs on pushes to `main` or `feature/mobile-app`, pull requests to `main`, and manual dispatch. Download its artifacts from the workflow run in GitHub Actions. It produces an Android **debug APK** and an **unsigned iOS Simulator app** zipped for download. The iOS artifact is for Simulator, not a physical iPhone; a device-installable IPA or App Store release needs Apple signing credentials and provisioning profiles.

### App icons and splash screens

The source artwork is in `mobile-assets/`: `cci-app-icon-1024.png` is the 1024-square launcher icon, `cci-android-foreground-512.png` is the Android adaptive-icon foreground, and `cci-splash-2732.png` is the 2732-square splash master. The generated iOS assets live in `ios/App/App/Assets.xcassets/AppIcon.appiconset/` and `ios/App/App/Assets.xcassets/Splash.imageset/`. Android uses `android/app/src/main/res/mipmap-*` for launcher icons and `android/app/src/main/res/drawable-*` for splash images; its adaptive-icon background color is set in `android/app/src/main/res/values/ic_launcher_background.xml`.

To rebrand, replace the source images while preserving the icon's square format and splash's centered composition, then regenerate or replace the platform-specific resources and build again. To use Capacitor's documented `@capacitor/assets` generator, stage or rename images into `assets/icon-only.png`, `assets/icon-foreground.png`, `assets/icon-background.png`, `assets/splash.png`, and optional `assets/splash-dark.png`. Use a foreground artwork layer with transparent safe margins and a separate background for Android adaptive icons. Source icons should be at least 1024×1024 and splash images at least 2732×2732. Generate native resources with `npx capacitor-assets generate --ios --android`. Android 12 and later use the system splash-screen treatment rather than the older full-screen splash. This repository checks in the generated assets directly and does not currently add `@capacitor/assets` as a dependency; audit the generator and its dependency tree before adding it.

## Install as an offline app

Service workers require a secure context, so use `http://localhost` for local installation or host the app over HTTPS. Open the app while online, then use the browser's **Install app** or **Add to Home Screen** command. The service worker caches the app shell and all decks for offline use. When an update is ready, choose **Update now** in the app. Opening `index.html` with `file://` continues to work, but service-worker installation is disabled for that mode.

To install the standalone build, serve the `dist/` directory over localhost or HTTPS after running the build command above.

Run all tests with Node.js 18 or newer:

```bash
node --test
```

## Study tools

- **Mobile Coaching Navigation:** persistent 5-tab navigation shell (`Home`, `Journey`, `Practice`, `Progress`, `Settings`) optimized for one-handed mobile and touch use.
- **Today’s Plan:** personalized coaching plan on Home with minute estimates, prioritizing cards due for spaced repetition, weak spots, and next lessons based on the learner's daily study commitment.
- **Chapter Journey & Timeline:** visual progress across all 12 curriculum chapters, each with an interactive 4-step study timeline (`Flashcards` → `Quiz` → `Weak spots` → `Chapter exam`).
- **One-Question Study Flow:** single-question focus with large tap targets, thin progress tracking, first-use tooltip, coaching bottom sheet feedback with Bible References that link to ESV and preview on hover or focus, and encouraging completion summaries.
- **First-Run Onboarding & Commitment:** skippable 4-question routine builder with a personalized study plan summary and interactive "tap-and-hold to commit" screen.
- **Gentle Streaks:** optional daily streak tracker with a supportive "Daily Grace" celebration screen after the first session of the day; no guilt messaging and no required reminders.
- **Flashcards:** reveal answers, mark cards as known or still learning, and move with the keyboard or touch gestures.
- **Quizzes:** choose a deck or a selection of decks, set a question limit, skip mastered cards, and retake or review missed questions. Choices are shuffled on each attempt.
- **Spaced repetition:** study due cards from all decks with Leitner intervals of 1, 3, 7, and 14 days.
- **Weak spots:** quiz the questions with the highest recorded miss rates across decks.
- **Exam mode:** take a timed, mixed-deck exam and review answers after submission or time expiry.
- **Progress:** see deck-level mastery, saved quiz bests, and collection totals.
- **Deck search and editing:** find a deck quickly; rename a deck and add, edit, delete, search, or export its cards.
- **Themes:** cycle through automatic, light, and dark appearance. Dark mode uses the Nationals-inspired charcoal, warm-neutral, and burgundy palette.

## Import and backup

Import one or more plain-text (`.txt`) decks, or paste deck text and preview it before saving. Questions should follow this format:

```text
DECK: My study deck

Q1. What is the main topic?
A) First option
B) Second option
C) Third option
D) Fourth option
ANSWER: A
EXPLANATION: The explanation text goes here and is strictly optional.
REF: Lesson 2, Page 4 (also optional)
BIBLE: John 3:16; Romans 5:12 (also optional)
```

`EXPLANATION:`, `REF:` and `BIBLE:` are optional single-line fields that may follow `ANSWER:`. Use the explanation for why the answer is correct, the reference for a lesson, slide, or Scripture passage, and `BIBLE:` for the Bible references cited in the lesson. In the starter decks, `BIBLE:` separates what the lessons and decks confirm (`Confirmed in lesson and deck:`, `Also cited in lesson segment:`) from anything added through online research (`Added from online research:`). Each passage is paired with its direct ESV URL in angle brackets; the app displays the passage itself as a link without showing the URL. Hovering or focusing a reference opens a preview, and touch users can tap it to open the preview. When ESV passage text is unavailable, the preview offers a direct link to read the passage on ESV.org. Bible references appear beneath **Reference**. Decks and backups created before these fields were added remain importable.

Question numbers may also use `1.` instead of `Q1.`. Blank lines are optional between questions. Invalid questions are reported and skipped.

**Export all .txt** creates a portable text export of the decks. **Backup data** creates a versioned JSON backup that also preserves learning progress, best quiz scores, and preferences. To restore one, choose the `.json` file from **Add deck** and confirm replacement. Keep a backup before clearing browser data or moving to another browser/device.

## Discipleship-only app

The app provides Discipleship study, accounts, progress sync, and private lesson videos. The retired Sermons experience and its local downloads are removed on upgrade. Cleanup preserves Discipleship progress, custom decks, account data, and shared preferences. See the [ownership audit and scoped cleanup plan](docs/discipleship-only-cleanup.md).

## Data and privacy

Guest decks, preferences, and study progress are stored locally in IndexedDB, with local storage as a fallback. Existing `flashdecks.v1` data is copied automatically and that key is kept until the IndexedDB copy is confirmed. Guest progress remains available offline and is kept separate from each signed-in account. Learners can create an account without CCI approval to sync progress and watch private lesson videos. Importing guest progress into an account is explicit; signing out returns to the guest profile without deleting either copy. Browser storage can be cleared by the browser, so export or back up anything you want to keep. See [account, sync, and private video setup](docs/accounts-sync-and-private-videos.md).

Lesson video files stay in the private Cloudflare R2 bucket. The client catalog contains object keys only; authenticated Cloudflare Pages Functions validate the learner session and stream requested video ranges. The app does not expose public R2 URLs. Pages requires the `LESSON_VIDEOS` bucket binding and Supabase project variables before sign-in, sync, or playback can work.

When online ESV previews are configured, the app sends the selected passage reference to the ESV API through a Cloudflare Pages Function; it does not send learner progress or the API key. The app keeps only the currently open passage in memory and falls back to the ESV.org link when the service is unavailable.

### ESV passage previews

The Cloudflare Pages project must have an encrypted secret named `ESV_API_KEY` for verse text previews to load. Add it in the Cloudflare dashboard under the Pages project’s **Settings → Variables and Secrets**, then redeploy. Keep the key out of source files, frontend configuration, and Git. For local Pages Function development, place it in an ignored `.dev.vars` file as `ESV_API_KEY="your-key"` and run the project with Wrangler Pages Dev. Without the secret, or while offline, previews continue to offer the direct ESV.org passage link.

## Accessibility and responsive behavior

The interface supports keyboard navigation, visible focus, screen-reader labels and status announcements, reduced-motion preferences, and small/mobile screens. Quiz options can be selected with **A–D** or **1–4**; flashcards can be flipped with **Enter** or **Space** and moved with the arrow keys.
