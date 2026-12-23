# Simple Financial App

A manual, multi-currency personal finance planner. Installable PWA, local SQLite on the device, backups through the share sheet, optional whole-file sync to Google Drive. No server.

## Start here

1. `plan/roadmap.md`: what to build next. Work one milestone per branch and pull request, in order.
2. `plan/Personal Finance App — Domain Spec.md`, `plan/data-model.md`, `plan/weekly-spending.md`: the rules and the tables. These are the source of truth. `plan/current-state.md` describes what is built today, screen by screen, with the code behind it.
3. `plan/screens.md` and `plan/mockups/*.png`: every screen with its route. Look at the mockup before building a screen.
4. `plan/decisions.md`: platform and stack decisions. Don't change them without asking.
5. `plan/todo.md`: every open to-do that isn't a milestone (manual setup steps, follow-ups, chores). **Keep all to-dos in this one file.** Add new ones there, not in other docs or code comments, and tick them off in the PR that does them.

If the docs are ambiguous or contradict each other, ask rather than guess, and update the doc in the same PR once decided.

## Commands

```bash
npm install          # once
npm run dev          # http://localhost:5173
npm run check        # lint + typecheck + unit tests (run before every commit)
npm run e2e          # Playwright against a production build
npm run format       # Biome: format and fix
npm run db:generate  # after changing apps/web/src/db/schema.ts
npm run db:generate:v2  # after changing apps/web/src/db-v2/schema.ts
(cd apps/web && npx tsx scripts/v1-to-v2.ts v1.sqlite v2.sqlite)  # a v1 backup as a v2 backup (M26)
```

Playwright needs a browser: `npx playwright install chromium` once (in `apps/web`).

## Layout

```
packages/core-v2/     v2 domain rules: locations, buckets, movements, plans, planned movements, loans.
packages/core/        Domain rules: money, rates, IDs, dates, ledger, income cadence, plan, allocation,
                      spending, loans, cards, placement (where money sits), groups, calendar export.
                      Plain TypeScript. No React, no database, no browser APIs. Fully unit-tested.
apps/web/
  src/db/             SQLite worker, Drizzle client, schema, migrations runner, repositories
  src/db-v2/          v2's own worker, client, schema and repositories (plan/v2/data-model.md)
  src/routes/         One file per screen (see plan/screens.md for routes)
  src/components/     Shared components; src/components/ui = shadcn/ui
  drizzle/            Generated SQL migrations (committed)
  drizzle-v2/         v2's generated SQL migrations (committed)
  e2e/                Playwright tests
plan/                 Specs, roadmap, mockups
```

`apps/web` imports `@sfa/core`; core never imports from the app.

**v2** (from M20) is a simpler model of locations, buckets and movements, built beside v1, and the version the app opens by default since M31 (v1 is "the previous version", reachable from Settings). Its rules live in `packages/core-v2` (`@sfa/core-v2`, which may import only the shared helpers from `@sfa/core`: money, rate, id, date) and its spec in `plan/v2/spec.md`, its tables in `plan/v2/data-model.md`, and what's built in `plan/v2/current-state.md` (update it in every v2 PR, and `plan/v2/user-guide.md` when what the user sees or taps changes). The v1 rules below (subsections, the location rule, pools, placement) don't apply to v2 code; v2 keeps integer money, UUIDv7 IDs, the append-only ledger and computed balances. v2 has its own database (`src/db-v2`, `drizzle-v2/`): v2 repositories use `@/db-v2/client` only, and never touch v1's database, worker or migrations.

## Rules that must not be broken

- **Money is integer minor units (cents) with its currency.** Never floats, never `toFixed` math. Use `parseMoney`, `formatMoney`, `addMoney`, `splitByWeights` from `@sfa/core`.
- **Exchange rates are integers × 10⁸** (`rate_e8`), "units of `to` per one `from`". Use `convert`, `impliedRate`, `parseRate` from `@sfa/core`.
- **IDs are UUIDv7** (`newId()`), generated on the device.
- **The ledger is append-only.** Never `UPDATE` or `DELETE` rows in `entry` or `entry_line`. Corrections are a `reversal` entry plus a new entry.
- **The location rule.** Each line is on a subsection XOR a location. Within one entry, **for each location**, the subsection lines held there (`held_location_id`) add up to that location's own lines (this implies each currency balances). Validate in core before writing; write an entry and its lines in one transaction. See "The ledger" and "Where the money sits" in `data-model.md`.
- **Once a household is placed** (`household.placed_at` set), every new subsection line needs `held_location_id`. Lines from before the one-time placement stay NULL; never backfill them.
- **Transfers never change a subsection's total**: their subsection lines net to zero per subsection. **A placement holds one currency** and only re-labels whose money is where.
- **Configuration rows are archived, never deleted** (`archived_at`). Follow "Archiving and locked fields" in `data-model.md`.
- **`household_id` on every table** except `app_meta` (device-local, never synced).
- **Schema changes go through Drizzle migrations.** Edit `schema.ts`, run `npm run db:generate`, commit the SQL. Never edit a migration that is already on `main`. The app applies migrations at start-up and tracks them in `PRAGMA user_version`.
- **Balances are computed from entry lines**, not stored.
- **Each currency has built-in pools**: `remainder` (spending money) and `unassigned`, plus `correction` (Corrections, created with the first correction). They are never archived, grouped or part of the plan. A balance fix that isn't spending goes to Corrections (an `adjustment` against it), never to spending money.

## How to write code here

- Domain logic goes in `packages/core` with unit tests first. Screens call repository functions in `apps/web/src/db/repo`, wrapped in TanStack Query (`useQuery` for reads, `useMutation` + `queryClient.invalidateQueries` after writes).
- Screens never talk to the worker directly; use `db` from `@/db/client` inside repository functions.
- Forms: React Hook Form + Zod. Money inputs take text and parse with `parseMoney`; show the error inline.
- UI: shadcn/ui components (`npx shadcn@latest add <name>` in `apps/web`) and the tokens in `src/index.css` (`bg-primary`, `text-muted-foreground`, `bg-warning-soft`...). No raw hex colors in components.
- Copy: use the wording in the mockups. Plain language; the UI says "spending money" for the `remainder` subsection, "Unassigned" for `unassigned` and "Corrections" for `correction`.
- Accessibility: real buttons and links, labels on every input, 44 px touch targets, visible focus.
- Phone first (max width `max-w-md`). Desktop layout is a later milestone.
- Tests: Vitest for core and repositories (in-memory SQLite works in Node, see `src/db/migrate.test.ts`); Playwright for the flows each milestone lists.
- Formatting and lint: Biome (single quotes, 2 spaces, 120 columns). Run `npm run format`.

## Git

- Branch from `main`: `feat/m1-data-foundation`, `fix/...`, `docs/...`.
- Small, focused commits. `npm run check` must pass before committing.
- Open a PR per milestone; CI runs lint, typecheck, unit and e2e tests. Merging to `main` deploys to GitHub Pages.
- Don't commit secrets. `.env.local` is ignored; public config uses `VITE_` variables.

## License

FSL-1.1-Apache-2.0. Contributions require the agreement in `CONTRIBUTING.md`.
