# Weekly Spending — Feature Brief

Dec 1, 2026 · @Eduardo

The Spending section shows each week's everyday money (what the paycheck leaves after allocation, including an amount prepaid on the credit card) and lets the user log what it went to, optionally. It adds flexibility for gas, groceries and other everyday costs without forcing them into subsections.

## How the weekly money works

Each week's everyday money is the currency's remainder pool, shown in the app as **Spending money**. It starts when the paycheck is allocated and closes when the next one is.

1. **Paycheck arrives** and is allocated to subsections, as today.
2. **What the allocation leaves is this week's spending money.**
3. **Part of it is prepaid onto the credit card** (e.g. $100), so card spending up to that amount is already paid for.
4. **The user spends** from cash, debit or the card. Logging each spend is optional.
5. **Spending past what's available goes on the card and is borrowed from next week:** the next week's spending money starts lower by that amount.
6. **The next paycheck's allocation closes the week:** any overspend is already deducted, and any leftover can stay for next week or move to a subsection or goal.

**Example: a normal week**

| Step | Amount |
| --- | --- |
| Paycheck | $1,250 |
| Allocated to subsections | −$900 |
| **Spending money this week** | **$350** ($250 in checking, $100 prepaid on the card) |
| Logged spends (groceries, gas, other) | −$205 |
| Untracked (gap found when counting cash) | −$60 |
| **Left at week close** | **$85**: keep for next week, or move to a goal |

**Example: an overspent week.** Spends total $390 against $350, so $40 went on the card past the prepaid amount. The card shows $40 borrowed from next week, and next week's spending money is $350 − $40 = $310.

## The Spending screen

One screen answers "how much can I still spend this week, and where did it go?" Everything on it is for the current spending period.

**Layout, top to bottom**

| Component | What it shows |
| --- | --- |
| Header | Period label ("This week · Dec 1–7") and a currency switch. Only USD is active in v1; other currencies appear once they have spending money |
| Summary | **Left** as the big number, with Available and Spent beside it and a progress bar |
| Where it came from | From this paycheck $350 · Carried from last week −$40 or +$85 · Added from unassigned +$X (rows appear only when non-zero) |
| Card tile | Prepaid left (e.g. "$35 of $100 prepaid left"), or, once past zero, "$40 borrowed from next week". Also shows the self-imposed cap |
| Quick add | One prominent button to log a spend |
| This week's spends | Grouped by day: amount, category label (if any), note (if any), paid with. Plus one line per untracked gap: "Untracked, from count on Dec 5 — $60" |
| By category | Totals per label this week (Gas, Groceries, Other, Unlabeled). Information only, no limits |
| Unassigned banner | Shown only when unexpected money is waiting: "$120 unassigned" with its actions (see Unassigned money) |

**States to mock up**

- **Not started:** this period's paycheck isn't allocated yet. Shows last period's result and "Spending money appears when this week's paycheck is allocated."
- **On track:** money left, card prepaid not used up.
- **Prepaid used up:** card at $0; further card spends will be borrowed.
- **Borrowing:** card balance below zero. Calm warning tone, not an alarm: "$40 borrowed from next week."
- **Overspent:** Left is negative: "Over by $40 — comes out of next week."
- **Unassigned waiting:** the banner is visible.
- **Nothing logged:** an empty list with a hint that logging is optional and reconciliation catches the rest.

## Logging a spend

An amount-only spend saves in two taps: enter the amount, save. No subsection is ever chosen here; every spend comes out of spending money.

| Field | Required | Behavior |
| --- | --- | --- |
| Amount | Yes | Numeric keypad opens first |
| Paid with | Yes | Cash, checking or card; pre-filled with the last one used |
| Category | No | One-tap chips: Gas, Groceries, Other. The list is editable in settings |
| Note | No | Free text, e.g. "Costco" |
| Date | No | Defaults to today; can be set to an earlier day in this period |

Editing or deleting a logged spend looks like a normal edit. Underneath, the ledger writes a reversal plus a new entry, as everywhere else in the app. Both count in the week of the spend they correct (see "Ledger position" in [data-model.md](./data-model.md)), so editing last week's spend changes last week's numbers, not this week's.

## Closing the week

The week closes as the first step of the next paycheck's allocation, so there is no separate ritual to remember.

1. **Last week's result card** opens before the allocation proposals: "Last week: spent $265, left $85" or "Last week: over by $40."
2. **If money is left**, the user picks one. Neither option is pre-selected, so the choice is always explicit:
   - **Keep for next week**. It adds to next week's spending money as "Carried from last week."
   - **Move to a subsection or goal.** Pick a subsection, amount editable (all or part).
3. **If overspent**, the card is information only: "Next week starts $40 lower." No action is needed. A self-loan to cover it stays a manual action elsewhere in the app.
4. **Card payment suggestion.** The app suggests paying the card: what was borrowed plus the prepay amount (e.g. $40 + $100 = $140). The user confirms or edits it; it is recorded as a transfer.
5. **Allocation continues** as today, and what it leaves becomes the new week's spending money.

## Unassigned money

Unexpected inflows wait in **Unassigned** (one per currency) instead of silently increasing spending money. Nothing moves until the user picks where it goes.

- **Add to this week's spending** (the primary action, since most unexpected money ends up here).
- **Top up a subsection** (flagged as a surplus there, as the spec already says).
- **Repay a self-loan.**

The banner shows on the Spending screen and the home screen until Unassigned is back to zero. The user can split one inflow across several of these.

## Rules

- **Spending money is the remainder pool.** It is the same subsection as in the data model, renamed in the UI.
- **The period follows one income source.** Each currency names the income source whose planning periods define its spending periods (the weekly paycheck for USD). A bi-weekly source gives bi-weekly periods; the screen labels adapt ("This period").
- **No subsection choice when logging.** Every spend logged here comes out of spending money.
- **Logging is optional.** Reconciliation gaps appear as "Untracked" in the period when the count happened.
- **Overspend carries automatically.** It is simply a negative balance, so the next period starts lower. No automatic self-loan.
- **Leftover stays unless moved.** The app suggests options at week close and moves nothing on its own.
- **Categories are labels only.** No limits, budgets or warnings per category.
- **Card prepay.** A card can hold a positive (prepaid) balance. Spending past zero is borrowed from next week, still bounded by the card's self-imposed cap.
- **One spending pot per currency.** v1 shows USD only, but nothing in the design is USD-specific.

## Data model changes

The feature needs one new table, three new columns and one new subsection role; no new entry kinds.

| Change | Detail |
| --- | --- |
| New table `spending_category` | `name`, `sort_order`, plus the standard columns. Labels for the household, archived rather than deleted. Starter rows: Gas, Groceries, Other |
| `entry.spending_category_id` | Nullable → `spending_category`. Set on expense entries paid from spending money |
| New subsection role `unassigned` | One per currency, system-managed like `remainder`. An `income` entry with no income source credits it instead of the remainder. Assigning it is an `allocation` entry (unassigned −, destination +) |
| `income_source.is_spending_period_source` | Boolean, at most one per currency. Its planning periods define that currency's spending periods |
| `location.prepay_cents` | Credit cards only, nullable. The prepay amount the app suggests at week close. Card balances may now be positive |

**Reused as is:** moving leftover to a goal is an `allocation` (remainder −, subsection +); paying the card is a `transfer`; untracked spending is the existing reconciliation `adjustment`.

**Computed, not stored:** period start and end, available (the remainder balance right after the period's allocation), carried from last period, logged spent, untracked, left, card prepaid left or borrowed, and totals per category.

**Spec wording to update:** the credit card rules (prepaid balance; spending past zero is borrowed from next week), and unexpected income now lands in Unassigned.

## Assumptions to confirm

- [x] One category per spend; a single receipt is not split across labels.
- [x] An untracked gap counts in the period when the count happened, even if the money was spent earlier.
- [x] Before this period's paycheck is allocated, the screen shows last period's result rather than a new empty week.

## Decisions added in review

- **Opening balances land in Unassigned**, not in spending money. When an account is added with money in it, or at first-time setup, whatever isn't given a starting balance in a subsection waits in Unassigned, so it never silently becomes this week's spending money.
- **This replaces the card's pass-through subsection.** The domain spec covered discretionary card spending with a dedicated pass-through subsection; it now comes out of spending money with a prepay amount.
- **Card payment suggestion tops the card back up to the prepay amount:** prepay − current card balance. When the card is borrowing this equals borrowed + prepay ($40 + $100 = $140); when some prepay is left (e.g. $12.30) it is less ($87.70), so the card never holds more than one week's prepay.
- **Keep for spending first.** When a paycheck comes in light, the allocation screen has an optional amount that is kept as spending money before any subsection is funded (default $0). It is entered on each allocation and not saved, so no schema change: the allocation lines already show how much stayed in spending money.
- **Spends are `expense` entries from the remainder** with an optional category; no new entry kind is needed.
