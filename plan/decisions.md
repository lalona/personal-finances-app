# Technical Decisions

Nov 30, 2026 · @lalona

What has been decided for v1, and why. Domain rules live in the [domain spec](./Personal%20Finance%20App%20—%20Domain%20Spec.md); tables live in [data-model.md](./data-model.md).

## Platform

| Decision | Choice | Why |
| --- | --- | --- |
| App type | Installable **PWA** (progressive web app) | Runs on Android and desktop from one codebase, no app store, no sideloading. Developed in VS Code + the browser, no Android Studio |
| Hosting | **GitHub Pages** (static files only) | Free, no server to run, fits an open repository |
| Local database | **SQLite** via the official WebAssembly build (`@sqlite.org/sqlite-wasm`), `opfs-sahpool` VFS, running in a Web Worker | Real SQL on the device; `opfs-sahpool` needs no special server headers, so it works on GitHub Pages |
| Persistence safety | Request persistent storage on first run | Browser storage is rarely cleared automatically, but a user clearing site data would lose everything without a backup |
| Backup (v1) | **Save a backup** opens the device's share sheet (Web Share API) with the `.sqlite` file, so it can go to Google Drive, OneDrive, Dropbox, email or Files; download where sharing isn't supported. **Restore** opens a `.sqlite` file | Works for everyone with no account and no setup; a safety net even for people who never connect sync |
| Sync (v1) | **Whole-file sync to Google Drive**: the `.sqlite` file in a visible "Simple Financial App" folder in the user's My Drive. Scope `drive.file` only (the app sees just the files it created). Sign-in with Google Identity Services (token model) in the browser | No server. One person, phone + desktop. Most people already have a Google account; `drive.file` is a non-sensitive scope, so no Google security review. A visible file feels safer than a hidden one |
| Sign-in lifetime | Browser-only Google sign-in returns short-lived access tokens and no refresh token. Sync runs automatically while a token is valid; when it has expired the sync chip says "Tap to sync" and a tap re-confirms (Google needs a user gesture to open its prompt) | Keeping people signed in for weeks would need a server to hold refresh tokens |
| Sync conflicts | Pull before editing; before every upload, read the Drive file's `version` and refuse to overwrite a copy newer than the one this device last synced | Drive has no conditional write, so this is check-then-write; the window is small for one person on two devices |
| Sync providers | Sync code sits behind a small `SyncProvider` interface (sign in, read version, download, upload). Google Drive is the only provider in v1 | OneDrive or Dropbox can be added later without touching the rest of the app |
| Sync (later) | Entry-level merge: devices upload new entries, others merge by ID | Possible because entries are append-only with UUIDv7 IDs; enables household sharing |
| Reminders (v1) | In-app "due now" list when the app opens, plus optional calendar (.ics) export | A PWA can't schedule local notifications without a server. If real notifications become necessary, wrap the same app in **Capacitor** |
| Native fallback | **Capacitor** (same web code inside an APK) | Built with the Android command-line tools; no Android Studio |
| Feedback (M17–M19) | Problem reports, ideas and sync-access requests go from the app to **Firestore** (Firebase, Spark plan), protected by security rules and **App Check**. Users see the status and the developer's reply in the app. Diagnostic info is a device-local log with no amounts or names, sent only when the user agrees and shown before sending. Setup: [`firebase-setup.md`](./firebase-setup.md) | Replying to users and showing them a status needs somewhere to store both. Microsoft Forms on a personal account can't attach the log, caps each form at 200 responses and can't feed a List without Power Automate. Firebase needs no server of our own and is free at this size |
| Sync access | Google Drive sync stays **invite-only** (the Google app stays in Testing). People request access from the app; the developer adds them as test users by hand | Google has no API for reading or changing the test-user list |

Changed Dec 2, 2026: sync moved from OneDrive to Google Drive. Registering a Microsoft Entra app with a personal account was a blocker, and Google accounts are more common among the people likely to use the app.

## License

| Decision | Choice | Why |
| --- | --- | --- |
| License | **FSL-1.1-Apache-2.0** (Functional Source License) | Free to read, use, modify and self-host. Competing commercial use is blocked for two years per release, then each release becomes Apache 2.0 |
| Contributions | **Contributor agreement** in `CONTRIBUTING.md` | Contributions are welcome, and the agreement keeps the option to sell commercial licenses later without asking every contributor |

Community contributions are welcome but not a goal, and monetization isn't planned but isn't ruled out; this pairing fits both. It is source-available, not OSI open source.

## Stack

| Area | Choice |
| --- | --- |
| Language | TypeScript, strict |
| UI framework | **React** + **Vite** (chosen after building the allocation screen in React, Vue and Svelte) |
| PWA tooling | `vite-plugin-pwa`; new versions show "New version available, reload" instead of reloading mid-entry |
| UI components | **shadcn/ui** + Tailwind |
| Routing | **React Router** with hash URLs (`/#/allocate`), so deep links work offline and on GitHub Pages |
| Database access | **Drizzle ORM**; migrations generated by Drizzle Kit and run at app start, tracked with `PRAGMA user_version` |
| Reading data in screens | **TanStack Query** around database calls, invalidated after writes |
| Forms and validation | **React Hook Form** + **Zod**. Imported database files (backups, Drive downloads) are checked with SQLite in the worker instead: header, `PRAGMA quick_check`, the app's tables, `user_version` |
| Lint and format | **Biome** |
| Tests | **Vitest** for the domain module; **Playwright** for the main flows (allocate, log an expense, reconcile) |
| CI / deploy | GitHub Actions: tests on every push, deploy to Pages from `main` |
| Feedback | Problem reports and ideas go to **Firestore** (Firebase Spark plan, no server of our own) through a `FeedbackSender` interface; `firebase/firestore/lite` + App Check (reCAPTCHA Enterprise), loaded only when sending. Security rules in `firebase/firestore.rules`, tested against the emulator in CI. A diagnostic log in `localStorage`, redacted when recorded, is attached only when the user agrees (M17) |

## Code structure

- `packages/core`: the domain rules (cadence math, allocation proposals, variance, reconciliation, loans), plain TypeScript with no React, fully unit-tested. Screens import it; it never imports screens.
- `apps/web`: the React PWA.

## Conventions (also go into `CLAUDE.md`)

- Money is always integer cents with its currency; exchange rates are integers scaled by 10⁸ (`rate_e8`). Never floats.
- IDs are UUIDv7.
- `household_id` on every table.
- Ledger rows (`entry`, `entry_line`) are append-only: corrections are reversals plus new entries.
- Configuration rows are archived, never deleted.
- Domain logic stays in `packages/core`, free of UI code.

## Decided while building v1

Decisions taken in the milestone PRs (each roadmap milestone lists its own under "Decided while building"). The ones that shape the whole app:

- Income is logged and allocated in one step. Spending periods follow ledger order (UUIDv7), not `occurred_on`.
- Bills and recurring subsections stop being due because `next_due_date` advances when they're paid; "due" isn't computed from expenses.
- Whole-file sync counts local changes rather than keeping a dirty flag; uploads are multipart so the device label travels with the file; the first sync on a device that already has data is a conflict, never a silent replace.
- The Google access token is kept in memory only, and Google's script loads only when sync is connected or about to be.
- The monthly review uses the current plan (the plan isn't versioned).
- Card status reads spending money's share on the card, not the card balance; other subsections' negative shares are card debt from before (M9). A card payment says what it's for, and its debt part can be paid with this week's spending money through a child allocation (M11).
- "Where is your money?" only needs each subsection's split to add up; account differences become Unassigned's share there, shown as "Not sorted yet" (M10).
- Groups of subsections are per account and only for seeing a total; they never touch the ledger. Whether a group is open is device-local browser storage, so it doesn't trigger a sync (M12). A group can fill "Whose money" on Move money in proportion to each subsection's money in the paying account, capped at the group's total; the entry is still one line per subsection (M13). A balance can be corrected without calling it spending: the difference goes to a per-currency Corrections pool, as an adjustment tied to a count (M14). Money moves between any two subsections or pools inside one account as an allocation held in that account (M15).
- A screen that redirects while rendering must not do so after its own save: the refetch can re-render it before the navigation away commits (M16, Allocate → Close week).
- Feedback and the diagnostic log are device data in `localStorage`, never in SQLite. Reports wait on the device when they can't be sent. A refused retry after a network error counts as sent, because the rules allow create only. Screens that must work offline set `networkMode: 'always'` (M17).
- The triage page (`/admin`) admits users with an `admins/{uid}` document, added in the console; it loads only when opened (M18).
- Google Drive sync stays invite-only (the Google app stays in Testing). People request access from the app as a `sync_access` report; the developer adds them as Google test users by hand and marks the request as added (M19).

See [`current-state.md`](./current-state.md) for the full list and for where the code differs from the specs.

## Open

- **UI language and formats.** English-only for v1? Number and date formats follow each currency.
