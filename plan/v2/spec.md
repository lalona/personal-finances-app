# v2: locations, buckets and movements

Dec 15, 2026 · @lalona

v2 is a simpler, more general version of the app, built beside v1 in the same app with its own SQLite database. It's the version the app opens by default (M31); v1 keeps working unchanged as "the previous version". This file is the source of truth for v2; [`user-guide.md`](./user-guide.md) says how to use it; `roadmap.md` lists its milestones from M20.

## The three objects

Money always sits at a **location** and in a **bucket**. A **movement** takes an amount from one location/bucket pair and puts it in another. That one action covers income, transfers, allocations, card payments and spending.

| Object | What it is | Fields |
| --- | --- | --- |
| Location | Where money is: an account, cash, a card, someone else's account, or an outside party such as an employer | name, currency, mine or outside, kind |
| Bucket | What the money is for: Unassigned, Monthly bills, Mortgage savings, Weekly spending, Orvi | name, optional plan |
| Movement | Money going from one location/bucket to another | date, from location and bucket, to location and bucket, amount out, amount in, note |

- A bucket isn't tied to one location: Unassigned can hold money in Checking, in Cash and at Dad's account at once.
- Each location has one currency, so a bucket's total is shown per currency.
- Outside locations (Work, Spending, a payer) are where money comes from and goes to. Their balances exist but never count as your money.
- Spending is a movement to the built-in outside location **Spent**: `Credit card BOF / Weekly spending → Spent / Eating outside`. The Spent side's bucket is the category. Only what goes to Spent counts as spent; money to any other location (Dad's account, a transfer) doesn't.

## Rules

1. Every movement has a from pair, a to pair and positive integer amounts. Direction says which way the money goes.
2. From and to can't be the same location and the same bucket.
3. Money can't go from one outside location to another.
4. Every movement records two amounts: what left the origin and what arrived, each in its own location's currency. In one currency they're equal and the app asks for one. Across currencies you enter both and the rate is worked out from them (`movementRate`), never typed.
5. Movements are never edited or deleted. A fix is a reversal (the same amounts going back, `reversesId` set) plus a new movement.
6. Nothing stores a balance. A pair's balance is what came in minus what went out; a location is the sum of its pairs; a bucket is the sum of its pairs in your own locations, per currency.
7. A negative balance is allowed but flagged, except on cards, where negative means borrowing.
8. Sums by role (loans, planned occurrences) count only live movements: neither a reversal nor reversed (`liveMovements`). Sums by direction (balances) don't need that, because a reversal cancels its original.

## Bucket plans

A bucket can have a plan: kind **bill**, **goal** or neither, and a target.

| Target | What it holds | Weekly amount |
| --- | --- | --- |
| By date | An amount by a date | What's missing ÷ weeks left |
| Repeats | An amount every N weeks, months or years, with the next due date | What's missing for the next due date ÷ weeks left |
| Items | A list of repeating items (phone, internet, insurance) | Sum of each item's amount ÷ weeks in its cycle |
| None | Nothing | 0 |

Weeks per month is a household setting (4 or 4.3, stored in tenths). Weekly amounts round up so the plan never falls short. A repeating date that has passed moves forward by whole cycles on its own (counted from the stored date, so the 31st stays the 31st after February); the stored date never changes.

### Ahead or behind

Each bucket with a target shows how it is doing **this week**, as an amount:

- **This week's amount** is the weekly amount worked out from the balance at the start of the week, so it stays the same all week however much you add.
- **Put in this week** counts every change to the bucket in your own locations since the week started, except paying out: money going to an outside location (Spent, a phone company), or the undo of money that came in from one. Paying a bill is what the bucket is for, so it never puts it behind. Taking money out to another bucket or lending it does.
- **Behind** by what's still missing from this week's amount; **ahead** by what was put in beyond it; otherwise **on track**.
- A by-date or repeating target already reached at the start of the week compares the balance with the target instead: above it is ahead, below it is behind.
- Only money in the plan's currency counts until v2 has planning rates.

## Planned movements and loans

A planned movement is a reminder of a movement you intend to make. It never moves money. On its date it shows in Coming up; you record the real movement from a pre-filled form (correcting the amount), move it to another date, or skip it. The recorded movement carries `plannedId` and `plannedOn`; undoing it makes the occurrence due again.

- **Repeat:** once, or every N weeks, months or years, optionally a set number of times. Monthly dates keep the first day and clamp to short months.
- **Loan:** the real movement taken today plus planned repayments, tied by `loanId` (roles `taken` and `repayment`). What's owed is what was taken minus what was repaid, in the lender's currency. Reminders stop once it's repaid; in the lender's currency they expect no more than what's left, and in another currency they keep their planned amount.
- **Any currency (M29):** a plan's amount is in the from or the to location's currency, chosen when they differ. Recording fills in the side in that currency and leaves the other to type on the day; the rate comes from the two.
- While a loan is open, the money is gone from the lending bucket until it's repaid; the bucket only shows a note that it's owed back.
- A repayment can come from any location and bucket, not only where the money went.

## Bucket groups

Inside a location, buckets can sit in named groups (Long term, Bills), only to make screens easier to read. A group never takes part in a movement. The location screen folds groups and shows their totals; the Count screen breaks the location down by group, then bucket.

## Counting

Pick a location, see what it should hold broken down by bucket (`locationComposition`), type what's really there, then add movements until the difference is zero. A count is saved only when its movements bring the location exactly to the counted amount; they're saved with it in one transaction. Untracked spending goes to an outside location; an unexplained difference goes to a Corrections bucket.

## Screens and look

Home (weekly spending, Add movement, Count, Coming up), Add movement, Plan a movement, Count, Buckets, Bucket, New bucket, Locations, Location, New location, Settings. Phone first, few elements per screen.

Which version opens (M31): **v2 by default.** v2 Settings → Version → **Use the previous version** switches this device to v1; v1 Settings → New version → **Use the new version** switches back. The choice is kept on the device (`localStorage` `sfa2:app-version`), so the app opens in the version last chosen; a device that never chose opens v2. Switching never changes either version's data.

Theme: **Midnight** (dark) by default: near-black blue-grey ground, mint green accent. Sage (light) is its light mode; v2 Settings offers Dark, Light or Follow phone. The theme applies only while a v2 screen is open.

| Token | Midnight | Sage |
| --- | --- | --- |
| Background | `#0E1113` | `#F6F6F3` |
| Card | `#171B1E` | `#FFFFFF` |
| Border | `#252B30` | `#E4E4DF` |
| Text | `#ECEFF1` | `#1B1B19` |
| Muted text | `#9BA5AB` | `#62625C` |
| Accent (buttons, bars) | `#4FC08D` on `#0B1A12` text | `#1E6B52` on white text |
| Links, active tab | `#6FD3A4` | `#1E6B52` |

## Backups

v2 keeps its own backups, apart from v1's. v2 Settings → Your data saves the v2 file through the share sheet or downloads it (`simple-financial-app-v2-YYYY-MM-DD.sqlite`), and restores one, replacing v2's data on this device; Setup offers the same restore. A v1 backup is refused in v2, and a v2 backup in v1, each with a message saying where it belongs. Google Drive sync (M30) keeps `finances-v2.sqlite` next to v1's `finances.sqlite`; each version syncs only its own file, with its own sign-in. A new device can take v2's copy from Setup.

## Buckets kept in a location

Each of your locations keeps a list of buckets, and the forms only offer those when you pick a bucket there: the ones kept there, plus Unassigned (kept everywhere) and any bucket that still has money there. "Another bucket…" shows the rest. A bucket can be kept in several locations.

- **Using a bucket keeps it:** a movement on one of your locations keeps its bucket there from then on, so a bucket picked through "Another bucket…" is offered next time.
- **Setting it by hand:** the location screen's "Buckets kept here" (Change), New location's "Buckets kept here", and the bucket form's "Kept in".
- **Stopping:** a bucket can't stop being kept where it still holds money; move the money first. Stopping archives the link.
- Outside locations (Work, Spent) offer every bucket, since that side isn't your money.

## Covers

A cover marks money that left one of your places (a location and bucket) now as something to put back later, from another source and maybe another currency. It isn't a loan: no bucket owes another. For example: Mexican card spends covered at month end from US Checking, or money taken from Mortgage savings put back next week from Monthly bills.

- **To cover:** what the covered movements took out, in the covered place's currency, plus an amount typed for a cover made without a movement. Undoing a covered movement takes it off.
- **Put back:** what arrives through movements that record the cover. Recording opens the movement form from the source into the place, with what's left as the amount arriving; across currencies the amount leaving is typed on the day. A partial recovery leaves the rest due; the cover is done once nothing is left.
- **Making one:** Add movement's "Cover it later" (saved with the movement), the pop-up after saving, or Plan a movement's "Cover later". A movement from a place with an open cover can join it instead, so a month of card spends adds up to one cover.
- **Repeating covers (M32):** a cover made on Plan a movement can repeat weekly, monthly or yearly. It takes no amount: each period covers what left the place since the previous due date, minus what came back in, by its due date. Movements from that place are covered by themselves (no switch), and a spend already in a one-off cover isn't counted again.
- A one-off cover shows in Coming up as "Cover {bucket} in {location}" (or its name), can be moved, skipped ("Don't cover it") or removed (archived).

## Shortcuts (saved movements)

- A shortcut (M33) is a movement without a date that fills Add movement in one tap: from, to, a note and, if you keep it, an amount. It isn't part of the ledger; you always check and save.
- Save one from Add movement ("Save as shortcut"), from the pop-up after a save, or in Settings → Shortcuts, where they're edited, ordered and archived.
- A shortcut is a chip in Add movement unless you turn that off (M33a), and can show on Home always, or on a schedule: from a first day, every so many days, weeks, months or years, for a number of days (1 by default), until it's used or put off with Not now. It must show in at least one of the two.

## Bringing v1's balances

v2 can start from a v1 backup: `scripts/v1-to-v2.ts` turns it into a v2 backup to restore (M26). It brings the setup and today's balances, not the history, which stays in v1.

- **Locations:** each v1 account, with its currency (bank → Savings when the name says so, else Checking; card; cash).
- **Buckets:** each subsection with the plans v2 can hold (dated → by date; repeating with a due date → repeats; line items → items) and the groups. Spending money in every currency becomes Weekly spending (the spending bucket); Unassigned and Corrections become the built-in ones.
- **Balances:** one movement per bucket per account, from an outside location "From v1" (one per currency) and its "Migration" bucket, dated the day before the current week. A share below zero, like a card's debt, goes the other way. Both are archived afterwards.
- **Loans:** each open self-loan becomes a v2 loan for what's still owed, and a planned repayment becomes a reminder.
- **Checks:** the v1 household must be placed (every share in an account), and nothing is written unless every account and bucket matches v1 to the cent.

## Kept from v1

Integer money in minor units, rates × 10⁸, UUIDv7 IDs, an append-only ledger, `household_id` on every table, archiving instead of deleting, suggestions only (the app never moves money on its own), manual entry only, and the shared helpers in `@sfa/core` (`money`, `rate`, `id`, `date`).

## Running beside v1

v2 has its own worker, OPFS pool and database file, its own schema and migrations, and an `app_meta` marker, so it never opens or changes v1's data. The details are in [`data-model.md`](./data-model.md), "Its own database".

| Area | v2 |
| --- | --- |
| Domain rules | `packages/core-v2` (`@sfa/core-v2`), importing only the shared helpers from `@sfa/core` |
| Database | `apps/web/src/db-v2`: worker `sfa2-pool` / `sfa-v2.sqlite3`, migrations in `apps/web/drizzle-v2`, its own `user_version` |
| Telling files apart | `app_meta` `schema = v2`; restore refuses the wrong kind (M25a) |
| Sync | Same Drive folder, its own file (`finances-v2.sqlite`) and `appProperties` role `database-v2` (M30) |
| Browser storage | Keys prefixed `sfa2` |
| Routes | Under `#/v2/`; the app opens there by default (M31) |

What's built so far is in [`current-state.md`](./current-state.md).

## Open questions

- Should outside locations require a bucket, or can that side be empty?
- Cleared or pending status per movement, or is counting enough?
- Auto-post for fixed planned movements: opt-in, or never?
