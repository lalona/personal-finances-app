# Current state: what the app does today

Dec 4, 2026 · after M6, updated for M7 (correctness), M8 (where the money sits), M9 (card payments), M10 (placing without matching to the cent), M11 (card debt paid with spending money) M12 (groups inside an account), M13 (filling whose money from a group), M14 (corrections) M15 (adding or removing money from subsections) and M16 (two small fixes)

This page describes the app as the code works today, not as the plan describes it. Where they differ, the difference is listed under the area and in [Known gaps and bugs](#known-gaps-and-bugs). File paths are relative to `apps/web/src` unless they start with `packages/`.

## Contents

1. [Setup](#setup)
2. [Income](#income)
3. [Subsections and bills](#subsections-and-bills)
4. [Accounts](#accounts)
5. [Where the money sits](#where-the-money-sits)
6. [Weekly allocation](#weekly-allocation)
7. [Spending and week close](#spending-and-week-close)
8. [Expenses](#expenses)
9. [Unassigned](#unassigned)
10. [Counting (reconcile)](#counting-reconcile)
11. [Moving money and conversions](#moving-money-and-conversions)
12. [Self-loans](#self-loans)
13. [History, edit and undo](#history-edit-and-undo)
14. [Monthly review](#monthly-review)
15. [Settings](#settings)
16. [Backup and restore](#backup-and-restore)
17. [Google Drive sync](#google-drive-sync)
18. [PWA and offline](#pwa-and-offline)
19. [Help and feedback](#help-and-feedback)
20. [Database tables and migrations](#database-tables-and-migrations)
21. [Known gaps and bugs](#known-gaps-and-bugs)
22. [Decisions made during development](#decisions-made-during-development)

Every write goes through a repository in `db/repo`. The repository builds entries with the core builders (`packages/core/src/ledger.ts`), places them in accounts (`loadPlacer` in `db/repo/places.ts`, see [Where the money sits](#where-the-money-sits)), checks them with `validateEntry` and `checkLineTargets` (`db/repo/entries.ts`), and writes them in one `transaction` (`writeEntries`). Screens read through TanStack Query with `staleTime: Infinity`. After every write, `useSave` invalidates all queries.

---

## Setup

**What the user can do** (`routes/setup/*`; with no household, `require-household.tsx` redirects to `/setup/basics`):

1. **Basics** (`basics.tsx`): household name, home currency, and the income sources (name, currency, cadence, anchor date, minimum expected, arrival, spending-period source). Until the household exists, the sources are kept on the screen and then written together with it (`createHousehold` in `db/repo/household.ts`). After that, every change saves straight away.
2. **Accounts** (`setup/accounts.tsx`): add locations (bank, cash, credit card, other) with their current balance. A balance writes an `opening_balance` entry into the currency's Unassigned (`buildAccountOpeningBalance` via `createLocation` in `db/repo/locations.ts`).
3. **Subsections** (`setup/subsections.tsx`): create subsections from the same form used later (`subsection-form.tsx`).
4. **Starting balances** (`setup/balances.tsx`, also at `/setup/balances?currency=XXX`): how much of each currency's Unassigned each subsection already holds (`setStartingBalances` in `db/repo/subsections.ts`), placed in each subsection's main account. Home is next, unless a currency has more than one account.
5. **Where is your money?** (`routes/placement.tsx`, `/placement?setup=1`): only when a currency has more than one account. Split each subsection's money across the accounts until every account matches; see [Where the money sits](#where-the-money-sits).

**Rules applied:**
- Per currency, the pools `remainder` ("Spending money") and `unassigned` are created the first time the currency is used (`ensureCurrencyPools`, `db/repo/pools.ts`).
- Starting balances move money from Unassigned with `opening_balance` entries. Changing one writes a reversal of the old entry plus a new entry; there is at most one live starting balance per subsection (`getStartingBalances`). Amounts must be zero or more. A pass-through subsection always starts empty.
- Whatever no subsection takes stays in Unassigned.

**Edge cases handled:** going back from step 2 to step 1 edits the saved household instead of creating a second one. Starting balances can be changed later without duplicating entries.

**Missing, partial or different:**
- Starting balances may total more than Unassigned holds; Unassigned then goes negative (see [Unassigned](#unassigned)).

## Income

**What the user can do** (`routes/income/*`):

- List income sources (`/income`), add one (`new-income.tsx`), edit one (`edit-income.tsx`, form in `income-form.tsx`), or archive one.
- Log unexpected money (`log-unexpected.tsx`). It is an `income` entry with no income source, credited to that currency's Unassigned (`logIncome` in `db/repo/entries.ts`).
- Expected income is logged on the Allocate screen; see [Weekly allocation](#weekly-allocation).
- Mark a period as having no income with **No paycheck this week** (or month, by cadence) on Allocate or Close week (`components/skip-period.tsx`, `skipIncomePeriod`). The source's Edit page lists those periods with Undo (`listIncomeSkips`, `undoIncomeSkip`, which archives the `income_skip` row).

**Rules applied:**
- An income's currency is locked once it has entries (`isIncomeCurrencyLocked`, `db/repo/income-sources.ts`).
- Archiving requires a new home for every subsection the income funds: another active income source in the same currency (the subsection goes to the end of that source's priority list), or "funded by hand" (`null`, no priority). The archive happens in one transaction (`archiveIncomeSource`).
- Only one spending-period source per currency (`is_spending_period_source`).
- **Due:** every planning period after the latest income logged for the source (not before its anchor) up to the current one, with no income and not skipped, oldest first (`incomeDue` in `packages/core/src/income.ts`, used by `getPlanOverview` in `db/repo/plan.ts`). Home shows one row per source; with more than one period waiting it says how many and the oldest. A skip is refused for a period that already has its income, isn't one of the source's periods, or is already skipped.

**Missing, partial or different:**
- `arrival` (`fixed` / `irregular`) is stored and described ("arrives irregularly", `lib/describe.ts`), but nothing else uses it.

## Subsections and bills

**What the user can do** (`routes/subsections/*`):

- List subsections per income source in priority order, and reorder them by dragging (`reorderSubsections`) or with the up and down buttons (`moveSubsectionPriority`).
- Create and edit a subsection (`subsection-form.tsx`, `edit-subsection.tsx`). Its plan kinds are:
  - `recurring`: amount, cadence and next due date;
  - `dated`: target and date;
  - `line_items`: planned from bills;
  - `by_hand`.
  Its behaviours are `accumulate` and `pass_through`.
- Open a subsection (`subsection.tsx`): its balance against the plan, its next target, the behind / ahead / on-track flag, its setup and its activity (`getSubsectionActivity`). A subsection planned from bills lists the bills instead of a target (the SubsectionBills mockup).
- **Log expense** from a subsection's screen (M16), next to Add or remove money. It opens Expense with the subsection picked, or for a subsection planned from bills, the bill due soonest (`payKeyForSubsection` in `db/repo/expenses.ts`). Each bill row also has **Pay**. Shown only for subsections Expense can pay, so not for spending money, Unassigned or Corrections.
- Add, edit and archive line items (`line-item.tsx`, `db/repo/line-items.ts`): name, estimate, payment currency, share (`share_bp`), cadence and next due date. A line item shows its recent payments (`getLineItemPayments`).
- Archive a subsection.

**Rules applied:**
- **Planned contribution:** `plannedContribution` and `lineItemContribution` in `packages/core/src/plan.ts`.
  - Recurring weekly, every 2 weeks or monthly: converted at 4 or 4.3 weeks a month.
  - Yearly plans and dated goals: what's still needed ÷ `periodsLeft`.
  - Line items: each bill is rounded up to the cent on its own.
  - A missing planning rate is an error (`estimateInCurrency`).
- **Next target and flags:** `nextTarget` and `targetStatus` in `packages/core/src/plan.ts`. No flag shows without a dated target. "Ahead" means more than one cent of slack per period left.
- **Archiving a subsection** (`archiveSubsection`):
  - Spending money and Unassigned can't be archived.
  - It is refused while an open self-loan uses the subsection.
  - A non-zero balance (positive or overdrawn) must be moved to another active subsection in the same currency. That move is an allocation written with the archive.
  - The rest of the priority list is renumbered.
- A subsection's currency is locked once it has entries (`isSubsectionCurrencyLocked`).
- After each payment, `next_due_date` moves forward by the cadence: a line item's or a recurring subsection's (`advanceDueDate` in `packages/core/src/allocate.ts`, applied in `logExpense`).

**Missing, partial or different:**
- **Pass-through leftover flag** (`data-model.md`, "Computed values") isn't built. A pass-through subsection that still holds money after its cycle isn't flagged.
- **Partner "mark as given"** (domain spec: a pass-through subsection "funded and marked as given each cycle") isn't built. The money leaves through an ordinary expense.
- A line item's share of the estimate is rounded with `Math.ceil` on integer cents (`expenses.ts`, `line-items.ts`, `review.ts`). This is exact integer arithmetic, but it doesn't use a core helper.

## Accounts

**What the user can do** (`routes/accounts/*`):

- List accounts per currency with their balances (`getAccounts`, `db/repo/locations.ts`), each with its last count: date, difference, and matched or open gap (`account-row.tsx`).
- Add an account (`new-account.tsx`): kind, currency and opening balance. For a credit card, also the prepay amount (`prepay_cents`), the borrowing cap (`self_cap_cents`) and the payoff weeks.
- **Edit** an account (`edit-account.tsx`, `/accounts/:id/edit`; `updateLocation`): the name and, for a card, cap, payoff weeks and prepay. Type and currency are locked once it has entries (`isLocationLocked`).
- **Archive** an account from its Edit page (`archiveLocation`): only at a zero balance. If income lands there, choose another active, non-card account of the same currency for each income source first. If any subsection still has money held there (shares that cancel out), choose one account to keep it in ("Keep it in", `getArchivePlan`): a `placement` moves the shares, and subsections kept there get that account as their main. Everything is written in one transaction.
- **What's in it** (`account-detail.tsx`, `/accounts/:id`): the account's money by subsection, adding up to its balance, with Move money and Fix the split.
- **Groups (M12)** on What's in it: tap a subsection to **Add to a group** (an existing group or a new name; the sheet also has an **Open {subsection}** link to its screen), move it to another group or remove it (`components/account-groups.tsx`; `addToGroup`, `removeFromGroup` in `db/repo/groups.ts`). Groups show as collapsible rows with their total, before ungrouped subsections; spending money and Unassigned stay last and can't be grouped. Inside an open group, **Edit group** renames it or removes it (`renameGroup`, `removeGroup`). Order and totals come from `groupAccountRows` (`packages/core/src/groups.ts`). Open groups are remembered per account in `localStorage` (`sfa.openGroups.<locationId>`). Groups belong to one account, hold no money and never touch the ledger.
- **Resolve** a gap the latest count left open (`resolve-gap.tsx`, `/accounts/:locationId/resolve`); see [Counting](#counting-reconcile).
- Set planning rates (`components/rate-dialog.tsx`, shared with Settings).
- Pick the account an income lands in (`setIncomeLandingLocation`).

**Rules applied:**
- Location balances come from `v_location_balance`, never stored.
- Opening balances go to Unassigned (`weekly-spending.md`, "Opening balances land in Unassigned").

- Archived accounts leave every list; writing to them is refused (`checkLineTargets`), and reversals can still cancel their lines.
- A non-card account can't become a card while income lands in it.

**Missing, partial or different:**
- There's no screen to see or unarchive an archived account.

## Where the money sits

**What the user can do:**

- **Subsection** (`subsections/subsection.tsx`): "Where it is" lists the subsection's money per account, marked Main, Also kept or Out of place. Out-of-place money has "Move to {main}", which opens Move money pre-filled. Activity says where each entry's money was ("· in Cash", "Moved to Savings · from Checking").
- **New / Edit subsection** (`subsection-form.tsx`): "Kept in" (main account) and "Also keep money in", shown when the currency has more than one account (`getKeptInChoices`, `setKeptIn`).
- **Home**: suggested moves in "Due now", grouped by destination, with Done and Skip per subsection (`components/pending-moves.tsx`). A household from before M8 sees "Finish setting up where your money is", and Home opens `/placement` once per session.
- **Allocate**: after confirming, if any money landed outside its main account, "Next: move the money" lists the moves before going Home.
- **Where is your money? / Fix the split** (`routes/placement.tsx`): each account's placed total against its balance, and a split per subsection. Confirm is enabled when every subsection's split adds up to its balance (`getPlacementState`, `confirmPlacement` in `db/repo/placement.ts`). Since M10 the accounts don't have to match: the button reads **Confirm, leave the rest unsorted**, and each account's difference becomes Unassigned's money there (`leaveUnsorted`). The account screen shows a negative Unassigned share as **Not sorted yet** ("To sort", with Fix the split) and a positive one as Unassigned, "Not tied to a subsection yet".
- **Settings**: the main accounts of spending money and Unassigned per currency (`getPoolMains`).

**Rules applied:**
- Core: `packages/core/src/placement.ts` (`placeEntry`, `suggestedMoves`, `planShortfall`, `cardPaymentParts`, `transferParts`, `placementLines`) and the location rule in `validateEntry`.
- Every write is placed by `Placer.place(draft, prefer)` (`db/repo/places.ts`). With location lines, subsection lines are split across them in order, and any leftover goes to spending money. Without location lines, money is taken from the preferred account (else the main account) first, then the largest share. Money that isn't there goes below zero in the preferred or main account. Drafts in one batch are placed one after another.
- A household with `placed_at` NULL isn't placed: lines stay unheld, there are no suggested moves and no shortfall sheet. `entryInserts` refuses an unheld subsection line once the household is placed.
- Main accounts are filled in by `ensureMainAccounts` when missing (defaults in `data-model.md`).
- Suggested moves are `pending_move` rows (`db/repo/pending-moves.ts`: `getPendingMoves`, `markMoveDone`, `skipMove`). Done writes a transfer with that subsection's lines.

**Missing, partial or different:**
- Done always marks the full amount from the UI; a partial amount exists only in the repository (`markMoveDone(id, { amountCents })`).

## Weekly allocation

**What the user can do** (`routes/allocate/allocate.tsx`, `/allocate/:incomeSourceId`; reached from "Due now" on Home):

1. For the currency's spending-period source, Allocate first redirects to **Close week** (see [Spending and week close](#spending-and-week-close)), unless the week is already closed. The week it closes is the latest one that started before this paycheck's period, so a week with no paycheck in between doesn't skip the close.
2. Enter the amount received (pre-filled with the minimum expected), the date received, the period it "Counts for" (pre-filled with the oldest period still due) and where it landed.
3. Optionally, "Keep for spending first" comes off the top.
4. Check the proposal ("Proposed, by priority"). Each line can be overridden, and "Reset" restores the proposal. Planned loan repayments appear as extra lines.
5. **Confirm allocation.** This writes the income, the allocation and any loan repayments together (`allocateIncome`, `db/repo/allocate.ts`). What's left goes to spending money for a spending-period source, or to Unassigned for any other source. Confirm is disabled while an amount is invalid or spending money would go negative.

**Rules applied:**
- The proposal (`proposeAllocation` in `packages/core/src/allocate.ts`) fills subsections in priority order, from the minimum expected, or from the amount received when that is less.
- Loan repayment lines in an allocation use the borrower's currency. A cross-currency repayment is set aside in the borrower subsection, and Repay now converts it (roadmap, M4).
- The income gets the allocation as its child (`parent_entry_id`), so undoing the paycheck undoes both.
- A period with nothing to allocate starts at its income entry.
- The allocation takes its money from the account the paycheck landed in (`prefer`), and creates suggested moves for subsections kept elsewhere. Repayments take theirs from the same account. The "Next: move the money" screen, and since M16 the "leaving" state after a save, are kept above the close-week redirect. Once the allocation is saved, the refreshed setup sees the week as started, and its update can re-render Allocate before the navigation away commits (navigations are transitions). Without this, the user landed on Close last week (the M16 flaky test).

**Missing, partial or different:**
- AllocateLight isn't a separate route. When the amount received is below the minimum, the same screen switches to the light layout and puts "Keep for spending first" up front (`light` in `allocate.tsx`), as `screens.md` describes.

## Spending and week close

**What the user can do:**

- **Spending** (`routes/spending/spending.tsx`, `/spending/:currency`):
  - shows available, carried, spent, untracked and left, the card status, and the spends of the period grouped by category;
  - has the states on track, no prepay left, borrowing, overspent, not started and nothing logged; the card tile follows M9's card status;
  - lets the user browse earlier periods.
- **Log a spend** (`log-spend.tsx`): amount, account, optional category and note (`logSpend` in `db/repo/entries.ts`, `buildSpend`).
- **Close week** (`routes/allocate/close-week.tsx`): step 1 of allocating the spending-period paycheck.
  - **Leftover:** keep it for next week, or move all or part of it to a subsection or goal. Nothing is pre-selected.
  - **Overspend:** take it from this week (the new week), or cover it from a subsection.
  - **Card payment suggestion (M9):** pay the card `prepay − spending money's share on it` (`cardTopUpCents`; `getCardTopUps`); before placement, `prepay − card balance`. The amount can be edited. It's recorded as a transfer of spending money's money only, so it never pays another subsection's debt on the card.
  - The close is written before the new income, so it counts in the period it closes (`closeSpendingPeriod`). Keeping the leftover, or taking an overspend from the new week, writes nothing.

**Rules applied:**
- Period numbers: `summarizeSpendingPeriod` (`packages/core/src/spending.ts`) and `getSpendingPeriod` / `getSpendingItems` (`db/repo/spending.ts`).
  - The period an entry counts in follows ledger position, not `occurred_on`: entries sort by `(anchor id, id)` (`ledgerAnchor`, `compareLedgerPosition` in `packages/core/src/spending.ts`; anchors loaded by `loadAnchors` in `db/repo/spending.ts`). A reversal or an edit sits right after the entry it corrects, so editing or undoing last week's spend changes last week, and every week's "left" = available + added − moved out − spent − untracked.
  - A period ends at the next income that arrives for the source (`incomeAndAllocation(…, { after: true })`), so a week with no paycheck doesn't end the week before it.
  - Reversed spends and reversals are left out of "spent".
- Card status (M9): `cardStatus` (`packages/core/src/card.ts`), worded by `cardText` (`lib/card-text.ts`) on Home and Spending. It reads **spending money's share on the card**: above zero is prepaid left, below zero is borrowed from next week (the cap measures this part). Other subsections' negative shares are **card debt from before** (`debtsBefore` on `getAccounts`), shown as "already set aside". Before placement only the total owed is shown, with a link to Where is your money?
- **Paying a card (M9):** Move money to a credit card asks **What is this payment for?** (`card-payment.tsx`): "This week's spending" (spending money's money, pre-filled with the top-up) and "Pay down card debt" (the rest, over the subsections that owe on the card, oldest first; `cardPaymentSplit`). Anything beyond what they owe is extra prepay. **Paid with** (M11) chooses whether that debt part is paid with **this week's spending money** (spending money goes down; a child allocation hands the money to the debts' owners, so their set-aside money is freed; `transferMoney({ debtPaidWithSpending })`, `payDebtWithSpending`) or with **the money set aside for it** (the owners pay). The default is spending money when the owners have less in the paying account than their part. "Choose whose money instead" opens the M8 rows. Opening Move money from a subsection's "Move" still uses the M8 rows.
- Archived categories read as Unlabeled (the `leftJoin` with `isNull(archivedAt)` in `spending.ts`).

**Missing, partial or different:**
- `household.week_starts_on` doesn't define spending weeks; the spending-period source's own anchor and cadence do. The setting only affects by-hand subsections and the week shown on Home (`weekStart` in `db/repo/plan.ts`, `lib/plan-preview.ts`).

## Expenses

**What the user can do** (`routes/expense.tsx`, `/expense`; `?pay=sub:<id>|item:<id>` picks what's paid, `?from=/subsections/...` returns there after Back or Save):

1. Pick the bill (a line item) or the subsection, and enter the amount, the date, the account and a note.
2. If the bill was paid in another currency, enter the original amount. The implied rate is saved (`impliedRate`; `original_amount_cents`, `original_currency`).
3. See the variance against the estimate (actual − estimate × share), and optionally raise the estimate.
4. If the subsection is short, cover the shortfall from spending money (not offered for pass-through subsections).
5. "Paid from" defaults to the subsection's main account (chip "Checking · main"); spends default to spending money's main account. If the subsection has too little in the chosen non-card account, the shortfall sheet (`components/shortfall-sheet.tsx`, `getShortfall`) offers "Take $X from Savings" or "Pay from another account".

**Rules applied** (`logExpense` in `db/repo/expenses.ts`):
- The account must be in the subsection's currency.
- The line item must belong to the subsection.
- The cover is an allocation (remainder → subsection) written in the same transaction as the expense, as its child (`parent_entry_id`).
- Taking a shortfall from another account writes a `placement` swap after the expense, as its child, with a suggested move for the subsection whose money stood in (`swapFor`, `planShortfall`). It is refused when the account doesn't hold enough in total.
- After payment, the line item's or recurring subsection's `next_due_date` moves forward by its cadence. A raised estimate updates `line_item.estimate_cents` or `subsection.amount_cents`. The entry keeps the values from before: `previous_due_date`, `previous_estimate_cents` and `raised_estimate_cents`.
- The estimate in force when paid is saved on the entry (`entry.estimate_cents`).
- **Undo** puts the side effects back (`restoreBillSideEffects` in `db/repo/history.ts`): the due date while it still holds the date this payment set, the estimate while it still equals the raised value, and the cover with the bill. Anything changed since is left, and History says so ("The next due date was changed since; not restored").
- **Edit** (`editExpense`) changes the amount, account, date or note and keeps the side effects: the new entry carries the side-effect columns, and the cover stays linked to the first version, which undo follows.

**Missing, partial or different:**
- Edit doesn't offer the cover or the raise again; to change those, undo the payment and log it again.

## Unassigned

**What the user can do** (`routes/unassigned.tsx`, banner in `components/unassigned-banner.tsx`):

- See what is waiting per currency and where it came from (`getLatestInflow`).
- Split it between this period's spending money, subsections and self-loan repayments. Each part is an allocation (or a repayment), and they're all written together (`assignUnassigned`, `db/repo/unassigned.ts`).

**Rules applied:**
- Unexpected income and opening balances land here, never in spending money.
- Loan repayments from Unassigned are in the same currency only.

- **Add or remove money (M15)** (`routes/subsections/move-between.tsx`, `/subsections/move`): move money between any two subsections or pools (spending money, Unassigned, Corrections) inside one account (`moveBetweenSubsections`, `getBuckets` in `db/repo/subsection-moves.ts`; `buildSubsectionMove`). Both lines are held in the account, so no balance changes. The preview shows both sides and any change to this week's spending money, and warns when the source goes below zero there. Opened from a subsection's screen, the group sheet, and the pool rows on an account screen (Corrections pre-fills the amount that clears it). This is how a correction is explained later.
- Unassigned can go negative (starting balances above what accounts hold, or undoing an account opening). The banner then says "You've assigned $X more than your accounts hold" and links to the starting balances and to counting (`components/unassigned-banner.tsx`).

## Counting (reconcile)

**What the user can do** (`routes/reconcile.tsx`, `/reconcile`; "Last count" on Home's "Due now" after 7 days, or when nothing has been counted yet):

1. Enter what each account holds.
2. For each account with a difference, choose either:
   - "Untracked spending", or "Add it to spending money" when there is more than expected;
   - **"Record it as a correction"** (M14): kept in Corrections, not spending. The default for a currency with no spending-period income source;
   - "Leave it open".
3. Save. The count and the chosen adjustments are written together (`countAccounts`, `db/repo/reconciliations.ts`).
4. Later, an account whose latest count left a gap open shows **Resolve** on its row and in Home's "Due now". Resolve offers the same choices (`resolve-gap.tsx`, `adjustReconciliationGaps` for that account, `getOpenGaps`).

**Rules applied:**
- Expected balances are frozen from `v_location_balance` when counting (`recordReconciliation`).
- Each gap the user confirms becomes an `adjustment` against that currency's spending money, with the note "Untracked" (`adjustReconciliationGaps`, `buildAdjustment`).
- **Status is per account** (`gapStatusSql`): no difference is `matched`; a difference with a non-reversed adjustment for that account and count is `gap_adjusted`; otherwise `gap_open`. Undoing one adjustment reopens that account only. The count's own `status` is recomputed from its accounts whenever an adjustment is written or undone (`countStatusUpdate`).
- Only open gaps get an adjustment; resolving one with no open gap is refused.
- A positive gap adds the difference to spending money ("Add it to spending money").
- **Corrections (M14):** a gap recorded as a correction is an `adjustment` against the currency's Corrections pool (role `correction`, created by `ensureCorrectionPool` in `db/repo/pools.ts`), with the user's note or "Correction" (`adjustReconciliationGaps(…, { correctionLocationIds, note })`, `countAccounts({ correctionLocationIds, note })`). It never shows in weekly spending or the month's Untracked. **Correct balance** (`routes/accounts/correct-balance.tsx`, `/accounts/:id/correct`, linked under the balance on the account screen) records a count of that one account as a correction; a card is entered as what's owed. The account screen lists Corrections with the pools ("Not explained yet"); it can't be grouped and isn't in the plan.

## Moving money and conversions

**What the user can do** (`routes/move-money.tsx`):

- **Between accounts:** move an amount between two accounts in the same currency (`transferMoney`, `db/repo/moves.ts`, `buildTransfer`). Once the household is placed, "Whose money moves" (`routes/whose-money.tsx`, `getTransferPrefill`) says which subsections' money it is; the parts must add up to the amount. Paying a card ("Pay $X to Visa") is filled in from what was spent on it (`getCardDebts`, `cardPaymentParts`); other moves from out-of-place money whose main is the to account, then spending money. Subsection totals don't change. **Fill in from a group (M13):** chips for the from account's groups with money there; picking one fills the rows in proportion to what each subsection has there, capped at the group's total (`fillFromGroup`, `packages/core/src/groups.ts`). The rows stay editable and the entry is written per subsection. Move money also takes `from`, `to`, `amount` and `subsection` from the URL (the subsection's Move button).
- **Change currency:** from an account and a subsection (or Unassigned) in one currency, to an account and a subsection (or Unassigned) in the other. Enter both amounts. The actual rate is saved on the lines, and the screen shows the difference against the planning rate (`convertMoney`, `buildConversion`).

**Rules applied:**
- A conversion moves the planned money too, so both currencies stay balanced.
- The rate is `impliedRate` of the two amounts, stored as `rate_e8` on the cross-currency lines.

**Missing, partial or different:**
- **`exchange_rate` rows of kind `observed` are never written.** Real rates live only on `entry_line.rate_e8`. Planning rates are the only rows in `exchange_rate` (`lib/rates.ts` derives the inverse).

## Self-loans

**What the user can do** (`routes/loans/*`):

- **List loans** (`loans.tsx`): balance per lender in the lender's currency, the plan per period and the rough payoff date (`getLoanBalances`, `getLoanDetails`, `payoffPeriods`). Each loan's plan can be changed (`updateLoanPlan`).
- **New loan** (`new-loan.tsx`):
  - the subsection (or spending money) that needs the money, and the amount;
  - one or several lenders in one currency;
  - the plan.
  Across currencies, the money also moves between accounts and the rate is saved (`createLoan`, `buildLoanDraw`).
- **Repay** (`repay-loan.tsx`):
  - how much, and where it comes from;
  - the split between lenders: by share lent (the default, `splitByWeights`), biggest balance first, or by hand (`splitRepayment` in `packages/core/src/loan.ts`);
  - from another currency, the money converts on the way, and what arrives reduces the loan (`repayLoan`, `buildLoanRepayment`).

**Rules applied:**
- Balances: `v_loan_lender_balance` and `v_loan_balance` (principal − repayments received, reversals included).
- A loan closes when its balance reaches zero, and reopens if that's undone (`refreshLoanClosed`, `loanClosedUpdate`).
- `createLoan` refuses a lender that is the borrower, a subsection listed twice, and a lender that holds less than it lends.
- No lender gets back more than it is owed (`checkRepaymentSplit` in `db/repo/loans.ts`), whether the repayment comes from Repay now, an allocation or Unassigned.

## History, edit and undo

**What the user can do** (`routes/history/*`):

- **History** (`/history`): entries grouped by day, with filters. Undone and edited entries are hidden unless "Show undone and edited entries" is on (`getHistory({ showCorrections })`); undos are tagged **Undo**. M14 corrections are tagged **Correction** and always shown, with their note and account.
- **Entry detail** (`entry-detail.tsx`): the entry's lines, its children (an income's allocation and repayments), its change history (`versions` via `replaces_entry_id`) and the spending period it counts in (`getEntryDetail`).
- **Edit** opens the original form pre-filled. Saving writes a reversal plus a new entry linked with `replaces_entry_id` (`replaceEntry`, `db/repo/entries.ts`). Edit is offered for spends, bills, transfers and unexpected money.
- **Undo** writes reversals for the entry and its children (including the children of versions it replaced), children first (`undoEntry`). A bill's side effects go back too (see [Expenses](#expenses)); what couldn't be restored is shown on History. Paychecks, conversions, loan entries, adjustments and opening balances are undo-only.

**Rules applied:**
- The database rejects any change to `entry` and `entry_line` (triggers in `0001_data_foundation.sql`).
- An entry that's already reversed can't be changed again, and a reversal can't be undone.
- Undoing a loan entry recomputes whether the loan is closed.
- Undoing an entry skips the pending moves it created, and puts a move whose Done transfer is undone back to pending (`movesAfterUndo`). The one-time placement can't be undone (`refuseUnplacing`); Fix the split changes it instead. Undoing an entry from before the placement places its reversal like a new entry: in the accounts on its location lines, with any rest in spending money.

**Missing, partial or different:** the entry detail's "Spending week" comes from the entry's date, while the numbers place an edit in the week of the spend it corrects. They differ only when an edit moves a spend's date into another week.

## Monthly review

**What the user can do** (`routes/history/review.tsx`, `/review/:month`):

- **Subsection targets met or behind:** what each subsection received that month, against its contribution × the funding paychecks due that month.
- **Bills, estimate against paid:** with an offer to raise an estimate (`raiseEstimate`), within one currency only.
- **Weekly spending per period:** the periods that start in the month.
- **Totals per category.**

**Rules applied:** `getMonthReview` in `db/repo/review.ts`. It uses the current plan, because the plan isn't versioned. A paid bill is compared with the estimate saved on its entry.

**Missing, partial or different:** past months are judged against today's plan, so changing a contribution changes old reviews.

## Settings

**What the user can do** (`routes/settings.tsx`):

- **Settings that change the plan:** weeks per month (4 or 4.3), week start, home currency (locked once entries exist, `hasEntries`), and planning rates.
- **Main accounts:** where spending money and Unassigned are kept, per currency with more than one account (`getPoolMains`, `setKeptIn`).
- **Spending categories:** add, rename (names are unique), remove (archived; its spends read as Unlabeled), and reorder with Move up / Move down (`db/repo/settings.ts`).
- **Backups:** save a backup and restore a backup. See [Backup and restore](#backup-and-restore).
- **Calendar (.ics) export:** `exportCalendar` in `lib/backup.ts`, `getDueDates` in `db/repo/calendar.ts`, `buildCalendar` in `packages/core/src/ics.ts`.
- **Google Drive sync:** connect, sync now, disconnect. This section is hidden when `VITE_GOOGLE_CLIENT_ID` isn't set. Sync is invite-only (M19): until connected, it says so and offers **Request access**, then "Access requested", then "You've been added". A failed Connect offers to request access.
- **Storage status:** the database size, and "Protected" or "Not protected" (`navigator.storage.persisted`), or "Not saved" when it runs in memory only.
- **Help and feedback:** Report a problem, Suggest an idea, My reports. Hidden when the build has no Firebase configuration (`feedbackEnabled`). See [Help and feedback](#help-and-feedback).
- **About:** the version (`__APP_VERSION__`).

**Rules applied:** the calendar lists each income source's next payday, plus every bill with a next due date. Each repeats on its cadence; monthly dates after the 28th use `BYMONTHDAY=28,…,day;BYSETPOS=-1`, so they fall on the last day of shorter months (`repeatRule`).

## Backup and restore

**What the user can do** (`lib/backup.ts`):

- **Save a backup:** the `.sqlite` file goes to the share sheet (`navigator.share({ files })`), or is downloaded when `navigator.canShare` says no (`shareOrDownload`, `saveBackup`).
- **Download a backup:** always saves the `.sqlite` file to the device's downloads, skipping the share sheet (`downloadFile`, `downloadBackup`).
- **Restore:** pick a file. It replaces the database after a confirmation (`restoreBackup` → `replaceDatabase` in `db/client.ts`).

**Rules applied** (`db/replace.ts`, run in the worker before anything is replaced):
- The worker's `inspectBackup` checks:
  - the SQLite header;
  - `PRAGMA quick_check`;
  - that the app's tables (`household`, `entry`) are there;
  - that `user_version` isn't newer than the app.
- The device's `app_meta` (sync state) is carried over (`readDeviceMeta` and `writeDeviceMeta`), and then migrations run.
- A restore counts as a local change, so sync uploads it.

**Edge cases handled:** a non-SQLite file, a corrupt file, a file from a newer app version, and a restore on a fresh device with no household (`e2e/backup.spec.ts`).

## Google Drive sync

**What the user can do:**

- **Settings, Connect Google Drive:** sign in with Google Identity Services, scope `drive.file` (`sync/google-drive.ts`).
- **Sync chip on Home** (`components/sync-chip.tsx`): shows the state ("Synced 5 min ago", "Tap to sync", "Syncing…"). Tap it to sign in or sync.
- **Conflict dialog** (`components/sync-conflict.tsx`): keep this device's copy or use the other device's copy (which device it came from is shown). Saving a backup first is offered. The choice can be postponed.
- **Disconnect** from Settings.

**Rules applied** (`sync/engine.ts`, unit-tested against a fake provider in `engine.test.ts`):
- The token is in memory only (`hasToken`). Each launch starts at "Tap to sync". An expired token (`AuthExpiredError`) signs out, and the chip goes back to "Tap to sync".
- **Local changes are counted:** every data write bumps `local_changes` (`onDataChange` in `db/client.ts`, `countLocalChange` in `sync/local-store.ts`). A sync records how many changes it covered in `synced_changes`.
- **The flow:**
  - No remote file: create one.
  - First sync on a device: with no household, download Drive's copy; with data of its own, show the conflict dialog.
  - Remote is newer than the last synced version:
    - local changes too: conflict;
    - otherwise: download.
  - Local changes only: upload.
  - Nothing new: "up to date".
- **Drive REST v3 with `fetch`:**
  - a "Simple Financial App" folder holds `finances.sqlite`, both tagged with `appProperties`;
  - downloads use `alt=media`;
  - uploads use `files.update` with `uploadType=multipart`, which saves the device label ("Phone · Chrome", `deviceLabel`) with the contents.
- **When it runs** (`sync/controller.ts`): 4 s after a change, and when the app comes back to the foreground, while the token is valid. Google's script loads only once sync is connected, or when the pointer or focus reaches "Connect" (`preloadSignIn`).

**Missing, partial or different:**
- The real Google sign-in has been tested by hand only; e2e tests don't cover it.
- The sync is whole-file: two devices editing at the same time always end in a conflict and one copy wins. There's no merge.

## PWA and offline

**What the user can do:** install the app (manifest in `vite.config.ts`: standalone, `start_url: '.'`, SVG icon) and use it offline. When a new version is deployed, a "New version available" bar offers Reload or Later (`components/update-prompt.tsx`, `registerType: 'prompt'`).

**Rules applied:**
- Workbox precaches `js, css, html, svg, wasm, woff2` up to 5 MB, so the SQLite WebAssembly works offline.
- At start-up, `main.tsx` asks for persistent storage (`navigator.storage.persist()`). The data lives in OPFS through `opfs-sahpool` in a worker (`db/worker.ts`). Worker requests run one at a time.
- `components/database-gate.tsx` opens the database (running migrations) before any screen renders, and shows the crash screen when it can't.
- When the browser can't persist data (no OPFS), the database runs in memory only. Settings then shows "Memory only: this browser can't save data".
- **Open in another tab** (both versions): the database file can be open in only one tab or window. The worker retries for about 3 seconds (`src/db/opfs.ts`, which also covers the moment after a reload or an update), then reports `unsaved: 'locked'`, and the app shows "The app is open somewhere else" with **Try again** (a reload) instead of any screen. Drive sync never runs while the data isn't saved on the device (`canSave` in `sync/create-controller.ts`), so an in-memory copy can't replace the Drive file. A private window (`unsaved: 'unavailable'`) still gets the warning banner.

**Missing, partial or different:**
- Only an SVG icon. Some platforms (older iOS) want PNG icons for the home screen.
- No reminders outside the app. "Due now" shows only when the app is open; the .ics export is the only reminder outside it (as `decisions.md` intended).

## Help and feedback

**What the user can do:**
- **Report a problem or suggest an idea** (`routes/feedback/report-form.tsx`, `/feedback/new?type=problem|idea`): title, description, optional email, and **Include diagnostic info** (on for problems, off for ideas). **See what's included** shows exactly what's sent: the always-sent line (app version, database version, platform) and the diagnostic log.
- **My reports** (`routes/feedback/my-reports.tsx`, `/feedback`): the reports sent from this device, with status and reply, read when the screen opens.
- **Request sync access** (M19, `routes/feedback/sync-access-form.tsx`, `/feedback/new?type=sync_access`): the Google email and an optional note, sent as a `sync_access` report. It's listed in My reports; once the developer marks it **Added**, Settings says so (`reportQueue.syncAccess()`, `lib/sync-access.ts`).
- **Triage page** (M18, `/admin`, not linked from the app; `routes/admin/`): sign in with Google, then list, filter and search the reports; open one to read everything sent, copy the diagnostic info, email the sender, set the status and reply, and keep private notes. Sync access requests have **Mark as added** (M19). Accounts without an `admins/{uid}` entry see "Not allowed".
- **Crash screen** (`components/crash-screen.tsx`): shown when a screen throws (the router's `errorElement`) or the database can't be opened. Report this problem (pre-filled), Copy diagnostic info, Restart the app.

**Rules applied:**
- Sending goes through `FeedbackSender` (`feedback/sender.ts`): Firestore in the app (`feedback/firebase.ts`, `firebase/firestore/lite` with App Check, loaded with `import()` on first use), a fake in the e2e build (`feedback/fake.ts`, `VITE_E2E=1`). `feedback/index.ts` picks one; with neither configured, feedback is off.
- The queue (`feedback/queue.ts`) saves each report on the device first, then sends it. Reports that couldn't be sent are retried at start-up and on the `online` event. A report refused by the server shows as Not sent; a refusal after a network error counts as sent (the rules allow create only).
- The diagnostic log (`lib/diagnostics.ts`, formatting and redaction in `packages/core/src/diagnostics.ts`): app start, route patterns, saves by screen with ok or the error's name, sync results, migrations, uncaught errors and worker errors. Redacted when recorded; capped at 16 KB when sent, oldest events dropped first.
- The feedback screens sit outside the database gate, so they work when the database won't open.
- The triage page goes through `AdminBackend` (`admin/backend.ts`): Firebase Auth and Firestore Lite (`admin/firebase.ts`), or a fake in the e2e build that shares the fake sender's storage (`admin/fake.ts`). It's lazy-loaded and shares one Firebase app with the sender (`feedback/firebase-app.ts`).
- Firestore rules (`firebase/firestore.rules`): reports are create-only with exact fields and sizes; statuses can be read by ID. The admin (a user with an `admins/{uid}` document) may also read and list reports and write statuses and notes; nobody may change a report. Tested against the emulator (`npm run test:rules`, CI job `rules`).

**Missing, partial or different:**
- The real Firebase sender isn't covered by automated tests (the rules are). Like Google sign-in, it's tested by hand.
- Reports sent from another device aren't listed: My reports is per device.
- The triage list loads every report at once; there's no paging.

## Database tables and migrations

Tables (`db/schema.ts`). Every table except `app_meta` has `household_id`. Configuration tables have `created_at`, `updated_at` and `archived_at`.

| Table | Holds |
| --- | --- |
| `app_meta` | Device-local keys: sync account, Drive file ID, synced version, last sync, change counters. Never synced |
| `household` | Name, home currency, weeks per month, week start, `placed_at` |
| `member` | The owner; `sync_account_id` (the Google email) |
| `income_source` | Cadence, anchor, minimum expected, arrival, landing account, spending-period source |
| `income_skip` | "No paycheck this period": source and period start; undo archives it |
| `location` | Accounts: kind, currency, credit card prepay, cap and payoff |
| `subsection` | Plan kind, behaviour, role (`remainder`, `unassigned` or none), funding source, priority, amounts and dates, `next_due_date` |
| `line_item` | Bills of a `line_items` subsection: estimate, payment currency, share, cadence, next due date |
| `exchange_rate` | Planning rates (`rate_e8`, effective date) |
| `spending_category` | Name and order for spends |
| `entry` | The ledger header: kind, dates, note, `parent_entry_id`, `reverses_entry_id`, `replaces_entry_id`, `estimate_cents`, a bill's `previous_due_date`, `previous_estimate_cents` and `raised_estimate_cents`, original amount, loan and reconciliation links |
| `entry_line` | Amount per subsection XOR location, currency, `rate_e8`, `held_location_id` (subsection lines: the account the money is in) |
| `subsection_location` | Where a subsection's money is kept: its main account and others |
| `pending_move` | Suggested moves: subsection, from and to account, amount, status, the transfer that resolved it |
| `location_group`, `location_group_member` | M12: groups of subsections inside one account (name, order) and which subsection is in which group; one active group per subsection per account |
| `loan`, `loan_lender` | Self-loans and principal per lender |
| `reconciliation`, `reconciliation_balance` | Counts and expected, actual and difference per location |

Views: `v_subsection_balance`, `v_location_balance`, `v_currency_total`, `v_share_balance`, `v_loan_balance`, `v_loan_lender_balance`. Triggers forbid UPDATE and DELETE on `entry` and `entry_line`.

Migrations (`apps/web/drizzle/`, applied at start-up, tracked in `PRAGMA user_version`):

| # | File | What |
| --- | --- | --- |
| 0 | `0000_init.sql` | `app_meta` (M0) |
| 1 | `0001_data_foundation.sql` | Every table, the views and the append-only triggers (M1) |
| 2 | `0002_subsection_next_due.sql` | `subsection.next_due_date` (M3) |
| 3 | `0003_history_links.sql` | `entry.replaces_entry_id`, `entry.estimate_cents` (M5) |
| 4 | `0004_sync_account.sql` | Rename `member.microsoft_account_id` to `sync_account_id` (M6) |
| 5 | `0005_m7_correctness.sql` | `income_skip`; `entry.previous_due_date`, `previous_estimate_cents`, `raised_estimate_cents` (M7) |
| 6 | `0006_m8_money_locations.sql` | `household.placed_at`, `entry_line.held_location_id`, `subsection_location`, `pending_move`, `v_share_balance`; rebuilds `entry` for the `placement` kind (dropping and recreating the views and triggers that depend on it). The runner turns foreign keys off around migrations and runs `foreign_key_check` before committing (M8) |
| 7 | `0007_m12_account_groups.sql` | `location_group`, `location_group_member` (M12) |
| 8 | `0008_m14_corrections.sql` | Rebuilds `subsection` to allow the `correction` role; drops and recreates `v_subsection_balance` around it (M14) |

## Known gaps and bugs

Ordered roughly by how much they can mislead the user.

M7 fixed the earlier items 1–6, 8 and 9: edits and undos counting in the wrong week, a bill's side effects, account editing and archiving, open count gaps, negative Unassigned, missed paychecks and the self-loan checks.

1. **Pass-through leftover flag** and **partner "mark as given"** aren't built (data-model "Computed values"; domain spec, partner support).
2. **`observed` exchange rates are never written.** The column value exists, but real rates live only on entry lines.
3. **`arrival` does nothing** beyond a description.
4. **Monthly reviews of past months use today's plan** (the plan isn't versioned).
5. **Real Google sign-in and the real Firebase sender aren't covered by automated tests.**
6. **Only an SVG app icon.**
7. **Archived accounts can't be seen or unarchived.**
8. **Editing a bill can't change its cover or raise its estimate**; undo and log it again instead.
9. **A suggested move is always Done for the full amount.** The repository supports a partial amount (the rest stays pending), but the UI doesn't offer it.
10. **The first placement can't be undone.** Fix the split changes it afterwards.
11. **Some screens have no mockup:** Edit account, Resolve gap, and archiving an account that still has money placed in it ("Keep it in"). M9–M12's screens have screenshots of the built app instead of design mockups (`screens.md`).
12. **Groups can't be reordered.** New groups go last (`position`); the column is there for a later reorder.
13. **Groups fill only Move money's "Whose money" rows (M13).** An expense still pays from one subsection.

## Decisions made during development

These were decided in PRs and the roadmap's "Decided while building" notes, but weren't in `decisions.md` until this PR (now added there under "Decided while building v1"):

- Income is logged and allocated in one step. A period with nothing to allocate starts at its income entry.
- Spending periods follow ledger order (UUIDv7), not `occurred_on`.
- A recurring subsection's `next_due_date` advances after each payment, like a bill's. This advance is what makes a bill stop being due; "due" isn't computed from expenses.
- A count can turn some gaps into adjustments and leave others open. A gap where there's more money than expected is added to spending money.
- Cross-currency loan repayments in an allocation are set aside in the borrower subsection, and Repay now converts them. Repayments can be split by share lent (the default), biggest balance first, or by hand.
- History links: `entry.replaces_entry_id` for edits and `entry.estimate_cents` for a bill's estimate when paid. Edit is offered for spends, bills, transfers and unexpected money; the rest is undo-only.
- M9–M15 decisions are in the roadmap's milestone sections and summarized in `decisions.md`.
- The monthly review uses the current plan and counts the spending periods that start in the month.
- Imported files (backups, Drive downloads) are checked with SQLite in the worker, not with Zod.
- Sync counts local changes instead of keeping a dirty flag. Uploads are multipart, so the device label travels with the file. The first sync on a device that has data is a conflict.
- Google's sign-in script is loaded lazily, and the token is never stored.
- Removing a spending category archives it. Categories are reordered with buttons, not by dragging.
- M7: corrections sit right after the entry they correct (`(anchor id, id)` ordering). A bill payment stores what it changed, including the raised estimate, so undo restores only values nobody changed since. An edit keeps a payment's side effects. Gap status is per account. A spending week ends at the next paycheck that arrives, and the week Allocate closes is the latest one that started. "No paycheck" is a row in `income_skip`, undone by archiving.
- The calendar export covers paydays and dated bills; monthly dates after the 28th fall on the last day of shorter months.
- M8: the location rule replaces the per-currency balancing rule (`data-model.md`). Transfers never change subsection totals. A placement holds one currency. Archiving an account moves its shares to one account the user picks. New households start placed. Main accounts are created in code, not in the migration. "Kept in" shows only when the currency has more than one account. Spends default to spending money's main account.
