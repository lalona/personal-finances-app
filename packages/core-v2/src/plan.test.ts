import { describe, expect, it } from 'vitest';
import { type BucketPlan, nextDueAfter, steadyWeekly, weeklyNeed, weeksUntil } from './plan';

const today = '2026-12-15';

describe('weeksUntil', () => {
  it('counts whole weeks, rounding up, and never less than one', () => {
    expect(weeksUntil(today, '2026-12-22')).toBe(1);
    expect(weeksUntil(today, '2026-12-23')).toBe(2);
    expect(weeksUntil(today, '2026-12-15')).toBe(1);
    expect(weeksUntil(today, '2026-12-01')).toBe(1);
  });
});

describe('weeklyNeed', () => {
  it('splits what is missing for a goal over the weeks left (the plan doc: about 179 a week)', () => {
    const plan: BucketPlan = { kind: 'goal', target: { type: 'by_date', amount: 600000, date: '2027-06-30' } };
    // Dec 15 to Jun 30 is 197 days, 29 weeks rounded up: 5,000 missing / 29 weeks.
    expect(weeklyNeed(plan, 100000, today, 43)).toBe(Math.ceil(500000 / 29));
  });

  it('asks for nothing once the target is reached', () => {
    const plan: BucketPlan = { kind: 'goal', target: { type: 'by_date', amount: 50000, date: '2027-06-30' } };
    expect(weeklyNeed(plan, 60000, today, 43)).toBe(0);
  });

  it('covers a repeating bill by its next due date', () => {
    const plan: BucketPlan = {
      kind: 'bill',
      target: { type: 'repeats', amount: 6000, every: 'month', interval: 1, nextDue: '2026-12-20' },
    };
    expect(weeklyNeed(plan, 2000, today, 43)).toBe(4000);
  });

  it('adds up the steady weekly amount of each sub-item (the plan doc: about 53 a week)', () => {
    const plan: BucketPlan = {
      kind: 'bill',
      target: {
        type: 'items',
        items: [
          { name: 'Phone', amount: 6000, every: 'month', interval: 1, nextDue: '2026-12-20' },
          { name: 'Internet', amount: 7000, every: 'month', interval: 1, nextDue: '2026-12-28' },
          { name: 'Car insurance', amount: 60000, every: 'month', interval: 6, nextDue: '2027-03-01' },
        ],
      },
    };
    // 60 / 4.3 + 70 / 4.3 + 600 / 25.8, each rounded up to the cent.
    expect(weeklyNeed(plan, 0, today, 43)).toBe(1396 + 1628 + 2326);
  });

  it('is zero without a target', () => {
    expect(weeklyNeed({ kind: 'none', target: { type: 'none' } }, 0, today, 43)).toBe(0);
  });
});

describe('steadyWeekly', () => {
  it('uses the household weeks per month', () => {
    const phone = { amount: 6000, every: 'month' as const, interval: 1, nextDue: '2026-12-20' };
    expect(steadyWeekly(phone, 40)).toBe(1500);
    expect(steadyWeekly({ ...phone, every: 'week' }, 43)).toBe(6000);
    expect(steadyWeekly({ ...phone, every: 'year', amount: 52000 }, 43)).toBe(1000);
  });
});

describe('nextDueAfter', () => {
  it('moves a monthly bill a month on, clamping short months', () => {
    expect(nextDueAfter({ amount: 1, every: 'month', interval: 1, nextDue: '2027-01-31' })).toBe('2027-02-28');
    expect(nextDueAfter({ amount: 1, every: 'week', interval: 2, nextDue: '2026-12-20' })).toBe('2027-01-03');
  });
});
