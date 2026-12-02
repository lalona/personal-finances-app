import { type SplitMode, splitRepayment } from '@sfa/core';

/**
 * A repayment split over a loan's lenders, by share lent unless asked otherwise; the parts add
 * up exactly (see `splitRepayment` in core).
 */
export function splitToLenders(
  cents: number,
  lenders: readonly { subsectionId: string; principalCents: number; balanceCents: number }[],
  mode: SplitMode = 'share',
) {
  const parts = splitRepayment(cents, lenders, mode);
  return lenders.map((l, i) => ({ subsectionId: l.subsectionId, amountCents: parts[i] ?? 0 }));
}
