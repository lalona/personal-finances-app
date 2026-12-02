import { describe, expect, it } from 'vitest';
import type { EntryKind } from './ledger';
import { type RemainderLine, summarizeSpendingPeriod } from './spending';

/** Entry IDs sort in ledger order, like UUIDv7. */
function line(
  entryId: string,
  kind: EntryKind,
  amountCents: number,
  extra: Partial<RemainderLine> = {},
): RemainderLine {
  return { entryId, kind, amountCents, cancelled: false, spendingCategoryId: null, ...extra };
}

describe('summarizeSpendingPeriod', () => {
  it('a normal week (weekly-spending.md): $350 available, $205 spent, $60 untracked, $85 left', () => {
    const lines = [
      line('01-income', 'income', 125000),
      line('02-alloc', 'allocation', -90000),
      line('03-spend', 'expense', -12000, { spendingCategoryId: 'groceries' }),
      line('04-spend', 'expense', -5000, { spendingCategoryId: 'gas' }),
      line('05-spend', 'expense', -3500),
      line('06-adjust', 'adjustment', -6000),
    ];
    const summary = summarizeSpendingPeriod(lines, { incomeEntryId: '01-income', allocationEntryId: '02-alloc' });
    expect(summary).toMatchObject({
      carriedCents: 0,
      fromIncomeCents: 35000,
      availableCents: 35000,
      spentCents: 20500,
      untrackedCents: 6000,
      leftCents: 8500,
    });
    expect(summary.byCategory).toEqual([
      { spendingCategoryId: 'groceries', spentCents: 12000 },
      { spendingCategoryId: 'gas', spentCents: 5000 },
      { spendingCategoryId: null, spentCents: 3500 },
    ]);
  });

  it('an overspent week carries into the next one: $350 − $40 = $310', () => {
    const lines = [
      line('01-income', 'income', 125000),
      line('02-alloc', 'allocation', -90000),
      line('03-spend', 'expense', -39000),
      line('04-income', 'income', 125000),
      line('05-alloc', 'allocation', -90000),
      line('06-spend', 'expense', -1000),
    ];
    const lastWeek = summarizeSpendingPeriod(lines, {
      incomeEntryId: '01-income',
      allocationEntryId: '02-alloc',
      nextIncomeEntryId: '04-income',
      nextAllocationEntryId: '05-alloc',
    });
    expect(lastWeek).toMatchObject({ availableCents: 35000, spentCents: 39000, leftCents: -4000 });

    const thisWeek = summarizeSpendingPeriod(lines, { incomeEntryId: '04-income', allocationEntryId: '05-alloc' });
    expect(thisWeek).toMatchObject({
      carriedCents: -4000,
      fromIncomeCents: 35000,
      availableCents: 31000,
      spentCents: 1000,
      leftCents: 30000,
    });
  });

  it('a leftover moved to a goal at week close is not carried', () => {
    const lines = [
      line('01-income', 'income', 125000),
      line('02-alloc', 'allocation', -90000),
      line('03-spend', 'expense', -26500),
      line('04-income', 'income', 125000),
      line('05-close', 'allocation', -8500),
      line('06-alloc', 'allocation', -90000),
    ];
    const lastWeek = summarizeSpendingPeriod(lines, {
      incomeEntryId: '01-income',
      allocationEntryId: '02-alloc',
      nextIncomeEntryId: '04-income',
      nextAllocationEntryId: '06-alloc',
    });
    expect(lastWeek).toMatchObject({ spentCents: 26500, movedOutCents: 8500, leftCents: 0 });
    const thisWeek = summarizeSpendingPeriod(lines, { incomeEntryId: '04-income', allocationEntryId: '06-alloc' });
    expect(thisWeek).toMatchObject({ carriedCents: 0, availableCents: 35000, leftCents: 35000 });
  });

  it('counts money added from Unassigned and ignores corrected spends', () => {
    const lines = [
      line('01-income', 'income', 125000),
      line('02-alloc', 'allocation', -90000),
      line('03-spend', 'expense', -5000, { cancelled: true }),
      line('04-reversal', 'reversal', 5000, { cancelled: true }),
      line('05-spend', 'expense', -4500),
      line('06-from-unassigned', 'allocation', 12000),
    ];
    const summary = summarizeSpendingPeriod(lines, { incomeEntryId: '01-income', allocationEntryId: '02-alloc' });
    expect(summary).toMatchObject({ addedCents: 12000, spentCents: 4500, leftCents: 35000 - 4500 + 12000 });
  });
});
