/** Milestone 6: spending categories, the home-currency lock, the sync account and due dates. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { member } from '../schema';
import { resetTestDb, testDb } from '../test-db';
import {
  createHousehold,
  createLineItem,
  createLocation,
  createSpendingCategory,
  createSubsection,
  getDueDates,
  getHistory,
  hasEntries,
  listIncomeSources,
  listSpendingCategories,
  logSpend,
  moveSpendingCategory,
  removeSpendingCategory,
  renameSpendingCategory,
  setSyncAccountId,
} from './index';

vi.mock('@/db/client', async () => ({ db: (await import('../test-db')).testDb }));

beforeEach(async () => {
  await resetTestDb();
  await createHousehold({
    name: 'Our household',
    homeCurrency: 'USD',
    incomeSources: [
      {
        name: 'Weekly paycheck',
        currency: 'USD',
        cadence: 'weekly',
        anchorDate: '2026-11-02',
        minExpectedCents: 120000,
        isSpendingPeriodSource: true,
      },
    ],
  });
});

const names = async () => (await listSpendingCategories()).map((c) => c.name);

describe('spending categories', () => {
  it('adds, renames, reorders and refuses duplicates', async () => {
    expect(await names()).toEqual(['Gas', 'Groceries', 'Other']);
    const eatingOut = await createSpendingCategory('  Eating out ');
    await expect(createSpendingCategory('gas')).rejects.toThrow('There is already a category called gas');
    await expect(createSpendingCategory(' ')).rejects.toThrow('Give the category a name');
    await renameSpendingCategory(eatingOut, 'Restaurants');
    await moveSpendingCategory(eatingOut, -1);
    expect(await names()).toEqual(['Gas', 'Groceries', 'Restaurants', 'Other']);
    await moveSpendingCategory(eatingOut, -1);
    await moveSpendingCategory(eatingOut, -1);
    await moveSpendingCategory(eatingOut, -1); // already first: nothing happens
    expect(await names()).toEqual(['Restaurants', 'Gas', 'Groceries', 'Other']);
  });

  it('renaming updates past spends; removing one shows them as Unlabeled', async () => {
    const checking = await createLocation({
      name: 'Checking',
      currency: 'USD',
      kind: 'bank',
      openingBalanceCents: 100000,
      openedOn: '2026-11-01',
    });
    const gas = (await listSpendingCategories()).find((c) => c.name === 'Gas')?.id as string;
    await logSpend({ locationId: checking, amountCents: 4000, occurredOn: '2026-12-02', spendingCategoryId: gas });
    await renameSpendingCategory(gas, 'Fuel');
    const spend = async () => (await getHistory()).find((h) => h.kind === 'expense');
    expect(await spend()).toMatchObject({ title: 'Fuel', categoryName: 'Fuel' });
    await removeSpendingCategory(gas);
    expect(await names()).toEqual(['Groceries', 'Other']);
    expect(await spend()).toMatchObject({ title: 'Unlabeled', categoryName: null });
    // The name is free again
    await createSpendingCategory('Fuel');
  });
});

describe('household settings', () => {
  it('the home currency locks once money is entered', async () => {
    expect(await hasEntries()).toBe(false);
    await createLocation({
      name: 'Cash',
      currency: 'USD',
      kind: 'cash',
      openingBalanceCents: 5000,
      openedOn: '2026-12-01',
    });
    expect(await hasEntries()).toBe(true);
  });

  it('records the account used for sync on the owner', async () => {
    await setSyncAccountId('me@example.com');
    expect((await testDb.select().from(member).all()).map((m) => m.syncAccountId)).toEqual(['me@example.com']);
    await setSyncAccountId(null);
    expect((await testDb.select().from(member).all())[0]?.syncAccountId).toBeNull();
  });
});

describe('due dates', () => {
  it('lists the next payday and each bill with a due date, soonest first', async () => {
    const paycheck = (await listIncomeSources())[0]?.id as string;
    const rent = await createSubsection({
      name: 'Rent',
      currency: 'USD',
      role: 'obligatory',
      fundedByIncomeSourceId: paycheck,
      planKind: 'recurring',
      amountCents: 160000,
      cadence: 'monthly',
      nextDueDate: '2027-01-01',
    });
    const utilities = await createSubsection({
      name: 'Utilities',
      currency: 'USD',
      role: 'obligatory',
      fundedByIncomeSourceId: paycheck,
      planKind: 'line_items',
    });
    await createLineItem({
      subsectionId: utilities,
      name: 'Electricity',
      estimateCents: 15000,
      cadence: 'monthly',
      nextDueDate: '2026-12-02',
    });
    await createLineItem({ subsectionId: utilities, name: 'Water', estimateCents: 4000, cadence: 'monthly' });
    // Thursday Dec 3: the next weekly payday (anchored on Mondays) is Dec 7
    expect((await getDueDates('2026-12-03')).map((d) => [d.kind, d.name, d.date, d.repeat, d.amountCents])).toEqual([
      ['bill', 'Electricity', '2026-12-02', 'monthly', 15000],
      ['payday', 'Weekly paycheck', '2026-12-07', 'weekly', 120000],
      ['bill', 'Rent', '2027-01-01', 'monthly', 160000],
    ]);
    // On a payday, that payday is next
    expect((await getDueDates('2026-12-07')).find((d) => d.kind === 'payday')?.date).toBe('2026-12-07');
    expect(rent).toBeTruthy();
  });
});
