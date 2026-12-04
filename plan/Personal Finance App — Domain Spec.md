# Personal Finance App — Domain Spec

Nov 20, 2026 · @Eduardo · Revised Nov 30, 2026: buckets removed; subsections and locations each carry their own currency. Table-level detail lives in [data-model.md](./data-model.md).

This spec defines the domain rules for a manual, multi-currency, subsection-based personal finance app. It is built around one proven workflow first, then generalized for others. Technical architecture is deliberately out of scope until these rules are settled.

## Vision and principles

- **Personal first, generalizable second.** Model the owner's real weekly workflow, then turn its habits into configurable rules others can adopt.
- **Source-available, open to the community.** Licensed under FSL-1.1-Apache-2.0: free to read, use and modify, with competing commercial use blocked for two years per release, after which each release becomes Apache 2.0. Contributions are welcome under the contributor agreement; the community can suggest features. No monetization for now, without ruling it out.
- **The app never moves money or changes a budget on its own.** It reminds, calculates and suggests; the user confirms every allocation, expense and budget change.
- **Self-contained, manual inputs.** No bank feeds or outside data in v1. Everything is entered in the app.
- **Plan conservatively.** Plan around minimum expected income, pessimistic exchange rates and estimated bills, so subsections are always covered.
- **Low cognitive overhead.** Don't track every small expense. Plan periodic costs ahead as subsections; untracked everyday spending shows up as the remainder.

## Core concepts

Money is planned in **subsections**, each in one currency, and held in physical **locations** that are reconciled against reality. They meet in the ledger of entries, where each subsection's money is also tracked **per location**: the app knows that Emergency fund has $1,000 in Savings and $270 in Cash, and that Checking's $2,140 is Rent $800 + Electricity $150 + spending money $424 + ….

| Concept | What it is | Key attributes |
| --- | --- | --- |
| Income Source | A stream of money coming in (a salary, rental income in another currency) | Currency; planning cadence (weekly, bi-weekly, monthly, yearly); minimum expected amount; arrival: fixed or irregular; the subsections it funds |
| Location | A physical place where money sits (a bank account, cash, a credit card) | Currency; actual balance at last reconciliation |
| Subsection | Money planned for one purpose, in one currency | Currency; type (obligatory, goal, or the currency's remainder pool); behavior (accumulating or pass-through); funding income source; priority; target amount and date; payment currency; main account and other accounts it keeps money in |
| Share | The money of one subsection in one location | Subsection; location; amount (negative on a credit card: that subsection's debt on it) |
| Correction | A fix to an account's or card's balance, kept unexplained in the currency's Corrections pool instead of spending money or Unassigned (M14) | Account; difference; note; the count it came from |
| Account group | A named set of subsections inside one account, only to see their total there (M12) | Account; name; subsections (each in at most one group per account; never spending money or Unassigned) |
| Suggested move | Money to move to a subsection's main account after it landed elsewhere | Subsection; from and to location; amount; pending, done or skipped |
| Line Item | An estimated cost inside a subsection (rent, electricity, Netflix) | Estimate; cadence; payment currency |
| Entry | Any recorded movement of money | Kind: income, allocation, expense, transfer between locations, currency conversion, self-loan or repayment, reconciliation adjustment, opening balance, placement (re-labels whose money is in which location; nothing moves) |
| Self-Loan | Money borrowed from one or more subsections to cover another | Lender; borrower; amount; repayment plan; balance remaining |
| Reconciliation Snapshot | Actual balances of every location at a point in time | Date; balance per location; mismatch flagged |
| Household / Member | Who owns the data and who can see or edit it (later) | Members; roles (owner, viewer) |

**Subsection types**

- **Obligatory / scheduled:** required bills and deadlines (rent or mortgage, annual property tax, health and life insurance). Tracked as target amounts by target dates.
- **Savings / goals:** self-directed targets and planned perks (house down payment, a family event fund, a monthly night out, vacations, charitable giving). Same tracking, with flexible pressure.

**Subsection behaviors**

- **Accumulating:** builds toward a target, and keeps any surplus (most subsections).
- **Pass-through:** funded and fully paid out every cycle (a partner's weekly allowance, discretionary credit-card spending).

When the app is first set up, or a subsection is created with money already saved for it, its existing balance is entered as a **starting balance**, so the plan starts from reality without counting that money as new income.

Debts sit as their own subsection or as a line item inside one (a $35/month laptop payment split into weekly allocations). Rental property maintenance and operating costs are a dedicated subsection funded by the rental income.

## The allocation loop

Each income source runs its own allocation loop on a fixed planning cadence, even when the money arrives on irregular dates.

1. **Reminder.** The app reminds the user that a planning period is due (weekly paycheck, monthly rent).
2. **Log the income.** The user enters the actual amount received and the date it arrived. Both are editable.
3. **Allocate.** The app proposes the planned amount for each subsection that this income source funds, in priority order, based on the *minimum expected income*. The user confirms or adjusts each one: more into a subsection, or less when needed.
4. **Spending money.** Whatever is not allocated becomes this period's spending money (the currency's remainder pool) for everyday costs like groceries and gas. See [weekly-spending.md](./weekly-spending.md).
5. **Move the money.** The user moves the money into its physical locations and records any transfers.
6. **Reconcile.** The user enters actual location balances; the app compares each one with what the ledger expects there and flags any mismatch.

**Two dates on every income entry**

- **Received date:** when the money actually arrived. It updates balances and can be allocated right away.
- **Planning date:** the scheduled date the planning cadence assigns it to. Forward-looking plans count the money only from this date.

Example: a $3,000 goal over five months starts December 1. A tenant pays early on November 20. The deposit is logged and allocated on November 20, but the goal's timeline does not move earlier.

**Cadence math.** Monthly targets convert to weekly contributions at 4 weeks per month (default, builds a buffer) or 4.3 weeks per month (configurable). Yearly or dated targets divide by the periods left until the target date.

## Expenses and variance

Every planned value has an estimate and an actual; the app records the difference and the user decides what to do with it.

**Logging an expense**

1. The app reminds the user that a scheduled expense is due.
2. The user pays it from its physical location and logs the actual amount (and actual exchange rate, if another currency).
3. The app deducts it from the subsection and compares it with the estimate.

**Where estimate vs. actual applies**

| Case | Estimate | Actual |
| --- | --- | --- |
| Variable bill | Budgeted electricity, e.g. $150 | Bill comes in at $170 (+$20) or $120 (−$30) |
| Currency conversion | Pessimistic rate used when saving | Rate on the day of payment |
| Cross-currency self-loan repayment | Repayment plan set up front | Amount actually moved or received |

**What the app shows**

- **Ahead of target:** a subsection holds more than its plan requires (from the 4-week buffer or a lower bill). The surplus stays in that subsection and is only flagged, never capped.
- **Behind target:** a subsection will not reach its target by its date at the current contribution.
- **Suggestions only:** the app may suggest adjusting future contributions or estimates (later from historical bills and rates). The user approves and edits the budget manually.

## Rules

**Where the money sits**

- **The location rule:** every subsection's money is somewhere. For each location, the shares of all subsections in it add up to its balance. Each entry keeps this true on its own: for each location it touches, the subsection money recorded as held there changes by the same amount as the location itself. This replaces the older per-currency rule (subsections and locations in a currency add up to the same total), which still follows from it.
- Each subsection has one **main account** (where its money should end up) and may list other accounts it keeps money in. Money anywhere else is **out of place**.
- After a paycheck, money for a subsection kept elsewhere lands in the paycheck's account first. The app suggests moving it to the main account; each suggestion stays on Home until it is marked **Done** (a transfer is recorded) or **Skip**.
- Bills and spends are paid from the subsection's main account by default (spends: spending money's). Paying from an account where the subsection has too little offers to take the rest from its money elsewhere. Another subsection's money in that account stands in for it, and the app suggests moving that money back.
- Moving money between accounts says whose money moves; moving never changes how much a subsection has. Paying a card is filled in from what was spent on it.
- An account is archived only when nothing is held in it: each share in it is moved to another account first.
- Data from before this rule existed is placed once: the user says where each subsection's money is until every account matches.

**Priorities**

- Obligatory subsections are funded first by default.
- The user can rank any subsection manually (an emergency fund above a vacation goal, even though neither is a bill).
- When income comes in light, subsections are funded in priority order until the money runs out.
- **Keep for spending first:** while allocating, the user can enter an amount to set aside as spending money before any subsection is funded. Subsections then share what is left, in priority order. It defaults to $0, so a normal allocation is unchanged. It is entered each time and not saved; it exists so a light paycheck doesn't leave a week with no spending money.

**Flexible contributions**

- The user can put extra money into any subsection, to spend or to save, or contribute less in a given period.
- Income above the minimum expected goes wherever the user directs it.

**Unexpected income**

Money outside any income source's plan is logged as an **unexpected inflow**. It waits in **Unassigned** (one per currency) until the user chooses where it goes, and can be split:

- **Add to this period's spending money.**
- **Top up a subsection:** the extra is flagged as a surplus in that subsection.
- **Repay a self-loan:** it reduces the loan's remaining balance.

**Credit cards**

- **Self-imposed cap:** an internal limit below the bank's, sized to be paid off in 1 to 4 weeks (e.g. a $300 cap at \~$100/week).
- **Fixed bills on a card:** paid from that bill's own subsection.
- **Discretionary spending on a card:** comes out of spending money. Part of each period's spending money can be **prepaid** onto the card (a positive card balance). Spending past zero is **borrowed from next period**: the next period's spending money starts lower, still bounded by the self-imposed cap. At week close the app suggests paying the card what was borrowed plus the prepay amount.
- **Exceptions** (e.g. a second card kept for eating out or emergencies) are tracked explicitly; recurring items should move into subsections over time.

**Self-loans**

- Borrow from a specific subsection, spread across several savings subsections, or from a subsection in a **different currency**.
- Repaid by temporarily increasing the borrower's contribution until the balance reaches zero.
- **Several lenders:** the user chooses how each repayment is split between them, pre-filled by each lender's share of the principal.
- **Cross-currency loans:** the loan balance is tracked in the **lender's currency**. The repayment plan is set as accurately as possible up front; the amount the lender actually receives is what reduces the loan balance.

**Archiving**

- Nothing is deleted. Subsections, line items, income sources and locations are archived, and their history stays.
- A subsection with money in it can't be archived until that money is moved to another subsection or to Everyday.
- Archiving an income source means each subsection it funds gets another income source or is funded by hand.
- A subsection's or location's currency is fixed once money has moved through it.
- Plan changes apply from the next planning period; past entries are not recalculated.

**Currencies**

- Each subsection and each location has exactly one currency. Each currency has one spending-money pool and one Unassigned pool.
- A subsection's **payment currency** may differ from its own currency (a bill charged in a foreign currency, funded from a home-currency subsection).
- Exchange rates are entered manually. Planning uses a conservative, pessimistic rate; the actual rate is logged at payment.

**Split funding**

One expense can be covered from several subsections through configuration, with no special feature. Example: a mortgage funded 40% from a foreign-currency subsection funded by rental income and 60% from a home-currency subsection funded by salary. It is fully covered when both are funded.

**Partner allowance**

A pass-through subsection with a weekly amount, funded and marked as given each cycle.

## Reconciliation and history

Reconciliation checks that the money the plan says exists is really there.

- The user enters the actual balance of any set of locations (bank account, cash, card).
- Expected location balance = opening balance + income received − expenses logged ± transfers, conversions, self-loans and adjustments recorded in that location. By the location rule this is also the sum of the subsection shares in it.
- If a location's actual balance differs from the expected one, the app flags it ("something doesn't add up") and shows the difference.
- Untracked everyday spending from the remainder pool shows up here as the gap, not as individual expenses. Confirming the gap records one adjustment against that currency's remainder pool, taken from its share in the counted location.
- When a subsection's share in a location looks wrong, **Fix the split** re-labels whose money is where without moving anything.

**History**

The app keeps a permanent log of every income entry, allocation, expense, transfer, conversion and self-loan, plus every reconciliation snapshot. This supports reports (shareable with a partner), "did I hit my targets" reviews and later estimate suggestions.

## Scope

Version 1 is a single-user app that runs the full allocation, expense and reconciliation loop by hand.

| Area | Version 1 | Later | Out of scope |
| --- | --- | --- | --- |
| Users | One user | Household with members and roles (partner as viewer); data owned by a household from day one |  |
| Income | Multiple sources and currencies, fixed cadences, received vs. planning date, minimum expected income |  | Bank feeds and outside data |
| Subsections and locations | Locations, subsections, line items, types, behaviors, funding sources, priorities |  |  |
| Expenses | Reminders, manual logging, estimate vs. actual, ahead/behind flags | Suggested estimates from historical bills |  |
| Currencies | Manual exchange rates, payment currency per subsection | Historical exchange-rate insights | Live rate feeds |
| Self-loans | Within and across currencies, repayment plans |  |  |
| Credit cards | Caps, prepay, borrowing from next period, fixed vs. discretionary flows |  |  |
| Weekly spending | Spending screen, optional spend logging with categories, week close inside allocation, Unassigned |  |  |
| Reconciliation and history | Snapshots, mismatch flags, full log | Reports to share |  |
| Habits |  | Weekly habit and cadence module (to be defined) |  |
| Community | Public, source-available repo | Feature voting | Monetization (for now) |
| Taxes |  |  | Handled with an accountant |

## Open questions

- [ ] Weekly habit module: how to frame the mindset and routine side (e.g. a fixed weekly eating-out schedule).
- [x] Accumulating buffers: should a subsection's surplus ever be capped, or only flagged for the user to decide? **Decided: only flagged.**
- [x] Cross-currency self-loans: is the loan balance tracked in the lender's currency or the borrower's? **Decided: the lender's currency.**
- [x] License? **Decided: FSL-1.1-Apache-2.0 with a contributor agreement** (source-available; competing commercial use blocked for two years per release; keeps the option to sell commercial licenses).
