# Roadmap: v1

Dec 1, 2026 · @lalona

**Status: v1 complete (M0–M6 merged, Dec 3, 2026).** What the app does today, and where it differs from these plans, is in [`current-state.md`](./current-state.md).

v1 is built in milestones, one branch and one pull request each, in order. Each one leaves the app working and deployable. A milestone is done when everything under "Done when" is true and `npm run check` and `npm run e2e` pass.

Read before any milestone: [domain spec](./Personal%20Finance%20App%20—%20Domain%20Spec.md), [data model](./data-model.md), [weekly spending](./weekly-spending.md), [decisions](./decisions.md), [screens](./screens.md).

## M0. Project setup ✅

Vite + React + TypeScript workspace, Tailwind and shadcn/ui tokens, hash router, TanStack Query, SQLite WASM in a worker (`opfs-sahpool`), Drizzle with migrations tracked by `PRAGMA user_version`, money, rate and ID helpers in `packages/core`, Biome, Vitest, Playwright, PWA with an update prompt, CI, GitHub Pages deploy, backup export.

## M1. Data foundation ✅

**Goal:** every table from the data model, plus the ledger rules, with no screens.

- Drizzle schema for all tables in `data-model.md` (household, member, income_source, location, subsection, line_item, exchange_rate, spending_category, entry, entry_line, loan, loan_lender, reconciliation, reconciliation_balance). One generated migration. Common columns: `id`, `household_id`, `created_at`, `updated_at`, `archived_at`.
- First run creates the household, the owner member, and per currency the system subsections `remainder` and `unassigned` when the currency is first used.
- `packages/core/ledger`: pure functions that build an entry and its lines for every entry kind in the data model's "Entry kinds and the lines each one writes" table, and validate them (each line on a subsection XOR a location; lines balance per currency; cross-currency lines carry `rate_e8`). No database code in core.
- `apps/web/src/db/repo/*`: functions that write those entries in one transaction, and read computed values (balances per subsection and location, loan balances, spending period numbers) from the "Computed values" section. Prefer SQL views or plain queries over caching balances.
- Reversal: `reverseEntry(id)` writes a `reversal` entry with negated lines; editing = reversal + new entry.

**Done when:** unit tests cover every entry kind and every worked example in `data-model.md` (exact cents), balancing failures throw, and a repo test runs the worked examples against an in-memory SQLite (see `src/db/migrate.test.ts` for how).

## M2. Setup and configuration ✅

**Screens:** SetupBasics, SetupAccounts, SetupSubsections, StartingBalances, IncomeSources, NewIncome, EditIncome, Subsections, Subsection, SubsectionBills, NewSubsection, EditSubsection, NewLineItem, EditLineItem, Accounts, NewAccount.

- First run (no household yet) goes to `/setup/basics`.
- Cadence math for planned contributions (weeks per month 4 or 4.3, yearly plans and dated goals divide by periods left), in `packages/core`.
- Behind / ahead / on track flags on subsections with a dated next target.
- Priority order with drag to reorder.
- Archiving and locked-field rules from `data-model.md` "Archiving and locked fields", including reassigning subsections when an income source is archived.
- Starting balances write `opening_balance` entries; whatever isn't assigned stays in Unassigned.

**Done when:** a Playwright test completes the four setup steps with the sample household from the mockups and lands on Home; unit tests cover the cadence math and each archiving rule.

## M3. The weekly loop ✅

**Screens:** Main, Allocate, AllocateLight, WeekClose, WeekCloseOver, Spending (all five states), LogSpend, Expense, ExpenseForeign, Unassigned, LogUnexpected, Reconcile.

- Allocation proposal per income source, in priority order, based on the minimum expected income, or on the amount received when it is below that; "Keep for spending first" comes off the top; planned loan repayments appear as extra lines.
- Closing a spending period (keep, move to a subsection, or cover an overspend) happens before allocating the spending-period income source.
- Spending period numbers, card prepay left or borrowed, the top-up suggestion (prepay − card balance), categories.
- Expense against a subsection with variance vs the estimate; paid in another currency stores the original amount and the implied rate.
- Unexpected income lands in Unassigned; assigning it is an allocation.
- Reconciliation: count every location, differences become adjustments ("Untracked").
- "Due now" list on Home: paychecks due, bills due, last count.

**Done when:** Playwright covers allocate (normal and light), log a spend, log a bill with variance, close an overspent week, and reconcile; the Home numbers match the repo's computed values.

**Decided while building:** income is logged and allocated in one step (the Allocate screen); a period with nothing to allocate starts at its income entry. Loan repayment lines in an allocation and in Unassigned are same-currency only; cross-currency repayments come with M4. A recurring subsection's `next_due_date` advances after each payment, like a bill's. A count can turn some gaps into adjustments and leave others open.

## M4. Moving money and self-loans ✅

**Screens:** MoveMoney, MoveMoneyConvert, Loans, NewLoan, LoanRepay.

- Transfer between locations of the same currency (subsections unchanged).
- Conversion: actual rate saved; the planned money moves too (from a subsection or Unassigned in one currency to one in the other); show the difference vs the planning rate.
- Self-loans: single or several lenders, cross-currency (balance in the lender's currency, reduced by the amount received); repayment split pre-filled with `splitByWeights` by share of principal.

**Done when:** unit tests reproduce the car-repair loan example in `data-model.md` (MXN 10,000 lent, $300 repaid at 18.10, MXN 4,570 owed) and a two-lender split; Playwright covers a conversion and a repayment.

**Decided while building:** a cross-currency repayment in an allocation is set aside in the borrower subsection (an allocation line), and Repay now converts it; spending money can't hold it apart, so a loan borrowed by spending money across currencies is repaid only with Repay now. Repayments can be split by share lent (the default), biggest balance first, or by hand; no lender gets back more than it is owed. A loan's name is optional and defaults to the borrower's.

## M5. History and review ✅

**Screens:** History, EntryDetail, Review.

- History grouped by day with filters; corrections hidden unless "Show corrections".
- Entry detail shows its lines and its change history; Edit opens the original form pre-filled and saves a reversal plus a new entry; Undo writes a reversal.
- Monthly review: subsection targets met or behind, bills estimate vs paid, weekly spending per period, totals per category.

**Done when:** editing and undoing keep every balance correct (unit and Playwright tests); the review numbers match a seeded month.

**Decided while building:** two new `entry` columns, `replaces_entry_id` (an edit's link to the entry it replaced) and `estimate_cents` (a bill's estimate when paid). Edit is offered for spends, bills, transfers and unexpected money; paychecks, conversions and loan entries are undo-only, and undoing a paycheck undoes its allocation too. A month's spending weeks are the ones that start in it, and its targets compare what subsections received that month with their contribution × the funding paychecks due that month, using the current plan (the plan isn't versioned). The review offers to raise a bill's estimate only within one currency.

## M6. Settings, backup and sync ✅

**Screens:** Settings, SyncConflict.

- Settings from the mockup: weeks per month, week start, home currency (locked once entries exist), planning rates, spending categories, save and restore backup, calendar (.ics) export, storage status, about.
- Save a backup: share the `.sqlite` file with `navigator.share({ files })`; fall back to a download when `navigator.canShare` says no.
- Restore: check the file is SQLite, its `user_version` is not newer than the app, then replace the database and run migrations.
- Google Drive whole-file sync (see `decisions.md`), behind a `SyncProvider` interface:
  - Sign-in with Google Identity Services (`google.accounts.oauth2.initTokenClient`), scope `https://www.googleapis.com/auth/drive.file`. Keep the access token in memory only.
  - Drive REST v3 with `fetch` (no Google API client library): create a "Simple Financial App" folder and `finances.sqlite` in it, tagged with `appProperties` so another device can find them with `files.list`; download with `alt=media`; upload with `files.update` (`uploadType=multipart`, see below).
  - Sync on open and after changes (debounced) while the token is valid; otherwise the sync chip shows "Tap to sync".
  - Before uploading, read the file's `version`; if it is newer than the version this device last synced, show the conflict dialog instead of uploading.
  - `app_meta` keys: Drive file ID, last synced `version`, last sync time.
- Rename `member.microsoft_account_id` to `sync_account_id` in a new migration (store the Google account's email).
- Wire `VITE_GOOGLE_CLIENT_ID` (already passed by the deploy workflow) into the sign-in; with no client ID set, hide the sync section and keep backups working.

**Before starting M6 (manual):** set up the Google Cloud project and OAuth client by following [`google-drive-setup.md`](./google-drive-setup.md). Put the client ID in `apps/web/.env.local` as `VITE_GOOGLE_CLIENT_ID` and in the repository variable `GOOGLE_CLIENT_ID`.

**Done when:** a Playwright test restores a saved backup; sync logic is unit-tested against a fake Drive provider, including first sync on a new device, the conflict path and an expired token.

**Decided while building:**
- A restored backup or a downloaded Drive copy is checked in the worker before anything is replaced: SQLite header, `PRAGMA quick_check`, the app's tables, `user_version` not newer than the app. This device's `app_meta` is carried over, and then migrations run.
- First sync on a device: with nothing set up, it takes Drive's copy. With data of its own, it shows the conflict dialog instead of replacing either copy.
- Uploads use `files.update` with `uploadType=multipart`, so the device name ("Desktop · Chrome") is saved on the file with the contents. The conflict dialog shows where the newer copy came from.
- Google's sign-in script loads only once sync is connected, or when the pointer or focus reaches "Connect Google Drive". It doesn't load on every launch.
- The token lives in memory only, so each launch starts at "Tap to sync". While the token is valid, sync runs a few seconds after changes and when the app comes back to the foreground.
- Restoring a backup counts as a local change, so sync uploads the restored copy. If Drive is newer, that is a conflict.
- Removing a spending category archives it, and its spends read as Unlabeled. Categories are reordered with Move up / Move down in the category dialog rather than by dragging.
- The calendar export lists each income source's next payday, plus every bill with a next due date (line items and recurring bill subsections). Each repeats on its cadence; monthly dates after the 28th fall on the last day of shorter months.

## What's next

To be planned. Start from "Known gaps and bugs" in [`current-state.md`](./current-state.md), then pick from the list below.

## Later (not v1)

- Desktop layout (wider screens: two columns, Home + detail).
- Entry-level sync and household sharing (viewer role).
- More sync providers (OneDrive, Dropbox) behind the same `SyncProvider` interface.
- Capacitor build if real notifications become necessary.
- UI languages other than English.
