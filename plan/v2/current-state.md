# v2: current state

Dec 15, 2026 · @lalona

What exists of v2 today, and what doesn't yet. Update it in every v2 pull request. The plan is [`spec.md`](./spec.md), the tables are in [`data-model.md`](./data-model.md), and the milestones are M20 onwards in [`../roadmap.md`](../roadmap.md).

## Built

| Milestone | What | Code |
| --- | --- | --- |
| M20 | The rules: movement checks, rates from two amounts, reversals, live movements, balances, a location's composition, bucket plans and weekly amounts, planned movements with exceptions, loans | `packages/core-v2` |
| M21 | Its own database (separate worker, pool and file), the v2 schema and first migration, append-only triggers, and repositories for setup, locations, buckets, movements, balances, plans, planned movements, loans, counts and groups | `apps/web/src/db-v2`, `apps/web/drizzle-v2` |

## Not built yet

- **No screens and no routes.** Nothing in the app imports `@/db-v2/client` yet, so v2's worker never starts and v1 users are unaffected. Screens start in M22.
- **No backup, restore or sync** for the v2 file (M25). The v2 worker refuses `replace`.
- **Planning rates** aren't used yet: a bucket's weekly amount counts only money in the plan's currency.
- **No v1 import.**

## Tests

- `packages/core-v2/src/*.test.ts`: the spec's examples to the cent.
- `apps/web/src/db-v2/repo/repo.test.ts`: the same examples against an in-memory v2 database, plus append-only triggers, archiving, plan exceptions, a loan repaid weekly with an undo, counting and groups.
