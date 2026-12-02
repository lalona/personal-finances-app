import { describe, expect, it } from 'vitest';
import {
  estimateInCurrency,
  lineItemContribution,
  nextTarget,
  type PlanContext,
  PlanError,
  type PlanLineItem,
  type PlanSubsection,
  periodsLeft,
  plannedContribution,
  targetStatus,
} from './plan';

/** Weekly paycheck anchored Monday Nov 30, 2026; the next allocation is Dec 7. */
const weekly: PlanContext = {
  schedule: { cadence: 'weekly', anchorDate: '2026-11-30' },
  weeksPerMonth: '4',
  from: '2026-12-07',
  rates: [{ fromCurrency: 'USD', toCurrency: 'MXN', rateE8: 1_700_000_000 }],
};
const monthlyMxn: PlanContext = {
  ...weekly,
  schedule: { cadence: 'monthly', anchorDate: '2026-12-01' },
  from: '2027-01-01',
};

function sub(overrides: Partial<PlanSubsection>): PlanSubsection {
  return {
    currency: 'USD',
    planKind: 'none',
    amountCents: null,
    cadence: null,
    nextDueDate: null,
    targetCents: null,
    targetDate: null,
    startDate: null,
    paymentCurrency: 'USD',
    lineItems: [],
    ...overrides,
  };
}

function bill(
  estimateCents: number,
  cadence: PlanLineItem['cadence'],
  extra: Partial<PlanLineItem> = {},
): PlanLineItem {
  return { estimateCents, paymentCurrency: 'USD', cadence, nextDueDate: null, shareBp: 10000, ...extra };
}

describe('periodsLeft', () => {
  it('counts the allocations that start between two dates, inclusive', () => {
    const schedule = weekly.schedule;
    expect(periodsLeft(schedule, '2026-12-07', '2026-12-07')).toBe(1);
    expect(periodsLeft(schedule, '2026-12-07', '2026-12-13')).toBe(1);
    expect(periodsLeft(schedule, '2026-12-07', '2026-12-14')).toBe(2);
    // From mid-period, the current period's allocation has already happened.
    expect(periodsLeft(schedule, '2026-12-08', '2026-12-14')).toBe(1);
    expect(periodsLeft(schedule, '2026-12-07', '2026-12-01')).toBe(0);
    // Dec 7, 2026 → Jun 1, 2027: 26 weekly allocations.
    expect(periodsLeft(schedule, '2026-12-07', '2027-06-01')).toBe(26);
  });
});

describe('plannedContribution: recurring', () => {
  it('converts monthly amounts at 4 weeks a month (mockup: Rent, Electricity, Laptop)', () => {
    const monthly = (amountCents: number) => sub({ planKind: 'recurring', amountCents, cadence: 'monthly' });
    expect(plannedContribution(monthly(160000), 0, weekly)).toBe(40000);
    expect(plannedContribution(monthly(15000), 0, weekly)).toBe(3750);
    expect(plannedContribution(monthly(3500), 0, weekly)).toBe(875);
  });

  it('uses 4.3 weeks a month when the household chooses it, rounding up', () => {
    const rent = sub({ planKind: 'recurring', amountCents: 160000, cadence: 'monthly' });
    // 1,600 ÷ 4.3 = 372.093… → $372.10
    expect(plannedContribution(rent, 0, { ...weekly, weeksPerMonth: '4.3' })).toBe(37210);
  });

  it('converts between any two cadences', () => {
    const allowance = sub({ planKind: 'recurring', amountCents: 7500, cadence: 'weekly' });
    expect(plannedContribution(allowance, 0, weekly)).toBe(7500);
    // Funded by a monthly income: 75 × 4 / 75 × 4.3
    expect(plannedContribution(allowance, 0, monthlyMxn)).toBe(30000);
    expect(plannedContribution(allowance, 0, { ...monthlyMxn, weeksPerMonth: '4.3' })).toBe(32250);
    const biweekly = sub({ planKind: 'recurring', amountCents: 10001, cadence: 'biweekly' });
    expect(plannedContribution(biweekly, 0, weekly)).toBe(5001);
  });

  it('a yearly amount divides what is still missing by the periods left until it is due', () => {
    // Car insurance: $1,200 a year, due Jun 15, 2027 → 28 weekly allocations from Dec 7.
    const insurance = sub({ planKind: 'recurring', amountCents: 120000, cadence: 'yearly', nextDueDate: '2027-06-15' });
    expect(periodsLeft(weekly.schedule, '2026-12-07', '2027-06-15')).toBe(28);
    expect(plannedContribution(insurance, 0, weekly)).toBe(4286); // 1,200 ÷ 28 = 42.857…
    expect(plannedContribution(insurance, 60000, weekly)).toBe(2143); // 600 ÷ 28
    expect(plannedContribution(insurance, 120000, weekly)).toBe(0);
    // No due date: a year's worth of periods.
    expect(plannedContribution(sub({ planKind: 'recurring', amountCents: 120000, cadence: 'yearly' }), 0, weekly)).toBe(
      2308,
    );
  });

  it('converts a bill charged in another currency at the planning rate', () => {
    // MXN 349.00 a month on a USD subsection at 17 MXN per USD: 20.529… ÷ 4 → $5.14
    const netflixMx = sub({ planKind: 'recurring', amountCents: 34900, cadence: 'monthly', paymentCurrency: 'MXN' });
    expect(plannedContribution(netflixMx, 0, weekly)).toBe(514);
    // And the other way: $20 a month on an MXN subsection → MXN 340.00 a month.
    const mxnSub = sub({
      currency: 'MXN',
      planKind: 'recurring',
      amountCents: 2000,
      cadence: 'monthly',
      paymentCurrency: 'USD',
    });
    expect(plannedContribution(mxnSub, 0, monthlyMxn)).toBe(34000);
  });

  it('asks for a planning rate when there is none', () => {
    const eur = sub({ planKind: 'recurring', amountCents: 1000, cadence: 'monthly', paymentCurrency: 'EUR' });
    expect(() => plannedContribution(eur, 0, weekly)).toThrow(PlanError);
  });
});

describe('plannedContribution: dated goals', () => {
  const vacation = sub({ planKind: 'dated', targetCents: 300000, targetDate: '2027-06-01' });

  it('divides what is missing by the periods left (mockup: Summer vacation $95.69 / wk)', () => {
    expect(plannedContribution(vacation, 51215, weekly)).toBe(9569);
  });

  it('raising the target to $3,500 makes it $114.92 a week (mockup: EditSubsection)', () => {
    expect(plannedContribution({ ...vacation, targetCents: 350000 }, 51215, weekly)).toBe(11492);
  });

  it('counts periods from the start date when it is later', () => {
    // $3,000 over five months from Dec 1 (worked example 2), funded by monthly rent.
    const goal = sub({ planKind: 'dated', targetCents: 300000, targetDate: '2027-04-30', startDate: '2026-12-01' });
    expect(plannedContribution(goal, 0, { ...monthlyMxn, from: '2026-11-01' })).toBe(60000);
  });

  it('needs nothing once the target is reached', () => {
    expect(plannedContribution(vacation, 300000, weekly)).toBe(0);
    expect(plannedContribution(vacation, 310000, weekly)).toBe(0);
  });
});

describe('plannedContribution: line items', () => {
  it('rounds up each bill, then adds them (mockup: Subscriptions)', () => {
    expect(lineItemContribution(bill(1549, 'monthly'), 'USD', weekly)).toBe(388);
    expect(lineItemContribution(bill(1199, 'monthly'), 'USD', weekly)).toBe(300);
    expect(lineItemContribution(bill(299, 'monthly'), 'USD', weekly)).toBe(75);
    // Music streaming raised to $12.99 → $3.25 (EditLineItem: $8.02 → $8.27).
    expect(lineItemContribution(bill(1299, 'monthly'), 'USD', weekly)).toBe(325);
  });

  it('a yearly bill divides by the periods left until it is due', () => {
    // Domain name: $20.00 a year, due Mar 3, 2027 → 13 weekly allocations from Dec 7.
    expect(lineItemContribution(bill(2000, 'yearly', { nextDueDate: '2027-03-03' }), 'USD', weekly)).toBe(154);
    // Without a due date, a year of weeks: $0.39.
    expect(lineItemContribution(bill(2000, 'yearly'), 'USD', weekly)).toBe(39);
  });

  it('pays only its share of a split bill (mockup: Mortgage share 40%)', () => {
    const mortgage = bill(1_800_000, 'monthly', { paymentCurrency: 'MXN', shareBp: 4000 });
    expect(lineItemContribution(mortgage, 'MXN', monthlyMxn)).toBe(720_000);
  });

  it('sums the subsection’s bills', () => {
    const subscriptions = sub({
      planKind: 'line_items',
      lineItems: [bill(1549, 'monthly'), bill(1199, 'monthly'), bill(299, 'monthly'), bill(2000, 'yearly')],
    });
    expect(plannedContribution(subscriptions, 0, weekly)).toBe(802);
  });
});

describe('targetStatus', () => {
  it('behind: Health insurance $320 due next week, holding $160 at $80 / wk → behind $80', () => {
    const health = sub({ planKind: 'recurring', amountCents: 32000, cadence: 'monthly', nextDueDate: '2026-12-10' });
    expect(targetStatus(health, 16000, 8000, weekly)).toEqual({
      kind: 'behind',
      amountCents: 8000,
      target: { amountCents: 32000, dueDate: '2026-12-10' },
    });
  });

  it('on track: a dated goal funded at its planned contribution', () => {
    const vacation = sub({ planKind: 'dated', targetCents: 300000, targetDate: '2027-06-01' });
    const contribution = plannedContribution(vacation, 51215, weekly);
    expect(targetStatus(vacation, 51215, contribution, weekly)?.kind).toBe('on_track');
  });

  it('ahead: more than the plan requires is flagged, never capped', () => {
    const rent = sub({ planKind: 'recurring', amountCents: 160000, cadence: 'monthly', nextDueDate: '2027-01-01' });
    // 4 allocations (Dec 7–28) of $400 on top of $200 → $1,800 for a $1,600 bill.
    expect(targetStatus(rent, 20000, 40000, weekly)).toMatchObject({ kind: 'ahead', amountCents: 20000 });
  });

  it('the next target of a bills subsection is the bill(s) due soonest', () => {
    const subscriptions = sub({
      planKind: 'line_items',
      lineItems: [
        bill(1549, 'monthly', { nextDueDate: '2026-12-05' }),
        bill(1199, 'monthly', { nextDueDate: '2026-12-12' }),
        bill(299, 'monthly', { nextDueDate: '2026-12-05' }),
      ],
    });
    expect(nextTarget(subscriptions, weekly)).toEqual({ amountCents: 1848, dueDate: '2026-12-05' });
  });

  it('no flag without a dated target', () => {
    expect(
      targetStatus(sub({ planKind: 'recurring', amountCents: 7500, cadence: 'weekly' }), 0, 7500, weekly),
    ).toBeNull();
    expect(targetStatus(sub({ planKind: 'none' }), 0, 0, weekly)).toBeNull();
  });
});

describe('estimateInCurrency', () => {
  const rates = [{ fromCurrency: 'USD', toCurrency: 'MXN', rateE8: 1_700_000_000 }];
  it('converts a foreign estimate at the planning rate, rounded up', () => {
    // MXN 349.00 at 17.00 per USD = $20.529… → $20.53 (ExpenseForeign mockup)
    expect(estimateInCurrency(34900, 'MXN', 'USD', rates)).toBe(2053);
  });
  it('takes the share the subsection pays', () => {
    expect(estimateInCurrency(15000, 'USD', 'USD', [], 4000)).toBe(6000);
  });
});
