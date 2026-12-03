/**
 * Milestone 7: corrections count in the week they correct, undo restores a bill's side effects,
 * count gaps per account, missed paychecks, account editing and archiving, self-loan rules.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetTestDb } from '../test-db';
import {
  adjustReconciliationGaps,
  allocateIncome,
  archiveLocation,
  assignUnassigned,
  countAccounts,
  createHousehold,
  createLineItem,
  createLoan,
  createLocation,
  createSubsection,
  editExpense,
  editSpend,
  getAccounts,
  getAllocationSetup,
  getCurrencyPools,
  getHistory,
  getIncomeSource,
  getLineItem,
  getLocation,
  getOpenGaps,
  getPlanOverview,
  getSpendingItems,
  getSpendingPeriod,
  getSubsection,
  getSubsectionBalance,
  listIncomeSkips,
  listIncomeSources,
  logExpense,
  logSpend,
  repayLoan,
  skipIncomePeriod,
  transferMoney,
  undoEntry,
  undoIncomeSkip,
  updateLocation,
} from './index';

vi.mock('@/db/client', async () => ({ db: (await import('../test-db')).testDb }));

let paycheck: string;
let checking: string;
let cash: string;
let rent: string;
let remainder: string;
let unassigned: string;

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
  const pools = await getCurrencyPools('USD');
  remainder = pools?.remainderId as string;
  unassigned = pools?.unassignedId as string;
});

/** $1,200: $400 to rent, $800 spending money. */
const payday = (on: string) =>
  allocateIncome({
    incomeSourceId: paycheck,
    locationId: checking,
    amountCents: 120000,
    occurredOn: on,
    planningDate: on,
    lines: [{ subsectionId: rent, amountCents: 40000 }],
  });

const week = async (on: string) => {
  const period = await getSpendingPeriod('USD', on);
  if (!period?.summary) throw new Error(`No started period on ${on}`);
  return period;
};

describe('corrections count in the week they correct', () => {
  const spend = () => ({ locationId: cash, occurredOn: '2026-11-04' });

  it('editing a spend from last week changes last week, not this one', async () => {
    await payday('2026-11-02');
    const original = await logSpend({ ...spend(), amountCents: 5000 });
    await payday('2026-11-09');
    await logSpend({ locationId: cash, occurredOn: '2026-11-10', amountCents: 1000 });
    const edited = await editSpend(original, { ...spend(), amountCents: 4000 });

    const last = await week('2026-11-04');
    const now = await week('2026-11-10');
    expect(last.summary).toMatchObject({ spentCents: 4000, leftCents: 80000 - 4000 });
    expect(now.summary).toMatchObject({ carriedCents: 76000, spentCents: 1000, leftCents: 76000 + 80000 - 1000 });
    expect((await getSpendingItems(last)).map((i) => [i.entryId, i.amountCents])).toEqual([[edited, 4000]]);
    expect((await getSpendingItems(now)).map((i) => i.amountCents)).toEqual([1000]);
  });

  it('undoing a spend from last week changes last week, not this one', async () => {
    await payday('2026-11-02');
    const original = await logSpend({ ...spend(), amountCents: 5000 });
    await payday('2026-11-09');
    await undoEntry(original);

    const last = await week('2026-11-04');
    const now = await week('2026-11-10');
    expect(last.summary).toMatchObject({ spentCents: 0, leftCents: 80000 });
    expect(now.summary).toMatchObject({ carriedCents: 80000, spentCents: 0, leftCents: 160000 });
    expect(await getSpendingItems(last)).toEqual([]);
  });

  it('every week balances: left = available + added − moved out − spent − untracked', async () => {
    await payday('2026-11-02');
    const a = await logSpend({ ...spend(), amountCents: 5000 });
    await payday('2026-11-09');
    const b = await editSpend(a, { ...spend(), amountCents: 7000 });
    await logSpend({ locationId: cash, occurredOn: '2026-11-10', amountCents: 2500 });
    await undoEntry(b);
    for (const on of ['2026-11-04', '2026-11-10']) {
      const s = (await week(on)).summary;
      if (!s) throw new Error('no summary');
      expect(s.leftCents).toBe(s.availableCents + s.addedCents - s.movedOutCents - s.spentCents - s.untrackedCents);
    }
    expect(remainder && unassigned).toBeTruthy();
  });
});

describe('undoing a bill undoes its side effects', () => {
  let utilities: string;
  let electricity: string;

  beforeEach(async () => {
    utilities = await createSubsection({
      name: 'Utilities',
      currency: 'USD',
      role: 'obligatory',
      fundedByIncomeSourceId: paycheck,
      planKind: 'line_items',
    });
    electricity = await createLineItem({
      subsectionId: utilities,
      name: 'Electricity',
      estimateCents: 15000,
      cadence: 'monthly',
      nextDueDate: '2026-11-15',
    });
    await payday('2026-11-02');
  });

  /** $160 from an empty Utilities: covered from spending money, estimate raised to $160. */
  const payElectricity = () =>
    logExpense({
      subsectionId: utilities,
      lineItemId: electricity,
      locationId: checking,
      amountCents: 16000,
      occurredOn: '2026-11-14',
      coverFromSpendingCents: 16000,
      newEstimateCents: 16000,
    });

  it('puts back the due date, the estimate and the cover', async () => {
    const bill = await payElectricity();
    expect(await getLineItem(electricity)).toMatchObject({ nextDueDate: '2026-12-15', estimateCents: 16000 });
    expect(await getSubsectionBalance(remainder)).toBe(80000 - 16000);

    expect(await undoEntry(bill)).toMatchObject({ notes: [] });
    expect(await getLineItem(electricity)).toMatchObject({ nextDueDate: '2026-11-15', estimateCents: 15000 });
    expect(await getSubsectionBalance(remainder)).toBe(80000);
    expect(await getSubsectionBalance(utilities)).toBe(0);
  });

  it("undoing an edited bill also undoes the first version's cover", async () => {
    const bill = await payElectricity();
    const edited = await editExpense(bill, { locationId: checking, amountCents: 15500, occurredOn: '2026-11-14' });
    // The edit leaves the side effects alone.
    expect(await getLineItem(electricity)).toMatchObject({ nextDueDate: '2026-12-15', estimateCents: 16000 });
    expect(await getSubsectionBalance(utilities)).toBe(500);

    await undoEntry(edited);
    expect(await getLineItem(electricity)).toMatchObject({ nextDueDate: '2026-11-15', estimateCents: 15000 });
    expect(await getSubsectionBalance(remainder)).toBe(80000);
    expect(await getSubsectionBalance(utilities)).toBe(0);
  });

  it('leaves a due date that changed since, and says so', async () => {
    const first = await payElectricity();
    await logExpense({
      subsectionId: utilities,
      lineItemId: electricity,
      locationId: checking,
      amountCents: 15000,
      occurredOn: '2026-12-14',
      coverFromSpendingCents: 15000,
    });
    expect((await getLineItem(electricity)).nextDueDate).toBe('2027-01-15');

    const { notes } = await undoEntry(first);
    expect(notes).toEqual(['The next due date was changed since; not restored']);
    expect(await getLineItem(electricity)).toMatchObject({ nextDueDate: '2027-01-15', estimateCents: 15000 });
  });

  it('a recurring subsection gets its due date and amount back', async () => {
    const water = await createSubsection({
      name: 'Water',
      currency: 'USD',
      role: 'obligatory',
      fundedByIncomeSourceId: paycheck,
      planKind: 'recurring',
      amountCents: 4000,
      cadence: 'monthly',
      nextDueDate: '2026-11-20',
    });
    const bill = await logExpense({
      subsectionId: water,
      locationId: checking,
      amountCents: 4500,
      occurredOn: '2026-11-19',
      coverFromSpendingCents: 4500,
      newEstimateCents: 4500,
    });
    expect(await getSubsection(water)).toMatchObject({ nextDueDate: '2026-12-20', amountCents: 4500 });
    await undoEntry(bill);
    expect(await getSubsection(water)).toMatchObject({ nextDueDate: '2026-11-20', amountCents: 4000 });
    expect(await getSubsectionBalance(water)).toBe(0);
  });
});

describe('count gaps per account', () => {
  const lastCount = async (id: string) => (await getAccounts()).find((a) => a.id === id)?.lastCount;

  /** Checking ($2,200 expected) is $50 short, Cash has $20 more than expected; both confirmed. */
  const count = () =>
    countAccounts({
      asOf: '2026-11-04',
      counts: [
        { locationId: checking, actualCents: 215000 },
        { locationId: cash, actualCents: 22000 },
      ],
      untrackedLocationIds: [checking, cash],
    });

  it('undoing one adjustment reopens that account only, and it can be resolved later', async () => {
    await payday('2026-11-02');
    const { id, status } = await count();
    expect(status).toBe('gap_adjusted');
    expect(await getOpenGaps()).toEqual([]);

    const cashGap = (await getHistory()).find((h) => h.kind === 'adjustment' && h.amountCents === 2000);
    await undoEntry(cashGap?.entryId as string);
    expect(await lastCount(checking)).toMatchObject({ status: 'gap_adjusted' });
    expect(await lastCount(cash)).toMatchObject({ status: 'gap_open', reconciliationId: id });
    expect(await getOpenGaps()).toEqual([
      expect.objectContaining({ locationId: cash, differenceCents: 2000, expectedCents: 20000, actualCents: 22000 }),
    ]);

    // Resolve: the same choice as the count, now.
    await adjustReconciliationGaps(id, '2026-11-06', [cash]);
    expect(await lastCount(cash)).toMatchObject({ status: 'gap_adjusted' });
    expect(await getOpenGaps()).toEqual([]);
    await expect(adjustReconciliationGaps(id, '2026-11-06', [cash])).rejects.toThrow(/no open gap/);
    // A gap with more money than expected adds to spending money.
    expect((await week('2026-11-06')).summary?.untrackedCents).toBe(5000 - 2000);
  });

  it('a gap left open shows until a later count of that account', async () => {
    await payday('2026-11-02');
    await countAccounts({
      asOf: '2026-11-04',
      counts: [{ locationId: cash, actualCents: 19000 }],
      untrackedLocationIds: [],
    });
    expect((await getOpenGaps()).map((g) => g.locationId)).toEqual([cash]);
    await countAccounts({
      asOf: '2026-11-08',
      counts: [{ locationId: cash, actualCents: 20000 }],
      untrackedLocationIds: [],
    });
    expect(await getOpenGaps()).toEqual([]);
  });
});

describe('missed paychecks stay due', () => {
  const income = async (on: string) => (await getPlanOverview(on)).incomes.find((i) => i.source.id === paycheck);

  it('lists every week since the last paycheck, oldest first, until logged or skipped', async () => {
    await payday('2026-11-02');
    const before = await income('2026-11-25');
    expect(before?.duePeriods.map((p) => p.start)).toEqual(['2026-11-09', '2026-11-16', '2026-11-23']);
    // Allocate pre-fills "Counts for" with the oldest.
    expect(before?.nextPeriod.start).toBe('2026-11-09');

    await payday('2026-11-09');
    const skip = await skipIncomePeriod(paycheck, '2026-11-16');
    expect((await income('2026-11-25'))?.duePeriods.map((p) => p.start)).toEqual(['2026-11-23']);
    await expect(skipIncomePeriod(paycheck, '2026-11-16')).rejects.toThrow(/already/);
    await expect(skipIncomePeriod(paycheck, '2026-11-09')).rejects.toThrow(/already has its income/);
    await expect(skipIncomePeriod(paycheck, '2026-11-17')).rejects.toThrow(/Not one of its periods/);

    await undoIncomeSkip(skip);
    expect(await listIncomeSkips(paycheck)).toEqual([]);
    expect((await income('2026-11-25'))?.duePeriods.map((p) => p.start)).toEqual(['2026-11-16', '2026-11-23']);
  });

  it('after a week with no paycheck, allocating closes the last week that started', async () => {
    await payday('2026-11-02');
    await skipIncomePeriod(paycheck, '2026-11-09');
    const setup = await getAllocationSetup(paycheck, '2026-11-17');
    expect(setup.income.nextPeriod.start).toBe('2026-11-16');
    expect(setup.closing?.period.start).toBe('2026-11-02');
  });

  it('a week with no paycheck: the week before runs until the next paycheck', async () => {
    await payday('2026-11-02');
    await skipIncomePeriod(paycheck, '2026-11-09');
    await payday('2026-11-16');
    await logSpend({ locationId: cash, occurredOn: '2026-11-17', amountCents: 1000 });
    const first = await week('2026-11-02');
    expect(first.endEntryId).not.toBeNull();
    expect(first.summary).toMatchObject({ spentCents: 0, leftCents: 80000 });
    expect((await week('2026-11-17')).summary).toMatchObject({ carriedCents: 80000, spentCents: 1000 });
  });
});

describe('edit and archive accounts', () => {
  it('edits the name and card settings; kind and currency are locked once it has entries', async () => {
    const visa = await createLocation({ name: 'Visa', currency: 'USD', kind: 'credit_card', prepayCents: 10000 });
    await updateLocation(visa, {
      name: 'Visa Gold',
      kind: 'credit_card',
      currency: 'USD',
      selfCapCents: 30000,
      payoffWeeks: 2,
      prepayCents: 5000,
    });
    expect(await getLocation(visa)).toMatchObject({
      name: 'Visa Gold',
      selfCapCents: 30000,
      payoffWeeks: 2,
      prepayCents: 5000,
    });
    // No entries yet: the type can still change, and card fields go with it.
    await updateLocation(visa, { name: 'Wallet', kind: 'cash', currency: 'USD' });
    expect(await getLocation(visa)).toMatchObject({ kind: 'cash', prepayCents: null });

    await expect(updateLocation(cash, { name: 'Cash', kind: 'bank', currency: 'USD' })).rejects.toThrow(/can't change/);
    await expect(updateLocation(cash, { name: 'Cash', kind: 'cash', currency: 'MXN' })).rejects.toThrow(/can't change/);
    await expect(updateLocation(cash, { name: ' ', kind: 'cash', currency: 'USD' })).rejects.toThrow(/name/);
  });

  it('archives only an empty account, and asks where its income lands from now on', async () => {
    await expect(archiveLocation(cash)).rejects.toThrow(/only an empty account/);
    await transferMoney({ fromLocationId: cash, toLocationId: checking, amountCents: 20000, occurredOn: '2026-11-03' });
    await archiveLocation(cash);
    expect((await getAccounts()).map((a) => a.id)).toEqual([checking]);
    await expect(logSpend({ locationId: cash, occurredOn: '2026-11-04', amountCents: 100 })).rejects.toThrow(
      /archived/,
    );

    // The paycheck lands in Checking.
    expect((await getIncomeSource(paycheck)).defaultLocationId).toBe(checking);
    const savings = await createLocation({ name: 'Savings', currency: 'USD', kind: 'bank' });
    await transferMoney({
      fromLocationId: checking,
      toLocationId: savings,
      amountCents: 120000,
      occurredOn: '2026-11-03',
    });
    await expect(archiveLocation(checking)).rejects.toThrow(/Choose where Weekly paycheck lands/);
    await expect(archiveLocation(checking, { [paycheck]: cash })).rejects.toThrow(/another active USD account/);
    await archiveLocation(checking, { [paycheck]: savings });
    expect((await getIncomeSource(paycheck)).defaultLocationId).toBe(savings);
  });
});

describe('self-loan rules in the repository', () => {
  let emergency: string;
  let carRepair: string;

  beforeEach(async () => {
    emergency = await createSubsection({
      name: 'Emergency',
      currency: 'USD',
      role: 'goal',
      startingBalanceCents: 30000,
    });
    carRepair = await createSubsection({ name: 'Car repair', currency: 'USD', role: 'obligatory' });
  });

  const lend = (lenders: { subsectionId: string; principalCents: number }[], borrower = carRepair) =>
    createLoan({ name: '', borrowerSubsectionId: borrower, lenders, occurredOn: '2026-11-03' });

  it('a subsection cannot lend to itself, or more than it holds', async () => {
    await expect(lend([{ subsectionId: emergency, principalCents: 100 }], emergency)).rejects.toThrow(/itself/);
    await expect(lend([{ subsectionId: emergency, principalCents: 30001 }])).rejects.toThrow(/holds less/);
    await expect(
      lend([
        { subsectionId: emergency, principalCents: 100 },
        { subsectionId: emergency, principalCents: 100 },
      ]),
    ).rejects.toThrow(/once/);
    await lend([{ subsectionId: emergency, principalCents: 30000 }]);
    expect(await getSubsectionBalance(emergency)).toBe(0);
  });

  it('no lender gets back more than it is owed, wherever the repayment comes from', async () => {
    const { loanId } = await lend([{ subsectionId: emergency, principalCents: 20000 }]);
    const over = [{ subsectionId: emergency, amountCents: 20001 }];
    await expect(repayLoan({ loanId, amountCents: 20001, lenders: over, occurredOn: '2026-11-04' })).rejects.toThrow(
      /more than it is owed/,
    );
    await expect(
      assignUnassigned({ currency: 'USD', repayments: [{ loanId, lenders: over }], occurredOn: '2026-11-04' }),
    ).rejects.toThrow(/more than it is owed/);
    await expect(
      allocateIncome({
        incomeSourceId: paycheck,
        locationId: checking,
        amountCents: 120000,
        occurredOn: '2026-11-02',
        planningDate: '2026-11-02',
        lines: [],
        repayments: [{ loanId, lenders: over }],
      }),
    ).rejects.toThrow(/more than it is owed/);
    await repayLoan({
      loanId,
      amountCents: 20000,
      lenders: [{ subsectionId: emergency, amountCents: 20000 }],
      occurredOn: '2026-11-04',
    });
    expect(await getSubsectionBalance(emergency)).toBe(30000);
  });
});
