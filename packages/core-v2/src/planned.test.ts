import { describe, expect, it } from 'vitest';
import type { Movement } from './model';
import { oneCurrency, reverseMovement } from './movement';
import { loanRemaining, occurrenceDate, occurrences, type PlannedMovement } from './planned';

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
