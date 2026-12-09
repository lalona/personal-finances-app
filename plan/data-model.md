# Personal Finance App — Data Model v1

Nov 30, 2026 · @lalona

The model has 14 tables in SQLite: planning structure that you configure, and an append-only ledger of entries that records every money movement. Balances are never stored; they are always computed from the ledger.

## Conventions

These rules apply to every table. They go into `CLAUDE.md` so Claude Code follows them.

| Topic | Rule | Why |
| --- | --- | --- |
| IDs | `TEXT` UUIDv7 on every table | Time-ordered and unique across devices, so entry-level sync can merge later without clashes |
| Money | `INTEGER` minor units (cents), always with its currency next to it | No floating-point rounding |
| Exchange rates | `INTEGER` scaled by 10⁸, named `rate_e8`, meaning units of the *to* currency per 1 unit of the *from* currency | Exact, same idea as cents |
| Business dates | `TEXT` `YYYY-MM-DD` (received date, planning date, due date) | No time zone shifts on a date |
| Timestamps | `TEXT` ISO 8601 in UTC (`created_at`, `updated_at`, `archived_at`) | Ordering and audit |
| Ownership | `household_id` on every table | The spec says a household owns the data from day one |
| Enums | `TEXT` with a `CHECK` constraint | Readable in the database file, enforced by SQLite |
| Ledger | `entry` and `entry_line` rows are never updated or deleted | The permanent history the spec asks for |
| Configuration | Income sources, subsections, locations, line items etc. can be edited, but are archived (`archived_at`), never deleted | Old entries keep pointing at them |

**Editing a logged entry.** The spec says income amounts and dates are editable. In the app it looks like an edit; underneath, the app writes a reversal of the old entry plus a new entry. History keeps both, and normal screens hide reversed pairs.

## Overview

```mermaid
erDiagram
    household ||--o{ member : has
    income_source ||--o{ subsection : "funds (one source per subsection)"
    income_source }o--o| location : "default location"
    subsection ||--o{ line_item : "estimated bills"
    exchange_rate }o..o{ line_item : "converts estimates"
    entry ||--|{ entry_line : "two or more"
    entry_line }o--o| subsection : "planned side"
    entry_line }o--o| location : "physical side"
    entry_line }o--o| location : "held in (subsection lines)"
    subsection ||--o{ subsection_location : "kept in"
    subsection_location }o--|| location : account
    pending_move }o--|| entry : "suggested by"
    pending_move }o--|| subsection : "whose money"
    location ||--o{ location_group : "groups (M12)"
    location_group ||--o{ location_group_member : members
    location_group_member }o--|| subsection : subsection
    entry }o--o| loan : "draws, repayments"
    loan ||--|{ loan_lender : lenders
    loan }o--|| subsection : borrower
    loan_lender }o--|| subsection : lender
    reconciliation ||--|{ reconciliation_balance : "one per location"
    reconciliation_balance }o--|| location : counts
```

Subsections and locations meet in `entry_line`, which points at either a subsection or a location and carries its currency. Since M8 each subsection line also records the account its money is **held in**, so the app knows each subsection's money per account (its *shares*), and each subsection has a main account it is *kept in* (`subsection_location`). See "Where the money sits" below and [`money-locations.md`](./money-locations.md) for the feature. Every table also carries `household_id`.

## Ownership and settings

v1 creates one household with one owner member. The tables exist now so adding a partner as viewer later needs no migration of existing data.

**`household`**

| Column | Type | Notes |
| --- | --- | --- |
| `id` | TEXT | UUIDv7 |
| `name` | TEXT | e.g. "Home" |
| `home_currency` | TEXT | ISO 4217, e.g. `USD`. Used for totals across currencies |
| `weeks_per_month` | TEXT | `'4'` (default, builds a buffer) or `'4.3'`. Stored as text to keep it exact |
| `week_starts_on` | INTEGER | 1 = Monday … 7 = Sunday. Anchors the weeks of subsections funded by hand and the week shown on Home. Spending weeks follow the spending-period income source's own anchor and cadence |
| `placed_at` | TEXT | Nullable. When the household's money was first placed in accounts (M8). NULL = a household from before M8 that hasn't confirmed "Where is your money?" yet: its subsection lines stay unplaced and the app works as before. New households are placed when they are created |
| `created_at`, `updated_at` | TEXT | |

**`member`**

| Column | Type | Notes |
| --- | --- | --- |
| `id` | TEXT | UUIDv7 |
| `household_id` | TEXT | → `household` |
| `display_name` | TEXT | |
| `role` | TEXT | `owner` \| `viewer` |
| `sync_account_id` | TEXT | Nullable. The account the member signed in with for sync (the Google account's email in v1). M1 created it as `microsoft_account_id`; M6 renamed it (migration `0004_sync_account`) |

One extra table, **`app_meta`**, holds device-local values as key/value pairs. It is not part of the household's data: the whole file is synced, so a copy from Google Drive (or a restored backup) arrives with another device's rows, and the app swaps in this device's own `app_meta` before using it. The schema version itself uses SQLite's built-in `PRAGMA user_version`.

| Key | Value |
| --- | --- |
| `device_id` | This device's UUIDv7 |
| `sync_account`, `sync_account_name` | The Google account sync is signed in with (email, display name); absent when sync is off |
| `drive_file_id` | The Drive file this device syncs with |
| `drive_synced_version` | The Drive file's `version` when this device last downloaded or uploaded it |
| `last_sync_at` | ISO time of the last successful sync |
| `local_changes`, `synced_changes` | A count of writes to the household's data, and how many of them the last sync covered. More changes than synced means there is something to upload; a write during an upload stays unsynced |

## Planning structure

These are the tables you configure: where money comes from, where it physically sits, and what it is planned for. From here on, every table also has `id`, `household_id`, `created_at`, `updated_at` and `archived_at`; they are left out of the column lists.

**`income_source`**: a stream of money coming in.

| Column | Type | Notes |
| --- | --- | --- |
| `name` | TEXT | "Weekly paycheck", "Rental income" |
| `currency` | TEXT | ISO 4217. Income lands in this currency's remainder pool (spending money) |
| `is_spending_period_source` | INTEGER | 0/1, at most one per currency. Its planning periods define that currency's spending periods (see [weekly-spending.md](./weekly-spending.md)) |
| `default_location_id` | TEXT | → `location` of the same currency. Pre-selected when logging. Never a credit card. When NULL, the next non-card account added in the currency fills it |
| `cadence` | TEXT | `weekly` \| `biweekly` \| `monthly` \| `yearly` |
| `anchor_date` | TEXT | A date in the first planning period. Planning dates are computed from cadence + anchor |
| `arrival` | TEXT | `fixed` \| `irregular` |
| `min_expected_cents` | INTEGER | Allocation proposals are based on this |

**`income_skip`**: "No paycheck this period". A planning period with no income that should stop being due. It has no `updated_at`; undoing a skip archives the row.

| Column | Type | Notes |
| --- | --- | --- |
| `income_source_id` | TEXT | → `income_source` |
| `period_start` | TEXT | The first day of the skipped planning period. At most one live skip per source and period |

**`location`**: a physical place where money sits.

| Column | Type | Notes |
| --- | --- | --- |
| `name` | TEXT | "Checking", "Cash", "Visa", "Wise USD" |
| `currency` | TEXT | ISO 4217. A location holds one currency; a multi-currency account is one location per currency |
| `kind` | TEXT | `bank` \| `cash` \| `credit_card` \| `other` |
| `self_cap_cents` | INTEGER | Credit cards only: the self-imposed limit (e.g. 30000) |
| `payoff_weeks` | INTEGER | Credit cards only: 1–4, how fast the cap should be cleared |
| `prepay_cents` | INTEGER | Credit cards only, nullable: the amount of spending money prepaid onto the card each period (e.g. 10000). The app suggests it at week close |

**How money is grouped.** There are no buckets. Every subsection and every location has a currency, and the two meet only in the ledger. All subsections in a currency, including its spending and unassigned pools, always add up to all locations in that currency. Each income source funds its own set of subsections, so two incomes in the same currency never propose the same subsection.

A credit card is a location whose balance is negative when money is owed and positive when spending money has been prepaid onto it. Paying or prepaying it is a transfer from a bank location.

**Adding a location that already holds money.** Creating a location writes one `opening_balance` entry for whatever it holds (or owes) that day, so the ledger balances from day one (see the ledger).

**`subsection`**: money planned for one purpose, in one currency.

| Column | Type | Notes |
| --- | --- | --- |
| `name` | TEXT | |
| `currency` | TEXT | ISO 4217. Fixed after the first entry |
| `role` | TEXT | `obligatory` \| `goal` \| `remainder` \| `unassigned` \| `correction` (M14). The app keeps at most one of each system role per currency (`correction` is created with the first correction). `remainder` is **spending money** in the UI: what each allocation leaves for everyday costs. `unassigned` holds money waiting for the user to decide where it goes (unexpected inflows, opening balances). `correction` is **Corrections**: balance differences the user recorded as corrections and hasn't explained yet; it can be negative |
| `behavior` | TEXT | `accumulating` \| `pass_through` |
| `funded_by_income_source_id` | TEXT | → `income_source`. The one source whose allocation loop proposes this subsection. NULL = funded only by hand (e.g. a goal you top up from unexpected income) |
| `priority` | INTEGER | Order within its income source's loop; 1 = funded first. Obligatory ones default to the top |
| `plan_kind` | TEXT | `recurring` \| `dated` \| `line_items` \| `none` |
| `amount_cents` | INTEGER | `recurring`: amount per cadence |
| `cadence` | TEXT | `recurring`: weekly … yearly |
| `next_due_date` | TEXT | `recurring`: when the next payment is due. Required for `yearly`; optional otherwise, where it feeds the behind/ahead flags. Advances by cadence after each payment, like a line item's |
| `target_cents` | INTEGER | `dated`: the goal |
| `target_date` | TEXT | `dated`: when it's needed |
| `start_date` | TEXT | Optional. Contributions are planned from this date (the spec's "goal starts December 1") |
| `payment_currency` | TEXT | Defaults to the subsection's currency; can differ (a bill charged in another currency) |

With `plan_kind = line_items`, the subsection's plan is the sum of its line items.

**`line_item`**: an estimated cost inside a subsection.

| Column | Type | Notes |
| --- | --- | --- |
| `subsection_id` | TEXT | → `subsection` |
| `name` | TEXT | "Electricity", "Netflix" |
| `estimate_cents` | INTEGER | In `payment_currency` |
| `payment_currency` | TEXT | Defaults to the subsection's |
| `cadence` | TEXT | weekly … yearly |
| `next_due_date` | TEXT | Drives the "due now" reminders; advances by cadence after each payment |
| `share_bp` | INTEGER | Basis points of the bill this line item covers. 10000 = 100%. Split funding: a mortgage is two line items, 4000 in a subsection funded by rental income and 6000 in one funded by salary |

**`exchange_rate`**: manually entered rates.

| Column | Type | Notes |
| --- | --- | --- |
| `from_currency`, `to_currency` | TEXT | |
| `rate_e8` | INTEGER | Units of `to` per 1 unit of `from`, × 10⁸ |
| `kind` | TEXT | `planning` (the pessimistic rate used to convert estimates) \| `observed` (a rate seen on a real conversion) |
| `effective_date` | TEXT | The latest `planning` rate on or before a date is the one used |

Rates used on actual conversions and payments are also stored on the entry lines themselves, so history never depends on this table.

**`spending_category`**: labels for spends paid from spending money (Gas, Groceries, Other). Labels only: no limits or budgets.

| Column | Type | Notes |
| --- | --- | --- |
| `name` | TEXT | Starter rows: Gas, Groceries, Other |
| `sort_order` | INTEGER | Order of the chips when logging a spend |

## The ledger

Every movement of money is one `entry` with two or more `entry_line` rows. Each line moves an amount in or out of either a **subsection** (where money is planned) or a **location** (where money physically sits). Keeping both sides in one ledger is what makes reconciliation possible.

**The location rule:** within one entry, **for each location**, the subsection lines held in that location (`held_location_id`) add up to that location's own lines. Each account's balance therefore always equals the sum of the subsection shares in it, and any gap at reconciliation is something that happened outside the app. It implies the older **balancing rule**: for each currency, the subsection lines and the location lines change by the same total. Core `validateEntry` checks both before anything is written:

- If any subsection line in an entry is held, all of them must be.
- Only subsection lines are held; location lines leave `held_location_id` NULL.
- A `placement` has no location lines, and nets to zero per subsection and per account (the migration's placement is the exception, below).
- A `transfer` with subsection lines nets to zero per subsection: moving money between accounts never changes how much a subsection has.

Lines of a household from before M8 (`household.placed_at` NULL) are unplaced: `held_location_id` NULL, and only the balancing rule applies. Once a household is placed, the repositories refuse a new subsection line without a held account.

**The currency rule:** a line's amount is in the currency of its subsection or location. Money changes currency only through a `conversion` (or a cross-currency loan), which records the actual rate.

**`entry`**: the header, one per event.

| Column | Type | Notes |
| --- | --- | --- |
| `kind` | TEXT | See the table below |
| `occurred_on` | TEXT | When it happened. For income, the **received date** |
| `planning_date` | TEXT | Income and allocations only: the period the cadence assigns it to |
| `income_source_id` | TEXT | Income: → `income_source`. NULL = an **unexpected inflow** |
| `parent_entry_id` | TEXT | Ties an allocation to the income it splits up |
| `line_item_id` | TEXT | Expense: which bill was paid, for estimate vs. actual |
| `loan_id` | TEXT | Loan draws and repayments: → `loan` |
| `reconciliation_id` | TEXT | Adjustments: the reconciliation that found the gap |
| `reverses_entry_id` | TEXT | Reversals: the entry being cancelled |
| `replaces_entry_id` | TEXT | Edits: the entry this one replaced (that entry is reversed in the same transaction). Links the versions an entry's change history shows |
| `estimate_cents` | INTEGER | Bill payments: what the bill was expected to cost when it was paid, in the subsection's currency, so the monthly review compares against the estimate of the time even after it is raised |
| `previous_due_date` | TEXT | Bill payments: the line item's (or recurring subsection's) `next_due_date` before this payment moved it on. Undo puts it back |
| `previous_estimate_cents` | INTEGER | Bill payments that raised the estimate: the estimate before. Undo puts it back |
| `raised_estimate_cents` | INTEGER | Bill payments that raised the estimate: the estimate this payment set. Undo restores only while the estimate still has this value |
| `spending_category_id` | TEXT | Expense paid from spending money: → `spending_category`, nullable (unlabeled) |
| `note` | TEXT | |
| `created_by` | TEXT | → `member` |

**`entry_line`**: one movement inside an entry.

| Column | Type | Notes |
| --- | --- | --- |
| `entry_id` | TEXT | → `entry` |
| `subsection_id` | TEXT | Exactly one of `subsection_id` or `location_id` is set |
| `location_id` | TEXT | |
| `currency` | TEXT | The subsection's or location's currency, copied for the balancing check |
| `amount_cents` | INTEGER | Signed, in that currency. + money in, − money out |
| `orig_amount_cents` | INTEGER | Nullable. When paid or converted in another currency: the amount in that currency |
| `orig_currency` | TEXT | |
| `rate_e8` | INTEGER | The actual rate used, × 10⁸, as units of the line's `currency` per one `orig_currency` (*from* = `orig_currency`, *to* = the line's currency). The amounts are what count; the rate is worked out from them (`impliedRate`) and kept for history |
| `held_location_id` | TEXT | Subsection lines only: → `location`, same currency, the account this money is in. NULL on location lines and on lines written before the household was placed. Indexed with `subsection_id` |

**Entry kinds and the lines each one writes.** The last column says where the subsection lines are held once the household is placed.

| Kind | Subsection lines | Location lines | Held in |
| --- | --- | --- | --- |
| `income` | that currency's remainder + (no income source: that currency's **unassigned** +) | receiving location + | the receiving location |
| `allocation` | remainder (or unassigned) −, each destination subsection + (sums to zero). Also used to close a week: leftover remainder −, chosen subsection +. M15: also a move between any two subsections or pools inside one account, both lines held in that account | none | the source's share in the account the income landed in first, then its other shares, largest first; each destination line takes the same accounts. Can create suggested moves (`pending_move`) |
| `expense` | paying subsection(s) − | paying location(s) − (a card's balance goes more negative) | the paying location. A shortfall there can be covered by a `placement` swap written with it (see "Where the money sits") |
| `transfer` | whose money moves: each subsection − held in the from location, + held in the to location (nets to zero per subsection). None before the household is placed | from location −, to location + (same currency) | the from and to locations |
| `conversion` | source subsection − in currency A, destination subsection + in currency B | location − in A, location + in B; the B lines carry the actual rate | the location lines' accounts |
| `loan_draw` | lender subsection(s) −, borrower subsection + | only when currencies differ: same as a conversion | the location lines' accounts; with no location lines, the lender's shares (largest first) and the borrower in the same accounts |
| `loan_repayment` | payer subsection −, lender subsection(s) + | only when currencies differ | as `loan_draw` |
| `adjustment` | that currency's remainder − (M14: or its **Corrections** pool, for a correction) | the location with the gap − | the counted location |
| `opening_balance` | **Account:** that currency's unassigned + (− for a card that starts out owing). **Subsection:** unassigned −, subsection + (sums to zero) | **Account:** the new location + (− when owing). **Subsection:** none | **Account:** the new location. **Subsection:** the subsection's main account, taken from unassigned's share there first |
| `placement` | each subsection's shares, re-labelled: − in one account, + in another | none | any accounts in the currency; each subsection and each account nets to zero. Nothing moves physically |
| `reversal` | every line of the reversed entry, signs flipped (original amounts too) | same | the same accounts as the reversed lines |

A reversal keeps the reversed entry's `occurred_on`, so sums by date net to zero. An entry is reversed at most once, and a reversal is never reversed: to undo an undo, enter the entry again. `entry` and `entry_line` have `created_at` but no `updated_at` or `archived_at`, and database triggers refuse any `UPDATE` or `DELETE` on them.

**Edit and undo (History).** Undoing an entry also updates its suggested moves: pending moves it created become `skipped`, and a move whose Done transfer is undone becomes `pending` again. The one-time placement (below) can't be undone. Undo writes a reversal of the entry and of every entry that points to it, or to a version it replaced, through `parent_entry_id` and is not reversed yet (a paycheck and its allocation, a bill and its "cover from spending money" allocation), children first, in one transaction. Undoing a bill payment also puts back its side effects: `next_due_date` returns to `previous_due_date` while it still holds the date this payment set, and the estimate returns to `previous_estimate_cents` while it still equals `raised_estimate_cents`; anything changed since is left alone, and the undo says so. Undoing an adjustment reopens that account's gap in its count. Edit is offered for spends, bill payments, transfers and unexpected money: it writes the reversal plus a new entry with `replaces_entry_id` set, keeping the old `estimate_cents` and the side-effect columns (an edit doesn't change the due date, the estimate or the cover). Other kinds (paychecks and their allocations, conversions, loans, counts, starting balances) are undone and entered again.

**Ledger position.** Entries sort by ID (UUIDv7, so by when they were written), except corrections: an entry's *anchor* is itself, except a reversal (the anchor of the entry it reverses) and a replacement (the anchor of the entry it replaces). Where order decides which spending period an entry counts in, entries sort by `(anchor id, id)`, so a correction sits right after the entry it corrects.

An income's `planning_date` defaults to the start of the income source's planning period that the received date falls in; the user can pick another period (worked example 2).

An **opening balance** records money that existed before the app knew about it, in two forms:

- **Account opening balance:** what a location already held, or owed, when you added it. At most one per location, written when the location is created.
- **Subsection starting balance:** how much of that money was already set aside for a subsection. It moves money from unassigned into the subsection, like an allocation, but with no income behind it. Written by the first-time setup ("what have you already set aside?"), or when a new subsection is created with money already saved for it. At most one per subsection.

A wrong one is corrected like any entry, with a reversal and a new one. Keeping them separate from income and allocations means reports and "did I hit my targets" reviews never count money you already had as money you earned or set aside this week.

An **unexpected inflow** is an `income` entry with no income source. Its money lands in **unassigned** and nothing moves until the user picks: an allocation to the remainder (add to this period's spending money), an allocation to a subsection (top up, flagged as surplus), or a loan repayment. One inflow can be split across several. Opening balances land in unassigned for the same reason: money you already had should not silently become this week's spending money.

A **spend** is an `expense` entry from the remainder: remainder −, the paying location −, with an optional `spending_category_id`. No subsection is chosen. Split funding needs nothing special: one expense entry has a line in each paying subsection and location.

## Where the money sits

Every subsection's money is split across accounts in its currency. A **share** is `(subsection, account) → cents`: the sum of that subsection's lines held in that account (view `v_share_balance`). A subsection's balance is the sum of its shares; by the location rule, an account's balance is the sum of the shares in it. A share on a credit card can be negative: that is the subsection's (usually spending money's) debt on the card.

**`subsection_location`**: the accounts a subsection keeps its money in. One `is_main` row per subsection is its **main account** (where its money should end up); the other rows are accounts it may also keep money in, which never produce a suggested move. Money in any other account is **out of place**.

| Column | Type | Notes |
| --- | --- | --- |
| `subsection_id` | TEXT | → `subsection`, including the remainder and unassigned pools |
| `location_id` | TEXT | → `location`, same currency as the subsection |
| `is_main` | INTEGER | 0/1. Exactly one active main per subsection (unique partial index) |
| `position` | INTEGER | Display order of the other accounts |

Each subsection and account appear together at most once among active rows. Changing where a subsection is kept archives the rows that go and inserts the new ones.

Defaults, filled in by the app whenever a subsection has no main (on start-up after the M8 migration, when a subsection or the first account in a currency is created):

- A subsection funded by an income source: that source's landing account (`default_location_id`).
- Spending money and Unassigned: the landing account of the currency's spending-period source.
- Otherwise, or when that account is a card or archived: the currency's first non-card account, else its first account.

The user changes them on New / Edit subsection ("Kept in", "Also keep money in"), shown only when the currency has more than one account, and in Settings (spending money and Unassigned).

**`pending_move`**: a suggested move of one subsection's money to its main account.

| Column | Type | Notes |
| --- | --- | --- |
| `source_entry_id` | TEXT | → `entry`: the allocation or expense swap that suggested it |
| `subsection_id` | TEXT | → `subsection`: whose money moves |
| `from_location_id`, `to_location_id` | TEXT | → `location`, same currency |
| `amount_cents` | INTEGER | > 0 |
| `status` | TEXT | `pending` \| `done` \| `skipped` |
| `resolved_entry_id` | TEXT | → the `transfer` written when marked Done |

It has no `archived_at`: it is a to-do, not configuration. Allocations from a paycheck, a week close's leftover and assigning Unassigned create one row per subsection whose new money landed outside its main account; Home groups them by destination. **Done** writes a `transfer` with that subsection's lines (Checking → Savings) and marks the row done. A smaller amount than suggested marks the row done for that amount and adds a new pending row for the rest. **Skip** marks it skipped; the money shows as out of place on the subsection.

**Paying from an account where the subsection has too little.** Before saving a bill or a spend from a non-card account, the app compares the subsection's share there with the amount. If it is short, it offers to take the rest from the subsection's shares elsewhere (largest first). Accepting writes, after the expense and in the same transaction, a `placement` (`parent_entry_id` = the expense):

- the subsection's share elsewhere −, and its share in the paying account +;
- another subsection's share in the paying account −, and its share elsewhere + (spending money first, then the largest other share).

This means the physical money that paid the bill is accounted for. A `pending_move` is added for that other subsection, to move its money back. If the paying account doesn't hold enough in total, the expense is refused.

**Moving money between accounts** asks whose money moves (the transfer's subsection lines). It is filled in like this:

- **Paying a card:** the subsections that owe on it, oldest spend first, then spending money.
- **Otherwise:** the from account's out-of-place shares whose main is the to account, then spending money.

The parts must add up to the amount.

**The one-time placement.** The M8 migration (`0006`) adds the column and tables and leaves every existing line unplaced; `placed_at` stays NULL. Home then offers **Where is your money?** (`/placement`) once per session, and keeps a "Finish setting up where your money is" row until it is confirmed. The screen starts each subsection's whole balance in its main account; the user splits balances, and every subsection's split must add up to its balance. Accounts don't have to match (M10): with `leaveUnsorted`, each account's difference (balance − placed total) is added to **Unassigned's** share in that account, which the UI calls **Not sorted yet** when it's below zero. Unassigned's total doesn't change, because a currency's differences always add up to zero. Confirming writes one `placement` per currency. Each placement moves each subsection's current shares, including its unplaced (NULL-held) total, to the confirmed split. These are the only entries with NULL-held lines next to held ones. They are checked against the account balances, not within the entry. Confirming also sets `placed_at`. **Fix the split** (`/placement?currency=XXX`, from an account's screen) uses the same screen later to re-label shares; it only writes placements.

New households are placed from the start. Setup ends on the same screen when any currency has more than one account; starting balances are first placed in each subsection's main account.

### Groups inside an account (M12)

A **group** collects some subsections of one account to show their total on the account's screen. It is configuration only: no entry or share refers to it, and balances are computed exactly as without it.

**`location_group`**

| Column | Type | Notes |
| --- | --- | --- |
| `location_id` | TEXT | → `location`. A group belongs to one account |
| `name` | TEXT | 1–40 characters, trimmed (`parseGroupName`). Unique among the account's active groups, ignoring case (checked in the repository; a unique index covers the exact name) |
| `position` | INTEGER | Display order; a new group goes last |

**`location_group_member`**

| Column | Type | Notes |
| --- | --- | --- |
| `group_id` | TEXT | → `location_group` |
| `location_id` | TEXT | → `location`, copied from the group so a partial unique index on (`location_id`, `subsection_id`) where `archived_at` IS NULL allows **one active group per subsection per account** |
| `subsection_id` | TEXT | → `subsection`, same currency as the account. Never the remainder or unassigned pool |

Both tables carry the usual `id`, `household_id`, `created_at`, `updated_at`, `archived_at`. Moving a subsection to another group archives its member row and adds a new one; removing a group archives it and its members.

## Self-loans

A loan's balance is tracked in the **lender's currency**, as decided. It always equals what was lent minus what has actually come back to the lender, so a cross-currency repayment reduces it by the amount *received*, at whatever rate applied that day.

**`loan`**

| Column | Type | Notes |
| --- | --- | --- |
| `name` | TEXT | "Car repair from emergency fund" |
| `borrower_subsection_id` | TEXT | → `subsection` that received the money |
| `lender_currency` | TEXT | All lending subsections share this currency, so the balance has one currency |
| `repay_amount_cents` | INTEGER | Planned repayment per period, in the **borrower's** currency (what you set aside) |
| `repay_cadence` | TEXT | weekly … yearly |
| `repay_start_date` | TEXT | |
| `closed_at` | TEXT | Set when the balance reaches zero |

**`loan_lender`**: which subsections lent and how much. One row for a single lender; several when the loan is "spread across savings".

| Column | Type | Notes |
| --- | --- | --- |
| `loan_id` | TEXT | → `loan` |
| `subsection_id` | TEXT | → lending subsection (can be a remainder pool) |
| `principal_cents` | INTEGER | Amount lent, in the lender currency |

**How it plays out**

- **Draw:** a `loan_draw` entry moves money from the lender subsection(s) to the borrower. If the currencies differ, it is also a conversion and the borrower line records the actual rate. The repository refuses a lender that is the borrower, a subsection listed twice, and a lender that holds less than it lends.
- **Repayment:** during an allocation, the app proposes the planned repayment as an extra line, the "temporarily increased contribution" from the spec. Confirming writes a `loan_repayment` entry that credits the lender subsections. With several lenders you choose the split each time, pre-filled by share of principal (or biggest balance first); a lender never gets back more than it is owed (checked by the repository for every repayment, from Repay now, an allocation or Unassigned). When the lenders are in another currency than the income, the allocation line sets the money aside in the borrower subsection instead, and "Repay now" later converts it with a `loan_repayment` that records the rate.
- **Balance per lender** = `principal_cents` − the sum of that lender's repayment lines. Loan balance = the sum over lenders. When it hits zero the app sets `closed_at`.

## Reconciliation

A reconciliation is one sitting where you count some or all of your locations. For each location, the app compares your count with what the ledger expects there: the sum of all its location lines.

**`reconciliation`**: one counting session.

| Column | Type | Notes |
| --- | --- | --- |
| `as_of` | TEXT | Date of the count |
| `status` | TEXT | `matched` \| `gap_open` \| `gap_adjusted` |

**`reconciliation_balance`**: one row per location counted.

| Column | Type | Notes |
| --- | --- | --- |
| `reconciliation_id` | TEXT | → `reconciliation` |
| `location_id` | TEXT | → `location` |
| `actual_cents` | INTEGER | What you entered, in the location's currency |
| `expected_cents` | INTEGER | What the ledger said at that moment, frozen for history |
| `difference_cents` | INTEGER | Actual − expected |

**Closing a gap.** A gap is usually untracked everyday spending from a remainder, as the spec expects. You confirm it, and the app writes an `adjustment` entry (the remainder in that location's currency −, that location −) linked to the reconciliation. The next count then starts from zero difference. A gap you can't explain can stay open. Gap status is per account: an account's gap in a count is adjusted while a non-reversed adjustment for that account and count exists, and open otherwise. The count's own `status` follows its accounts (`gap_adjusted` once every gap has its adjustment) and is recomputed whenever an adjustment is written or undone. An account whose latest count left a gap open offers **Resolve** (account row and Home's "Due now") with the same choices as the count. A location holding more than expected gets the same `adjustment` with the signs flipped (remainder +, location +): the screen offers "Add it to spending money".

## Archiving and locked fields

Configuration rows are archived (`archived_at` set), never deleted. These rules keep the ledger consistent when they are:

| Rule | Why |
| --- | --- |
| A subsection can be archived only when its balance is zero. The app first offers to move the money to another subsection or to that currency's remainder (an `allocation`) | Money never sits in a hidden subsection, so the balancing rule and reconciliation keep holding |
| Archiving an income source requires each subsection it funds to get a new `funded_by_income_source_id` (another source of the same currency) or NULL (funded by hand) | No subsection is left pointing at a loop that no longer runs |
| A subsection's or location's `currency` cannot change once it has any `entry_line`; neither can a location's `kind` | Every past line's amount is in that currency; changing it would rewrite history |
| A location can be archived only at a zero balance. Income sources that land in it (`default_location_id`) must first get another active, non-card location of the same currency | Money never sits in a hidden account, and income always has somewhere to land |
| Archiving a location also moves every non-zero share in it (shares can cancel out at a zero balance) to one other account of the currency that the user picks, with a `placement`. Its `subsection_location` rows are archived, and subsections whose main it was get the picked account as their new main | No share is left in a hidden account. One target account keeps the placement balanced per account |
| An archived line item stops its reminders and its share of the plan; its past expenses keep their `line_item_id` | Estimate vs. actual history stays intact |
| Remainder and unassigned subsections are never archived | Each currency always has both pools |
| Archiving a subsection archives its `location_group_member` rows; archiving a location archives its `location_group` and `location_group_member` rows (M12) | No group keeps pointing at something hidden; groups hold no money, so nothing else moves |

Changes to plans, estimates, priorities and minimum expected income apply from the next planning period; entries already logged are not recalculated.

## Computed values

Nothing below is stored. Sums come from SQL views; plan math lives in the TypeScript domain module, where it is unit-tested. At personal scale (thousands of entries) this stays fast.

| Value | How it's computed | Where |
| --- | --- | --- |
| Subsection balance | Sum of its `entry_line` amounts | View `v_subsection_balance` |
| Location balance | Sum of its `entry_line` amounts | View `v_location_balance` |
| Share balance | Sum of a subsection's lines grouped by `held_location_id` (NULL = not placed yet) | View `v_share_balance` |
| Share status | Per share: main, kept (another account it keeps money in) or out of place | Domain (`shareStatus`) |
| Suggested moves | For an allocation: each destination line held outside its subsection's main account and outside its other accounts | Domain (`suggestedMoves`) |
| Currency total | Sum of location balances in that currency (equals the sum of subsection balances in it, by the balancing rule) | View `v_currency_total` |
| Available to lend | Sum of goal and remainder balances in a currency, minus what's already lent out | Domain |
| Next target | `dated`: `target_cents` by `target_date`. `recurring` / `line_items`: the next amount due by `next_due_date` | Domain |
| Planned contribution | Per period of the funding income (per week when funded by hand). Recurring weekly, every 2 weeks or monthly: the amount converted at 4 or 4.3 weeks a month (a $1,600 monthly bill is $400 a week with 4). Recurring yearly: (amount − balance) ÷ periods left until `next_due_date`, at least one. Dated: (target − balance) ÷ periods left, counted from the later of the next planning period and `start_date`. Line items: each bill worked out the same way on estimate × `share_bp` ÷ 10000, converted at the planning rate and rounded up to the cent on its own; the subsection's plan is their sum. A missing planning rate is an error shown on the subsection, never a guess. Rounded up to the cent | Domain |
| Allocation proposal | The subsections funded by that income source, in priority order, until the minimum expected income runs out. When the amount received is below the minimum, it is the amount received instead. If the user enters a "keep for spending first" amount, that comes off the top before any subsection; the rest is spending money as usual. Not stored: the allocation entry's lines already record the result | Domain |
| Behind target | Balance + planned contribution × periods left < next target | Domain |
| Surplus (flag only) | Balance + planned contribution × periods left − next target. **Ahead** when it is more than the rounding slack (one cent per period left); the money stays, nothing is capped. Neither flag shows without a dated next target | Domain |
| Pass-through leftover | A pass-through subsection with a non-zero balance after its cycle is flagged | Domain |
| Expense variance | Actual (− the expense lines) − the line item's estimate × share | Domain |
| Loan balance | Per lender: principal − repayments received (reversing a draw or a repayment counts too). Loan: sum of lenders | Views `v_loan_lender_balance`, `v_loan_balance` |
| Card status | From **spending money's share on the card** (M9): > 0 prepaid left; < 0 borrowed from next period, bounded by `self_cap_cents`. Other subsections' negative shares are **card debt from before**, already covered by their money elsewhere. Week-close payment suggestion = `prepay_cents` − spending money's share (never negative), paid entirely as spending money's money. A card payment's debt part can be paid with spending money (M11): the transfer moves spending money's money, and a child `allocation` (spending money → each debt owner, held on the card) pays the debts. Before the household is placed: the card shows only what is owed (−balance), and the suggestion is `prepay_cents` − card balance | Domain |
| Spending period | Start and end from the planning periods of the currency's `is_spending_period_source`. A period starts at the allocation of its income; income is logged and allocated in one step, so when nothing is allocated (no subsections) the income entry itself marks the start. Available = remainder balance right after that period's allocation; carried = remainder balance just before it, not counting that period's income; spent = spends in the period; untracked = adjustments in the period; left = current remainder balance. Which period an entry counts in follows ledger position (entries after this period's allocation and before the next income's, ordered by `(anchor id, id)`, see "Ledger position"), not `occurred_on`: an edited or undone spend counts in the week of the spend it corrects. A period with no income (skipped or missed) doesn't end the one before it; the next income that arrives does. Reversed spends and reversals are left out of "spent" | Domain |
| Category totals | Sum of spends per `spending_category_id` in the period (NULL = Unlabeled) | Domain |
| Reminders ("Due now" on Home) | Income: every planning period after the latest income logged for the source (not before its anchor) up to the current one, with no income and no `income_skip`, oldest first; Allocate's "Counts for" starts at the oldest. Bills: a line item or recurring subsection whose `next_due_date` is within 7 days; paying it advances `next_due_date` by its cadence, which clears it. Counts: each account whose latest count left a gap open (Resolve), and "Count your accounts" when there's no count yet or the last one is 7 or more days old | Domain |

## Worked examples

Each scenario from the spec, traced through the tables. The currencies (USD for salary, MXN for rental income) are illustrative. Amounts are shown in currency units for reading; the database stores cents.

**1. Weekly paycheck: log and allocate.** $1,250 lands in Checking on Nov 30.

| Entry | Line | Amount |
| --- | --- | --- |
| `income` (received and planning date Nov 30) | USD remainder | +1,250.00 |
| | Checking | +1,250.00 |
| `allocation` (parent = the income) | USD remainder | −500.00 |
| | Rent | +400.00 |
| | Electricity | +37.50 |
| | Emergency fund | +62.50 |

Rent, Electricity and Emergency fund are the subsections funded by the paycheck, proposed in priority order. The $750 left in the USD remainder is the everyday spending pool. Checking holds $1,250 and the USD subsections add up to $1,250, so USD balances.

**2. Tenant pays early.** A $3,000 goal over five months starts Dec 1 (`start_date`). Rent arrives Nov 20. The `income` entry has `occurred_on` = Nov 20 and `planning_date` = Dec 1. The money can be allocated on Nov 20, but planned contributions are still counted from Dec 1, so the goal's timeline does not move earlier.

**3. Variable bill.** Electricity is estimated at $150 and comes in at $170, paid from Checking.

| Entry | Line | Amount |
| --- | --- | --- |
| `expense` (line item = Electricity) | Electricity | −170.00 |
| | Checking | −170.00 |

Variance = +$20 over the estimate. If the subsection held $150, its balance is now −$20; the app flags it and suggests covering it from the remainder with a $20 allocation.

**4. Cross-currency self-loan.** Borrow MXN 10,000 from the MXN emergency fund for a USD car repair. Converted at 17.25 MXN per USD.

| Entry | Line | Amount |
| --- | --- | --- |
| `loan_draw` | MXN emergency fund | −MXN 10,000.00 |
| | MXN bank account | −MXN 10,000.00 |
| | Car repair | +$579.71 (orig MXN 10,000, rate recorded) |
| | Checking | +$579.71 |

Loan balance: MXN 10,000.00 (lender currency). Later, a $300 repayment converts at 18.10 MXN per USD, so MXN 5,430.00 arrives back in the emergency fund. Balance: 10,000 − 5,430 = **MXN 4,570.00**, whatever the dollars were.

**5. Reconciliation gap.** The ledger expects Checking $2,140 and Cash $200. You count Checking $2,140 and Cash $72: a −$128 gap, all in Cash. Cash is a USD location, so confirming it writes an `adjustment` entry (USD remainder −128.00, Cash −128.00). That $128 is the untracked everyday spending, recorded once as a gap, never as individual expenses.

**6. Where the money sits.** The paycheck from example 1 lands in Checking. Emergency fund is kept in Savings; Rent and Electricity in Checking.

| Entry | Line | Held in | Amount |
| --- | --- | --- | --- |
| `income` | USD remainder | Checking | +1,250.00 |
| | Checking | | +1,250.00 |
| `allocation` | USD remainder | Checking | −500.00 |
| | Rent | Checking | +400.00 |
| | Electricity | Checking | +37.50 |
| | Emergency fund | Checking | +62.50 |

The allocation creates a `pending_move`: Emergency fund, Checking → Savings, $62.50. Marking it Done writes:

| Entry | Line | Held in | Amount |
| --- | --- | --- | --- |
| `transfer` | Emergency fund | Checking | −62.50 |
| | Emergency fund | Savings | +62.50 |
| | Checking | | −62.50 |
| | Savings | | +62.50 |

Checking: subsection lines held there −62.50 = location line −62.50; the same for Savings. Emergency fund's total doesn't change.

## Outside the database: feedback (M17)

Problem reports and ideas never touch SQLite. They go to Firestore, and the device keeps its own list in `localStorage`.

- **`reports/{id}`** (Firestore, write-only for the app): `type` (`problem` | `idea` | `sync_access`, M19: the Google email is the required `contactEmail`, `body` is an optional note, `diagnostics` is null), `title` (≤ 120), `body` (≤ 5,000), `contactEmail` (or null, ≤ 254), `appVersion` (≤ 40), `dbVersion` (`user_version`, or null), `platform` (≤ 300), `diagnostics` (or null, ≤ 16,384), `createdAt` (server time). The ID is the report's UUIDv7 from `newId()`. The shape and limits live in `packages/core/src/report.ts` and are enforced again by `firebase/firestore.rules`.
- **`reportStatus/{id}`** (Firestore, read by ID only; the developer writes it): `status` (`received` | `in_progress` | `resolved` | `wont_do` | `added`, M19), `reply` (or null, ≤ 2,000), `updatedAt`. No document means Received.
- **`reportNotes/{id}`** (admin only, M18): `text` (≤ 10,000), `updatedAt` (server time). The admin's private notes on a report.
- **`admins/{uid}`** (M18): one document per admin, keyed by the Firebase Auth UID, added by hand in the console. Its fields aren't read; it only has to exist. A signed-in user may read only their own.
- **Who may do what:** the app may create a report and get a status by ID. The admin may also read and list reports, list statuses, and write statuses and notes. Nobody may change or delete a report.
- **On the device** (`localStorage`, not synced, not in backups): `sfa-my-reports` (ID, type, title, created and sent times; the full report only while it waits; `added` once a sync access request has been granted), and `sfa-diagnostics` (the last 100 redacted events).

## Design calls

These go beyond the spec. All are confirmed.

1. **The remainder is a subsection.** Each currency gets one system subsection with role `remainder` (spending money) and one with role `unassigned`, so every planned dollar lives in exactly one subsection and the ledger needs no special case.
2. **Every income, expense and transfer names its location.** This is what lets reconciliation show the gap per location. It costs one extra tap when logging (pre-filled from the income source or the last location used).
3. **Repayments split across lenders as you choose each time.** When a loan has several lenders, each repayment asks which lender(s) get it and how much. The amounts are pre-filled by share of principal, so accepting is one tap.
4. **A subsection can go negative.** An overrun bill shows as a negative balance and a flag, rather than being blocked, so you can log reality first and fix the plan after.
5. **Credit cards are locations with a negative balance,** and can carry spending from any subsection in their currency. A card charged in two currencies is two locations.
6. **One planning rate per currency pair at a time.** The latest `planning` rate applies to all estimates in that pair; there are no per-bill rates.
7. **Transfers never change a subsection's total** (M8). A transfer's subsection lines net to zero per subsection. When a card payment's whose-money parts are larger than a subsection's share in the from account, that share goes negative there instead of falling back to spending money's total.
8. **A placement holds one currency** (M8). The one-time placement writes one entry per currency, because an entry holds at most two currencies and only conversions and loans may hold two.
