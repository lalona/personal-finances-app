# Screens

Every v1 screen, the route it lives at, and the milestone that builds it. The images in [`mockups/`](./mockups) are rendered from the design canvas ("Simple Financial App — v1 screens", Claude Design, owned by @lalona). They use realistic sample data that is consistent across screens; the numbers are illustrations, not test fixtures, unless a test says otherwise.

How to use the mockups:

- Match layout, hierarchy, copy and states. Copy in the mockups is the intended UI text.
- Use the design tokens in `apps/web/src/index.css` (they come from the mockups) instead of hex values.
- Phone first: the mockups are 390 px wide. Desktop comes later.
- Where a mockup and the domain spec or data model disagree, the docs win. Point out the mismatch in the PR.

Routes are hash URLs (`/#/spending`). `:id` params are UUIDv7 strings.

## Home and weekly spending

| Mockup | Route | Milestone | Notes |
| --- | --- | --- | --- |
| [Main](./mockups/Main.png) | `/` | M3 | Spending card, Unassigned banner, "Due now" list, balances per currency, subsections preview, Manage grid (Income, Subsections, Accounts, Self-loans, History, Settings). Sync chip → Settings |
| [Spending](./mockups/Spending.png) | `/spending` | M3 | State: on track. Other states below are the same screen |
| [SpendingPrepaid](./mockups/SpendingPrepaid.png) | `/spending` | M3 | Card prepay used up |
| [SpendingBorrowing](./mockups/SpendingBorrowing.png) | `/spending` | M3 | Over budget, borrowing from next week |
| [SpendingNotStarted](./mockups/SpendingNotStarted.png) | `/spending` | M3 | This period's paycheck not allocated yet |
| [SpendingEmpty](./mockups/SpendingEmpty.png) | `/spending` | M3 | No spends logged |
| [LogSpend](./mockups/LogSpend.png) | `/spending/log` | M3 | Amount-only spend saves in two taps |
| [Unassigned](./mockups/Unassigned.png) | `/unassigned` | M3 | Split unassigned money: spending, top up a subsection, repay a loan |

## Core flows

| Mockup | Route | Milestone | Notes |
| --- | --- | --- | --- |
| [WeekClose](./mockups/WeekClose.png) | `/allocate/:incomeSourceId/close-week` | M3 | Step 1 of allocating the spending-period paycheck: leftover |
| [WeekCloseOver](./mockups/WeekCloseOver.png) | same | M3 | Overspent week |
| [Allocate](./mockups/Allocate.png) | `/allocate/:incomeSourceId` | M3 | Proposal by priority, editable amounts, loan repayment line. M7: "Counts for" starts at the oldest period still due; "No paycheck this week" (also on WeekClose) marks a period as having no income |
| [AllocateLight](./mockups/AllocateLight.png) | same | M3 | Paycheck below the minimum; "Keep for spending first" |
| [Expense](./mockups/Expense.png) | `/expense` | M3 | Bill payment with variance vs the estimate |
| [ExpenseForeign](./mockups/ExpenseForeign.png) | same | M3 | Paid in another currency: both amounts, implied rate |
| [Reconcile](./mockups/Reconcile.png) | `/reconcile` | M3 | Count every account; differences become adjustments |
| ResolveGap (no mockup) | `/accounts/:locationId/resolve` | M7 | An account whose latest count left a gap open: the count's choices (untracked spending, add to spending money, leave open). From the account row and Home's "Due now" |
| [LogUnexpected](./mockups/LogUnexpected.png) | `/income/unexpected` | M3 | Unexpected money lands in Unassigned |

## Manage

| Mockup | Route | Milestone | Notes |
| --- | --- | --- | --- |
| [IncomeSources](./mockups/IncomeSources.png) | `/income` | M2 | |
| [NewIncome](./mockups/NewIncome.png) | `/income/new` | M2 | |
| [EditIncome](./mockups/EditIncome.png) | `/income/:id` | M2 | Includes "Sets the USD spending week" and archiving |
| [Subsections](./mockups/Subsections.png) | `/subsections` | M2 | Grouped by funding income source; drag to reorder priority |
| [Subsection](./mockups/Subsection.png) | `/subsections/:id` | M2 | Detail and its history |
| [SubsectionBills](./mockups/SubsectionBills.png) | `/subsections/:id/bills` | M2 | Line items |
| [NewSubsection](./mockups/NewSubsection.png) | `/subsections/new` | M2 | |
| [EditSubsection](./mockups/EditSubsection.png) | `/subsections/:id/edit` | M2 | Locked fields, archive rules |
| [NewLineItem](./mockups/NewLineItem.png) | `/subsections/:id/bills/new` | M2 | |
| [EditLineItem](./mockups/EditLineItem.png) | `/subsections/:id/bills/:lineItemId` | M2 | |
| [Accounts](./mockups/Accounts.png) | `/accounts` | M2 | "Move money" → M4 |
| [NewAccount](./mockups/NewAccount.png) | `/accounts/new` | M2 | Card prepay and cap |
| EditAccount (no mockup; NewAccount's form) | `/accounts/:id/edit` | M7 | Name and card settings; type and currency locked once it has entries. Archive at a zero balance, choosing where income that lands here lands next |
| [MoveMoney](./mockups/MoveMoney.png) | `/move` | M4 | Between accounts |
| [MoveMoneyConvert](./mockups/MoveMoneyConvert.png) | `/move?mode=convert` | M4 | Change currency; planned money moves too |
| [Loans](./mockups/Loans.png) | `/loans` | M4 | |
| [NewLoan](./mockups/NewLoan.png) | `/loans/new` | M4 | |
| [LoanRepay](./mockups/LoanRepay.png) | `/loans/:id/repay` | M4 | Several lenders: split pre-filled by share of principal |

## History, settings and setup

| Mockup | Route | Milestone | Notes |
| --- | --- | --- | --- |
| [History](./mockups/History.png) | `/history` | M5 | Filter chips, grouped by day |
| [EntryDetail](./mockups/EntryDetail.png) | `/history/:entryId` | M5 | Edit = reversal + new entry; Undo = reversal |
| [Review](./mockups/Review.png) | `/review/:yyyy-mm` | M5 | Targets met, bills vs estimates, weekly spending |
| [Settings](./mockups/Settings.png) | `/settings` | M6 | Plan settings, planning rates, spending categories, backup and restore, calendar export, Google Drive sync (hidden without a client ID), storage status, about |
| [SyncConflict](./mockups/SyncConflict.png) | dialog over any screen | M6 | Whole-file sync conflict (Google Drive) |
| [SetupBasics](./mockups/SetupBasics.png) | `/setup/basics` | M2 | First run: step 1 of 4 |
| [SetupAccounts](./mockups/SetupAccounts.png) | `/setup/accounts` | M2 | Step 2 |
| [SetupSubsections](./mockups/SetupSubsections.png) | `/setup/subsections` | M2 | Step 3 |
| [StartingBalances](./mockups/StartingBalances.png) | `/setup/balances` | M2 | Step 4; also reachable later per currency |
