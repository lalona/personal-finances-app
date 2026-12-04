import { describe, expect, it } from 'vitest';
import { cardPaymentSplit, cardStatus, cardTopUpCents, payDebtWithSpending } from './card';

describe('cardStatus', () => {
  it('Visa owing $85.40 with a $300 cap, cleared in 3 weeks (mockup: Accounts)', () => {
    expect(cardStatus(-8540, 30000, 3)).toMatchObject({
      owedCents: 8540,
      prepaidCents: 0,
      capUsedPercent: 28,
      payPerWeekCents: 2847,
    });
  });

  it('a prepaid card owes nothing', () => {
    expect(cardStatus(3500, 30000, 3)).toMatchObject({
      owedCents: 0,
      prepaidCents: 3500,
      capUsedPercent: 0,
      payPerWeekCents: 0,
    });
  });

  it('without a cap or payoff weeks', () => {
    expect(cardStatus(-100, null, null)).toMatchObject({ capUsedPercent: null, payPerWeekCents: null });
  });
});

describe('cardStatus with shares (M9)', () => {
  // Starting debt −$415.53 belongs to Unassigned; paid $100 as prepay and $159 toward the debt.
  it('a prepay on a card with debt from before', () => {
    expect(cardStatus(-15653, 30000, 3, 10000)).toEqual({
      owedCents: 15653,
      prepaidCents: 10000,
      spendingCents: 10000,
      borrowedCents: 0,
      debtBeforeCents: 25653,
      capUsedPercent: 0,
      payPerWeekCents: 5218,
    });
  });

  it('borrowing from next week is only spending money’s debt, and the cap measures it', () => {
    const s = cardStatus(-30000, 30000, null, -6000);
    expect(s).toMatchObject({ borrowedCents: 6000, prepaidCents: 0, debtBeforeCents: 24000, capUsedPercent: 20 });
  });

  it('only debt from before: nothing borrowed', () => {
    expect(cardStatus(-15653, null, null, 0)).toMatchObject({
      borrowedCents: 0,
      prepaidCents: 0,
      debtBeforeCents: 15653,
    });
  });

  it('before placement nothing is known about borrowing', () => {
    expect(cardStatus(-15653, 30000, null)).toMatchObject({
      borrowedCents: null,
      spendingCents: null,
      debtBeforeCents: 0,
      capUsedPercent: 52,
    });
  });
});

describe('cardTopUpCents', () => {
  it('refills spending money’s prepay, ignoring debt from before', () => {
    expect(cardTopUpCents(10000, -15653, 0)).toBe(10000);
    expect(cardTopUpCents(10000, -15653, 2500)).toBe(7500);
    expect(cardTopUpCents(10000, -21653, -6000)).toBe(16000); // borrowed $60 + the $100 prepay
    expect(cardTopUpCents(10000, 12000, 12000)).toBe(0);
  });

  it('before placement, the card balance stands in for the share', () => {
    expect(cardTopUpCents(10000, 1230, null)).toBe(8770);
    expect(cardTopUpCents(null, -5000, null)).toBe(5000);
  });
});

describe('cardPaymentSplit', () => {
  const debts = [
    { subsectionId: 'unassigned', owedCents: 41553, since: '2026-12-02' },
    { subsectionId: 'bills', owedCents: 2000, since: '2026-12-03' },
    { subsectionId: 'spending', owedCents: 900, since: '2026-12-01' },
  ];

  it('$100 prepay + $159 toward the debt', () => {
    expect(cardPaymentSplit({ amountCents: 25900, prepayCents: 10000, debts, remainderId: 'spending' })).toEqual([
      { subsectionId: 'spending', amountCents: 10000 },
      { subsectionId: 'unassigned', amountCents: 15900 },
    ]);
  });

  it('pays debts oldest first and puts anything beyond them on spending money', () => {
    expect(cardPaymentSplit({ amountCents: 50000, prepayCents: 0, debts, remainderId: 'spending' })).toEqual([
      { subsectionId: 'spending', amountCents: 6447 },
      { subsectionId: 'unassigned', amountCents: 41553 },
      { subsectionId: 'bills', amountCents: 2000 },
    ]);
  });

  it('caps the prepay at the amount and always adds up', () => {
    const parts = cardPaymentSplit({ amountCents: 5000, prepayCents: 10000, debts, remainderId: 'spending' });
    expect(parts).toEqual([{ subsectionId: 'spending', amountCents: 5000 }]);
  });
});

describe('payDebtWithSpending (M11)', () => {
  it('$100 prepay + $159 of Unassigned’s card debt, all paid with spending money', () => {
    const parts = [
      { subsectionId: 'spending', amountCents: 10000 },
      { subsectionId: 'unassigned', amountCents: 15900 },
    ];
    expect(payDebtWithSpending(parts, 'spending')).toEqual({
      parts: [{ subsectionId: 'spending', amountCents: 25900 }],
      allocation: [{ subsectionId: 'unassigned', amountCents: 15900 }],
    });
  });

  it('only a prepay: nothing to hand over', () => {
    expect(payDebtWithSpending([{ subsectionId: 'spending', amountCents: 5000 }], 'spending')).toEqual({
      parts: [{ subsectionId: 'spending', amountCents: 5000 }],
      allocation: [],
    });
  });
});
