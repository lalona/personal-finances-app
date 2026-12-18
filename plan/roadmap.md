# Roadmap: v1

Dec 1, 2026 · @lalona

**Status: v1 complete (M0–M6 merged, Dec 3, 2026); M7–M18 merged; M19 built (Dec 9, 2026).** What the app does today, and where it differs from these plans, is in [`current-state.md`](./current-state.md).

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

## M4. Moving money and self-loans ✅

**Screens:** MoveMoney, MoveMoneyConvert, Loans, NewLoan, LoanRepay.

- Transfer between locations of the same currency (subsections unchanged).
- Conversion: actual rate saved; the planned money moves too (from a subsection or Unassigned in one currency to one in the other); show the difference vs the planning rate.
- Self-loans: single or several lenders, cross-currency (balance in the lender's currency, reduced by the amount received); repayment split pre-filled with `splitByWeights` by share of principal.

**Done when:** unit tests reproduce the car-repair loan example in `data-model.md` (MXN 10,000 lent, $300 repaid at 18.10, MXN 4,570 owed) and a two-lender split; Playwright covers a conversion and a repayment.

**Decided while building:** a cross-currency repayment in an allocation is set aside in the borrower subsection (an allocation line), and Repay now converts it; spending money can't hold it apart, so a loan borrowed by spending money across currencies is repaid only with Repay now. Repayments can be split by share lent (the default), biggest balance first, or by hand; no lender gets back more than it is owed. A loan's name is optional and defaults to the borrower's.

## M5. History and review ✅

**Screens:** History, EntryDetail, Review.

- History grouped by day with filters; undone and edited entries hidden unless "Show corrections" (renamed "Show undone and edited entries" in M14).
- Entry detail shows its lines and its change history; Edit opens the original form pre-filled and saves a reversal plus a new entry; Undo writes a reversal.
- Monthly review: subsection targets met or behind, bills estimate vs paid, weekly spending per period, totals per category.

**Done when:** editing and undoing keep every balance correct (unit and Playwright tests); the review numbers match a seeded month.

**Decided while building:** two new `entry` columns, `replaces_entry_id` (an edit's link to the entry it replaced) and `estimate_cents` (a bill's estimate when paid). Edit is offered for spends, bills, transfers and unexpected money; paychecks, conversions and loan entries are undo-only, and undoing a paycheck undoes its allocation too. A month's spending weeks are the ones that start in it, and its targets compare what subsections received that month with their contribution × the funding paychecks due that month, using the current plan (the plan isn't versioned). The review offers to raise a bill's estimate only within one currency.

## M6. Settings, backup and sync ✅

**Screens:** Settings, SyncConflict.

- Settings from the mockup: weeks per month, week start, home currency (locked once entries exist), planning rates, spending categories, save and restore backup, calendar (.ics) export, storage status, about.
- Save a backup: share the `.sqlite` file with `navigator.share({ files })`; fall back to a download when `navigator.canShare` says no.
- Restore: check the file is SQLite, its `user_version` is not newer than the app, then replace the database and run migrations.
- Google Drive whole-file sync (see `decisions.md`), behind a `SyncProvider` interface:
  - Sign-in with Google Identity Services (`google.accounts.oauth2.initTokenClient`), scope `https://www.googleapis.com/auth/drive.file`. Keep the access token in memory only.
  - Drive REST v3 with `fetch` (no Google API client library): create a "Simple Financial App" folder and `finances.sqlite` in it, tagged with `appProperties` so another device can find them with `files.list`; download with `alt=media`; upload with `files.update` (`uploadType=multipart`, see below).
  - Sync on open and after changes (debounced) while the token is valid; otherwise the sync chip shows "Tap to sync".
  - Before uploading, read the file's `version`; if it is newer than the version this device last synced, show the conflict dialog instead of uploading.
  - `app_meta` keys: Drive file ID, last synced `version`, last sync time.
- Rename `member.microsoft_account_id` to `sync_account_id` in a new migration (store the Google account's email).
- Wire `VITE_GOOGLE_CLIENT_ID` (already passed by the deploy workflow) into the sign-in; with no client ID set, hide the sync section and keep backups working.

**Before starting M6 (manual):** set up the Google Cloud project and OAuth client by following [`google-drive-setup.md`](./google-drive-setup.md). Put the client ID in `apps/web/.env.local` as `VITE_GOOGLE_CLIENT_ID` and in the repository variable `GOOGLE_CLIENT_ID`.

**Done when:** a Playwright test restores a saved backup; sync logic is unit-tested against a fake Drive provider, including first sync on a new device, the conflict path and an expired token.

**Decided while building:**
- A restored backup or a downloaded Drive copy is checked in the worker before anything is replaced: SQLite header, `PRAGMA quick_check`, the app's tables, `user_version` not newer than the app. This device's `app_meta` is carried over, and then migrations run.
- First sync on a device: with nothing set up, it takes Drive's copy. With data of its own, it shows the conflict dialog instead of replacing either copy.
- Uploads use `files.update` with `uploadType=multipart`, so the device name ("Desktop · Chrome") is saved on the file with the contents. The conflict dialog shows where the newer copy came from.
- Google's sign-in script loads only once sync is connected, or when the pointer or focus reaches "Connect Google Drive". It doesn't load on every launch.
- The token lives in memory only, so each launch starts at "Tap to sync". While the token is valid, sync runs a few seconds after changes and when the app comes back to the foreground.
- Restoring a backup counts as a local change, so sync uploads the restored copy. If Drive is newer, that is a conflict.
- Removing a spending category archives it, and its spends read as Unlabeled. Categories are reordered with Move up / Move down in the category dialog rather than by dragging.
- The calendar export lists each income source's next payday, plus every bill with a next due date (line items and recurring bill subsections). Each repeats on its cadence; monthly dates after the 28th fall on the last day of shorter months.

## M7. Correctness ✅

**Goal:** fix the gaps in [`current-state.md`](./current-state.md) that make numbers wrong, plus editing and archiving accounts. No new concepts.

1. **Corrections count in the week they correct.** Define an entry's *anchor*: itself, except a `reversal` (anchor = the anchor of the entry it reverses) and a replacement (`replaces_entry_id` set: anchor = the anchor of the entry it replaces). Spending periods order entries by `(anchor id, id)` instead of `id`. An edited spend then stays in its original week, its reversal cancels it in that week, and "spent" and "left" agree in every week. Later weeks' carried amounts follow from the same ordering.
   - Done when: unit tests in `packages/core` for editing and undoing a spend from an earlier week (that week's spent changes, this week's spent doesn't, every week's left = carried + available − spent − untracked).
2. **Undoing or editing a bill undoes its side effects.**
   - Store on the expense entry the values it changed: `previous_due_date` (the line item's or subsection's `next_due_date` before it advanced) and `previous_estimate_cents` (when the estimate was raised). New migration.
   - Undo restores them if the current value is still the one this entry set; otherwise leave it and say so in the undo result ("The next due date was changed since; not restored").
   - The "cover from spending money" allocation gets `parent_entry_id` = the expense, so it's undone with it.
   - Edit = undo side effects, then apply the new entry's.
3. **Counting gaps can be resolved later.**
   - A gap's status is computed per account, from whether a non-reversed adjustment exists for that account in that count (stop setting the whole count's status in `undoEntry`).
   - Accounts with an open gap show **Resolve** (account row and Home "Due now"), offering the same choices as the count: untracked spending, add to spending money, or leave open.
4. **Negative Unassigned is shown.** The banner also shows below zero: "You've assigned $X more than your accounts hold", with links to starting balances and to counting.
5. **Missed paychecks stay due.** Due = every planning period after the latest income for that source (and not before the anchor) with no income, oldest first. Allocate pre-fills "Counts for" with the oldest. Add **No paycheck this period**, which records a skip (new table `income_skip`: `id`, `household_id`, `income_source_id`, `period_start`, `created_at`, `archived_at`; undoing a skip archives the row).
6. **Edit and archive accounts.**
   - Edit: name; for cards prepay, cap and payoff weeks. Kind and currency are locked once the account has entries.
   - Archive only at a zero balance. If it's an income's landing account, ask for a new one first (same pattern as archiving an income source).
7. **Self-loan rules in the repository.** `createLoan` checks lender ≠ borrower and that each lender holds the amount; `repayLoan` refuses to pay a lender more than it's owed. Tests for each.

**Done when:** every item has its tests; `current-state.md` "Known gaps" items 1–6, 8 and 9 are removed or updated.

**Decided while building:**
- A bill payment also stores `raised_estimate_cents` (the estimate it set), so undo can tell whether the estimate is still the one this payment set.
- An edit keeps a payment's side effects: the new entry carries the side-effect columns, and the cover stays linked to the first version. Undo follows `replaces_entry_id` back to find it. Edit still doesn't offer the cover or the raise.
- What undo couldn't restore is shown on History after the undo ("Undone. The next due date was changed since; not restored.").
- The count's own `status` is recomputed from its accounts whenever an adjustment is written or undone. Screens read the per-account status.
- A spending week ends at the next paycheck that arrives, not at the next period's, so a week with no paycheck (skipped or missed) doesn't leave the week before it open. The week Allocate closes is the latest one that started.
- "No paycheck this week" is offered on Allocate and on Close week. Skipped periods are listed with Undo on the income source's Edit page.
- Accounts are edited at `/accounts/:id/edit` (NewAccount's form) and gaps are resolved at `/accounts/:locationId/resolve`. Neither screen has a mockup.

## M8. Where the money sits ✅

**Goal:** track each subsection's money per account, with a main account and optional others, suggested moves after a paycheck, and account defaults on bills. Full spec: [`money-locations.md`](./money-locations.md).

**Before starting:** M7 merged (M8 builds on the anchor ordering and on account archiving).

**Done when:** the "Done when" list in `money-locations.md`, and `data-model.md`, the domain spec and `current-state.md` describe the new rule.

**Decided while building:**
- **Transfers never change a subsection's total.** A transfer's subsection lines net to zero per subsection. The spec's card payment fell back to spending money when a subsection's share in the from account was too small. Instead, that subsection's share in the from account goes negative, so it shows as out of place there.
- **Archiving an account moves every share to one account** the user picks ("Keep it in"), not each to its own main. Different targets per subsection would leave the placement unbalanced in some account. Subsections kept in the archived account get the picked account as their main.
- **One placement entry per currency.** An entry holds at most two currencies, and only conversions and loans may hold two.
- **New households start placed** (`household.placed_at` is set when the household is created). Setup ends on Where is your money? (`/placement?setup=1`) only when a currency has more than one account. Starting balances are placed in each subsection's main account first, so it usually already matches.
- **A household from before M8** keeps working as before until it confirms the placement. Home opens `/placement` once per session and shows "Finish setting up where your money is" until it's done. The first placement can't be undone; Fix the split changes it.
- **Main accounts are filled in by the app** (`ensureMainAccounts`) whenever a subsection has none, not by the SQL migration, so the defaults use the same code for old and new data.
- **"Kept in" shows only when the currency has more than one account.** Settings sets spending money's and Unassigned's main accounts.
- **Spends default to spending money's main account.** Bills default to their subsection's, shown as "Checking · main".
- **Done always moves the full amount from Home.** The repository supports a partial amount: the rest stays as a new pending move. The UI doesn't offer it yet.
- Undoing an entry written before the placement places its reversal like a new entry: in the accounts on its location lines, and any rest in spending money.
- Migration `0006` rebuilds `entry` for the new kind. The migration runner turns foreign keys off around migrations and checks them before committing.

## M9. Card payments: prepay vs debt ✅

**Goal:** a credit card's status reflects this week's spending only, and a card payment says what it's for. Today the Spending screen reads the card's whole balance, so debt from before (a starting balance, or debt kept on the card) shows as "borrowed from next week", and the week-close top-up pays the oldest debt first instead of spending money's.

**Rules**
- **Card status comes from spending money's share on the card** (M8 shares), not from the card's balance:
  - spending money's share > 0: **prepaid left**;
  - spending money's share < 0: **borrowed from next week** (and the self-imposed cap applies to this amount);
  - every other subsection's share below zero: **card debt from before**, listed by subsection. It's already covered by that subsection's (or Unassigned's) money elsewhere, so it never touches spending money.
- **Before a household is placed** (`placed_at` NULL) the app can't tell the two apart: the card shows **Owed $X** with no "borrowed" or "prepaid used up" wording, and a link to Where is your money?
- **Week-close top-up** = `prepay − spending money's share on the card` (never negative). It is paid **entirely as spending money's** money (from its share in the paying account). Before placement: `prepay − card balance`, as before.
- **Paying a card** (Move money, to a credit card, once placed) asks **what it's for**:
  - **Prepay this week's spending**: spending money's money. Pre-filled with the top-up above, capped at the amount.
  - **Pay down card debt**: the rest of the amount, split over the subsections that owe on the card (spending money excluded), oldest first (`cardPaymentParts`). Anything beyond what they owe goes to spending money (extra prepay).
  - **Choose whose money** switches to the M8 "Whose money pays it" rows for full control.
  - Each part comes out of that subsection's money in the paying account, like every transfer.
- The card never claims a prepay that wasn't made (see "Decided while building" for the wording).

**Done when**
- Core unit tests: card status (prepaid, borrowed, debt from before, cap on the borrowed part, before placement) and the payment split (prepay part, debt part oldest first, rest to spending money).
- Repository tests: a card with a starting debt and a prepay shows the prepay as prepaid and the starting debt as debt from before; the week-close top-up credits spending money's share only.
- Playwright: pay a card with a starting debt as $100 prepay + $159 debt; the Spending screen shows "$100.00 of $100.00 prepaid left" and the debt from before.
- `data-model.md` ("Card status") and `current-state.md` updated.

**Decided while building:**
- The payment row is labelled **This week's spending** rather than "Prepay": when spending money has borrowed on the card, the same amount first clears that ("Clears the $50.00 spending money borrowed and prepays $100.00").
- Spending money's share at exactly zero reads **"Nothing prepaid on <card>"**, and borrowing shows "Nothing prepaid left", instead of "Prepaid $X used up", which claimed a prepay that may never have been made.
- The account row's cap bar now measures borrowing only, so a card added with a starting debt shows 0% of its cap used; "Pay $X / wk to clear it" still uses everything owed.
- Move money opened from a subsection's **Move** button (a `subsection` in the URL) keeps the M8 "Whose money" rows; the M9 split is the default only for a plain card payment.
- The week-close top-up writes spending money's money only (it used to pay the oldest debt on the card first).

## M10. Placing money without matching to the cent ✅

**Goal:** finishing "Where is your money?" (and Fix the split) no longer requires every account to match exactly. With real data, starting balances were given to subsections without saying where the money was, so every subsection had to be split by hand before Confirm would work, card debt included.

**Rules**
- Confirm needs only each **subsection's split to add up to its balance**.
- Whatever doesn't line up in an account is kept as **Unassigned's money in that account** ("Not sorted yet"). Above zero: money in the account no subsection claims. Below zero: subsections count more there than the account holds. Unassigned's total is unchanged, so Home, the Unassigned banner and the weekly numbers don't change.
- No new subsection role or migration: Unassigned already means "money not tied to a subsection", and its per-account shares carry the differences.
- The account screen labels a negative Unassigned share (outside cards) **Not sorted yet** with a "To sort" badge and "Fix the split"; a positive one **Unassigned · Not tied to a subsection yet**. On a card, Unassigned's negative share stays "Owed on the card" (card debt from before, M9).

**Done when**
- Repository tests: confirming pre-filled splits that don't match places them as they are, with each account's difference in Unassigned there and Unassigned's total unchanged; a subsection whose split doesn't add up is still refused; Fix the split can leave the rest unsorted too.
- Playwright: Fix the split with the emergency fund said to be in an empty Savings → "Confirm, leave the rest unsorted" → Savings shows "Not sorted yet".

## M11. Paying card debt with this week's spending money ✅

**Goal:** a card payment's debt part can be paid with this week's spending money, not only with the money set aside for the debt. In practice the weekly money in the paying account often pays old card debt; recording it as the debt owner's money left weekly spending unchanged and the paying account with a "Not sorted yet" gap.

**Rules**
- Under **Pay down card debt**, **Paid with** offers:
  - **This week's spending money:** spending money goes down by the debt part; the money the debt's owner had set aside for it is freed (for a starting card debt, Unassigned goes up by the same amount).
  - **Money set aside for it:** the debt's owner pays, as in M9. Weekly spending doesn't change.
- **Default:** spending money when the owners have less in the paying account than their part of the payment; otherwise the money set aside for it.
- **Ledger:** the transfer moves spending money's money onto the card (subsection totals unchanged), and a **child allocation** (spending money → each debt owner, held on the card) hands it to the debts. Undoing the payment undoes both. A debt part can't exceed what that owner owes on the card.
- The prepay part and the week-close top-up are unchanged.

**Done when**
- Core: `payDebtWithSpending` tests.
- Repository: $100 prepay + $159 of a starting debt paid with spending money → spending money −$159, Unassigned +$159, $100 prepaid on the card, $256.53 debt from before; undo restores everything; paying more than is owed is refused; without the option, nothing changes from M9.
- Playwright: choosing "This week's spending money" lowers the week's money by the debt part.

## M12. Groups of subsections inside an account ✅

**Goal:** see the total of a few subsections together on an account's screen (Bills: Rent + Electricity + Internet) without changing how the money is planned or recorded.

**Rules**
- A group belongs to **one account** (FCB Main's Bills is not FCB Saving's). A subsection is in **at most one group per account**.
- **Only for seeing a total.** Groups never touch the ledger; the account still adds up to its balance.
- **Spending money and Unassigned are never grouped**; they stay at the bottom, outside any group.
- **Account screen:** groups first (in the order they were made), then ungrouped subsections, then the two pools. A group is a collapsible row, "Bills (2) · $900.00"; it starts closed, and whether it's open is remembered on the device (browser storage, not the database, so it doesn't count as a change to sync).
- A group with no money in the account right now is hidden but kept, so it shows again when money arrives.
- **Tap a subsection** (not the pools): **Add to a group** sheet, choosing an existing group or **New group** with a name (an existing name is reused, ignoring case). In a group already: **Move to another group** or **Remove from group**. The sheet also links to the subsection's own screen (**Open Rent**; added after M12).
- **Inside an open group, Edit group:** rename (unique in the account, ignoring case) or **Remove group** (its subsections are listed on their own again).
- Archiving a subsection takes it out of its groups; archiving an account archives its groups.

**Done when**
- Core: `groupAccountRows` (order, hidden empty groups, pools never grouped, totals) and `parseGroupName`.
- Repository: create and reuse by name, one group per subsection per account, groups belong to their account, pools / other currencies / empty names refused, rename, remove from group, remove group, archiving a subsection or an account; nothing written to the ledger.
- Migration `0007_m12_account_groups` adds `location_group` and `location_group_member`.
- Playwright: group Rent and Electricity into Bills, open it (still open after a reload), rename it, take Rent out, remove the group; the account still matches its balance.

## M13. Pick a group in "Whose money" ✅

**Goal:** a group from M12 works as a shortcut where the app asks whose money moves or pays.

**Rules**
- **Where:** "Whose money" on Move money between accounts (`routes/whose-money.tsx`), which is also what a card payment's "Choose whose money instead" opens. Expense and Log spend pay from one subsection and the shortfall sheet takes money from other accounts, not other subsections, so they have no rows to fill (see "Decided while building").
- **Fill in from a group in {paying account}:** chips for that account's groups with money there, e.g. **Bills · $900.00**. Only the paying account's groups.
- Picking one replaces the rows with the group's subsections, split **in proportion to what each has in the paying account** (`fillFromGroup`, using `splitByWeights`, so the parts add up exactly). Subsections with nothing there are left out.
- **Never more than the group has:** if the amount is bigger than the group's total, each subsection gets all it has and the rest is left unassigned ("Assign the other $X yourself"); Save waits until the rows add up, as before.
- Every row stays editable; changing or adding a row clears the chip.
- It only fills the form: the entry is written one line per subsection, exactly as if typed by hand. History shows the subsections, not the group; undo is unchanged. No ledger or schema change.

**Done when**
- Core: `fillFromGroup` (proportional, exact sum, capped at the group's total, subsections with nothing left out).
- Playwright: $1,000 from Bills ($900) fills $800 + $100 and leaves $100 to assign with Move disabled; $90 fills $80 + $10; edited to $70 + $20 and saved, FCB Saving shows Rent $70 and Electricity $20.

**Decided while building:**
- The plan named expense and the shortfall sheet too. An expense pays from one subsection, and splitting one expense over several subsections would be a ledger change, which M13 ruled out; the shortfall sheet chooses accounts, not subsections. So M13 covers the "Whose money" rows only.
- Filling is capped at the group's money in the paying account, so the shortcut never makes a subsection's share there go below zero.

## M14. Corrections ✅

**Goal:** fix an account's or a card's balance without calling the difference spending. A correction is visible and left unexplained, so it can be sorted out later.

**Rules**
- Each currency gets a third built-in pool, **Corrections** (role `correction`), next to spending money and Unassigned. It's created the first time a correction is saved, can be negative (money missing) or positive (money found), is never grouped and isn't part of the plan.
- **Correct balance** (account screen → `/accounts/:id/correct`): enter the real balance (a card: what's owed now) and an optional note. The difference goes to Corrections, held in that account. Weekly spending and Unassigned don't change; on a card, more owed shows as card debt from before, not borrowed from the week.
- **Count your accounts / Resolve gap:** a third choice for a gap, **Record it as a correction**, next to "Untracked spending" (or "Add it to spending money") and "Leave it open". It's the default for a currency with no weekly paycheck (e.g. MXN, Dad Savings).
- **Ledger:** a correction is an `adjustment` against the Corrections pool instead of spending money (`buildAdjustment({ subsectionId })`), tied to a count: Correct balance records a count of that one account. No new entry kind. Undo reverses it and reopens the count's gap, like any adjustment.
- **History:** corrections show as **Correction** with their note and account ("Statement differs · BOF Credit"). The old "Show corrections" checkbox (undone and edited entries) is renamed **Show undone and edited entries**, and undos are tagged **Undo**, so "correction" means one thing.
- Moving money out of Corrections to a real subsection is M15.

**Done when**
- Core: `buildAdjustment` with `subsectionId`.
- Repository: Correct balance puts the difference in Corrections and leaves spending money and Unassigned alone; a card owing more doesn't change the week; one count with an untracked gap and a correction; undo restores and reopens the gap; Corrections isn't in the plan, can't be grouped, one per currency.
- Migration `0008_m14_corrections` rebuilds `subsection` for the new role (and recreates `v_subsection_balance`); checked against a copy of real data.
- Playwright: correct a card ($415.53 → $465.53 owed) with a note; correct with a count; an MXN account's gap defaults to a correction.

**Decided while building:**
- Reused the `adjustment` kind (with a count) instead of a new `correction` kind, so `entry` didn't need another rebuild; the Corrections pool tells them apart.
- Corrections is created lazily rather than for every currency at once, because a migration can't generate UUIDv7 IDs.

## M15. Add or remove money from subsections ✅

**Goal:** move money between any two subsections or pools inside one account, as needed, and explain a correction later by moving the money it's missing from the subsection that really spent it.

**Rules**
- **Add or remove money** (`/subsections/move`): **In account**, **From**, **To** (with **Swap**), amount, optional note. From and To list every active subsection of the account's currency plus spending money, Unassigned and Corrections, each with what it has in that account.
- Only whose money it is changes: both lines are held in the chosen account, so no account balance changes.
- **Preview:** each side's amount before and after in that account; "This week's spending money goes up/down by $X" when spending money is one side; a warning when the source goes below zero there (allowed, like Unassigned).
- **Opened from:** a subsection's screen (its main account, the subsection in From when it has money there, otherwise in To); the group sheet on an account; and the spending money, Unassigned and Corrections rows on an account screen. Corrections' row pre-fills the amount that clears it.
- **Ledger:** an `allocation` (`buildSubsectionMove`) with both lines held in the account (left unplaced before placement). History shows "Rent → Corrections" with the note; undo puts it back.

**Done when**
- Core: `buildSubsectionMove` (held in one account, unplaced before placement, refuses zero or the same subsection).
- Repository: explain a correction (predial → Corrections clears −1,395.00); never changes account balances; a source can go below zero; undo; refuses the same subsection, another currency, zero; buckets listed subsections first, then the pools.
- Playwright: clear a $10.00 correction from Corrections' row by taking it from Rent; from the subsection screen, move $50 from Rent to spending money (and the swap warning).

**Decided while building:**
- Titled "Add or remove money" (the name of every link to it) rather than "Move between subsections", which didn't fit next to Cancel on a phone.
- A source may go below zero in the account; the screen warns instead of refusing, as with Unassigned.

## M16. Two small fixes ✅

**Goal:** a reliable e2e suite before the feedback milestones add more tests, and a way to log a bill from the subsection it belongs to.

**1. Flaky card-payment test.** `e2e/card-payments.spec.ts` sometimes fails in `setUp`: after **Confirm allocation** it lands on "Close last week" instead of Home ("This week").

- Find the root cause before changing anything. If a real user could hit it, fix the app; only a test-only cause is fixed in the test. No retries, no longer timeouts, no `waitForTimeout`.
- Leads, not conclusions: the test freezes the clock (`page.clock.setFixedTime`), so every entry shares one millisecond and ledger order rests on UUIDv7's counter alone; spending periods order by `(anchor id, id)` and Allocate closes "the latest week that started" (M7); a second submit of Confirm allocation; Home or Allocate reading queries before `useSave`'s invalidation lands.
- Check whether the other specs with a fixed clock share the cause.

**2. Log expense on a subsection's screen.**

- `/subsections/:id` gets a **Log expense** button next to **Add or remove money**. It opens `/expense?pay=sub:<id>`. For a subsection planned from bills, it opens the bill with the earliest next due date (`pay=item:<id>`), or the first bill when none has a date. Each bill row on SubsectionBills also gets **Pay** (`pay=item:<id>`).
- Opened from a subsection, Expense's back arrow and Save return to that subsection's screen (a `from` parameter), not Home.
- Shown for every subsection the Expense screen can pay (its payables list in `db/repo/expenses.ts` is the guide). If that leaves a case unclear, ask.

**Done when**
- `npx playwright test e2e/card-payments.spec.ts --repeat-each=30` passes, and so does the full suite; the cause is written under "Decided while building".
- Playwright: from Rent's screen, Log expense → Expense with Rent picked → save → back on Rent's screen with the payment in its activity. From a bills subsection, Pay on a bill picks that bill.
- Screenshot of the subsection screen with the new button in `plan/mockups`; `screens.md` and `current-state.md` updated.

**Decided while building:**
- **The flaky test was an app bug, not a test bug.** After Confirm allocation, `useSave` refetches every query and then navigates to Spending. React Router runs that navigation as a transition. The refetched Allocate setup then notifies its observers on a timer, which re-renders Allocate synchronously while it is still the current route. The setup now sees this week as started (`closing` is set), so Allocate rendered its redirect to Close week, which replaced the navigation to Spending. On a slow device a real user could hit it: with 8× CPU throttling it happened on every run. Fix: Allocate remembers that it has saved ("leaving", next to M8's "Next: move the money" state) and no longer evaluates the close-week redirect.
- The other leads were ruled out:
  - **Frozen clock:** UUIDv7 keeps a counter within one millisecond, so ledger order still follows creation order. A core test now pins this down.
  - **Double submit:** Confirm is disabled while saving.
  - **Other specs with a fixed clock:** they allocate through the same screen, so the same fix covers them.
- Log expense opens the payable `payKeyForSubsection` picks from the payables list: the bill due soonest, else the first bill (by creation), else the subsection itself. It isn't shown for spending money, Unassigned or Corrections (they aren't payables).
- `from` is the subsection screen's own path (`/subsections/:id` or `/subsections/:id/bills`). Expense accepts only paths under `/subsections/` and falls back to Home. Editing a payment from History still returns to History.

## M17. Report a problem or suggest an idea ✅

**Goal:** people can report a problem or suggest an idea from inside the app, with the diagnostic info attached when they agree, and later see its status and the developer's reply. Reports go to Firebase (Firestore); there is still no server of our own.

**Before starting (manual):** steps 1–4 and 6–7 of [`firebase-setup.md`](./firebase-setup.md). The Firebase web config and the reCAPTCHA site key go in `apps/web/.env.local` and in repository variables.

**Rules**

- **Where:** Settings gets **Help and feedback**: **Report a problem**, **Suggest an idea**, **My reports**. A new error boundary around the routes (and the database gate's error) shows a crash screen with **Report this problem** (pre-filled with the error) and **Copy diagnostic info**.
- **Form** (`/feedback/new?type=problem|idea`), React Hook Form + Zod:
  - **Title** (required, up to 120 characters) and **What happened?** / **What would you like?** (required, up to 5,000).
  - **Email (optional)**, validated when filled. Hint under it: "Without an email we can't follow up with you directly. You can check its status in Settings → My reports."
  - **Include diagnostic info**: on by default for problems, off for ideas. **See what's included** shows the exact text that will be sent.
  - Always sent: app version, database version (`user_version`), browser and OS, installed or in a browser tab, screen width, whether sync is connected.
  - One line above Send: "Sent to the app's developer. Your accounts and amounts aren't sent."
- **Diagnostic log** (`src/lib/diagnostics.ts`):
  - Kept in browser storage (`localStorage`), never in SQLite, so it isn't synced, backed up or counted as a change.
  - A ring buffer of the last 100 events: app start (version), route changes (route pattern only, no query values), saves by name with success or failure (from `useSave`), sync results, migrations run, and errors (`window.onerror`, `unhandledrejection`, worker errors: message and the first stack lines).
  - **Never** amounts, names, notes, emails, account or subsection names, or file contents. Formatting and redaction are pure functions in `packages/core` (`buildDiagnostics`), with the sent text capped at 16 KB, oldest events dropped first.
- **Sending:** behind a `FeedbackSender` interface (`submit(report)`, `getStatuses(ids)`), like `SyncProvider`. The Firebase implementation lives in `src/feedback/firebase.ts`, and the Firebase SDK is imported dynamically only when sending or checking status, never at launch. Prefer `firebase/firestore/lite` if it works with App Check; note the added bundle size in the PR.
- **Data:**
  - `reports/{id}`, with the ID from `newId()`: `type` (`problem` | `idea`; M19 adds `sync_access`), `title`, `body`, `contactEmail` (or null), `appVersion`, `dbVersion`, `platform`, `diagnostics` (or null), `createdAt` (server time).
  - `reportStatus/{id}`: `status` (`received` | `in_progress` | `resolved` | `wont_do`; M19 adds `added`), `reply` (a message to the user, up to 2,000 characters), `updatedAt`. No status document means **Received**.
- **Security rules** (committed in `firebase/firestore.rules` with `firebase.json`):
  - `reports`: create only, with exactly these fields, the right types and sizes, and `createdAt == request.time`. Clients can't read, list, update or delete.
  - `reportStatus`: anyone may `get` one by ID (UUIDv7 IDs aren't guessable); `list` and writes are denied (M18 lets the admin write).
  - App Check is enforced for Firestore in the console once the app sends tokens.
- **Offline:** a report that can't be sent is queued in browser storage and sent when the app is next online; My reports shows it as "Waiting to send".
- **My reports** (`/feedback`): the reports sent from this device (kept in browser storage: ID, type, title, sent at), with their status and reply fetched when the screen opens. It says "Reports sent from this device".
- **Not configured** (no `VITE_FIREBASE_*` variables): the report buttons are hidden; the crash screen keeps Copy diagnostic info. The deploy workflow passes the new variables.
- **Tests never call real Firebase:** Playwright uses a fake sender (e.g. chosen by a build flag in the e2e build). The real one is tested by hand, as with Google sign-in.

**Done when**
- Core: `buildDiagnostics` (event formatting, redaction, 16 KB cap, oldest dropped first) and the shared report schema.
- Unit: the queue (send, fail, retry on next start) and the status merge, against the fake sender.
- Rules tests with `@firebase/rules-unit-testing` against the Firestore emulator (`npm run test:rules`, run in CI): a valid report is created; extra fields, oversized fields, a wrong `createdAt`, reads, lists, updates and deletes are refused; `reportStatus` get works, list and writes are refused.
- Playwright: report a problem with diagnostic info → My reports shows it as Received; suggest an idea with no email; offline → "Waiting to send" → sent after going online; a thrown error shows the crash screen with Report this problem.
- `decisions.md` (Feedback row), `screens.md`, `current-state.md` updated; screenshots of the form, My reports and the crash screen in `plan/mockups`.

**Decided while building:**
- **`firebase/firestore/lite` works with App Check:** it sends the `x-firebase-appcheck` header when App Check is initialized on the same app. The sender chunk (`firebase-*.js`) is 127 kB, 42 kB gzipped, loaded only when sending or checking statuses; the launch bundle doesn't grow by it. In development the debug provider is turned on (`FIREBASE_APPCHECK_DEBUG_TOKEN`).
- **The e2e build picks the fake sender with `VITE_E2E=1`**, set by Playwright's `webServer`. It keeps reports and statuses in `localStorage`; tests set a status by writing `sfa-fake-feedback-status`. The same flag adds the test-only route `/#/e2e/crash`, a screen that throws.
- **Saves are logged by screen, not by name:** `useSave` records `save /accounts/:id/correct ok` or `failed (ErrorName)`. Repository error messages can contain names and amounts, so only the error's name is kept. Other errors are kept as a redacted message and three stack lines. Redaction drops quoted text, emails, UUIDs, URL queries and numbers that look like money (decimals, thousands separators, a currency sign or code, four digits or more); dotted versions (`0.1.0`) and small integers stay.
- **The platform line** reads "Chrome 131 on Android · installed · 412 px wide · sync off" (`describePlatform`). Browser and OS come from the user agent; there is no fingerprinting beyond that.
- **My reports and the queue live in `localStorage` (`sfa-my-reports`)**, not SQLite: they belong to the device, not the household, so they're not synced or backed up. A waiting report keeps its full text until it's sent; a sent one keeps only ID, type, title and dates.
- **Retries and the create-only rules:** a send that fails with a network error counts as an attempt. If a later retry is refused, an earlier attempt must have created the document (the rules allow create only, and the ID is fixed), so the report counts as sent. A report refused on its first attempt shows as "Not sent" and isn't retried.
- **Sending works offline:** TanStack Query pauses mutations and queries while the browser is offline, so the send and My reports use `networkMode: 'always'`. The sender isn't loaded while offline, and a load that takes over 10 seconds counts as offline. Waiting reports are sent at start-up and on the `online` event.
- **The feedback screens sit outside the database gate,** so a problem can be reported when the database won't open. The database version is read when Send is pressed, waiting up to 3 seconds for the database, else null.
- **The crash screen** is the router's `errorElement` on a new root route, and also the database gate's error (title "Your data couldn't be opened"). It shows the redacted error and offers **Report this problem** (pre-fills the title and description), **Copy diagnostic info** (falls back to showing the text when the clipboard is refused) and **Restart the app**.

## M18. Triage page for reports ✅

**Goal:** the developer reads reports, sets their status and writes a reply the user sees in My reports, from a page in the app.

**Before starting (manual):** step 5 of [`firebase-setup.md`](./firebase-setup.md) (Google sign-in in Firebase Auth). The admin entry (`admins/{uid}`) is added after the first sign-in.

**Rules**
- `/admin`: a lazy-loaded route, not linked anywhere in the app. Sign-in with Firebase Auth (Google). The security rules admit only users with a document at `admins/{uid}`, added by hand in the Firestore console; anyone else sees "Not allowed".
- **List:** newest first, filters by type and status, search by title. Each row: type, title, status, created, whether it has an email.
- **Detail:** everything sent, the diagnostic info in a scrollable monospace block with **Copy**.
  - Set the **status** and write the **reply** (both saved to `reportStatus/{id}`).
  - **Notes** for the admin only (`reportNotes/{id}`, admin read and write).
  - **Email** opens `mailto:` with "Re: {title}" when the report has a contact email.
- Rules: the admin may read and list `reports`, and write `reportStatus` and `reportNotes`. `reports` stay immutable, even for the admin.
- The user's My reports shows the new status and reply the next time it opens.

**Done when**
- Rules tests: the admin can read, list and write status and notes; a signed-in non-admin can't; nobody can update a report.
- Playwright with the fake sender: set a report to Resolved with a reply → My reports shows Resolved and the reply.
- Screenshots in `plan/mockups`; `screens.md`, `current-state.md` and `firebase-setup.md` updated.

**Decided while building:**
- **Admins are documents, not UIDs in the rules.** A user is the admin when `admins/{uid}` exists. You only get a UID after the first sign-in, so a list in the rules would need a second rules deploy. The document is added in the console, and nobody can write it from the app. Each signed-in user may read only their own entry, which is how the page knows to show "Not allowed". The rules tests use a test UID.
- **One Firebase app for the sender and the admin page** (`feedback/firebase-app.ts`), with App Check set up once.
- **Size:** the admin page loads only when `/admin` opens (`React.lazy`). It adds Firebase Auth, 73 kB (22 kB gzipped), plus about 12 kB of screens. The shared Firestore chunk is now 145 kB (47 kB gzipped, was 127 kB / 42 kB), because the query functions the admin list uses live there too. The launch bundle includes neither Auth nor Firestore.
- **Behind an `AdminBackend` interface,** like `FeedbackSender`. The e2e build's fake reads the reports the fake sender stored and writes statuses where it reads them, so the Playwright test goes from sending a report to answering it to My reports. The fake signs in instantly. A test makes the user a non-admin by setting `sfa-fake-admin-denied`.
- **Statuses and notes:** the rules check exact fields, the status values, a reply of up to 2,000 characters, notes of up to 10,000, and `updatedAt == request.time`. Nobody may delete a status or a note, and nobody may change a report, the admin included.
- **The list reads every report and every status, then filters on the device** (`filterTriage` in core: type, status, title search, newest first). That's fine at this volume; there's no paging yet.
- **The page sits outside the database gate,** like the feedback screens, and is phone-first like the rest of the app.

## M19. Request sync access ✅

**Goal:** Google Drive sync stays invite-only (the Google app stays in Testing). People who aren't test users can ask for access from the app, and see when they've been added. Google offers no way to read the test-user list, so the developer adds each person in Google Cloud by hand.

**Rules**
- **Settings → Google Drive sync**, when not connected: "Sync is invite-only for now." with **Request access**. It opens the report form as type `sync_access`: **Google email** (required: the Gmail they'll connect with, also used as the contact email) and an optional note. No diagnostic info.
- **When Connect fails** (the sign-in's error callback, or the pop-up closed without a token): "Couldn't connect to Google Drive. If you haven't been invited yet, request access." with the same link.
- **Status:** the request is listed in My reports. The admin page (M18) has **Mark as added** for `sync_access` reports: status `added`, with a default reply "You've been added. Open Settings → Connect Google Drive."
- While this device has a request that isn't `added` yet, opening Settings checks its status; once it is, the sync section says "You've been added" above Connect.
- The admin's manual step (Google Auth Platform → Audience → Test users) goes in `google-drive-setup.md`, including Google's limit on test users while in Testing.

**Done when**
- Rules: `sync_access` reports require an email; `added` is a valid status.
- Playwright with the fake sender: request access → My reports shows it as Received; with status `added`, Settings shows "You've been added".
- `google-drive-setup.md`, `screens.md`, `current-state.md` updated.

**Decided while building:**
- **The request is a report** with type `sync_access`, title "Sync access", the Google email as `contactEmail` and the note as `body` (may be empty). `validateReport` and the rules require the email, allow an empty note, and refuse diagnostics for this type only.
- **Settings has three states while not connected:** "Sync is invite-only for now." with **Request access**; "Access requested" (with a link to My reports) once this device has asked; and "You've been added. Connect Google Drive to start syncing." once the developer has marked it. The middle state isn't in the plan: without it, Settings would keep offering Request access after you'd asked.
- **The check:** `reportQueue.syncAccess()` reads only the latest request's status, and only until it's added. "Added" is then remembered on the device (`added` on the stored report), so later opens don't ask the server. A request turned down (Won't do) or refused by the server counts as none, and can be made again.
- **When Connect fails** and the device isn't connected, the error reads "Couldn't connect to Google Drive. If you haven't been invited yet, request access.", with Google's own message under it. The invite note is hidden then, so request access isn't offered twice. Once added, the error drops the request link.
- **Mark as added** keeps a reply the admin already wrote, else uses the default reply. Do the Google Cloud step first (`google-drive-setup.md`, "Invite someone").
- **The e2e build gets a dummy `VITE_GOOGLE_CLIENT_ID`,** so the Sync section shows in tests. Playwright stubs Google's sign-in script (`accounts.google.com/gsi/client`), whose sign-in window closes without a token. No test calls Google.
- **`added` is a valid status for any report,** not only sync access; the triage page offers it as a button only on sync access requests.

## What's next: v2

From M20 the work is **v2**, a simpler model of locations, buckets and movements built beside v1 in the same app. Its rules are in [`v2/spec.md`](./v2/spec.md). v1 stays as it is until v2 runs the owner's weekly loop.

## M20. v2 core rules ✅

**Goal:** the v2 model as pure, tested TypeScript, with no database and no screens.

- `packages/core-v2` (`@sfa/core-v2`): locations, buckets and movements; movement checks (`validateMovement`), rates from two amounts, reversals, live movements; balances per pair, location and bucket; a location's composition; bucket plans and the weekly amount; planned movements with exceptions; loans.
- `plan/v2/spec.md`: the model, rules, plans, planned movements and loans, groups, counting, screens and the Midnight theme.

**Done when:** unit tests cover the spec's USD and MXN examples to the cent, a currency change, reversals, the weekly amounts from the spec, and a loan repaid weekly; `npm run check` passes.

## M21. v2 database ✅

**Goal:** v2's own database and repositories, with no screens.

- Its own SQLite file, worker and OPFS pool, its own Drizzle schema and migrations folder (`apps/web/drizzle-v2/`, `npm run db:generate:v2`), tracked in its own `user_version`, with an `app_meta` marker.
- Tables: `household`, `location`, `bucket`, `bucket_plan_item`, `bucket_group`, `bucket_group_member`, `loan`, `planned_movement`, `planned_exception`, `location_count`, `movement`, `app_meta`. Triggers refuse `UPDATE` and `DELETE` on `movement`.
- Repositories in `apps/web/src/db-v2/repo` that check with `@sfa/core-v2` and write in one transaction; balances from one grouped query.
- Docs: [`v2/data-model.md`](./v2/data-model.md) and [`v2/current-state.md`](./v2/current-state.md).

**Done when:** repo tests replay the spec's examples against an in-memory SQLite; `npm run check` passes.

**Decided while building:**
- **A separate worker and OPFS pool** (`sfa2-pool`) rather than a second file in v1's pool and worker. v1's worker, client and migrations are untouched, the two can't lock each other's handles, and v2's worker only starts on the first v2 query.
- **Plans live on the bucket** (target columns, plus `bucket_plan_item` for items) rather than in a separate plan table: a bucket has at most one plan.
- **A count must balance to be saved.** v1 let a gap stay open; in v2 the Count screen adds movements until nothing is left, so the repository refuses anything else.
- **Group membership rows are replaced, not archived:** they're links, and a bucket's one group per location is the primary key.
- **A reversal keeps the loan link but not the plan link,** so loans net to zero with `liveMovements` while a plan's occurrence is found done only through a live movement.
- **Weekly amounts count only money in the plan's currency** until planning rates exist in v2 (listed in `todo.md`).

## M22a. v2 shell, theme and first screens ✅

**Goal:** v2 can be opened, set up and used for everyday movements.

- Routes under `#/v2/` with their own layout and database gate; a version switch (v1 Settings → New version → Try the new version; v2 Settings → Go back to the current version), remembered on the device. Opening the app goes straight to v2 once chosen.
- Midnight (default) and Sage themes, applied only while a v2 screen is open; Dark, Light or Follow phone in v2 Settings.
- Screens: Setup, Home (weekly spending card, Add movement, latest movements), Add movement (with the amount arriving between currencies), Locations and New location, Buckets and New bucket (name and kind), Settings.
- Migrations `0001` (the household's home currency and weekly spending bucket) and `0002` (the built-in Spent location).

**Done when:** Playwright switches to v2, sets it up, adds locations, a bucket and movements, sees the weekly spending card, adds a movement between currencies, switches the theme and goes back to v1; the whole suite and `npm run check` pass.

**Decided while building:**
- **The theme is an attribute on `<html>`** (`data-v2-theme`) set by the v2 layout and removed when you leave, so v1's tokens in `index.css` never change. The v1 tokens stay the defaults in `:root`.
- **The version choice lives in `localStorage`** (`sfa2:app-version`), outside both databases; v1's layout redirects `/` to `/v2` when it's set.
- **Setup is one screen**: currency, first account, weekly spending (optional) and the week's first day. It creates a "Weekly spending" bucket with a weekly plan and makes it Home's bucket; Settings can choose another.
- **"Spent" means going to the built-in Spent location** (decided Dec 15, 2026). Setup creates an outside location called Spent (one per currency, `location.system_role = 'spent'`, migration `0002`); it can't be archived or change kind or currency. Home counts what goes from the spending bucket to Spent this week, less undos. Money going anywhere else (a transfer, Dad's account, another outside location) isn't spending; money coming in raises what's left.
- **Bucket targets wait for M22b;** New bucket asks only for a name and a kind.

## M22b. Location and bucket screens ✅

**Goal:** see what each location and bucket holds, plan buckets, and tidy locations with groups.

- Location screen (`/v2/locations/:id`): balance, what's in it by group then bucket with shares, New group and Edit group (name, buckets, remove), Edit location (name; kind and currency while unused) and Archive.
- Bucket screen (`/v2/buckets/:id`): balance per currency, plan summary, the weekly amount, its items, and where its money is. The bucket form (new and edit) sets the plan: by date, repeats, items or none, with its currency; Archive.
- Location and bucket list rows open their screens.

**Done when:** Playwright creates a bucket with items and sees its weekly amount, breaks a location down with a group, and edits and archives a location; `npm run check` and the whole suite pass.

**Decided while building:**
- **Groups are edited in a sheet** on the location screen (no separate route); removing a group keeps its buckets and money.
- **Shares are whole percents** on screen (97%); the data keeps basis points.
- **Saving a bucket opens its screen**, so you see the weekly amount straight away.
- **History, undo and edit move to M22c,** to keep this pull request reviewable.

## M22c. History, undo and edit ✅

**Goal:** see every movement and fix mistakes, without ever changing the record.

- History (`/v2/history`): every movement, newest first, 50 at a time; or one location's (`?location=`) or bucket's (`?bucket=`), linked from their screens. Home's latest movements open their screens and link to See all.
- Movement screen (`/v2/movements/:id`): amounts (and what arrived, between currencies), from, to, date, note, loan, planned and count tags; whether it was undone or is an undo, linking to the other.
- **Undo** writes the same amounts going back. **Edit** (`/v2/movements/:id/edit`) reuses the Add movement form and saves a reversal plus the new movement. Only an original movement that hasn't been undone can be undone or edited.

**Done when:** Playwright edits a movement, undoes it, and sees both kept in history while Home's weekly card goes back to zero; `npm run check` and the suite pass.

**Decided while building:**
- **Undo and edit are dated today,** not on the original date: the record shows when the fix happened, while the new movement in an edit keeps the date you set.
- **History names archived locations and buckets,** so past movements always read in full.

## M23a. Ahead or behind ✅

**Goal:** every bucket with a target says how much to save this week and whether it's ahead or behind.

- Buckets list: "Save $X a week" under each planned bucket, its status under the balance ("No plan" otherwise).
- Bucket screen: Save each week, Status, and what was put in this week.

**Done when:** Playwright creates a weekly bill, sees it behind, puts money in, sees it ahead, spends it and is still ahead; `npm run check` passes.

**Decided while building:**
- **Ahead or behind is per week** (see "Ahead or behind" in `plan/v2/spec.md`). This week's amount is fixed from the balance at the start of the week; what you put in since is compared with it. Paying out to an outside location doesn't count, so paying a bill never puts it behind; lending money out of the bucket does.
- **Repeating dates roll forward by themselves** once passed (`currentDue`), counted from the stored date; nothing is written.

## M23b. Plan a movement and Coming up ✅

**Goal:** plan bills and transfers, see them coming, and record them with the real amount.

- Plan a movement (`/v2/plan`, from Home's Coming up and Add movement's "Plan for later"): name, about how much, from, to, first date, once or every N weeks, months or years, ending never or after a number of times.
- Coming up on Home: what's due in the next two weeks, overdue ones marked "Was due".
- An occurrence (`/v2/coming/:id/:dueOn`): Record it (the movement form, filled in, amount editable), move to another date, skip this time, edit the plan or stop it (`/v2/plans/:id/edit`).

**Done when:** Playwright plans a monthly bill, records it with another amount, and skips a weekly one; `npm run check` passes.

**Decided while building:**
- **Coming up looks two weeks ahead,** with everything overdue.
- **The name is the plan's note,** shown in Coming up; without one, the destination bucket's name.
- **Recording uses the day it shows on,** or today if that's still ahead.
- **Stopping a plan archives it**; occurrences already recorded stay.

## M23c. Loans ✅

**Goal:** lend money from one bucket to another and plan how it's paid back.

- Plan a movement's Loan mode (`/v2/plan?kind=loan`, also "New loan" on Buckets): a name, what's taken (amount, from, to, date, and what arrived across currencies), and how it's paid back (from, to, all at once on a date, or each amount every week or month from a start date, with "4 payments, the last on …").
- The loan screen (`/v2/loans/:id`): still owed, what was taken, planned repayments (linking to Coming up) and repayments made; Record a payment (`/v2/loans/:id/pay`) for one outside the plan.
- Buckets lists open loans; the lending bucket shows "$150.00 lent to Tithe" with the next payment, the borrowing one "Owes …"; Coming up marks repayments as Loan, and an occurrence links to its loan.

**Done when:** Playwright lends $200 paid back $50 a week, records an extra $50, and sees $150 owed, three reminders left, the note on the bucket and the Loan rows on Home; `npm run check` and the suite pass.

**Decided while building:**
- **Paid back defaults to the reverse of taken** (from where it went, to where it came from) until changed by hand.
- **Repayments are planned in the lender's currency,** since what's owed is counted in it; a repayment in another currency can still be recorded by hand.
- **In payments sets the number of payments** from the total and each amount (the last one smaller), so reminders stop on their own; an extra payment lowers the ones left.
- **The name defaults to the lending bucket's**; reminders read "Pay back {name}".

## M24. Count ✅

**Goal:** count what's really in a location and explain any difference with movements. (Groups and the location and bucket screens shipped in M22b.)

- Count (`/v2/count`, from Home and from each of your locations): pick a location; see what the app expects by group and bucket, with shares; type what's really there and the date.
- A difference opens Balance it: movements out of (or into) a bucket there, to (or from) another location in the same currency and a bucket there. The first one follows the difference until you edit it; each new one starts with what's left. Save is enabled only when nothing is left to balance; the count and its movements are saved together.
- The location screen says when it was last counted.

**Done when:** Playwright counts $733 where $770 was expected, splits the $37 into $30 of untracked spending and a $7 correction, and sees the new balance, the date and $30 spent on Home; `npm run check` and the suite pass.

**Decided while building:**
- **The default other side is Spent / Corrections,** created the first time a count needs them. Choosing Spent with the bucket you spent from records untracked spending instead, and it then counts on Home.
- **A count that matches is saved too,** with no movements, so the location shows when it was last counted.
- **Balancing movements are noted "From a count"** and linked to the count (`count_id`).

## M25a. v2 backup and restore ✅

**Goal:** back up v2's data and restore it, kept apart from v1's.

- v2 Settings → Your data: Save a backup (share sheet), Download a backup, Restore from backup. Setup offers the restore too, so a new device can start from a v2 backup.
- v2 backups are named `simple-financial-app-v2-YYYY-MM-DD.sqlite`; v1's keep `simple-financial-app-YYYY-MM-DD.sqlite`.
- Each version refuses the other's file with a message saying where it belongs, and leaves its data alone (`inspectBackup(…, 'v1' | 'v2')`: v1 files have `entry`, v2 files `movement` and the `schema = v2` marker).

**Done when:** Playwright saves a v2 backup, adds a movement, restores the backup (the movement is gone), and has a v1 backup refused; `npm run check` and the suite pass.

**Decided while building:**
- **Restore keeps this device's `app_meta`** (as in v1), so the v2 marker and device rows survive.
- **The share and download helpers moved to `lib/share.ts`,** so v2 can use them without loading v1's database (`lib/backup.ts` re-exports them).

## M26. Bring v1's balances into v2 ✅

**Goal:** start v2 with v1's setup and today's balances, not its history.

- `convertV1ToV2` (`apps/web/src/db-v2/import-v1.ts`) and its command, `npx tsx scripts/v1-to-v2.ts <v1.sqlite> <v2.sqlite> [date]` in `apps/web`, turn a v1 backup into a v2 backup, restored with M25a's restore. See "Bringing v1's balances" in `plan/v2/spec.md`.
- It refuses a v1 household whose money isn't placed, and writes nothing unless every account and every bucket matches v1 to the cent; it prints a summary with notes.

**Done when:** the converter's test turns a made-up v1 household (three accounts, a goal, bills, a weekly save, a loan half repaid, a group) into a v2 file that v2's repositories read with the same balances, loan and reminder; `npm run check` passes.

**Decided while building:**
- **Saves with no due date come with no plan** ("save $X a week" has no v2 plan yet); the summary lists each v1 amount.
- **Bank accounts become Savings when the name says so,** otherwise Checking.
- **The week starts on the spending paycheck's weekday,** and the balances are dated the day before the current week, so they don't count as this week's saving or spending.
- **"From v1" and "Migration" are archived** once used: out of lists, still named in history.
- **A loan drawn before placement** takes its accounts from where the lender's and borrower's money is today.
- **Not brought:** income sources, suggested moves and past counts. A line item with no due date gets the first of next month.

## M27a. Plan from Add movement ✅

**Goal:** plan a future movement from where you add one, without starting over on another screen.

- **Now or later on Add movement.** A "When" switch at the top: **Now** (today's form) or **Later**. Later turns the same form into a plan, keeping what's typed: the amount becomes "About how much", the date becomes "First", and Repeats, Every and Ends appear (as on Plan a movement). The button says "Save plan" and the plan goes to Coming up. This replaces the "Plan for later" link, which opened a blank form.
- **Offer to plan after saving.** After Add movement saves (not after an edit, an undo, recording a reminder or a count), Home shows a small pop-up at the bottom: "Saved." with **Plan one for later** and a close button (×). M27b adds **Cover it later** to it.
  - **Plan** opens Plan a movement filled in with the same from, to, amount and note, first date a month after the movement's date, repeating monthly; change anything before saving.
  - It closes by itself after 6 seconds, stays while it has focus or the pointer is on it, and is announced politely to screen readers. One pop-up at a time; a new save replaces it.
- Plan a movement stays where it is (Coming up's Plan link) and keeps the Loan mode.

**Done when:** Playwright (1) adds a movement with Later and finds it in Coming up, (2) saves a movement, taps Plan in the pop-up, sees the form filled in and saves the plan, and (3) sees the pop-up close with × and, on another save, by itself; `npm run check` and the suite pass.

**Decided while building:**
- **Later starts as Once,** dated whatever the date field says; the name is the movement's note. A plan is in the from location's currency, so Later hides "Amount arriving" (M29 adds currencies).
- **The pop-up is passed to Home with the navigation** (router state), not stored: reloading Home doesn't bring it back. The pop-up's text is just "Saved." so it fits beside its button on a phone.
- **Repeat fields are shared** (`routes/v2/repeat-fields.tsx`) by Plan a movement and Add movement.

## M27b. Cover it later ✅

**Goal:** mark money that left a place now as something to put back later, from another source and maybe another currency. It's not a loan: no bucket owes another. Examples: spends on the Mexican card, covered at month end by sending money from US Checking; money taken from Checking / Mortgage savings, put back next week from Savings / Monthly bills.

- **A cover** is a one-off planned movement (kind `cover`) that puts money back into the place it left: the location and bucket of the movement it covers. It has a due date and a planned source (location and bucket), and shows in Coming up as "Cover {bucket} in {location}".
- **How much:** what the covered movements took out, minus what has come back, in the covered place's currency (MXN for the Mexican card). A cover made on Plan a movement, with no movement behind it, takes an amount you type.
- **Making one:**
  - **On Add movement:** "Cover it later" (a switch under the amount), with the source and the due date. It's saved with the movement.
  - **In the pop-up after saving:** a **Cover it later** button next to Plan one for later. It opens the cover filled in from the movement.
  - **On Plan a movement:** a third mode, "Cover later", next to Bill or transfer and Loan.
- **Adding to an open cover:** when a later movement leaves a place that already has an open cover, the switch and the pop-up offer "Add to the cover due {date}" instead of a new one. That's how a month of card spends adds up to one cover.
- **Recovering:** recording opens the movement form from the source into the covered place. The amount arriving is filled in with what's left, and the amount leaving is typed exactly when the currencies differ; the rate comes from the two. A partial recovery leaves the rest due; the cover is done once what's left reaches zero. Undoing a covered movement or a recovery updates what's left.
- **Data:** `planned_movement` gains `kind` (`plan` or `cover`) and `expected_currency` (existing plans get their from location's currency); a new table `planned_cover` (`household_id`, `planned_id`, `movement_id`, `created_at`) links a cover to the movements it covers. A recovery is a movement with `planned_id` set, as for any plan.

**Done when:** Playwright spends twice from an MXN card and adds both to one cover (the pop-up offers the open one the second time), records the recovery from a USD account by typing the USD amount, and sees the cover done and the card back where it was; a cover from Checking / Mortgage savings recovered from Savings / Monthly bills in two parts; unit tests for what's left, partial recoveries and undo; `npm run check` and the suite pass.

**Decided while building:**
- **The switch sits below the date and note,** not under the amount, so the cover fields don't push the rest of the movement down.
- **A cover has no Edit plan;** it can be moved, skipped ("Don't cover it") or removed. Plan a movement's Cover later only joins an open cover when it starts from a movement.
- **A cover's amount is in the covered place's currency** (`expected_currency`). Recording one in the same currency fills in the amount leaving; across currencies it fills in the amount arriving and leaves the amount leaving to type.
- **The pop-up has two rows** (text and ×, then Plan one for later and Cover it later), and says "Saved, with a cover." without the cover button when the switch already covered it.

## M28. Buckets by location ✅

**Goal:** each location lists the buckets kept in it, and Add movement only offers those.

- **Data:** a new table `location_bucket` (`household_id`, `location_id`, `bucket_id`, `sort_order`, `created_at`, `archived_at`): "this bucket is kept here". A bucket can be kept in several locations, and a location can keep many buckets. The migration links every bucket to each of your locations where it has had money, so nothing goes missing.
- **Where you set it:**
  - The location screen: "Buckets kept here", with "Keep another bucket here" and a way to stop keeping one.
  - New location: "Buckets kept here".
  - New / Edit bucket: "Kept in", a list of your locations to tick.
- **Add movement** (and Edit movement, Plan a movement, the Loan form and Count): once a location is chosen, its bucket list shows only the buckets kept there, plus Unassigned, plus any bucket that still holds money there. A last option, "Another bucket…", shows the rest; saving with one of them keeps it in that location from then on. Changing the location clears a bucket that isn't kept in the new one. Outside locations (Work, Spent) list every bucket, since that side isn't your money.
- **Rules:** Unassigned is kept everywhere and can't be removed. A bucket can't stop being kept where it still holds money (move the money first); stopping archives the link.

**Done when:** Playwright keeps two buckets in one location and one in another, sees Add movement offer only the right ones as the location changes, picks "Another bucket…" and sees it kept there afterwards, and is refused when removing a bucket that holds money; the migration test links existing buckets from their history; `npm run check` and the suite pass.

**Decided while building:**
- **Using a bucket keeps it,** through a database trigger (`movement_keeps_buckets`): any movement on one of your locations keeps its bucket there (again, if it had stopped), whichever screen wrote it. That's how "Another bucket…" sticks, and why the v1 converter's files come with their buckets kept.
- **Setup keeps Weekly spending in the first account.**
- **The bucket picker does the filtering** (`BucketSelect` with `locationId`), so every form that picks a bucket for a location gets it: Add movement, Edit movement, Plan a movement, the Loan form, Count and covers. A form opened with a bucket that isn't offered still shows it.
- **Change, not one at a time:** the location screen edits "Buckets kept here" in one dialog of checkboxes.

## M29. Loans and plans in any currency ✅

**Goal:** plan an amount in any currency, and type the exact amount in the source currency on the day it happens. (Covers get this in M27b; here it reaches bill and transfer plans and loans.)

- **Any currency for a plan's amount.** Plan a movement, a loan's repayments, and Add movement's Later get a currency next to "About how much", defaulting to the from location's. For example, "Pay back USD 200" from an MXN account.
- **Recording.** A reminder whose currency isn't the from location's opens the movement form with the amount arriving filled in, when that's the destination's currency, and the amount leaving empty. You type what really left the source account that day, and the rate comes from the two amounts, as for any movement between currencies.
- **Loans.** The rule that repayments must be planned in the lender's currency goes. What's owed still counts in the lender's currency, from what arrives. Reminders stop at what's left when they're in the lender's currency; in another currency they show the planned amount until the loan is repaid.
- **Data:** `planned_movement.expected_currency` from M27b, now offered on every plan.

**Done when:** Playwright plans a USD repayment from an MXN location, records it by typing the MXN amount, and sees what's owed drop by the USD that arrived; `npm run check` and the suite pass.

**Decided while building:**
- **"Any currency" means either side's:** a plan's amount is in the from or the to location's currency (`Amount in: MXN (leaving) / USD (arriving)`, shown only when they differ). An amount in a third currency couldn't be filled in on either side when recording, so it's refused.
- **Loans default to the lender's currency** when the way back can use it. In another currency, "All at once" asks about how much, and "In payments" repeats until the loan is repaid (no count, since it can't be worked out from the total).
- **Record a payment on a loan** fills in the side in the loan's currency, so paying from MXN fills in the USD arriving.

## M30. v2 Google Drive sync ✅

**Goal:** sync v2 between devices, apart from v1.

- v2 syncs its own file, `finances-v2.sqlite`, in the same "Simple Financial App" folder as v1's `finances.sqlite`, tagged `sfaRole = database-v2` (v1's is `database`); each version finds, reads and writes only its own.
- v2 Settings → Sync: connect Google Drive, status, Sync now (or Sign in to sync), Sign out; the conflict dialog (save a backup then use Drive's copy, use Drive's copy, keep this device's, decide later).
- Setup → "Get my data from Google Drive": a new device connects and takes Drive's copy instead of starting fresh.
- Same engine and rules as v1 (decisions.md): pull first, never overwrite a newer copy, sync on open, a few seconds after each change and when the app comes back.

**Done when:** unit tests show each version finds, names and creates only its own file in the shared folder, and v2's sync state lives in v2's `app_meta`; Playwright sees v2's Sync section and Setup's Drive option; `npm run check` and the suite pass.

**Decided while building:**
- **One controller per database** (`sync/create-controller.ts`): v1's in `sync/controller.ts` (same exports as before), v2's in `sync/v2.ts`, each with its own Google sign-in, state and Drive file. The factory loads neither database, so v2's sync never touches v1's.
- **v2's sync state** uses the same `app_meta` keys as v1's, in v2's own file; restore keeps them, and v2's restore check refuses a v1 file from Drive.
- **v2 sync starts with the first v2 screen,** so v1-only users don't load it.
- **Access is the same:** sync is invite-only for both versions (M19); v2 links to the request in v1's feedback.

## M31. Making v2 the default ✅

**Goal:** the app opens in v2; v1 stays reachable from Settings and keeps its data, backups and Drive file.

- A device that never chose a version opens v2. One that chose the previous version (v2 Settings → **Use the previous version**) keeps opening v1, until v1 Settings → **Use the new version**.
- Wording: v1 is "the previous version" in v2; v1's button reads "Use the new version".

**Done when:** Playwright opens a fresh device into v2's setup, switches to the previous version and sees it stick across a reload, and switches back to v2 with its data; `npm run check` and the suite pass.

**Decided while building:**
- **Only the choice changed:** `getAppVersion` now falls back to v2, and `AppLayout` sends `/` to `/v2` unless the device chose v1. v1's routes, database, backups and Drive sync are untouched, and v1's sync keeps running for an account connected in v1.
- **Tests start where they were written:** Playwright's default browser state (`e2e/state/v1.json`) chooses the previous version, so v1 tests open v1 and v2 tests switch as before; `e2e/v2-default.spec.ts` starts from a fresh device.

## M32. Repeating covers ✅

**Goal:** cover a place every week, month or year without making a new cover each time: the Mexican card covered every month from US Checking.

- Plan a movement → Cover later → **Repeats** (Once, Weekly, Monthly, Yearly, every how many). A repeating cover takes no amount: each period covers what left the place since the previous due date, minus what came back in (a refund), by its due date ("First due" for the first).
- Coming up shows each period's cover with what's left; its screen says which days it covers ("for what left Dec 1 to Dec 31"), and offers Record it, Move, Don't cover it (this period) and Stop this cover.
- On a place with a repeating cover, Add movement shows "Covered by itself" instead of the Cover it later switch, and the pop-up says "Saved. It's covered by itself." without the cover button.

**Done when:** core tests cover periods, refunds, recoveries, one-off overlap, undo, skip and move; a repository test covers a month of MXN card spends recovered from USD; Playwright makes a weekly cover, spends twice with no switch, and puts the $50 back; `npm run check` and the suite pass.

**Decided while building:**
- **Everything that left the place counts, by itself** (asked): no switch on each spend. What came back in lowers it; the cover's own recoveries don't, and a spend covered by a one-off cover isn't counted again.
- **No migration:** a repeating cover is a `cover` plan with `repeat` set. Its `expected_amount` is 1 only to fill the column (it must be above 0); each period's amount is computed (`repeatingCoverOccurrences` in core).
- **A period runs from the day after the previous due date** to its own due date, so the first one covers the cycle before "First due".
- **One-off covers can't join a repeating one;** the pop-up and the switch offer covers only for places without one.


## M33. Saved movements (shortcuts) ✅

**Goal:** a movement you make often (groceries, gas, paying the MX card) is a tap away, and the ones that come round on a schedule show on Home when they're due.

A saved movement (a shortcut) is a movement without a date: a name, from (location and bucket), to (location and bucket), a note and, optionally, an amount. It never touches the ledger and never shows in Coming up. Using one only fills Add movement; you always check it and tap Save.

**Saving one**
- Add movement: "Save as shortcut" under the form opens New shortcut with what's typed; saving goes back to Add movement with what was typed and the new shortcut chosen.
- The pop-up after saving a movement: "Save as shortcut" (not shown when the movement came from one). The name starts as the note.
- Settings → Shortcuts → New shortcut.
- **Amount is optional:** "Keep this amount" is off by default; left off, the amount is typed each time.

**Where it shows** (chosen per shortcut; every shortcut is in Add movement's chips)
- **Add movement** (the default): only there.
- **Always on Home**: also a chip on Home, under Count.
- **On a schedule**: on Home from a first day, repeating daily, weekly, monthly or yearly, every how many. It stays on Home for **Days on Home** days (1 by default, never past the next time), until it's used or put off with **Not now** (the × on its chip).

**Using one**
- A chip opens Add movement filled in, with the cursor in the amount when it isn't kept. Covers behave as usual.
- If its location or bucket has since been archived, the rest is filled in and that field is left to choose.

**Managing them:** Settings → Shortcuts: edit (name, places, amount, where it shows), move up or down (the order of the chips), archive. Archived, never deleted.

**Done when:** ✅ core tests cover when a scheduled shortcut shows (days, weeks, months, years, intervals, days on Home, the next time, used, Not now); repository tests cover saving, ordering, archiving, an archived location and Home's list, with undo; Playwright saves shortcuts from the pop-up and from Add movement, uses them, and sees scheduled ones on Home until Not now or used; docs updated; `npm run check` and the suite pass.

**Decided while building:**
- **Days on Home** is set per shortcut, 1 by default (asked).
- **"Not now" stays on the device** (asked): `localStorage` key `sfa2:shortcut-not-now`, id → the date of the time put off.
- **"Used" comes from the movements:** `movement.saved_movement_id` (migration 0005, which also adds `saved_movement`). A movement dated from that time until the next one counts; undoing it brings the chip back.
- **A schedule is a first day plus a repeat**, like plans, rather than a list of weekdays: "every Friday" is a weekly one starting on a Friday. Several weekdays would be several shortcuts; we can add a weekday picker later if that's awkward.
- **A kept amount is in the from location's currency;** if a shortcut's from location changes currency (it can't once used), the amount isn't filled.

**Later, not in M33:** suggesting shortcuts from movements you repeat ("You've made this 4 times; save it?").

## M33a. Choose whether a shortcut is in Add movement ✅

**Goal:** a shortcut that's only for Home (rent on the 1st) doesn't crowd Add movement's chips.

- New shortcut / Edit shortcut: **Show in Add movement** (on by default), and **On Home**: No, Always or On a schedule. A shortcut must show in at least one place ("Show it in Add movement or on Home").
- Settings → Shortcuts says where each shows ("Add movement · on Home every month, for 1 day", "Always on Home").
- Opening one from Home still fills Add movement; only the chips row leaves it out.
- Data: migration 0006 adds `saved_movement.in_add_movement` (default true, so every M33 shortcut stays as it was). `show_on` keeps its values; `add` now reads "not on Home".

