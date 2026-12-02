/**
 * Self-loan repayments: how a repayment is split between lenders, and how long a plan takes.
 * Amounts are in the lender currency unless said otherwise.
 */

import type { CurrencyCode } from './money';
import { type Cents, cents, splitByWeights } from './money';
import { estimateInCurrency, type PlanningRate } from './plan';

export interface LenderShare {
  subsectionId: string;
  principalCents: number;
  /** What this lender is still owed. */
  balanceCents: number;
}

export type SplitMode = 'share' | 'biggest';

/**
 * Splits a repayment between lenders. `share`: by how much each one lent (the default, as
 * data-model.md says); `biggest`: the lender still owed the most first. No lender gets more than
 * it is owed; what is left over goes to the others, in the same way. The parts add up to
 * `amountCents` unless it is more than the whole loan, which is capped at what is owed.
 */
export function splitRepayment(
  amountCents: number,
  lenders: readonly LenderShare[],
  mode: SplitMode = 'share',
): Cents[] {
  const result = lenders.map(() => 0);
  let left = Math.min(
    amountCents,
    lenders.reduce((s, l) => s + Math.max(0, l.balanceCents), 0),
  );
  if (left <= 0) return result.map(cents);
  if (mode === 'biggest') {
    const order = lenders
      .map((l, i) => ({ i, owed: Math.max(0, l.balanceCents) }))
      .sort((a, b) => b.owed - a.owed || a.i - b.i);
    for (const { i, owed } of order) {
      const take = Math.min(owed, left);
      result[i] = take;
      left -= take;
    }
    return result.map(cents);
  }
  // By share of principal, among the lenders still owed; repeat while someone is capped.
  for (;;) {
    const open = lenders.map((l, i) => ({
      i,
      room: Math.max(0, l.balanceCents) - (result[i] as number),
      w: l.principalCents,
    }));
    const active = open.filter((o) => o.room > 0 && o.w > 0);
    if (left <= 0 || active.length === 0) break;
    const parts = splitByWeights(
      left,
      active.map((o) => o.w),
    );
    let capped = false;
    active.forEach((o, k) => {
      const part = Math.min(parts[k] as number, o.room);
      if (part < (parts[k] as number)) capped = true;
      result[o.i] = (result[o.i] as number) + part;
      left -= part;
    });
    if (!capped) break;
  }
  return result.map(cents);
}

/**
 * How many repayment periods are left: the balance (lender currency) over the planned
 * repayment (borrower currency) converted at the planning rate, rounded up. Null without a plan
 * or a planning rate.
 */
export function payoffPeriods(
  balanceCents: number,
  lenderCurrency: CurrencyCode,
  repayCents: number | null,
  borrowerCurrency: CurrencyCode,
  rates: readonly PlanningRate[],
): number | null {
  if (balanceCents <= 0) return 0;
  if (!repayCents || repayCents <= 0) return null;
  let perPeriod: number;
  try {
    perPeriod = estimateInCurrency(repayCents, borrowerCurrency, lenderCurrency, rates);
  } catch {
    return null;
  }
  return perPeriod > 0 ? Math.ceil(balanceCents / perPeriod) : null;
}
