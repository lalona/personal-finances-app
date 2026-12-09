# Screens

Every v1 screen, the route it lives at, and the milestone that builds it. The images in [`mockups/`](./mockups) are rendered from the design canvas ("Simple Financial App — v1 screens", Claude Design, owned by @lalona), except those listed under M9–M15, which are screenshots of the built app (Playwright, Pixel 7). They use realistic sample data that is consistent across screens; the numbers are illustrations, not test fixtures, unless a test says otherwise.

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
| EditSpend (no mockup; LogSpend's form) | `/spending/log/:entryId` | M5 | Edit from History (`?from=history` returns there). Saving writes a reversal plus the new spend |
| [Unassigned](./mockups/Unassigned.png) | `/unassigned` | M3 | Split unassigned money: spending, top up a subsection, repay a loan |

## Core flows

| Mockup | Route | Milestone | Notes |
| --- | --- | --- | --- |
| [WeekClose](./mockups/WeekClose.png) | `/allocate/:incomeSourceId/close-week` | M3 | Step 1 of allocating the spending-period paycheck: leftover |
| [WeekCloseOver](./mockups/WeekCloseOver.png) | same | M3 | Overspent week |
| [Allocate](./mockups/Allocate.png) | `/allocate/:incomeSourceId` | M3 | Proposal by priority, editable amounts, loan repayment line. M7: "Counts for" starts at the oldest period still due; "No paycheck this week" (also on WeekClose) marks a period as having no income |
| [AllocateLight](./mockups/AllocateLight.png) | same | M3 | Paycheck below the minimum; "Keep for spending first" |
| [Expense](./mockups/Expense.png) | `/expense` | M3 | Bill payment with variance vs the estimate. M16: `?pay=sub:<id>` or `pay=item:<id>` picks what's paid; `from=/subsections/<id>` makes Back and Save return to that subsection |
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
| [Subsection](./mockups/Subsection.png) | `/subsections/:id` | M2 | Detail and its history. M16: **Log expense** next to Add or remove money ([screenshot](./mockups/SubsectionLogExpense.png)), for subsections Expense can pay |
| [SubsectionBills](./mockups/SubsectionBills.png) | `/subsections/:id/bills` | M2 | Line items. M16: **Pay** on each bill; Log expense opens the bill due soonest ([screenshot](./mockups/SubsectionBillsPay.png)) |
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
| [EntryDetail](./mockups/EntryDetail.png) | `/history/:entryId` | M5 | Edit = reversal + new entry; Undo = reversal. Edit opens the original form: a spend at `/spending/log/:entryId?from=history`, a bill at `/expense?edit=:entryId`, a transfer at `/move?edit=:entryId`, unexpected money at `/income/unexpected?edit=:entryId` |
| [Review](./mockups/Review.png) | `/review/:yyyy-mm` | M5 | Targets met, bills vs estimates, weekly spending |
| [Settings](./mockups/Settings.png) | `/settings` | M6 | Plan settings, planning rates, spending categories, backup and restore, calendar export, Google Drive sync (hidden without a client ID), storage status, about |
| [SyncConflict](./mockups/SyncConflict.png) | dialog over any screen | M6 | Whole-file sync conflict (Google Drive) |
| [SetupBasics](./mockups/SetupBasics.png) | `/setup/basics` | M2 | First run: step 1 of 4 |
| [SetupAccounts](./mockups/SetupAccounts.png) | `/setup/accounts` | M2 | Step 2 |
| [SetupSubsections](./mockups/SetupSubsections.png) | `/setup/subsections` | M2 | Step 3 |
| [StartingBalances](./mockups/StartingBalances.png) | `/setup/balances` | M2 | Step 4; also reachable later per currency |

## Where the money sits (M8)

See [`money-locations.md`](./money-locations.md). These change existing screens, except AccountDetail and WhereIsMoney.

| Mockup | Route | Milestone | Notes |
| --- | --- | --- | --- |
| [M8Home](./mockups/M8Home.png) | `/` | M8 | Suggested moves in "Due now", grouped by destination, Done / Skip per subsection. Before the one-time placement: "Finish setting up where your money is" |
| [AllocateMoves](./mockups/AllocateMoves.png) | `/allocate/:incomeSourceId` | M8 | After confirming, when money landed outside a main account: "Next: move the money", then Go to Home |
| [SubsectionPlaces](./mockups/SubsectionPlaces.png) | `/subsections/:id` | M8 | "Where it is": split by account, out-of-place money with Move (opens `/move` pre-filled) |
| [EditKeptIn](./mockups/EditKeptIn.png) | `/subsections/new`, `/subsections/:id/edit` | M8 | "Kept in" and "Also keep money in"; shown when the currency has more than one account. `#kept-in` jumps to it |
| [AccountDetail](./mockups/AccountDetail.png) | `/accounts/:id` | M8 | What's in it, by subsection; Move money; Fix the split. From "What's in it" on the account row |
| [ExpenseShortfall](./mockups/ExpenseShortfall.png) | sheet over `/expense` and `/spending/log` | M8 | Paying from an account where the subsection has too little |
| [MoveCardPayment](./mockups/MoveCardPayment.png) | `/move` | M8 | Whose money moves / pays it, pre-filled. Also takes `from`, `to`, `amount`, `subsection` in the URL |
| [WhereIsMoney](./mockups/WhereIsMoney.png) | `/placement`, `/placement?currency=XXX`, `/placement?setup=1` | M8 | One-time placement for data from before M8; last setup step when a currency has more than one account; Fix the split for one currency |
| Settings (no new mockup) | `/settings` | M8 | "Main accounts": spending money's and Unassigned's, per currency with more than one account |

## Card payments, placement, account groups, corrections and subsection moves (M9–M15)

These change existing screens. Their images are screenshots of the built app, taken with the same sample data as the Playwright tests.

| Mockup | Route | Milestone | Notes |
| --- | --- | --- | --- |
| [CardPaymentPaidWith](./mockups/CardPaymentPaidWith.png) | `/move` (to a credit card) | M9, M11 | **What is this payment for?** "This week's spending" (prepay, pre-filled with the top-up) and "Pay down card debt" (the rest, over the subsections that owe on the card, oldest first). M11: **Paid with**, "This week's spending money" or "Money set aside for it". "Choose whose money instead" opens the M8 rows |
| Spending, Home (no new mockup) | `/spending`, `/` | M9 | The card tile reads spending money's share on the card: "$X of $Y prepaid left", "Nothing prepaid on …", "$X borrowed from next week", and "$X card debt from before, already set aside" |
| WeekClose (no new mockup) | `/allocate/:incomeSourceId/close-week` | M9 | Card payment suggestion = prepay − spending money's share on the card |
| [WhereIsMoneyUnsorted](./mockups/WhereIsMoneyUnsorted.png) | `/placement`, `/placement?currency=XXX` | M10 | Accounts don't have to match: **Confirm, leave the rest unsorted** |
| [AccountNotSorted](./mockups/AccountNotSorted.png) | `/accounts/:id` | M10 | A negative Unassigned share is **Not sorted yet** with a "To sort" badge; a positive one is Unassigned, "Not tied to a subsection yet" |
| [AccountGroups](./mockups/AccountGroups.png) | `/accounts/:id` | M12 | Groups as collapsible rows with their total ("Bills (2) $900.00"), then ungrouped subsections, then spending money and Unassigned. Edit group inside an open group |
| [AddToGroup](./mockups/AddToGroup.png) | sheet over `/accounts/:id` | M12 | Tap a subsection: **Open {subsection}** and (M15) **Add or remove money** links, existing groups or **New group**. In a group already: "Move to another group", **Move to group**, **Remove from group** |
| [WhoseMoneyGroup](./mockups/WhoseMoneyGroup.png) | `/move` | M13 | "Whose money moves" / "Whose money pays it": **Fill in from a group in {account}** chips; the rows fill in proportion to what each has there and stay editable |
| [CorrectBalance](./mockups/CorrectBalance.png) | `/accounts/:id/correct` | M14 | "Real balance" (a card: "Owed on the card now") and a note; the difference goes to Corrections. Opened from **Correct balance** under the account's balance |
| [AccountCorrections](./mockups/AccountCorrections.png) | `/accounts/:id` | M14 | **Correct balance** link; Corrections row, "Not explained yet", listed with the built-in pools |
| [CountCorrection](./mockups/CountCorrection.png) | `/reconcile`, `/accounts/:id/resolve` | M14 | Third gap choice **Record it as a correction**; the default in a currency with no weekly paycheck |
| [MoveBetween](./mockups/MoveBetween.png) | `/subsections/move?account=&subsection=&from=&to=&amount=` | M15 | **Add or remove money**: In account, From, Swap, To, amount, note; preview of both sides and of weekly spending. Opened from a subsection's screen, the group sheet, and the pool rows on an account (Corrections pre-fills what clears it) |
| [EditGroup](./mockups/EditGroup.png) | sheet over `/accounts/:id` | M12 | Rename, or **Remove group** (its subsections are listed on their own again) |
| Settings (no new mockup) | `/settings` | — | **Download a backup**: saves the `.sqlite` file straight to downloads, next to "Save a backup" (share sheet) |

## Help and feedback (M17–M19)

These screens work without the database (they sit outside the database gate). Hidden when the build has no Firebase configuration.

| Screen | Route | Milestone | Notes |
|---|---|---|---|
| Settings (no new mockup) | `/settings` | M17 | **Help and feedback**: Report a problem, Suggest an idea, My reports |
| [FeedbackReport](./mockups/FeedbackReport.png) | `/feedback/new?type=problem\|idea` | M17 | Title, **What happened?** / **What would you like?**, Email (optional), **Include diagnostic info** (on for problems), **See what's included** with the exact text, "Sent to the app's developer…" above Send |
| [FeedbackMyReports](./mockups/FeedbackMyReports.png) | `/feedback` | M17 | "Reports sent from this device": title, type and date, status (Waiting to send, Not sent, Received, In progress, Resolved, Won't do) and the developer's reply |
| [AdminReports](./mockups/AdminReports.png) | `/admin` | M18 | Not linked from the app. **Sign in with Google**, then the reports: filters by type and status, title search; each row has title, status, type, date and "Has email" |
| [AdminReport](./mockups/AdminReport.png) | `/admin/:id` | M18 | Everything sent; **Email** (a `mailto:` reply "Re: {title}"); diagnostic info with **Copy**; **Answer**: status and the reply shown in My reports; **Notes** only the admin sees |
| [AdminNotAllowed](./mockups/AdminNotAllowed.png) | `/admin` | M18 | A signed-in account without an `admins/{uid}` entry: "Not allowed" and **Sign out** |
| [SyncAccessRequest](./mockups/SyncAccessRequest.png) | `/feedback/new?type=sync_access` | M19 | **Request sync access**: Google email (required), note (optional), no diagnostic info |
| [SettingsSyncInvite](./mockups/SettingsSyncInvite.png) | `/settings` | M19 | Sync, not connected: "Sync is invite-only for now." and **Request access** (or "Access requested" once asked) |
| [SettingsSyncConnectFailed](./mockups/SettingsSyncConnectFailed.png) | `/settings` | M19 | Connect failed: "Couldn't connect to Google Drive. If you haven't been invited yet, request access." and Google's message |
| [SettingsSyncAdded](./mockups/SettingsSyncAdded.png) | `/settings` | M19 | "You've been added. Connect Google Drive to start syncing." above Connect |
| AdminReport (no new mockup) | `/admin/:id` | M19 | **Mark as added** on a sync access request |
| [CrashScreen](./mockups/CrashScreen.png) | any route that throws; the database gate's error | M17 | "Something went wrong" (or "Your data couldn't be opened"), the redacted error, **Report this problem**, **Copy diagnostic info**, **Restart the app** |
