# v2: current state

Dec 15, 2026 · @lalona

What exists of v2 today, and what doesn't yet. Update it in every v2 pull request. The plan is [`spec.md`](./spec.md), the tables are in [`data-model.md`](./data-model.md), and the milestones are M20 onwards in [`../roadmap.md`](../roadmap.md).

## Built

| Milestone | What | Code |
| --- | --- | --- |
| M20 | The rules: movement checks, rates from two amounts, reversals, live movements, balances, a location's composition, bucket plans and weekly amounts, planned movements with exceptions, loans | `packages/core-v2` |
| M22a | Routes under `#/v2/`, the version switch, Midnight and Sage themes, and the screens Setup, Home, Add movement, Locations, New location, Buckets, New bucket and Settings | `apps/web/src/routes/v2`, `apps/web/src/lib/app-version.ts`, `apps/web/src/lib/v2-queries.ts`, `index.css` |
| M21 | Its own database (separate worker, pool and file), the v2 schema and first migration, append-only triggers, and repositories for setup, locations, buckets, movements, balances, plans, planned movements, loans, counts and groups | `apps/web/src/db-v2`, `apps/web/drizzle-v2` |

## Not built yet

- **Only the first screens.** No location or bucket detail, no bucket plans in the UI, no history, undo or edit, no Coming up, loans, Count or groups on screen (M22b–M24). v2's worker starts only when a v2 screen opens, so v1 users are unaffected.
- **No backup, restore or sync** for the v2 file (M25). The v2 worker refuses `replace`.
- **Planning rates** aren't used yet: a bucket's weekly amount counts only money in the plan's currency.
- **No v1 import.**

## Screens

| Route | Screen | Notes |
| --- | --- | --- |
| `/v2/setup` | Setup | Currency, first account, weekly spending, first day of the week; creates Weekly spending and Spent |
| `/v2` | Home | Weekly spending card (left, spent this week, days left), Add movement, latest five movements |
| `/v2/move` | Add movement | Amount, from and to (location and bucket), swap, amount arriving between currencies, date, note |
| `/v2/locations`, `/v2/locations/new` | Locations, New location | Yours with balances, then outside ones (Spent is built in); new: name, mine or outside, type, currency |
| `/v2/buckets`, `/v2/buckets/new` | Buckets, New bucket | Unassigned first, then bills, goals and others with balances per currency; new: name and kind |
| `/v2/settings` | Settings | Theme, weekly spending bucket, week start, weeks per month, help, back to v1 |

From v1: Settings → New version → Try the new version.

## Tests

- `packages/core-v2/src/*.test.ts`: the spec's examples to the cent.
- `apps/web/src/db-v2/repo/repo.test.ts`: the same examples against an in-memory v2 database, plus append-only triggers, archiving, plan exceptions, a loan repaid weekly with an undo, counting and groups.
- `apps/web/src/db-v2/repo/home.test.ts`: setup and the weekly spending card.
- `apps/web/e2e/v2.spec.ts`: switching to v2, setup, movements and the card, a movement between currencies, the theme and going back to v1.
