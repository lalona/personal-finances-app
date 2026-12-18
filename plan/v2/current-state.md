# v2: current state

Dec 15, 2026 · @lalona

What exists of v2 today, and what doesn't yet. Update it in every v2 pull request. The plan is [`spec.md`](./spec.md), the tables are in [`data-model.md`](./data-model.md), and the milestones are M20 onwards in [`../roadmap.md`](../roadmap.md).

## Built

| Milestone | What | Code |
| --- | --- | --- |
| M20 | The rules: movement checks, rates from two amounts, reversals, live movements, balances, a location's composition, bucket plans and weekly amounts, planned movements with exceptions, loans | `packages/core-v2` |
| Fix | The app open in two tabs: the second shows "The app is open somewhere else" with Try again, and doesn't sync (see the root `plan/current-state.md`) | `apps/web/src/db/opfs.ts`, `apps/web/src/components/open-elsewhere.tsx`, `e2e/v2-open-elsewhere.spec.ts` |
| M33a | Shortcuts: Show in Add movement can be turned off, for shortcuts only on Home | `apps/web/src/routes/v2/shortcuts.tsx`, `apps/web/src/db-v2/repo/shortcuts.ts`, migration 0006 |
| M33 | Shortcuts: save a movement to fill Add movement in one tap; chips in Add movement and on Home (always or on a schedule, with Not now); Settings → Shortcuts | `packages/core-v2/src/shortcut.ts`, `apps/web/src/db-v2/repo/shortcuts.ts`, `apps/web/src/routes/v2/shortcuts.tsx`, `apps/web/src/lib/shortcut-not-now.ts` |
| M32 | Repeating covers: Plan a movement's Cover later repeats; each period covers what left the place; Add movement and the pop-up say it's covered by itself | `packages/core-v2/src/planned.ts` (`repeatingCoverOccurrences`), `apps/web/src/db-v2/repo/planned.ts`, `apps/web/src/routes/v2/cover.tsx` |
| M31 | v2 opens by default; the previous version stays a tap away in Settings, and a device that chose it keeps opening it | `apps/web/src/lib/app-version.ts`, `apps/web/src/routes/app-layout.tsx`, `apps/web/playwright.config.ts` |
| M30 | Google Drive sync for v2: its own file (finances-v2.sqlite) in the shared folder; Settings' Sync section, the conflict dialog, Setup's Get my data from Google Drive | `apps/web/src/sync/create-controller.ts`, `sync/v2.ts`, `sync/google-drive.ts`, `apps/web/src/routes/v2/sync.tsx` |
| M29 | Plans and loan repayments in either currency of the way (Amount in), recorded by typing the other side | `apps/web/src/routes/v2/pickers.tsx` (`PlanCurrency`), `apps/web/src/db-v2/repo/planned.ts`, `apps/web/src/routes/v2/loan.tsx` |
| M28 | Buckets kept in each location: forms offer only those (plus Unassigned and buckets with money) with Another bucket…; set on the location screen, New location and the bucket form; using a bucket keeps it | `apps/web/src/db-v2/repo/kept.ts`, `apps/web/src/routes/v2/kept.tsx`, `pickers.tsx`, migration `0004_location_buckets` |
| M27b | Cover it later: a switch on Add movement, a button in the pop-up and Plan a movement's Cover later; covers in Coming up with what's left, recovered in parts and in another currency | `packages/core-v2/src/planned.ts` (`coverProgress`), `apps/web/src/db-v2/repo/planned.ts`, `apps/web/src/routes/v2/cover.tsx` |
| M27a | Add movement's Now / Later switch (Later saves a plan) and the pop-up after saving that offers Plan one for later | `apps/web/src/routes/v2/add-movement.tsx`, `saved-popup.tsx`, `repeat-fields.tsx` |
| M26 | v1 → v2 converter: a v1 backup becomes a v2 backup with the same balances, plans, groups and open loans | `apps/web/src/db-v2/import-v1.ts`, `apps/web/scripts/v1-to-v2.ts` |
| M25a | Backup and restore for v2, kept apart from v1's: save, download, restore (Settings and Setup); each version refuses the other's file | `apps/web/src/lib/v2-backup.ts`, `apps/web/src/routes/v2/backup.tsx`, `apps/web/src/db-v2/worker.ts` (`replace`), `apps/web/src/db/replace.ts` |
| M24 | Count: what the app expects by group and bucket, what's really there, balancing movements until nothing is left; last counted on the location screen | `apps/web/src/routes/v2/count.tsx`, `getCountScreen`, `saveCount` |
| M23c | Loans: the Loan mode of Plan a movement, the loan screen with Record a payment, loans on Buckets and on the lending and borrowing buckets, Loan rows in Coming up | `apps/web/src/routes/v2/loan.tsx`, `getLoans`, `getLoanDetail` |
| M23b | Plan a movement, Coming up on Home, an occurrence with record, move and skip, edit and stop a plan | `apps/web/src/routes/v2/plan.tsx`, `getOccurrence`, `getPlanned` |
| M23a | Each bucket's weekly amount and whether it is ahead or behind this week, on Buckets and the bucket screen; repeating dates that have passed move forward | `packages/core-v2/src/progress.ts`, `apps/web/src/db-v2/repo/plans.ts`, `apps/web/src/routes/v2/progress.tsx` |
| M22c | History (all, or one location's or bucket's), the movement screen, Undo and Edit | `apps/web/src/routes/v2/history.tsx`, `getMovementDetail` |
| M22b | Location and bucket screens: composition by group and bucket, groups, edit and archive; bucket plans (by date, repeats, items) with the weekly amount | `apps/web/src/routes/v2/location.tsx`, `bucket.tsx`, `apps/web/src/db-v2/repo/details.ts` |
| M22a | Routes under `#/v2/`, the version switch, Midnight and Sage themes, and the screens Setup, Home, Add movement, Locations, New location, Buckets, New bucket and Settings | `apps/web/src/routes/v2`, `apps/web/src/lib/app-version.ts`, `apps/web/src/lib/v2-queries.ts`, `index.css` |
| M21 | Its own database (separate worker, pool and file), the v2 schema and first migration, append-only triggers, and repositories for setup, locations, buckets, movements, balances, plans, planned movements, loans, counts and groups | `apps/web/src/db-v2`, `apps/web/drizzle-v2` |

## Not built yet

- **v2 opens only when chosen.** Its worker starts only when a v2 screen opens, so v1 users are unaffected.
- v1's data comes over with the converter (M26), run outside the app.
- **Planning rates** aren't used yet: a bucket's weekly amount counts only money in the plan's currency.

## Screens

| Route | Screen | Notes |
| --- | --- | --- |
| `/v2/setup` | Setup | Currency, first account, weekly spending, first day of the week; creates Weekly spending and Spent; or get the data from Google Drive, or restore a v2 backup |
| `/v2` | Home | Weekly spending card (left, spent this week, days left), Add movement, Count, Coming up (next two weeks and overdue, with Plan), latest five movements |
| `/v2/history` | History | Every movement, newest first, 50 at a time; `?location=` or `?bucket=` for one |
| `/v2/movements/:id`, `/v2/movements/:id/edit` | Movement, Edit movement | Amounts, sides, date, note, tags, undone or undo; Undo and Edit (the Add movement form) |
| `/v2/plan`, `/v2/plans/:id/edit` | Plan a movement, Edit plan | Bill or transfer: name, about how much, from, to, first date, repeat, ends; edit adds Stop this plan. Loan (`?kind=loan`): name, taken (amount, from, to, date), paid back (from, to, all at once or in payments). Cover later (`?kind=cover`): goes back to (or the movement from the pop-up), how much, will come from, by, or add to an open cover |
| `/v2/loans/:id`, `/v2/loans/:id/pay` | Loan, Record a payment | Still owed, what was taken, planned and made repayments; a payment outside the plan |
| `/v2/coming/:id/:dueOn`, `.../record` | Occurrence, Record | Amount, date (moved, overdue), from, to; Record it (the movement form, filled in), Move to, Skip this time, Edit plan |
| `/v2/count` (`?location=`) | Count | Location, what the app expects by group and bucket, what's really there and the date, Balance it (movements and what's left), Save count |
| `/v2/move` (`?shortcut=`) | Add movement (Now / Later) | Shortcut chips (one fills the form, cursor in the amount), Save as shortcut; amount, from and to (location and bucket), swap, amount arriving between currencies, date, note; Later: about how much, first date, name, repeats, ends, Save plan. Now, from one of your locations: Cover it later (add to an open cover, or will come from and by). After saving, Home shows "Saved." with Plan one for later (Plan a movement filled in), Save as shortcut and ×, closing by itself after 6 s |
| `/v2/locations`, `/v2/locations/new` | Locations, New location | Yours with balances, then outside ones (Spent is built in); new: name, mine or outside, type, currency |
| `/v2/locations/:id`, `/v2/locations/:id/edit` | Location, Edit location | Balance; what's in it by group, then bucket, with shares; New group and Edit group sheets; edit name (kind and currency while unused) and archive |
| `/v2/buckets/:id`, `/v2/buckets/:id/edit` | Bucket, Edit bucket | Balance per currency, plan summary, Save each week and Status (ahead or behind), items, where it is; the form below, plus archive |
| `/v2/buckets`, `/v2/buckets/new` | Buckets, New bucket | Unassigned first, then bills, goals and others with balances per currency, "Save $X a week" and ahead or behind, then open loans (with New loan); new: name, kind, and target (by date, repeats, items or none) with its currency |
| `/v2/settings` | Settings | Theme, weekly spending bucket, week start, weeks per month, Shortcuts, Sync (Google Drive, finances-v2.sqlite), Your data (save, download, restore a v2 backup), help, back to v1 |
| `/v2/shortcuts` | Shortcuts | Your shortcuts in chip order, with where each shows; move up or down; New shortcut |
| `/v2/shortcuts/new`, `/v2/shortcuts/:id` | New / Edit shortcut | Name, from, to, Keep this amount, note, Show in Add movement, On Home (No, Always, On a schedule: first day, repeats, every how many, days on Home); Archive shortcut |

v2 opens by default (M31). From v1: Settings → New version → Use the new version; from v2: Settings → Version → Use the previous version.

## Tests

- `packages/core-v2/src/*.test.ts`: the spec's examples to the cent.
- `apps/web/src/db-v2/repo/repo.test.ts`: the same examples against an in-memory v2 database, plus append-only triggers, archiving, plan exceptions, a loan repaid weekly with an undo, counting and groups.
- `apps/web/src/db-v2/repo/home.test.ts`: setup and the weekly spending card.
- `apps/web/src/db-v2/repo/details.test.ts`: a location's breakdown by group and a bucket's places and weekly amount.
- `packages/core-v2/src/progress.test.ts`, `apps/web/e2e/v2-plans.spec.ts`: rolling due dates forward, what counts as put in, ahead and behind, and the Buckets list and bucket screen.
- `apps/web/src/db-v2/repo/coming.test.ts`, `apps/web/e2e/v2-coming-up.spec.ts`: Coming up, moving, skipping, recording with another amount, and an undo making it due again.
- `apps/web/e2e/v2-loans.spec.ts` and the loan example in `repo.test.ts`: a loan paid back weekly, an extra payment, what's owed, the reminders left, and the notes on Buckets and Home.
- `apps/web/src/db-v2/repo/count.test.ts`, `apps/web/e2e/v2-count.spec.ts`: the Count screen's data, a count that must balance, and a difference split into untracked spending and a correction.
- `apps/web/src/db/replace.test.ts`, `apps/web/e2e/v2-backup.spec.ts`: v1 and v2 backups kept apart, and a v2 backup saved, restored and a v1 one refused.
- `apps/web/src/db-v2/import-v1.test.ts`: a made-up v1 household converted and read back through v2's repositories.
- `apps/web/e2e/v2-plan-from-add.spec.ts`: Later saving a plan, the pop-up's Plan filling in Plan a movement, and the pop-up closing with × and by itself.
- `apps/web/src/db-v2/repo/cover.test.ts`, `apps/web/e2e/v2-cover.spec.ts`: card spends in MXN joining one cover and recovered from USD, a cover from the pop-up recovered in parts, undo, and covers that are refused.
- `apps/web/src/db-v2/repo/kept.test.ts`, `apps/web/src/db-v2/migrations.test.ts`, `apps/web/e2e/v2-kept.spec.ts`: kept buckets from history, use and choice; the filtered lists, Another bucket…, and refusing to stop where there's money. Other v2 e2e tests pick buckets through `e2e/v2-helpers.ts` (`pickBucket`).
- `apps/web/src/db-v2/repo/any-currency.test.ts`, `apps/web/e2e/v2-any-currency.spec.ts`: a plan in the arriving currency, a third currency refused, and a USD loan repaid from MXN (reminders keep their amount and stop once repaid; recording types the MXN).
- `apps/web/src/sync/google-drive.test.ts`, `apps/web/src/sync/v2.test.ts`, `apps/web/e2e/v2-sync.spec.ts`: each version's own Drive file and tag, v2's sync state, and the Sync section and Setup option.
- `apps/web/e2e/v2-default.spec.ts`: a fresh device opens v2; choosing the previous version sticks, and back. Other tests start on the previous version (`e2e/state/v1.json`).
- `apps/web/e2e/v2-shortcuts.spec.ts`, `shortcuts.test.ts` and core's `shortcut.test.ts`: saving from the pop-up and from Add movement, using one, ordering, scheduled chips on Home with Not now and use.
- `apps/web/e2e/v2-repeating-cover.spec.ts` and the repeating cases in `cover.test.ts` and core's `planned.test.ts`: periods, refunds, recoveries, one-off overlap, and a weekly cover recorded from Coming up.
- `apps/web/e2e/v2-details.spec.ts`: a bucket with items and its weekly amount, a location with a group, editing and archiving a location.
- `apps/web/src/db-v2/repo/history.test.ts` and `apps/web/e2e/v2-history.spec.ts`: undo and edit state, paging, and the flow on screen.
- `apps/web/e2e/v2.spec.ts`: switching to v2, setup, movements and the card, a movement between currencies, the theme and going back to v1.
