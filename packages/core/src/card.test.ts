import { describe, expect, it } from 'vitest';
import { cardStatus } from './card';

describe('cardStatus', () => {
  it('Visa owing $85.40 with a $300 cap, cleared in 3 weeks (mockup: Accounts)', () => {
    expect(cardStatus(-8540, 30000, 3)).toEqual({
      owedCents: 8540,
      prepaidCents: 0,
      capUsedPercent: 28,
      payPerWeekCents: 2847,
    });
  });

  it('a prepaid card owes nothing', () => {
    expect(cardStatus(3500, 30000, 3)).toEqual({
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
