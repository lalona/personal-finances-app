# v2 data model

Dec 15, 2026 · @lalona

Every v2 table and column, the rules the database and the repositories enforce, and how values are computed. The domain rules are in [`spec.md`](./spec.md); the code is `apps/web/src/db-v2/schema.ts` (tables), `apps/web/drizzle-v2/` (migrations), `apps/web/src/db-v2/repo/` (reads and writes) and `packages/core-v2` (rules).

## Its own database

v2 never shares a file, a worker or a migration list with v1.

| | v1 | v2 |
| --- | --- | --- |
| Worker | `src/db/worker.ts`, started when the app loads | `src/db-v2/worker.ts`, started on the first v2 query |
| OPFS pool and file | `sfa-pool`, `/simple-financial-app.sqlite3` | `sfa2-pool`, `/sfa-v2.sqlite3` |
| Schema and migrations | `src/db/schema.ts`, `drizzle/` | `src/db-v2/schema.ts`, `drizzle-v2/` |
| Generate a migration | `npm run db:generate` | `npm run db:generate:v2` |
| Version | `PRAGMA user_version` of the v1 file | `PRAGMA user_version` of the v2 file |
| Client for repositories | `@/db/client` | `@/db-v2/client` |
| Tests | `src/db/test-db.ts` | `src/db-v2/test-db.ts` |

- Both workers reuse the same migration runner (`src/db/migrate.ts`) and query runner (`src/db/sqlite-exec.ts`).
- A separate pool means each worker holds only its own OPFS handles, so neither can lock or touch the other's file.
- Every v2 file holds `app_meta` `schema = v2`, written when it opens. Restore (`inspectBackup(…, 'v2')`) uses it, with the `movement` table, to refuse a v1 file as v2; v1's restore refuses a v2 file the same way. Sync (M30) downloads through the same check. v2's sync state lives in its own `app_meta` under v1's keys (`sync_account`, `drive_file_id`, `drive_synced_version`, `last_sync_at`, `local_changes`, `synced_changes`).
- Restoring replaces the v2 file through the v2 worker's `replace`: the file is checked first, this device's `app_meta` is kept, and pending v2 migrations run on it.

## Conventions

As in v1: TEXT UUIDv7 ids (`newId()`), integer minor units with their currency, `YYYY-MM-DD` business dates, ISO 8601 UTC timestamps, enums as TEXT with a CHECK, `household_id` on every table except `app_meta`, configuration archived (`archived_at`) and never deleted. `movement` is append-only.

## Tables

### `app_meta`

Device-local keys, never synced. `key` (primary key), `value`. Holds `schema = v2`.

### `household`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | text | UUIDv7 |
| `name` | text | |
| `weeks_per_month_tenths` | integer | 40 (4) or 43 (4.3), default 43 |
| `week_starts_on` | integer | 0 = Sunday … 6 = Saturday, default 5 (Friday) |
| `theme` | text | `dark` (default, Midnight), `light` (Sage) or `system` |
| `home_currency` | text | Home's currency; new locations default to it (migration `0001`) |
| `spending_bucket_id` | text | The bucket Home's weekly spending card shows; NULL for none (migration `0001`) |
| `created_at`, `updated_at` | text | |

Created once per device by `setUp` (or `createHousehold` in tests), together with the built-in Unassigned bucket. `setUp` also creates a Weekly spending bucket (with a weekly plan when an amount is given) and makes it the spending bucket, and creates the Spent location and the first location.

### `location`

| Column | Type | Notes |
| --- | --- | --- |
| `id`, `household_id` | text | |
| `name` | text | |
| `kind` | text | `checking`, `savings`, `cash`, `credit_card`, `someone_else`, `other`, `outside` |
| `owner` | text | `mine` or `outside`; set from the kind (`outside` ⇔ owner `outside`, a CHECK) |
| `currency` | text | ISO 4217, 3 letters, upper case |
| `system_role` | text | `spent` for the built-in Spent location (outside only); NULL otherwise. One per household and currency (migration `0002`) |
| `sort_order` | integer | |
| `created_at`, `updated_at`, `archived_at` | text | |

- Kind and currency lock once a movement uses the location (`updateLocation`).
- **Spent** is created by `setUp` in the home currency, and by `spentLocationId` for another currency the first time it's needed. It is never archived and its kind and currency never change. Everything you spend goes there.
- Your own location is archived only when every bucket in it is at zero; an outside one can always be archived.

### `bucket`

| Column | Type | Notes |
| --- | --- | --- |
| `id`, `household_id` | text | |
| `name` | text | |
| `kind` | text | `bill`, `goal` or `none` |
| `system_role` | text | `unassigned` or `correction`; NULL for your own buckets. One of each per household |
| `target_type` | text | `none`, `by_date`, `repeats` or `items` |
| `target_currency` | text | Required unless the target is `none` |
| `target_amount` | integer | `by_date` and `repeats` |
| `target_date` | text | `by_date` |
| `repeat_every`, `repeat_interval`, `next_due` | text, integer, text | `repeats`: every N weeks, months or years |
| `sort_order` | integer | |
| `created_at`, `updated_at`, `archived_at` | text | |

- A CHECK requires the fields each target type needs, and built-in buckets have no plan.
- Unassigned is created with the household; Corrections the first time it's needed (`systemBucketId`).
- A bucket is archived only when it holds nothing in any of your own locations. Built-in buckets are never archived.

### `bucket_plan_item`

The repeating items of a bucket whose target is `items`: `id`, `household_id`, `bucket_id`, `name`, `amount` (in the bucket's target currency, > 0), `every` (`week`, `month`, `year`), `interval` (> 0), `next_due`, `sort_order`, timestamps, `archived_at`. Editing a bucket archives its old items and inserts the new list.

### `bucket_group` and `bucket_group_member`

A named set of buckets inside one location, only for display.

- `bucket_group`: `id`, `household_id`, `location_id`, `name`, `sort_order`, timestamps, `archived_at`.
- `bucket_group_member`: `household_id`, `group_id`, `location_id` (the group's, repeated), `bucket_id`, `sort_order`. Primary key `(location_id, bucket_id)`, so a bucket is in at most one group per location; putting it in another group takes it out of the first. These link rows are replaced, not archived.
- Archiving a group removes its members; the buckets and their money are untouched.

### `loan`

`id`, `household_id`, `name`, `note`, timestamps, `archived_at`. Ties a loan's movements together; what's owed is computed.

### `planned_movement`

A reminder, not part of the ledger: plans can be edited and archived.

| Column | Type | Notes |
| --- | --- | --- |
| `id`, `household_id` | text | |
| `from_location_id`, `from_bucket_id`, `to_location_id`, `to_bucket_id` | text | Checked like a movement's sides when saved |
| `expected_amount` | integer | In `expected_currency`, > 0. For a one-off cover: what was to cover when it was made; for a repeating cover (M32): 1, unused (each period's amount is computed) |
| `expected_currency` | text | The from or to location's currency for a plan (M29; the from one's by default), the covered place's for a cover. Recording fills in the side in this currency. Migration 0003 filled it for older plans |
| `kind` | text | `plan` (default) or `cover` (M27b): a cover puts money back into its `to` side, the place it left, from its `from` side |
| `cover_amount` | integer | A cover made without a movement: the amount typed; NULL otherwise |
| `first_on` | text | The first occurrence |
| `repeat` | text | `once`, `week`, `month` or `year` |
| `interval` | integer | > 0 |
| `count_limit` | integer | Stop after this many occurrences; NULL = no limit |
| `loan_id` | text | Set for a loan's repayments |
| `note` | text | |
| `created_at`, `updated_at`, `archived_at` | text | |

### `location_bucket`

Which buckets are kept in which of your locations (M28). Primary key (`location_id`, `bucket_id`). The trigger `movement_keeps_buckets` adds a row (or clears `archived_at`) for each side of a new movement that's on one of your locations; migration 0004 filled it from every movement so far. Unassigned needs no row.

| Column | Type | Notes |
| --- | --- | --- |
| `household_id` | text | |
| `location_id` | text | One of your locations |
| `bucket_id` | text | |
| `sort_order` | integer | Default 0 |
| `created_at`, `archived_at` | text | Stopping keeping archives the row |

### `planned_cover`

The movements a cover puts back (M27b). Each must have left the cover's place (its `to` side); undoing one takes it off what's to cover.

| Column | Type | Notes |
| --- | --- | --- |
| `household_id` | text | |
| `planned_id` | text | The cover; primary key with `movement_id` |
| `movement_id` | text | A covered movement |
| `created_at` | text | |

### `planned_exception`

One occurrence skipped or moved: `household_id`, `planned_id`, `due_on` (the date the rule gives; primary key with `planned_id`), `action` (`skip` or `change`), `new_on`, `new_amount`, timestamps. Saving one again overwrites it; `clearException` deletes it.

### `location_count`

A count: `id`, `household_id`, `location_id`, `counted_on`, `expected_amount` (before the balancing movements), `actual_amount`, `created_at`. The movements saved with it carry its id.

### `saved_movement`

A shortcut (M33): a movement without a date. Not part of the ledger; edited freely and archived, never deleted.

| Column | Type | Notes |
| --- | --- | --- |
| `id`, `household_id`, `name` | text | |
| `from_location_id`, `from_bucket_id`, `to_location_id`, `to_bucket_id` | text | Not the same pair on both sides |
| `amount`, `currency` | integer, text | Both or neither; NULL = typed each time. `currency` is the from location's |
| `note` | text | |
| `in_add_movement` | integer | Boolean, default true: its chip is in Add movement (M33a) |
| `show_on` | text | Home: `add` (not on Home; the name is from M33), `home` (always) or `schedule`. With `add`, `in_add_movement` must be true (the repository checks) |
| `first_on`, `repeat` | text | Set exactly when `show_on` is `schedule`; `repeat` is `day`, `week`, `month` or `year` |
| `interval`, `show_days` | integer | Every how many, and how many days it stays on Home (both > 0, default 1) |
| `sort_order` | integer | The order of the chips |
| `created_at`, `updated_at`, `archived_at` | text | |

"Not now" is kept on the device (`localStorage` `sfa2:shortcut-not-now`), not here.

### `movement` (the ledger)

| Column | Type | Notes |
| --- | --- | --- |
| `id` | text | UUIDv7: ledger order |
| `household_id` | text | |
| `occurred_on` | text | |
| `from_location_id`, `from_bucket_id` | text | Where the money leaves |
| `to_location_id`, `to_bucket_id` | text | Where it arrives |
| `amount_out` | integer | In the from location's currency, > 0 |
| `amount_in` | integer | In the to location's currency, > 0; equal to `amount_out` in one currency |
| `note` | text | |
| `reverses_id` | text | Set on a reversal; unique, so a movement is undone at most once |
| `planned_id`, `planned_on` | text | The plan and occurrence this records; both or neither |
| `loan_id`, `loan_role` | text | `taken` or `repayment`; both or neither |
| `count_id` | text | The count this movement balanced |
| `saved_movement_id` | text | The shortcut it was filled in from (M33): a scheduled shortcut leaves Home once used |
| `created_at` | text | |

- Triggers refuse `UPDATE` and `DELETE`. CHECKs: positive amounts, not the same pair on both sides, the plan and loan pairs.
- Indexes on `(from_location_id, from_bucket_id)` and `(to_location_id, to_bucket_id)` serve the balance query; others on the plan, the loan and the date.
- A reversal keeps the original's loan link (so it counts against the loan) but not its plan link (it's found through `reverses_id`).

## Rules the repositories add

`packages/core-v2` checks every movement (`validateMovement`); the repositories add the checks that need the database. Each write is one transaction (`db.batch`).

- Both buckets exist; neither the locations nor the buckets are archived, except in a reversal.
- A movement is undone at most once, and a reversal is never undone; an edit is a reversal plus a new movement that keeps the old one's plan, loan and count links (`replaceMovement`).
- An occurrence is recorded at most once while its movement is live (`recordOccurrence`); a plan tied to a loan writes a `repayment`.
- `createLoan` writes the loan, the `taken` movement and the repayment plan together.
- `saveCount` refuses unless its movements bring the location exactly to the counted amount, and only your own locations are counted.

## Computed, never stored

| Value | Where |
| --- | --- |
| Balance of each location/bucket pair | `getPairBalances`: one grouped query over `movement` (in minus out), joined to the location's currency |
| Location balances | `getLocationBalances` (`locationBalances` in core) |
| Bucket balances per currency, your own locations only | `getBucketBalances` (`bucketBalances`) |
| A location's composition, with shares in basis points | `getLocationComposition`, `getCountView` (`locationComposition`) |
| A bucket's weekly amount, ahead or behind | `getBucketProgress` (`bucketWeekChanges`, `weekProgress`, `currentDue`): this week's amount from the balance at the week's start, what was put in since (paying out to an outside location doesn't count), and the status; for now only money in the plan's currency counts |
| Home's weekly spending card | `getSpendingCard`: the spending bucket's balance in the home currency; spent this week = movements from it to the Spent location, less their reversals; days left (`weekContaining`, `daysLeftInWeek`) |
| The location screen | `getLocationDetail`: total, groups (in order, each with its buckets and total), buckets in no group, shares in basis points; buckets at zero left out |
| The bucket screen | `getBucketDetail`: plan items, where its money is (your own locations), totals per currency, this week's amount and status |
| A movement's screen | `getMovementDetail`: the movement, the one that undid it, the one it undoes, and whether it can still change |
| Occurrences of plans and Coming up | `getOccurrences`, `getComingUp` (`occurrences`): Home asks for the next two weeks, overdue included; `getOccurrence` for one |
| The Count screen | `getCountScreen`: the location's detail (by group and bucket), the Spent location in its currency and the Corrections, Unassigned and other buckets; `saveCount` writes the count and its movements together, and only if they balance. `getLocationDetail` gives the last count's date |
| Buckets offered in a location | `getKeptBuckets`: per location of yours, the kept buckets + Unassigned + any bucket with money there; `getLocationBucketIds`, `getBucketLocationIds`, `setLocationBuckets`, `setBucketLocations` (refuse to stop where there's money) |
| A repeating cover's periods | `repeatingCoverOccurrences` (M32): per due date, what left the place since the previous one minus what came back in (not its own recoveries or movements a one-off cover covers), minus what its recoveries brought back; `getRepeatingCover(place)` |
| Whether a scheduled shortcut is on Home | `shortcutOnHome` (core-v2 `shortcut.ts`): the latest time on or before today, for `show_days` days and before the next time, with no live movement from it dated in that time and not put off; `homeShortcuts` in the repository |
| A cover's progress | `getOccurrences` gives a cover one occurrence (`coverProgress`, `coverOccurrence`): to cover = what the covered live movements took out + `cover_amount`; put back = what arrived through live movements recording it; due while anything is left, with what's left as its amount. `getOpenCovers(place)` lists the ones a new movement can join |
| Loans and what's owed | `getLoans` (open ones: what's left, the taken movement, the next repayment due), `getLoanDetail` (plus repayments made and planned), `getLoanRemaining` (`loanRemaining`, live movements only) |

Raw SQL through the proxy driver returns rows as arrays in `SELECT` order, not objects; `getPairBalances` reads them that way.
