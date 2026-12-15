import { cents } from '@sfa/core';
import { describe, expect, it } from 'vitest';
import type { Location, Movement } from './model';
import { type BucketPlan, currentDue, weeklyNeed } from './plan';
import { bucketWeekChanges, weekProgress } from './progress';

const loc = (id: string, owner: Location['owner'], currency = 'USD'): Location => ({
  id,
  name: id,
  currency,
  owner,
  kind: owner === 'mine' ? 'checking' : 'outside',
});
const locations = new Map(
  [loc('checking', 'mine'), loc('savings', 'mine'), loc('work', 'outside'), loc('spent', 'outside')].map((l) => [
    l.id,
    l,
  ]),
);

let n = 0;
const move = (
  from: [string, string],
  to: [string, string],
  amount: number,
  extra: Partial<Movement> = {},
): Movement => ({
  id: `m${++n}`,
  occurredOn: '2026-12-12',
  from: { locationId: from[0], bucketId: from[1] },
  to: { locationId: to[0], bucketId: to[1] },
  amountOut: cents(amount),
  amountIn: cents(amount),
  ...extra,
});

describe('currentDue', () => {
  const monthly = { amount: 6000, every: 'month' as const, interval: 1, nextDue: '2026-01-31' };
  it('keeps a due date that has not passed', () => {
    expect(currentDue(monthly, '2026-01-31')).toBe('2026-01-31');
  });
  it('moves a passed date forward by whole cycles, keeping the day after a short month', () => {
    expect(currentDue(monthly, '2026-02-01')).toBe('2026-02-28');
    expect(currentDue(monthly, '2026-03-01')).toBe('2026-03-31');
  });
  it('moves weekly and yearly dates too', () => {
    expect(currentDue({ ...monthly, every: 'week', interval: 2, nextDue: '2026-12-01' }, '2026-12-16')).toBe(
      '2026-12-29',
    );
    expect(currentDue({ ...monthly, every: 'year', nextDue: '2025-03-01' }, '2026-12-16')).toBe('2027-03-01');
  });
  it('makes a repeating bucket save for the next payment once the last one is past', () => {
    const plan: BucketPlan = { kind: 'bill', target: { type: 'repeats', ...monthly, nextDue: '2026-11-20' } };
    // Next due Dec 20, under a week away: the whole amount is needed this week.
    expect(weeklyNeed(plan, 0, '2026-12-15', 43)).toBe(6000);
    expect(weeklyNeed(plan, 0, '2026-12-21', 43)).toBe(Math.ceil(6000 / 5));
  });
});

describe('bucketWeekChanges', () => {
  it('counts money put in, money taken out, and leaves paying out aside', () => {
    const changes = bucketWeekChanges(
      [
        move(['work', 'Work'], ['savings', 'Bills'], 5000),
        move(['checking', 'Unassigned'], ['savings', 'Bills'], 2000),
        move(['savings', 'Bills'], ['spent', 'Phone'], 6000),
        move(['savings', 'Bills'], ['checking', 'Tithe'], 1000),
      ],
      locations,
    );
    expect(changes.get('Bills')?.get('USD')).toEqual({ change: 0, counted: 6000 });
    expect(changes.get('Unassigned')?.get('USD')).toEqual({ change: -2000, counted: -2000 });
    // Outside locations' buckets are not your money.
    expect(changes.get('Work')).toBeUndefined();
    expect(changes.get('Phone')).toBeUndefined();
  });

  it('treats the undo of a payment as paying out, and the undo of income as counting', () => {
    const changes = bucketWeekChanges(
      [
        move(['spent', 'Phone'], ['savings', 'Bills'], 6000, { reversesId: 'old-payment' }),
        move(['savings', 'Bills'], ['work', 'Work'], 1000, { reversesId: 'old-income' }),
      ],
      locations,
    );
    expect(changes.get('Bills')?.get('USD')).toEqual({ change: 5000, counted: -1000 });
  });
});

describe('weekProgress', () => {
  const goal: BucketPlan = { kind: 'goal', target: { type: 'by_date', amount: 600000, date: '2027-06-30' } };
  const start = '2026-12-11';
  const weekly = Math.ceil(520000 / 29);

  it('is null without a target', () => {
    expect(weekProgress({ kind: 'none', target: { type: 'none' } }, 0, { change: 0, counted: 0 }, start, 43)).toBe(
      null,
    );
  });

  it('keeps this week’s amount fixed and compares what was put in', () => {
    expect(weekProgress(goal, 80000, { change: 0, counted: 0 }, start, 43)).toEqual({
      weekly,
      putIn: 0,
      status: { kind: 'behind', amount: weekly },
    });
    expect(weekProgress(goal, 80000, { change: weekly, counted: weekly }, start, 43)?.status).toEqual({
      kind: 'on_track',
      amount: 0,
    });
    expect(weekProgress(goal, 80000, { change: weekly + 500, counted: weekly + 500 }, start, 43)?.status).toEqual({
      kind: 'ahead',
      amount: 500,
    });
  });

  it('counts money lent out of the bucket as behind', () => {
    expect(weekProgress(goal, 80000, { change: weekly - 20000, counted: weekly - 20000 }, start, 43)?.status).toEqual({
      kind: 'behind',
      amount: 20000,
    });
  });

  it('compares a reached target with the balance', () => {
    expect(weekProgress(goal, 610000, { change: 0, counted: 0 }, start, 43)).toEqual({
      weekly: 0,
      putIn: 0,
      status: { kind: 'ahead', amount: 10000 },
    });
    expect(weekProgress(goal, 600000, { change: -5000, counted: -5000 }, start, 43)?.status).toEqual({
      kind: 'behind',
      amount: 5000,
    });
  });

  it('does not put a bill behind for being paid', () => {
    const bills: BucketPlan = {
      kind: 'bill',
      target: {
        type: 'items',
        items: [{ name: 'Phone', amount: 6000, every: 'month', interval: 1, nextDue: '2026-12-20' }],
      },
    };
    const progress = weekProgress(bills, 6000, { change: 1396 - 6000, counted: 1396 }, start, 43);
    expect(progress).toEqual({ weekly: 1396, putIn: 1396, status: { kind: 'on_track', amount: 0 } });
  });
});
