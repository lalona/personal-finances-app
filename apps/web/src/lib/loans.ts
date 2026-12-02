import { splitByWeights } from '@sfa/core';

/** A repayment split over a loan's lenders by what each is still owed; the parts add up exactly. */
export function splitToLenders(cents: number, lenders: readonly { subsectionId: string; balanceCents: number }[]) {
  const parts = splitByWeights(
    cents,
    lenders.map((l) => Math.max(0, l.balanceCents)),
  );
  return lenders.map((l, i) => ({ subsectionId: l.subsectionId, amountCents: parts[i] ?? 0 }));
}
