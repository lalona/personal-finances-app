import { describe, expect, it } from 'vitest';
import { payoffPeriods, splitRepayment } from './loan';

const dental = [
  { subsectionId: 'emergency', principalCents: 60000, balanceCents: 45000 },
  { subsectionId: 'vacation', principalCents: 40000, balanceCents: 30000 },
];

describe('splitRepayment', () => {
  it('splits by share lent: $100 of the dental bill is $60 and $40', () => {
    expect(splitRepayment(10000, dental)).toEqual([6000, 4000]);
  });

  it('adds up exactly when the shares do not divide evenly', () => {
    const parts = splitRepayment(1000, [
      { subsectionId: 'a', principalCents: 1, balanceCents: 1000 },
      { subsectionId: 'b', principalCents: 1, balanceCents: 1000 },
      { subsectionId: 'c', principalCents: 1, balanceCents: 1000 },
    ]);
    expect(parts).toEqual([334, 333, 333]);
  });

  it('never pays a lender more than it is owed; the rest goes to the others', () => {
    const lenders = [
      { subsectionId: 'a', principalCents: 50000, balanceCents: 1000 },
      { subsectionId: 'b', principalCents: 50000, balanceCents: 50000 },
    ];
    expect(splitRepayment(10000, lenders)).toEqual([1000, 9000]);
  });

  it('caps at the whole loan', () => {
    expect(splitRepayment(100000, dental)).toEqual([45000, 30000]);
  });

  it('pays the biggest balance first', () => {
    expect(splitRepayment(50000, dental, 'biggest')).toEqual([45000, 5000]);
  });

  it('skips lenders already paid back', () => {
    expect(
      splitRepayment(5000, [
        { subsectionId: 'a', principalCents: 60000, balanceCents: 0 },
        { subsectionId: 'b', principalCents: 40000, balanceCents: 30000 },
      ]),
    ).toEqual([0, 5000]);
  });
});

describe('payoffPeriods', () => {
  const rates = [{ fromCurrency: 'USD', toCurrency: 'MXN', rateE8: 1_700_000_000 }];

  it('car repair: MXN 4,570 owed at $50 a week and 17.00 is about 6 weeks', () => {
    expect(payoffPeriods(457000, 'MXN', 5000, 'USD', rates)).toBe(6);
  });

  it('same currency needs no rate', () => {
    expect(payoffPeriods(75000, 'USD', 5000, 'USD', [])).toBe(15);
  });

  it('is unknown without a plan or a rate', () => {
    expect(payoffPeriods(75000, 'USD', null, 'USD', [])).toBeNull();
    expect(payoffPeriods(457000, 'MXN', 5000, 'USD', [])).toBeNull();
  });
});
