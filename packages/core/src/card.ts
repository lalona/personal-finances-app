/**
 * Credit card status (data-model.md, "Card status"). A card is a location whose balance is
 * negative when money is owed and positive when money was prepaid onto it.
 *
 * Since M9 the weekly part comes from spending money's share on the card: what spending money
 * prepaid (share > 0) or borrowed from next week (share < 0). Other subsections' negative shares
 * are debt from before, already covered by their money elsewhere. Before a household is placed
 * there are no shares, so only the total owed is known.
 */
import type { TransferPart } from './ledger';
import { type CardDebt, cardPaymentParts } from './placement';

export interface CardStatus {
  /** Everything owed on the card (positive), or 0. */
  owedCents: number;
  /** Prepaid spending money left on the card, or 0. Before placement: a positive balance. */
  prepaidCents: number;
  /** Spending money's share on the card; null before the household is placed. */
  spendingCents: number | null;
  /** Spending money owed on the card: borrowed from next week. Null before placement (unknown). */
  borrowedCents: number | null;
  /** Owed on the card by other subsections (debt from before). 0 before placement. */
  debtBeforeCents: number;
  /**
   * Share of the self-imposed cap in use, whole percent rounded down; null without a cap.
   * The cap bounds borrowing, so it's measured on what was borrowed (before placement: on what is owed).
   */
  capUsedPercent: number | null;
  /** What to pay each week to clear what is owed within the payoff weeks, rounded up; null when not set. */
  payPerWeekCents: number | null;
}

export function cardStatus(
  balanceCents: number,
  selfCapCents: number | null,
  payoffWeeks: number | null,
  /** Spending money's share on the card (M8 shares); null or omitted before placement. */
  spendingShareCents: number | null = null,
): CardStatus {
  const owed = Math.max(0, -balanceCents);
  const placed = spendingShareCents !== null;
  const borrowed = placed ? Math.max(0, -spendingShareCents) : null;
  const capped = placed ? (borrowed ?? 0) : owed;
  return {
    owedCents: owed,
    prepaidCents: placed ? Math.max(0, spendingShareCents) : Math.max(0, balanceCents),
    spendingCents: placed ? spendingShareCents : null,
    borrowedCents: borrowed,
    debtBeforeCents: placed ? Math.max(0, spendingShareCents - balanceCents) : 0,
    capUsedPercent: selfCapCents && selfCapCents > 0 ? Math.floor((capped * 100) / selfCapCents) : null,
    payPerWeekCents: payoffWeeks && payoffWeeks > 0 ? Math.ceil(owed / payoffWeeks) : null,
  };
}

/**
 * The week-close card payment suggestion: what brings spending money's share on the card back up
 * to the prepay (what it borrowed plus the prepay, or what's missing from the prepay). Before
 * placement there are no shares, so the card balance stands in for it. Never negative.
 */
export function cardTopUpCents(prepayCents: number | null, balanceCents: number, spendingShareCents: number | null) {
  return Math.max(0, (prepayCents ?? 0) - (spendingShareCents ?? balanceCents));
}

/**
 * Whose money a card payment is (M9): the prepay part is spending money's; the rest pays what
 * other subsections owe on the card, oldest first; anything beyond that is spending money's too.
 * The parts always add up to the amount.
 */
export function cardPaymentSplit(input: {
  amountCents: number;
  /** "Prepay this week's spending": capped at the amount, never below zero. */
  prepayCents: number;
  /** What each subsection owes on the card (spending money's own debt is left out). */
  debts: readonly CardDebt[];
  remainderId: string;
}): TransferPart[] {
  const amount = Math.max(0, input.amountCents);
  const prepay = Math.min(Math.max(0, input.prepayCents), amount);
  const debtParts = cardPaymentParts(
    input.debts.filter((d) => d.subsectionId !== input.remainderId),
    amount - prepay,
  );
  const toDebt = debtParts.reduce((s, p) => s + p.amountCents, 0);
  const spending = prepay + (amount - prepay - toDebt);
  return [...(spending > 0 ? [{ subsectionId: input.remainderId, amountCents: spending }] : []), ...debtParts];
}

/**
 * M11: the card-debt parts of a payment are paid with this week's spending money instead of the
 * money set aside for them. The transfer then moves spending money's money onto the card, and an
 * allocation (spending money → each debtor, held on the card) hands it to the debts. Spending money
 * goes down by what it paid; each debtor's debt on the card goes down by the same amount.
 */
export function payDebtWithSpending(
  parts: readonly TransferPart[],
  remainderId: string,
): { parts: TransferPart[]; allocation: TransferPart[] } {
  const allocation = parts.filter((p) => p.subsectionId !== remainderId && p.amountCents > 0);
  const total = parts.reduce((s, p) => s + p.amountCents, 0);
  return {
    parts: total > 0 ? [{ subsectionId: remainderId, amountCents: total }] : [],
    allocation: allocation.map((p) => ({ ...p })),
  };
}
