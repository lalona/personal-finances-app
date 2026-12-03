/**
 * Milestone 5: history, edits and undo keep every balance right, and a seeded November gives
 * known review numbers.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetTestDb } from '../test-db';
import {
  allocateIncome,
  countAccounts,
  createHousehold,
  createLocation,
  createSubsection,
  editExpense,
  editSpend,
  editTransfer,
  editUnexpectedIncome,
  getAccounts,
  getCurrencyPools,
  getEntryDetail,
  getHistory,
  getMonthReview,
  getSubsection,
  getSubsectionBalance,
  listIncomeSources,
  listSpendingCategories,
  logExpense,
  logIncome,
  logSpend,
  raiseEstimate,
  transferMoney,
  undoEntry,
} from './index';

vi.mock('@/db/client', async () => ({ db: (await import('../test-db')).testDb }));

let paycheck: string;
let checking: string;
let cash: string;
let rent: string;
let electricity: string;
let remainder: string;
let unassigned: string;
let groceries: string;

const balanceOf = async (id: string) => (await getAccounts()).find((a) => a.id === id)?.balanceCents;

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
  paycheck = (await listIncomeSources())[0]?.id as string;
  checking = await createLocation({
    name: 'Checking',
    currency: 'USD',
    kind: 'bank',
    openingBalanceCents: 100000,
    openedOn: '2026-10-31',
  });
  cash = await createLocation({
    name: 'Cash',
    currency: 'USD',
    kind: 'cash',
    openingBalanceCents: 20000,
    openedOn: '2026-10-31',
  });
  rent = await createSubsection({
    name: 'Rent',
    currency: 'USD',
    role: 'obligatory',
    fundedByIncomeSourceId: paycheck,
    planKind: 'recurring',
    amountCents: 160000,
    cadence: 'monthly',
  });
  electricity = await createSubsection({
    name: 'Electricity',
    currency: 'USD',
    role: 'obligatory',
    fundedByIncomeSourceId: paycheck,
    planKind: 'recurring',
    amountCents: 15000,
    cadence: 'monthly',
  });
  const pools = await getCurrencyPools('USD');
  remainder = pools?.remainderId as string;
  unassigned = pools?.unassignedId as string;
  groceries = (await listSpendingCategories()).find((c) => c.name === 'Groceries')?.id as string;
});

const payday = (on: string, electricityCents = 3750) =>
  allocateIncome({
    incomeSourceId: paycheck,
    locationId: checking,
    amountCents: 120000,
    occurredOn: on,
    planningDate: on,
    lines: [
      { subsectionId: rent, amountCents: 40000 },
      { subsectionId: electricity, amountCents: electricityCents },
    ],
  });

describe('history', () => {
  it('an edited spend shows once, as edited; the original and its reversal are corrections', async () => {
    const original = await logSpend({
      locationId: checking,
      amountCents: 6920,
      occurredOn: '2026-12-02',
      spendingCategoryId: groceries,
      note: 'Costco',
    });
    const edited = await editSpend(original, {
      locationId: checking,
      amountCents: 9620,
      occurredOn: '2026-12-02',
      spendingCategoryId: groceries,
      note: 'Costco',
    });
    expect(await balanceOf(checking)).toBe(100000 - 9620);
    const shown = (await getHistory()).filter((h) => h.kind === 'expense' || h.kind === 'reversal');
    expect(shown).toEqual([
      expect.objectContaining({
        entryId: edited,
        title: 'Groceries',
        subtitle: 'Costco · Checking',
        amountCents: 9620,
        edited: true,
        tag: 'Spending',
      }),
    ]);
    const all = await getHistory({ showCorrections: true });
    expect(
      all
        .filter((h) => h.correction)
        .map((h) => h.kind)
        .sort(),
    ).toEqual(['expense', 'reversal']);
    const detail = await getEntryDetail(edited);
    expect(detail?.versions.map((v) => v.amountCents)).toEqual([6920]);
    expect(detail?.spendingPeriod).toEqual({ start: '2026-11-30', end: '2026-12-06' });
    expect(detail).toMatchObject({ editable: true, undoable: true });
  });

  it('describes incomes, allocations, moves and starting balances', async () => {
    await payday('2026-11-02');
    await transferMoney({ fromLocationId: checking, toLocationId: cash, amountCents: 10000, occurredOn: '2026-11-03' });
    const history = await getHistory();
    expect(history.slice(0, 3).map((h) => [h.title, h.subtitle, h.amountCents, h.tag])).toEqual([
      ['Checking → Cash', 'Transfer', 10000, 'Move'],
      ['Allocated weekly paycheck', '2 subsections', 43750, 'Planning'],
      ['Weekly paycheck', 'Checking', 120000, 'Income'],
    ]);
    expect(history.filter((h) => h.title === 'Starting balance')).toHaveLength(2);
  });

  it('undoing a paycheck undoes its allocation too, and every balance goes back', async () => {
    const { incomeEntryId } = await payday('2026-11-02');
    expect(await getSubsectionBalance(rent)).toBe(40000);
    const detail = await getEntryDetail(incomeEntryId);
    expect(detail?.children.map((c) => c.kind)).toEqual(['allocation']);
    expect(detail?.editable).toBe(false);
    await undoEntry(incomeEntryId);
    expect(await getSubsectionBalance(rent)).toBe(0);
    expect(await getSubsectionBalance(remainder)).toBe(0);
    expect(await balanceOf(checking)).toBe(100000);
    await expect(undoEntry(incomeEntryId)).rejects.toThrow(/already/);
    const reversal = (await getHistory({ showCorrections: true })).find((h) => h.kind === 'reversal');
    await expect(undoEntry(reversal?.entryId as string)).rejects.toThrow(/cannot be undone/);
  });

  it('undoing an untracked gap reopens the count', async () => {
    const { id } = await countAccounts({
      asOf: '2026-12-02',
      counts: [{ locationId: cash, actualCents: 15000 }],
      untrackedLocationIds: [cash],
    });
    const gap = (await getHistory()).find((h) => h.kind === 'adjustment');
    expect(gap).toMatchObject({ title: 'Untracked', amountCents: 5000, direction: 'out' });
    await undoEntry(gap?.entryId as string);
    expect(await balanceOf(cash)).toBe(20000);
    expect(id).toBeTruthy();
    expect((await getAccounts()).find((a) => a.id === cash)?.lastCount?.status).toBe('gap_open');
  });

  it('edits a bill, a transfer and unexpected money as reversal plus new entry', async () => {
    await payday('2026-11-02');
    const bill = await logExpense({
      subsectionId: electricity,
      locationId: checking,
      amountCents: 17000,
      occurredOn: '2026-11-20',
    });
    const fixed = await editExpense(bill, { locationId: checking, amountCents: 16430, occurredOn: '2026-11-20' });
    expect(await getSubsectionBalance(electricity)).toBe(3750 - 16430);
    expect((await getEntryDetail(fixed))?.title).toBe('Electricity');

    const move = await transferMoney({
      fromLocationId: checking,
      toLocationId: cash,
      amountCents: 10000,
      occurredOn: '2026-11-21',
    });
    await editTransfer(move, {
      fromLocationId: cash,
      toLocationId: checking,
      amountCents: 5000,
      occurredOn: '2026-11-21',
    });
    expect(await balanceOf(cash)).toBe(15000);

    const refund = await logIncome({
      locationId: checking,
      amountCents: 12000,
      occurredOn: '2026-11-22',
      note: 'Tax refund',
    });
    await editUnexpectedIncome(refund, {
      locationId: cash,
      amountCents: 12500,
      occurredOn: '2026-11-22',
      note: 'Tax refund',
    });
    expect(await balanceOf(cash)).toBe(27500);
    expect(await getSubsectionBalance(unassigned)).toBe(120000 + 12500);
  });
});

describe('the November review', () => {
  async function seedNovember() {
    // Five paycheck weeks start in November (Nov 2 … Nov 30); Electricity is skipped the last week.
    // Entries are written as the month happens: a period's entries come after its paycheck.
    await payday('2026-11-02');
    await logSpend({
      locationId: checking,
      amountCents: 70000,
      occurredOn: '2026-11-04',
      spendingCategoryId: groceries,
    });
    await payday('2026-11-09');
    await logSpend({ locationId: checking, amountCents: 90000, occurredOn: '2026-11-11' });
    await payday('2026-11-16');
    await logSpend({ locationId: cash, amountCents: 60000, occurredOn: '2026-11-18', spendingCategoryId: groceries });
    await logExpense({ subsectionId: electricity, locationId: checking, amountCents: 17000, occurredOn: '2026-11-20' });
    await payday('2026-11-23');
    await payday('2026-11-30', 0);
  }

  it('targets: what came in against the plan for the month', async () => {
    await seedNovember();
    const review = await getMonthReview('2026-11');
    expect(review.targets).toEqual([
      {
        label: 'Weekly paycheck · USD',
        currency: 'USD',
        rows: [
          expect.objectContaining({ name: 'Rent', kind: 'met', receivedCents: 200000, plannedCents: 200000 }),
          expect.objectContaining({ name: 'Electricity', kind: 'behind', amountCents: 3750, receivedCents: 15000 }),
        ],
      },
    ]);
    expect([review.met, review.total]).toEqual([1, 2]);
  });

  it('bills: the estimate when paid, even after it is raised', async () => {
    await seedNovember();
    let review = await getMonthReview('2026-11');
    expect(review.bills).toEqual([
      expect.objectContaining({ name: 'Electricity', paidCents: 17000, estimateCents: 15000, fixed: true }),
    ]);
    expect(review.raises).toEqual([
      expect.objectContaining({ name: 'Electricity', paidCents: 17000, estimateCents: 17000 }),
    ]);
    await raiseEstimate(review.raises[0] as { lineItemId: null; subsectionId: string; estimateCents: number });
    expect((await getSubsection(electricity)).amountCents).toBe(17000);
    review = await getMonthReview('2026-11');
    expect(review.bills[0]?.estimateCents).toBe(15000);
    expect(review.raises).toEqual([]);
  });

  it('spending: each week, the month under or over plan, and categories', async () => {
    await seedNovember();
    const [usd] = (await getMonthReview('2026-11')).spending;
    expect(usd?.periods.map((p) => [p.start, p.availableCents, p.spentCents, p.leftCents])).toEqual([
      ['2026-11-02', 76250, 70000, 6250],
      ['2026-11-09', 82500, 90000, -7500],
      ['2026-11-16', 68750, 60000, 8750],
      ['2026-11-23', 85000, 0, 85000],
      ['2026-11-30', 165000, 0, 165000],
    ]);
    expect(usd).toMatchObject({
      plannedCents: 76250 * 4 + 80000,
      spentCents: 220000,
      underCents: 165000,
      carriedOutCents: 165000,
    });
    expect(usd?.categories).toEqual([
      { name: 'Groceries', cents: 130000 },
      { name: 'Unlabeled', cents: 90000 },
    ]);
  });

  it('an undone spend drops out of the review', async () => {
    await seedNovember();
    const spend = (await getHistory()).find((h) => h.title === 'Unlabeled');
    await undoEntry(spend?.entryId as string);
    const [usd] = (await getMonthReview('2026-11')).spending;
    expect(usd?.spentCents).toBe(130000);
    expect(usd?.categories).toEqual([{ name: 'Groceries', cents: 130000 }]);
  });
});
