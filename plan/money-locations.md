# Where the money sits (M8)

Dec 3, 2026 · @lalona

Today the app knows how much each subsection holds and how much each account holds, but not which subsection's money is in which account. The two only agree per currency. This feature tracks each subsection's money **per account**, with defaults so that most entries never ask for an account.

M8 shipped this. `data-model.md` ("The ledger", "Where the money sits") and the domain spec now describe the location rule and are the source of truth; where they differ from this page, they win. The differences are listed in the roadmap's M8 "Decided while building".

## What the user gets

- Each subsection has a **main account** and, optionally, **other accounts** it may keep money in (Emergency fund: main Savings, also Cash). Spending money and Unassigned have them too.
- A subsection's screen shows its total and its split: "Savings $1,000 · Cash $270".
- An account's screen shows what it holds, by subsection: "Checking $2,140 = Rent $800 + Electricity $150 + Spending money $424 + …".
- After a paycheck, the app lists the **moves** needed to get each subsection's new money into its main account. They stay on Home until each is marked **Done** or **Skip**.
- Paying a bill uses the subsection's main account by default. If the subsection doesn't have enough in the account paid from, the app says so and offers to take the rest from its money in another account.

## Concepts

**Share.** The money of one subsection in one account: `(subsection, account) → cents`. Every subsection balance is the sum of its shares; every account balance is the sum of the shares in it.

**Main account.** Where the subsection's money should end up. It's the default for allocations' suggested moves, for bills and for placement. Exactly one per subsection; must be in the subsection's currency.

**Other accounts.** Accounts the subsection may also keep money in on purpose. Money there never produces a suggested move. Money in an account that is neither main nor listed is "out of place" and shows a suggested move to the main account.

**Credit cards.** A share on a credit card can be negative: spending on the card makes that subsection's (or spending money's) card share go below zero, which is the debt. Paying the card moves money from another account into those negative shares.

## Data model changes

### `subsection_location` (new table)

| Column | Type | Notes |
| --- | --- | --- |
| `id` | TEXT | UUIDv7 |
| `household_id` | TEXT | → `household` |
| `subsection_id` | TEXT | → `subsection` (including the `remainder` and `unassigned` pools) |
| `location_id` | TEXT | → `location`. Same currency as the subsection |
| `is_main` | INTEGER | 1 for exactly one active row per subsection |
| `position` | INTEGER | Display order of the other accounts |
| `created_at`, `updated_at`, `archived_at` | TEXT | Archived, never deleted |

Defaults when a subsection is created: main = the landing account (`income_source.default_location_id`) of its funding income source; for a subsection funded by hand, the currency's first bank account. Spending money's main defaults to the landing account of the currency's spending-period source; Unassigned's to the same. The user can change any of these.

### `entry_line.held_location_id` (new column)

Every **subsection line** records which account its money is in: `held_location_id` → `location`, same currency as the subsection. Location lines leave it NULL. After the M8 migration and the one-time placement (below), it is required on every new subsection line; old lines may be NULL.

A share's balance is `SUM(amount_cents)` of subsection lines grouped by `(subsection_id, held_location_id)` (new view `v_share_balance`).

### The location rule (replaces the per-currency balancing rule)

Within one entry, **for each location**, the subsection lines held in that location add up to that location's own lines. This implies the old per-currency rule.

| Entry | Subsection lines (held in) | Location lines | Location rule |
| --- | --- | --- | --- |
| Paycheck $1,250 into Checking | Spending money (Checking) +1,250 | Checking +1,250 | Checking: +1,250 = +1,250 |
| Allocation | Spending money (Checking) −62.50, Emergency fund (Checking) +62.50 | none | Checking: 0 = 0 |
| Suggested move done | Emergency fund (Checking) −62.50, Emergency fund (Savings) +62.50 | Checking −62.50, Savings +62.50 | each side matches |
| Spend $20 on Visa | Spending money (Visa) −20 | Visa −20 | Visa: −20 = −20 |
| Card payment $100 | Spending money (Checking) −100, Spending money (Visa) +100 | Checking −100, Visa +100 | each side matches |

### Entry kinds

Every existing kind keeps its meaning; its subsection lines now carry `held_location_id`:

| Kind | Where the subsection lines are held |
| --- | --- |
| `income` | the receiving account |
| `allocation` | the account the money is in. From spending money or Unassigned, take it from the source's shares in the account the income landed in; if that share is too small, take the rest from the source's other shares, largest first |
| `expense` | the paying account (see "Paying a bill") |
| `transfer` | needs subsection lines now: which subsection's money moves, held in the from account (−) and the to account (+). Pre-filled (see "Moving money") |
| `conversion`, `loan_draw`, `loan_repayment` | the accounts on the location lines; for same-currency loans with no location lines, the lender's and borrower's shares in the same account (pick the lender's largest share) |
| `adjustment` | spending money's share in the counted account |
| `opening_balance` | account opening: Unassigned in the new account. Subsection starting balance: Unassigned's share in an account (−) and the subsection's share in the same account (+), split across accounts as entered |
| `reversal` | the same accounts as the reversed lines |

One new kind, **`placement`**: subsection lines only, no location lines. Each subsection's lines and each location's lines net to zero. It re-labels whose money is where without moving anything physically (a swap). Also used once by the migration, see below.

### `pending_move` (new table)

| Column | Type | Notes |
| --- | --- | --- |
| `id` | TEXT | UUIDv7 |
| `household_id` | TEXT | |
| `source_entry_id` | TEXT | → `entry`; the allocation (or expense swap) that created it |
| `subsection_id` | TEXT | Whose money moves |
| `from_location_id`, `to_location_id` | TEXT | Same currency |
| `amount_cents` | INTEGER | Suggested amount |
| `status` | TEXT | `pending` \| `done` \| `skipped` |
| `resolved_entry_id` | TEXT | → the `transfer` written when Done; NULL when skipped |
| `created_at`, `updated_at` | TEXT | |

Undoing the source entry cancels its pending moves (status `skipped`); undoing a Done move's transfer sets it back to `pending`.

## Flows

### Allocating a paycheck

1. The income lands in its landing account: spending money (or Unassigned) gets the full amount there.
2. Each allocation line takes the money from that same account, so every subsection's new money starts in the landing account.
3. For each allocated subsection whose main account isn't the landing account, a `pending_move` is created for that amount. Lines for the same `from → to` pair are shown grouped ("Move $135.00 to Savings: Emergency fund $62.50, Vacation $72.50"), but each subsection keeps its own row.
4. The allocation screen shows the moves under "Next: move the money". Home shows them in "Due now" until each one is resolved.

**Done** writes a `transfer` with the subsection lines (amount editable; a smaller amount leaves the rest pending). **Skip** marks it skipped; the money stays where it is and shows as "out of place" on the subsection.

### Paying a bill or a spend

- The account is pre-filled with the subsection's main account (for spends: spending money's main account). The user can pick any account in the currency.
- If the subsection's share in the chosen account (non-credit) is smaller than the amount, show: "Emergency fund has $40.00 in Cash. Take the other $60.00 from its money in Savings?" with **Take it from Savings** (default: the subsection's largest other share) and **Cancel**.
- Taking it writes, in the same transaction as the expense, a `placement` swap: the subsection's Savings share −60 and its Cash share +60; another subsection's Cash share −60 and its Savings share +60, so the physical Cash that was used is accounted for. That other subsection is spending money's Cash share first, then the largest other share in Cash. A `pending_move` (Savings → Cash, for that other subsection) is created so the physical money can be restored.
- If no other share in the account can cover it (the account itself doesn't hold enough), the expense can't be saved: the account balance would be wrong. Suggest counting the account.
- On a credit card, no warning: the share goes negative (that's the card debt).

### Moving money between accounts

- The user picks from, to and amount as today, then **whose money** moves. Pre-fill:
  - **Paying a credit card:** the subsections with negative shares on that card, oldest debt first, up to the amount, each taken from its share in the from account (or, if too small, from spending money's share there).
  - **Otherwise:** the from account's out-of-place shares whose main is the to account, then spending money's share.
- Any remainder the user doesn't assign blocks Save until it's assigned.

### Counting accounts

Unchanged for the user. An adjustment is spending money's share in the counted account. If a subsection's share in an account looks wrong, the user can correct it with **Fix the split** on the account screen, which writes a `placement`.

### Archiving an account (extends M7's rule)

M7 lets an account be archived only at a zero balance. With shares, a zero balance can still hide shares that cancel out (Rent +$20 and spending money −$20 on the same card). So archiving also needs **every share in it to be zero**; if not, offer a `placement` that moves each share to that subsection's main account (or, if the main is the account being archived, to the currency's first other bank account). Subsections whose main account is the archived one get a new main in the same step: the user picks one, pre-filled the same way.

## Routes

- Account detail (AccountDetail mockup): `/accounts/:id`. Edit stays at `/accounts/:id/edit` and Resolve at `/accounts/:locationId/resolve` (both from M7).
- Where is your money? (WhereIsMoney mockup): `/placement`, and `/placement?currency=XXX` for one currency.
- Pending moves have no screen of their own: Home and Allocate show them.

## Migration of existing data

1. Migration adds the column and tables, and creates main accounts for every subsection with the defaults above.
2. Existing subsection lines keep `held_location_id = NULL`: their money is "not placed yet".
3. On first launch after the update, a one-time **Where is your money?** screen opens. It pre-fills each subsection's whole balance in its main account, and shows each account's placed total against its actual balance. The user adjusts splits until every account matches, then confirms.
4. Confirming writes one `placement` entry: for each subsection, `−balance` held in NULL and `+share` held in each account. This is the one entry where the location rule is checked against account balances instead of within the entry.
5. Until that's confirmed, the app works as today (no shares, no suggested moves) and Home shows "Finish setting up where your money is".

New households get the same step as part of setup, after starting balances (StartingBalances asks how much each subsection holds; with more than one account in the currency, it also asks where).

## Screens

| Screen | Change |
| --- | --- |
| New / edit subsection | "Kept in": main account picker, plus "Also keep money in" (add accounts) |
| Subsection | Total plus per-account split; out-of-place money with a Move button |
| Accounts / account detail | Per-account breakdown by subsection; **Fix the split** |
| Allocate | "Next: move the money" list after the proposal |
| Home | Pending moves in "Due now" with Done / Skip |
| Expense, Log spend | Account pre-filled with main; shortfall dialog |
| Move money | "Whose money" section with the pre-fill above |
| Settings | Spending money's and Unassigned's main accounts |
| One-time "Where is your money?" | Migration and setup step |

## Mockups

Rendered in [`mockups/`](./mockups) from the design canvas ("M8 · Where the money sits" row). They use one example: USD accounts Checking $2,361.21, Savings $1,420.00, Cash $200.00 and Visa −$85.40, adding up to the USD subsections.

| Mockup | Shows |
| --- | --- |
| [M8Home](./mockups/M8Home.png) | Pending moves in Home's "Due now", grouped by destination, Done / Skip per subsection |
| [AllocateMoves](./mockups/AllocateMoves.png) | After confirming an allocation: "Next: move the money" |
| [SubsectionPlaces](./mockups/SubsectionPlaces.png) | Subsection detail: split by account, out-of-place money with Move |
| [EditKeptIn](./mockups/EditKeptIn.png) | The "Kept in" and "Also keep money in" section of New / Edit subsection |
| [AccountDetail](./mockups/AccountDetail.png) | What an account holds, by subsection; Fix the split |
| [ExpenseShortfall](./mockups/ExpenseShortfall.png) | The shortfall sheet when paying from an account where the subsection has too little |
| [MoveCardPayment](./mockups/MoveCardPayment.png) | Paying a card: whose money pays it, pre-filled |
| [WhereIsMoney](./mockups/WhereIsMoney.png) | The one-time placement screen (migration and setup) |

## Done when

- Unit tests (core): the location rule, each entry kind's held accounts, the expense swap, the card-payment pre-fill, the migration placement.
- Repository tests: after any sequence of entries, every account balance equals the sum of its shares (property-style test over the worked examples).
- Playwright: allocate with a suggested move → Done; pay a bill from an account with too little → take it from another account; pay the card; the migration screen on a database created before M8.
