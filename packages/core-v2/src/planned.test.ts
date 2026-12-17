import { cents } from '@sfa/core';
import { describe, expect, it } from 'vitest';
import type { Movement } from './model';
import { oneCurrency, reverseMovement } from './movement';
import {
  coverOccurrence,
  coverProgress,
  loanRemaining,
  occurrenceDate,
  occurrences,
  type PlannedMovement,
  repeatingCoverOccurrences,
} from './planned';

// The plan doc's example: 200 taken from Mortgage savings for Tithe, paid back from Checking / Tithe.
const taken: Movement = {
  id: 'take',
  occurredOn: '2026-12-15',
  from: { locationId: 'checking-bof', bucketId: 'mortgage' },
  to: { locationId: 'cash', bucketId: 'tithe' },
  ...oneCurrency(20000),
  loanId: 'loan1',
  loanRole: 'taken',
};

const weekly: PlannedMovement = {
  id: 'p1',
  from: { locationId: 'checking', bucketId: 'tithe' },
  to: { locationId: 'checking-bof', bucketId: 'mortgage' },
  expectedAmount: 5000,
  firstOn: '2026-12-17',
  repeat: 'week',
  interval: 1,
  loanId: 'loan1',
};

const repay = (id: string, amount: number, plannedOn: string): Movement => ({
  id,
  occurredOn: plannedOn,
  from: weekly.from,
  to: weekly.to,
  ...oneCurrency(amount),
  plannedId: 'p1',
  plannedOn,
  loanId: 'loan1',
  loanRole: 'repayment',
});

describe('occurrenceDate', () => {
  it('steps weeks, and keeps the day of the month for monthly plans', () => {
    expect(occurrenceDate(weekly, 3)).toBe('2027-01-07');
    const monthly: PlannedMovement = { ...weekly, repeat: 'month', firstOn: '2027-01-31' };
    expect(occurrenceDate(monthly, 1)).toBe('2027-02-28');
    expect(occurrenceDate(monthly, 2)).toBe('2027-03-31');
  });
});

describe('a loan paid back weekly', () => {
  it('in another currency, keeps the planned amount and stops once repaid', () => {
    const list = occurrences(weekly, '2027-01-07', [], [taken], loanRemaining('loan1', [taken]), false);
    expect(list.map((o) => [o.status, o.expectedAmount])).toEqual(
      ['2026-12-17', '2026-12-24', '2026-12-31', '2027-01-07'].map(() => ['due', 5000]),
    );
    expect(occurrences(weekly, '2027-01-07', [], [taken], 0, false).every((o) => o.status === 'skipped')).toBe(true);
  });

  it('has four reminders of 50, the last on Jan 7', () => {
    const list = occurrences(weekly, '2027-02-01', [], [taken], loanRemaining('loan1', [taken]));
    expect(list.filter((o) => o.status === 'due').map((o) => [o.dueOn, o.expectedAmount])).toEqual([
      ['2026-12-17', 5000],
      ['2026-12-24', 5000],
      ['2026-12-31', 5000],
      ['2027-01-07', 5000],
    ]);
  });

  it('expects only what is left after a smaller repayment', () => {
    const movements = [taken, repay('r1', 3000, '2026-12-17')];
    expect(loanRemaining('loan1', movements)).toBe(17000);
    const list = occurrences(weekly, '2027-02-01', [], movements, loanRemaining('loan1', movements));
    expect(list[0]?.status).toBe('done');
    const due = list.filter((o) => o.status === 'due').map((o) => o.expectedAmount);
    expect(due).toEqual([5000, 5000, 5000, 2000]);
  });

  it('makes an occurrence due again when its repayment is undone', () => {
    const r = repay('r1', 5000, '2026-12-17');
    const movements = [taken, r, reverseMovement(r, 'x1', '2026-12-18')];
    expect(loanRemaining('loan1', movements)).toBe(20000);
    expect(occurrences(weekly, '2026-12-20', [], movements)[0]?.status).toBe('due');
  });
});

describe('exceptions', () => {
  it('skip an occurrence or move it to another date and amount', () => {
    const list = occurrences(
      { ...weekly, loanId: null, count: 3 },
      '2027-02-01',
      [
        { plannedId: 'p1', dueOn: '2026-12-24', action: 'skip' },
        { plannedId: 'p1', dueOn: '2026-12-31', action: 'change', newOn: '2027-01-02', newAmount: 7000 },
      ],
      [],
    );
    expect(list.map((o) => [o.status, o.showOn, o.expectedAmount])).toEqual([
      ['due', '2026-12-17', 5000],
      ['skipped', '2026-12-24', 5000],
      ['due', '2027-01-02', 7000],
    ]);
  });

  it('shows a one-time plan once', () => {
    expect(occurrences({ ...weekly, repeat: 'once', loanId: null }, '2027-12-31', [], [])).toHaveLength(1);
  });
});

describe('covers', () => {
  const cover: PlannedMovement = {
    id: 'cover',
    kind: 'cover',
    from: { locationId: 'usd-checking', bucketId: 'bills' },
    to: { locationId: 'mx-card', bucketId: 'spending' },
    expectedAmount: 1,
    firstOn: '2026-12-31',
    repeat: 'once',
    interval: 1,
  };
  const spend = (id: string, amount: number, extra: Partial<Movement> = {}): Movement => ({
    id,
    occurredOn: '2026-12-05',
    from: { locationId: 'mx-card', bucketId: 'spending' },
    to: { locationId: 'spent', bucketId: 'spending' },
    amountOut: cents(amount),
    amountIn: cents(amount),
    ...extra,
  });
  const recovery = (id: string, usd: number, mxn: number): Movement => ({
    id,
    occurredOn: '2026-12-31',
    from: { locationId: 'usd-checking', bucketId: 'bills' },
    to: { locationId: 'mx-card', bucketId: 'spending' },
    amountOut: cents(usd),
    amountIn: cents(mxn),
    plannedId: 'cover',
    plannedOn: '2026-12-31',
  });

  it('adds up what the covered movements took out, and counts what arrived back', () => {
    const movements = [spend('a', 30000), spend('b', 20000), recovery('r1', 1700, 30000)];
    const progress = coverProgress(cover, new Set(['a', 'b']), 0, movements);
    expect(progress).toEqual({ total: 50000, recovered: 30000, left: 20000 });
    expect(coverOccurrence(cover, progress, [])).toMatchObject({ status: 'due', expectedAmount: 20000 });
  });

  it('is done once nothing is left, and due again when a recovery is undone', () => {
    const r = recovery('r1', 2800, 50000);
    const done = coverProgress(cover, new Set(['a']), 0, [spend('a', 50000), r]);
    expect(coverOccurrence(cover, done, []).status).toBe('done');
    const undone = coverProgress(cover, new Set(['a']), 0, [
      spend('a', 50000),
      r,
      { ...recovery('u', 2800, 50000), id: 'u', reversesId: 'r1', plannedId: null, plannedOn: null },
    ]);
    expect(undone.left).toBe(50000);
  });

  it('takes off an undone covered movement, and counts a typed amount', () => {
    const movements = [spend('a', 30000), { ...spend('undo-a', 30000), reversesId: 'a' }];
    expect(coverProgress(cover, new Set(['a']), 12000, movements)).toEqual({ total: 12000, recovered: 0, left: 12000 });
  });

  it('can be moved or skipped', () => {
    const p = { total: 100, recovered: 0, left: 100 };
    expect(
      coverOccurrence(cover, p, [{ plannedId: 'cover', dueOn: '2026-12-31', action: 'change', newOn: '2027-01-05' }]),
    ).toMatchObject({ showOn: '2027-01-05', status: 'due' });
    expect(coverOccurrence(cover, p, [{ plannedId: 'cover', dueOn: '2026-12-31', action: 'skip' }]).status).toBe(
      'skipped',
    );
  });
});

describe('repeating covers', () => {
  const monthly: PlannedMovement = {
    id: 'card',
    kind: 'cover',
    from: { locationId: 'usd-checking', bucketId: 'bills' },
    to: { locationId: 'mx-card', bucketId: 'spending' },
    expectedAmount: 1,
    firstOn: '2026-12-31',
    repeat: 'month',
    interval: 1,
  };
  const out = (id: string, on: string, amount: number, extra: Partial<Movement> = {}): Movement => ({
    id,
    occurredOn: on,
    from: { locationId: 'mx-card', bucketId: 'spending' },
    to: { locationId: 'tienda', bucketId: 'spending' },
    amountOut: cents(amount),
    amountIn: cents(amount),
    ...extra,
  });
  const back = (id: string, on: string, dueOn: string, usd: number, mxn: number): Movement => ({
    id,
    occurredOn: on,
    from: { locationId: 'usd-checking', bucketId: 'bills' },
    to: { locationId: 'mx-card', bucketId: 'spending' },
    amountOut: cents(usd),
    amountIn: cents(mxn),
    plannedId: 'card',
    plannedOn: dueOn,
  });

  it('covers what left the place each month, by period', () => {
    const periods = repeatingCoverOccurrences(
      monthly,
      '2027-01-31',
      [],
      [
        out('nov', '2026-11-30', 99900),
        out('a', '2026-12-01', 30000),
        out('b', '2026-12-31', 20000),
        out('c', '2027-01-01', 15000),
      ],
    );
    expect(periods.map((p) => [p.periodStart, p.dueOn, p.total, p.status])).toEqual([
      ['2026-12-01', '2026-12-31', 50000, 'due'],
      ['2027-01-01', '2027-01-31', 15000, 'due'],
    ]);
  });

  it('lowers it for a refund and for recoveries, and leaves out what a one-off cover covers', () => {
    const refund: Movement = {
      ...out('r', '2026-12-10', 5000),
      from: { locationId: 'tienda', bucketId: 'spending' },
      to: { locationId: 'mx-card', bucketId: 'spending' },
    };
    const [dec] = repeatingCoverOccurrences(
      monthly,
      '2026-12-31',
      [],
      [
        out('a', '2026-12-05', 30000),
        out('other', '2026-12-06', 8000),
        refund,
        back('p', '2027-01-02', '2026-12-31', 1000, 17000),
      ],
      new Set(['other']),
    );
    // 300 − 50 refund = 250 to cover; 170 back: 80 left. The recovery (in January) isn't January's.
    expect(dec).toMatchObject({ total: 25000, recovered: 17000, expectedAmount: 8000, status: 'due' });
    const [, jan] = repeatingCoverOccurrences(
      monthly,
      '2027-01-31',
      [],
      [back('p', '2027-01-02', '2026-12-31', 1000, 17000)],
    );
    expect(jan).toMatchObject({ total: 0, status: 'done' });
  });

  it('is done once put back, due again after an undo, and can be skipped or moved', () => {
    const r = back('p', '2027-01-02', '2026-12-31', 2800, 50000);
    const spends = [out('a', '2026-12-05', 50000)];
    expect(repeatingCoverOccurrences(monthly, '2026-12-31', [], [...spends, r])[0]?.status).toBe('done');
    const undo: Movement = { ...r, id: 'u', reversesId: 'p', plannedId: null, plannedOn: null, from: r.to, to: r.from };
    expect(repeatingCoverOccurrences(monthly, '2026-12-31', [], [...spends, r, undo])[0]).toMatchObject({
      status: 'due',
      expectedAmount: 50000,
    });
    const [moved] = repeatingCoverOccurrences(
      monthly,
      '2026-12-31',
      [{ plannedId: 'card', dueOn: '2026-12-31', action: 'change', newOn: '2027-01-03' }],
      spends,
    );
    expect(moved?.showOn).toBe('2027-01-03');
    expect(
      repeatingCoverOccurrences(
        monthly,
        '2026-12-31',
        [{ plannedId: 'card', dueOn: '2026-12-31', action: 'skip' }],
        spends,
      )[0]?.status,
    ).toBe('skipped');
  });

  it('weekly periods run from the day after the last due date', () => {
    const weekly = { ...monthly, repeat: 'week' as const, firstOn: '2026-12-18' };
    const [first, second] = repeatingCoverOccurrences(
      weekly,
      '2026-12-25',
      [],
      [out('a', '2026-12-12', 100), out('b', '2026-12-19', 200)],
    );
    expect([first?.periodStart, first?.total, second?.periodStart, second?.total]).toEqual([
      '2026-12-12',
      100,
      '2026-12-19',
      200,
    ]);
  });
});
