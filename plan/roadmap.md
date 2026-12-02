# Roadmap: v1

Dec 1, 2026 · @lalona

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

## M4. Moving money and self-loans

**Screens:** MoveMoney, MoveMoneyConvert, Loans, NewLoan, LoanRepay.

- Transfer between locations of the same currency (subsections unchanged).
- Conversion: actual rate saved; the planned money moves too (from a subsection or Unassigned in one currency to one in the other); show the difference vs the planning rate.
- Self-loans: single or several lenders, cross-currency (balance in the lender's currency, reduced by the amount received); repayment split pre-filled with `splitByWeights` by share of principal.

**Done when:** unit tests reproduce the car-repair loan example in `data-model.md` (MXN 10,000 lent, $300 repaid at 18.10, MXN 4,570 owed) and a two-lender split; Playwright covers a conversion and a repayment.

## M5. History and review

**Screens:** History, EntryDetail, Review.

- History grouped by day with filters; corrections hidden unless "Show corrections".
- Entry detail shows its lines and its change history; Edit opens the original form pre-filled and saves a reversal plus a new entry; Undo writes a reversal.
- Monthly review: subsection targets met or behind, bills estimate vs paid, weekly spending per period, totals per category.

**Done when:** editing and undoing keep every balance correct (unit and Playwright tests); the review numbers match a seeded month.

## M6. Settings, backup and sync

**Screens:** Settings, SyncConflict.

- Settings from the mockup: weeks per month, week start, home currency (locked once entries exist), planning rates, spending categories, export and restore backup, calendar (.ics) export, storage status, about.
- Restore: check the file is SQLite, its `user_version` is not newer than the app, then replace the database and run migrations.
- OneDrive whole-file sync (see `decisions.md`): MSAL.js sign-in, Microsoft Graph App Folder, upload on change (debounced) and on open, ETag check, the conflict dialog, `app_meta` for the ETag and last sync time.

**Before starting M6 (manual):** register an app in Microsoft Entra ID (Azure portal → App registrations) as a single-page application, account type "personal and work accounts", redirect URIs `http://localhost:5173/` and the GitHub Pages URL, permission `Files.ReadWrite.AppFolder`. Put the client ID in `apps/web/.env.local` as `VITE_MSAL_CLIENT_ID` and as a repository variable for the deploy workflow.

**Done when:** a Playwright test restores an exported backup; sync logic is unit-tested against a fake Graph client, including the conflict path.

## Later (not v1)

- Desktop layout (wider screens: two columns, Home + detail).
- Entry-level sync and household sharing (viewer role).
- Capacitor build if real notifications become necessary.
- UI languages other than English.
