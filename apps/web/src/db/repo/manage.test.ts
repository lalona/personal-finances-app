/**
 * Milestone 2 rules: archiving and locked fields (data-model.md), priorities, starting balances
 * and the plan overview, against an in-memory SQLite database.
 */
import { buildAllocation, buildExpense } from '@sfa/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetTestDb } from '../test-db';
import {
  archiveIncomeSource,
  archiveLineItem,
  archiveSubsection,
  createHousehold,
  createIncomeSource,
  createLineItem,
  createLoan,
  createLocation,
  createSubsection,
  getCurrencyPools,
  getEntry,
  getIncomeSource,
  getPlanOverview,
  getStartingBalances,
  getSubsection,
  getSubsectionActivity,
  getSubsectionBalance,
  isIncomeCurrencyLocked,
  isSubsectionCurrencyLocked,
  listIncomeSources,
  listSubsections,
  logIncome,
  moveSubsectionPriority,
  reorderSubsections,
  setIncomeLandingLocation,
  setStartingBalances,
  updateHousehold,
  updateIncomeSource,
  updateSubsection,
  weekStart,
  writeEntry,
} from './index';

vi.mock('@/db/client', async () => ({ db: (await import('../test-db')).testDb }));

const TODAY = '2026-12-01';
const paycheckInput = {
  name: 'Weekly paycheck',
  currency: 'USD',
  cadence: 'weekly',
  anchorDate: '2026-11-30',
  minExpectedCents: 120000,
  isSpendingPeriodSource: true,
} as const;
const rentalInput = {
  name: 'Rental income',
  currency: 'MXN',
  cadence: 'monthly',
  anchorDate: '2026-12-01',
  arrival: 'irregular',
  minExpectedCents: 1_800_000,
} as const;

beforeEach(async () => {
  await resetTestDb();
  await createHousehold({ name: 'Our household', homeCurrency: 'USD', incomeSources: [paycheckInput, rentalInput] });
});

async function sourceId(name: string) {
  const source = (await listIncomeSources()).find((s) => s.name === name);
  if (!source) throw new Error(`no source ${name}`);
  return source.id;
}

async function pools(currency = 'USD') {
  const p = await getCurrencyPools(currency);
  if (!p) throw new Error('no pools');
  return p;
}

const order = async (source: string) =>
  (await listSubsections()).filter((s) => s.fundedByIncomeSourceId === source).map((s) => [s.name, s.priority]);

describe('first-run setup', () => {
  it('creates the income sources and every currency’s pools with the household', async () => {
    expect((await listIncomeSources()).map((s) => [s.name, s.currency, s.isSpendingPeriodSource])).toEqual([
      ['Weekly paycheck', 'USD', true],
      ['Rental income', 'MXN', false],
    ]);
    expect(await getCurrencyPools('MXN')).not.toBeNull();
  });

  it('refuses two sources setting the same currency’s spending week', async () => {
    await resetTestDb();
    await expect(
      createHousehold({
        name: 'Home',
        homeCurrency: 'USD',
        incomeSources: [paycheckInput, { ...paycheckInput, name: 'Second job' }],
      }),
    ).rejects.toThrow(/Only one income source/);
    await expect(createIncomeSource({ ...paycheckInput, name: 'Later job' })).rejects.toThrow();
  });

  it('home currency can change until money has been entered', async () => {
    await updateHousehold({ name: 'Home', homeCurrency: 'MXN', weeksPerMonth: '4.3', weekStartsOn: 7 });
    const checking = await createLocation({
      name: 'Checking',
      currency: 'MXN',
      kind: 'bank',
      openingBalanceCents: 100,
    });
    expect(checking).toBeTruthy();
    await expect(
      updateHousehold({ name: 'Home', homeCurrency: 'USD', weeksPerMonth: '4', weekStartsOn: 1 }),
    ).rejects.toThrow(/fixed once money/);
  });
});

describe('income sources', () => {
  it('currency is locked once it funds a subsection or has logged income', async () => {
    const paycheck = await sourceId('Weekly paycheck');
    expect(await isIncomeCurrencyLocked(paycheck)).toBe(false);
    await updateIncomeSource(paycheck, { ...paycheckInput, currency: 'EUR', isSpendingPeriodSource: false });
    await updateIncomeSource(paycheck, { ...paycheckInput, minExpectedCents: 125000 });
    expect((await getIncomeSource(paycheck)).minExpectedCents).toBe(125000);
    await createSubsection({ name: 'Rent', currency: 'USD', role: 'obligatory', fundedByIncomeSourceId: paycheck });
    expect(await isIncomeCurrencyLocked(paycheck)).toBe(true);
    await expect(updateIncomeSource(paycheck, { ...paycheckInput, currency: 'EUR' })).rejects.toThrow(
      /currency is fixed/,
    );
  });

  it('only lands in an account of its currency', async () => {
    const paycheck = await sourceId('Weekly paycheck');
    const mxnBank = await createLocation({ name: 'MXN bank', currency: 'MXN', kind: 'bank' });
    await expect(updateIncomeSource(paycheck, { ...paycheckInput, defaultLocationId: mxnBank })).rejects.toThrow(
      /USD account/,
    );
  });

  it('lands in the first non-card account of its currency until one is chosen', async () => {
    const paycheck = await sourceId('Weekly paycheck');
    await createLocation({ name: 'Visa', currency: 'USD', kind: 'credit_card' });
    expect((await getIncomeSource(paycheck)).defaultLocationId).toBeNull();
    const checking = await createLocation({ name: 'Checking', currency: 'USD', kind: 'bank' });
    await createLocation({ name: 'Savings', currency: 'USD', kind: 'bank' });
    expect((await getIncomeSource(paycheck)).defaultLocationId).toBe(checking);
  });

  it('archiving requires a new funder (same currency) or "by hand" for every subsection it funds', async () => {
    const paycheck = await sourceId('Weekly paycheck');
    const bonus = await createIncomeSource({
      name: 'Side job',
      currency: 'USD',
      cadence: 'monthly',
      anchorDate: '2026-12-01',
    });
    const rental = await sourceId('Rental income');
    const rent = await createSubsection({
      name: 'Rent',
      currency: 'USD',
      role: 'obligatory',
      fundedByIncomeSourceId: paycheck,
    });
    const gifts = await createSubsection({
      name: 'Gifts',
      currency: 'USD',
      role: 'goal',
      fundedByIncomeSourceId: paycheck,
    });
    await createSubsection({ name: 'Books', currency: 'USD', role: 'goal', fundedByIncomeSourceId: bonus });

    await expect(archiveIncomeSource(paycheck, { [rent]: bonus })).rejects.toThrow(/Choose what funds Gifts/);
    await expect(archiveIncomeSource(paycheck, { [rent]: rental, [gifts]: null })).rejects.toThrow(/active USD income/);

    await archiveIncomeSource(paycheck, { [rent]: bonus, [gifts]: null });
    expect((await listIncomeSources()).map((s) => s.name)).toEqual(['Rental income', 'Side job']);
    expect(await order(bonus)).toEqual([
      ['Books', 1],
      ['Rent', 2],
    ]);
    expect(await getSubsection(gifts)).toMatchObject({ fundedByIncomeSourceId: null, priority: null });
    // The archived source no longer holds the spending week, so another can take it.
    await updateIncomeSource(bonus, {
      name: 'Side job',
      currency: 'USD',
      cadence: 'monthly',
      anchorDate: '2026-12-01',
      isSpendingPeriodSource: true,
    });
  });
});

describe('subsections: priority', () => {
  it('new subsections go last; reorder and up/down renumber 1…n', async () => {
    const paycheck = await sourceId('Weekly paycheck');
    const ids = [];
    for (const name of ['Rent', 'Electricity', 'Emergency fund']) {
      ids.push(await createSubsection({ name, currency: 'USD', role: 'obligatory', fundedByIncomeSourceId: paycheck }));
    }
    expect(await order(paycheck)).toEqual([
      ['Rent', 1],
      ['Electricity', 2],
      ['Emergency fund', 3],
    ]);
    await reorderSubsections(paycheck, [ids[2] as string, ids[0] as string, ids[1] as string]);
    expect((await order(paycheck)).map(([n]) => n)).toEqual(['Emergency fund', 'Rent', 'Electricity']);
    await moveSubsectionPriority(ids[1] as string, 'up');
    expect((await order(paycheck)).map(([n]) => n)).toEqual(['Emergency fund', 'Electricity', 'Rent']);
    await expect(reorderSubsections(paycheck, [ids[0] as string])).rejects.toThrow(/every subsection/);
  });

  it('moving a subsection to another income puts it last there and closes the gap', async () => {
    const paycheck = await sourceId('Weekly paycheck');
    const side = await createIncomeSource({
      name: 'Side job',
      currency: 'USD',
      cadence: 'monthly',
      anchorDate: '2026-12-01',
    });
    const rent = await createSubsection({
      name: 'Rent',
      currency: 'USD',
      role: 'obligatory',
      fundedByIncomeSourceId: paycheck,
    });
    await createSubsection({ name: 'Phone', currency: 'USD', role: 'obligatory', fundedByIncomeSourceId: paycheck });
    await createSubsection({ name: 'Books', currency: 'USD', role: 'goal', fundedByIncomeSourceId: side });
    await updateSubsection(rent, { name: 'Rent', currency: 'USD', role: 'obligatory', fundedByIncomeSourceId: side });
    expect(await order(paycheck)).toEqual([['Phone', 1]]);
    expect(await order(side)).toEqual([
      ['Books', 1],
      ['Rent', 2],
    ]);
  });
});

describe('subsections: locked fields', () => {
  it('currency can change until the subsection has an entry line', async () => {
    const trip = await createSubsection({ name: 'Trip', currency: 'USD', role: 'goal' });
    await updateSubsection(trip, { name: 'Trip', currency: 'MXN', role: 'goal' });
    expect((await getSubsection(trip)).currency).toBe('MXN');
    await createLocation({ name: 'MXN bank', currency: 'MXN', kind: 'bank', openingBalanceCents: 50000 });
    await setStartingBalances('MXN', { [trip]: 10000 });
    expect(await isSubsectionCurrencyLocked(trip)).toBe(true);
    await expect(updateSubsection(trip, { name: 'Trip', currency: 'USD', role: 'goal' })).rejects.toThrow(
      /Currency is fixed/,
    );
  });

  it('a subsection cannot be funded by an income in another currency', async () => {
    const rental = await sourceId('Rental income');
    await expect(
      createSubsection({ name: 'Rent', currency: 'USD', role: 'obligatory', fundedByIncomeSourceId: rental }),
    ).rejects.toThrow(/cannot fund a USD subsection/);
  });

  it('spending money and Unassigned are not edited or archived', async () => {
    const { remainderId, unassignedId } = await pools();
    await expect(updateSubsection(remainderId, { name: 'x', currency: 'USD', role: 'goal' })).rejects.toThrow(
      /managed by the app/,
    );
    await expect(archiveSubsection(remainderId)).rejects.toThrow(/never archived/);
    await expect(archiveSubsection(unassignedId)).rejects.toThrow(/never archived/);
  });

  it('checks the plan fields', async () => {
    const base = { name: 'Insurance', currency: 'USD', role: 'obligatory' } as const;
    await expect(
      createSubsection({ ...base, planKind: 'recurring', cadence: 'yearly', amountCents: 120000 }),
    ).rejects.toThrow(/next due date/);
    await expect(createSubsection({ ...base, planKind: 'dated', targetCents: 100 })).rejects.toThrow(
      /date it is needed/,
    );
    const id = await createSubsection({
      ...base,
      planKind: 'recurring',
      cadence: 'yearly',
      amountCents: 120000,
      nextDueDate: '2027-06-15',
      targetCents: 5,
    });
    // Fields of other plan kinds are cleared.
    expect(await getSubsection(id)).toMatchObject({ nextDueDate: '2027-06-15', targetCents: null });
  });
});

describe('subsections: archiving', () => {
  it('archives an empty subsection and takes it out of its loop', async () => {
    const paycheck = await sourceId('Weekly paycheck');
    const a = await createSubsection({ name: 'A', currency: 'USD', role: 'goal', fundedByIncomeSourceId: paycheck });
    await createSubsection({ name: 'B', currency: 'USD', role: 'goal', fundedByIncomeSourceId: paycheck });
    await archiveSubsection(a);
    expect(await order(paycheck)).toEqual([['B', 1]]);
    expect((await getSubsection(a)).archivedAt).not.toBeNull();
    await expect(archiveSubsection(a)).rejects.toThrow(/already archived/);
  });

  it('a subsection with money is archived only after the money moves, in one transaction', async () => {
    await createLocation({ name: 'Checking', currency: 'USD', kind: 'bank', openingBalanceCents: 100000 });
    const vacation = await createSubsection({
      name: 'Vacation',
      currency: 'USD',
      role: 'goal',
      startingBalanceCents: 51215,
    });
    const { remainderId } = await pools();
    await expect(archiveSubsection(vacation)).rejects.toThrow(/Move its money/);
    await expect(archiveSubsection(vacation, { moveTo: (await pools('MXN')).remainderId })).rejects.toThrow(
      /active USD/,
    );
    expect((await getSubsection(vacation)).archivedAt).toBeNull();

    await archiveSubsection(vacation, { moveTo: remainderId });
    expect(await getSubsectionBalance(vacation)).toBe(0);
    expect(await getSubsectionBalance(remainderId)).toBe(51215);
    expect((await getSubsection(vacation)).archivedAt).not.toBeNull();
    // History stays.
    expect((await getSubsectionActivity(vacation)).map((a) => [a.kind, a.amountCents])).toEqual([
      ['allocation', -51215],
      ['opening_balance', 51215],
    ]);
  });

  it('an overdrawn subsection is covered before it is archived', async () => {
    const checking = await createLocation({
      name: 'Checking',
      currency: 'USD',
      kind: 'bank',
      openingBalanceCents: 100000,
    });
    const electricity = await createSubsection({
      name: 'Electricity',
      currency: 'USD',
      role: 'obligatory',
      startingBalanceCents: 15000,
    });
    await writeEntry(
      buildExpense({
        occurredOn: TODAY,
        currency: 'USD',
        from: [{ subsectionId: electricity, amountCents: 17000 }],
        paidWith: [{ locationId: checking, amountCents: 17000 }],
      }),
    );
    const { unassignedId } = await pools();
    await archiveSubsection(electricity, { moveTo: unassignedId });
    expect(await getSubsectionBalance(electricity)).toBe(0);
    expect(await getSubsectionBalance(unassignedId)).toBe(100000 - 15000 - 2000);
  });

  it('is refused while an open self-loan uses it', async () => {
    await createLocation({ name: 'Checking', currency: 'USD', kind: 'bank', openingBalanceCents: 100000 });
    const emergency = await createSubsection({
      name: 'Emergency',
      currency: 'USD',
      role: 'goal',
      startingBalanceCents: 50000,
    });
    const car = await createSubsection({ name: 'Car', currency: 'USD', role: 'obligatory' });
    await createLoan({
      name: 'Car repair',
      borrowerSubsectionId: car,
      lenders: [{ subsectionId: emergency, principalCents: 10000 }],
      occurredOn: TODAY,
    });
    await expect(archiveSubsection(emergency, { moveTo: (await pools()).remainderId })).rejects.toThrow(/self-loan/);
  });
});

describe('line items', () => {
  it('an archived bill stops its share of the plan; past payments keep pointing at it', async () => {
    const checking = await createLocation({
      name: 'Checking',
      currency: 'USD',
      kind: 'bank',
      openingBalanceCents: 100000,
    });
    const paycheck = await sourceId('Weekly paycheck');
    const subs = await createSubsection({
      name: 'Subscriptions',
      currency: 'USD',
      role: 'obligatory',
      fundedByIncomeSourceId: paycheck,
    });
    const netflix = await createLineItem({
      subsectionId: subs,
      name: 'Netflix',
      estimateCents: 1549,
      cadence: 'monthly',
      nextDueDate: '2026-12-05',
    });
    await createLineItem({
      subsectionId: subs,
      name: 'Music',
      estimateCents: 1199,
      cadence: 'monthly',
      nextDueDate: '2026-12-12',
    });
    expect((await getSubsection(subs)).planKind).toBe('line_items');

    const planned = async () => (await getPlanOverview(TODAY)).incomes[0]?.subsections[0]?.contributionCents;
    expect(await planned()).toBe(388 + 300);

    const paid = await writeEntry(
      buildExpense({
        occurredOn: '2026-12-05',
        currency: 'USD',
        lineItemId: netflix,
        from: [{ subsectionId: subs, amountCents: 1549 }],
        paidWith: [{ locationId: checking, amountCents: 1549 }],
      }),
    );
    await archiveLineItem(netflix);
    expect(await planned()).toBe(300);
    expect((await getEntry(paid))?.lineItemId).toBe(netflix);
  });

  it('a yearly bill needs a due date', async () => {
    const subs = await createSubsection({ name: 'Subscriptions', currency: 'USD', role: 'obligatory' });
    await expect(
      createLineItem({ subsectionId: subs, name: 'Domain', estimateCents: 2000, cadence: 'yearly' }),
    ).rejects.toThrow(/next due date/);
  });
});

describe('starting balances', () => {
  it('moves money from Unassigned; a change is a reversal plus a new one', async () => {
    await createLocation({ name: 'Checking', currency: 'USD', kind: 'bank', openingBalanceCents: 240000 });
    await createLocation({ name: 'Cash', currency: 'USD', kind: 'cash', openingBalanceCents: 20000 });
    const rent = await createSubsection({ name: 'Rent', currency: 'USD', role: 'obligatory' });
    const fund = await createSubsection({ name: 'Emergency fund', currency: 'USD', role: 'goal' });
    const allowance = await createSubsection({
      name: 'Allowance',
      currency: 'USD',
      role: 'obligatory',
      behavior: 'pass_through',
    });
    const { unassignedId } = await pools();

    await setStartingBalances('USD', { [rent]: 80000, [fund]: 100000 });
    expect(await getSubsectionBalance(unassignedId)).toBe(260000 - 180000);

    await setStartingBalances('USD', { [rent]: 75000, [fund]: 100000 });
    const balances = await getStartingBalances('USD');
    expect([...balances.entries()].map(([id, b]) => [id, b.cents]).sort()).toEqual(
      [
        [rent, 75000],
        [fund, 100000],
      ].sort(),
    );
    expect(await getSubsectionBalance(rent)).toBe(75000);

    await setStartingBalances('USD', { [rent]: 0 });
    expect(await getSubsectionBalance(rent)).toBe(0);
    expect((await getStartingBalances('USD')).has(rent)).toBe(false);
    expect(await getSubsectionBalance(unassignedId)).toBe(260000 - 100000);

    await expect(setStartingBalances('USD', { [allowance]: 100 })).rejects.toThrow(/starts empty/);
  });
});

describe('plan overview', () => {
  it('works out each income’s plan, what it leaves for spending money, and flags', async () => {
    const paycheck = await sourceId('Weekly paycheck');
    const checking = await createLocation({
      name: 'Checking',
      currency: 'USD',
      kind: 'bank',
      openingBalanceCents: 240000,
    });
    await setIncomeLandingLocation(paycheck, checking);
    const rent = await createSubsection({
      name: 'Rent',
      currency: 'USD',
      role: 'obligatory',
      fundedByIncomeSourceId: paycheck,
      planKind: 'recurring',
      amountCents: 160000,
      cadence: 'monthly',
      nextDueDate: '2026-12-01',
      startingBalanceCents: 80000,
    });
    await createSubsection({
      name: 'Summer vacation',
      currency: 'USD',
      role: 'goal',
      fundedByIncomeSourceId: paycheck,
      planKind: 'dated',
      targetCents: 300000,
      targetDate: '2027-06-01',
    });

    const overview = await getPlanOverview(TODAY);
    const income = overview.incomes.find((i) => i.source.id === paycheck);
    expect(income?.due).toBe(true);
    expect(income?.nextPeriod).toEqual({ start: '2026-11-30', end: '2026-12-06' });
    // Rent $400 / wk; vacation $3,000 over 27 weekly periods (Nov 30 – May 31) = $111.12.
    expect(income?.subsections.map((s) => [s.subsection.name, s.contributionCents])).toEqual([
      ['Rent', 40000],
      ['Summer vacation', 11112],
    ]);
    expect(income?.plannedCents).toBe(51112);
    expect(income?.leftForSpendingCents).toBe(120000 - 51112);
    // Rent holds $800 with $1,600 due today and one allocation left: behind $400.
    expect(income?.subsections[0]?.status).toMatchObject({ kind: 'behind', amountCents: 40000 });
    expect(overview.pools[0]).toMatchObject({ currency: 'USD', unassignedCents: 160000, remainderCents: 0 });

    // Income is logged and allocated in one step, so once this week's paycheck is logged the
    // plan looks at next week.
    const incomeId = await logIncome({
      incomeSourceId: paycheck,
      locationId: checking,
      amountCents: 120000,
      occurredOn: '2026-11-30',
    });
    expect((await getPlanOverview(TODAY)).incomes[0]).toMatchObject({
      due: false,
      nextPeriod: { start: '2026-12-07' },
    });
    const { remainderId } = await pools();
    await writeEntry(
      buildAllocation({
        occurredOn: '2026-11-30',
        currency: 'USD',
        parentEntryId: incomeId,
        fromSubsectionId: remainderId,
        to: [{ subsectionId: rent, amountCents: 40000 }],
      }),
    );
    const after = (await getPlanOverview(TODAY)).incomes[0];
    expect(after?.nextPeriod.start).toBe('2026-12-07');
    expect(after?.lastIncome).toMatchObject({ occurredOn: '2026-11-30', amountCents: 120000 });
  });

  it('a missing planning rate shows on the subsection instead of failing the screen', async () => {
    const paycheck = await sourceId('Weekly paycheck');
    await createSubsection({
      name: 'Mexican phone',
      currency: 'USD',
      role: 'obligatory',
      fundedByIncomeSourceId: paycheck,
      planKind: 'recurring',
      amountCents: 34900,
      cadence: 'monthly',
      paymentCurrency: 'MXN',
    });
    const plan = (await getPlanOverview(TODAY)).incomes[0]?.subsections[0];
    expect(plan?.error).toMatch(/planning rate/);
  });

  it('finds the start of the week', () => {
    expect(weekStart('2026-12-01', 1)).toBe('2026-11-30'); // Tuesday → Monday
    expect(weekStart('2026-12-01', 7)).toBe('2026-11-29'); // → Sunday
    expect(weekStart('2026-11-30', 1)).toBe('2026-11-30');
  });
});
