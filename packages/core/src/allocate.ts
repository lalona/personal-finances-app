/**
 * The allocation loop (domain spec, "The allocation loop" and "Priorities"): what each
 * subsection of an income source is proposed, how due dates roll after a payment, and what
 * to pay a card at week close.
 */
import { addDays, addMonths, type Cadence, type IsoDate } from './date';

export interface ProposalInput {
  receivedCents: number;
  minExpectedCents: number;
  /** "Keep for spending first": comes off the top before any subsection. */
  keepFirstCents: number;
  /** The source's subsections (and planned loan repayments) in priority order, with their plans. */
  plans: readonly { id: string; plannedCents: number }[];
}

export interface Proposal {
  /** What the subsections share: the minimum expected (or what was received, if less), minus keep-first. */
  budgetCents: number;
  keepFirstCents: number;
  lines: { id: string; plannedCents: number; amountCents: number; shortCents: number }[];
  allocatedCents: number;
  /** What stays as spending money: received − allocated (includes keep-first and anything above the minimum). */
  spendingCents: number;
}

/**
 * Plans on the least expected income. When less arrives, plans on what arrived. Subsections are
 * funded in priority order until the money runs out, so the last ones get less (`shortCents`).
 */
export function proposeAllocation(input: ProposalInput): Proposal {
  const received = Math.max(0, input.receivedCents);
  const keepFirst = Math.min(Math.max(0, input.keepFirstCents), received);
  const budget = Math.max(0, Math.min(received, input.minExpectedCents) - keepFirst);
  let left = budget;
  const lines = input.plans.map((p) => {
    const planned = Math.max(0, p.plannedCents);
    const amount = Math.min(planned, left);
    left -= amount;
    return { id: p.id, plannedCents: planned, amountCents: amount, shortCents: planned - amount };
  });
  const allocated = budget - left;
  return {
    budgetCents: budget,
    keepFirstCents: keepFirst,
    lines,
    allocatedCents: allocated,
    spendingCents: received - allocated,
  };
}

/** The next due date after a payment: one cadence later, keeping the day of the month. */
export function advanceDueDate(due: IsoDate, cadence: Cadence): IsoDate {
  switch (cadence) {
    case 'weekly':
      return addDays(due, 7);
    case 'biweekly':
      return addDays(due, 14);
    case 'monthly':
      return addMonths(due, 1);
    case 'yearly':
      return addMonths(due, 12);
  }
}

/**
 * The week-close card payment suggestion (data-model.md, "Card status"): prepay − card balance,
 * which is what was borrowed plus the prepay when the card is negative. Without a prepay, what
 * is owed. Never negative.
 */
export function cardTopUp(prepayCents: number | null, balanceCents: number): number {
  return Math.max(0, (prepayCents ?? 0) - balanceCents);
}
