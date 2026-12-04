/**
 * How a credit card's status reads on Home and Spending (M9, data-model.md "Card status"). The
 * weekly part comes from spending money's share on the card; debt from before is listed apart.
 * Before money is placed only the total owed is known, so nothing is called "borrowed".
 */
import type { AccountSummary } from '@/db/repo';

export interface CardText {
  title: string;
  details: string[];
  /** Spending money owes on the card: shown as a warning. */
  borrowing: boolean;
}

export function cardText(card: AccountSummary, show: (cents: number) => string, noun: string): CardText {
  const c = card.card;
  if (!c) return { title: `${show(card.balanceCents)} on ${card.name}`, details: [], borrowing: false };
  const prepay = c.prepayCents;
  const cap = c.selfCapCents;
  const before = c.debtBeforeCents > 0 ? `${show(c.debtBeforeCents)} card debt from before, already set aside` : null;

  if (c.spendingCents === null) {
    // Not placed yet: we can't tell this week's spending from older debt.
    return c.owedCents > 0
      ? {
          title: `${show(c.owedCents)} owed on ${card.name}`,
          details: ['Finish "Where is your money?" to see what is this week\'s'],
          borrowing: false,
        }
      : {
          title: prepay
            ? `${show(c.prepaidCents)} of ${show(prepay)} prepaid left`
            : `${show(c.prepaidCents)} on the card`,
          details: [card.name],
          borrowing: false,
        };
  }
  if ((c.borrowedCents ?? 0) > 0) {
    const borrowed = c.borrowedCents ?? 0;
    return {
      title: `${show(borrowed)} borrowed from next ${noun}`,
      details: [
        prepay ? 'Nothing prepaid left' : null,
        cap ? (borrowed <= cap ? `still within your ${show(cap)} cap` : `over your ${show(cap)} cap`) : null,
        before,
      ].filter((d): d is string => !!d),
      borrowing: true,
    };
  }
  if (c.prepaidCents > 0) {
    return {
      title: prepay ? `${show(c.prepaidCents)} of ${show(prepay)} prepaid left` : `${show(c.prepaidCents)} prepaid`,
      details: [before ?? card.name],
      borrowing: false,
    };
  }
  return {
    title: prepay ? `Nothing prepaid on ${card.name}` : `Nothing owed for this ${noun}`,
    details: [
      prepay ? `Card spends are borrowed from next ${noun}${cap ? `, up to your ${show(cap)} cap` : ''}` : card.name,
      before,
    ].filter((d): d is string => !!d),
    borrowing: false,
  };
}
