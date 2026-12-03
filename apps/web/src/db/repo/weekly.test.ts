/**
 * Milestone 3, the weekly loop: allocating, closing a spending period, spends, bills with
 * variance, Unassigned and counting accounts, against an in-memory SQLite database.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetTestDb } from '../test-db';
import {
  allocateIncome,
  assignUnassigned,
  closeSpendingPeriod,
  countAccounts,
  createHousehold,
  createLineItem,
  createLoan,
  createLocation,
  createSubsection,
  deleteSpend,
  editSpend,
  getAccounts,
  getAllocationSetup,
  getCardTopUps,
  getCurrencyPools,
  getEntry,
  getLastCountDate,
  getLatestInflow,
  getLineItem,
  getLoanBalances,
  getPayables,
  getPlanOverview,
  getSpendingItems,
  getSpendingPeriod,
  getSubsection,
  getSubsectionBalance,
  listIncomeSources,
  listSpendingCategories,
  logExpense,
  logIncome,
  logSpend,
} from './index';

vi.mock('@/db/client', async () => ({ db: (await import('../test-db')).testDb }));

let paycheck: string;
let checking: string;
let cash: string;
let visa: string;
let rent: string;
let emergency: string;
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
        anchorDate: '2026-11-30',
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
    openedOn: '2026-11-29',
  });
  cash = await createLocation({
    name: 'Cash',
    currency: 'USD',
    kind: 'cash',
    openingBalanceCents: 20000,
    openedOn: '2026-11-29',
  });
  visa = await createLocation({
    name: 'Visa',
    currency: 'USD',
    kind: 'credit_card',
    selfCapCents: 30000,
    prepayCents: 10000,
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
  emergency = await createSubsection({
    name: 'Emergency fund',
    currency: 'USD',
    role: 'goal',
    fundedByIncomeSourceId: paycheck,
    planKind: 'recurring',
    amountCents: 25000,
    cadence: 'monthly',
  });
  const pools = await getCurrencyPools('USD');
  remainder = pools?.remainderId as string;
  unassigned = pools?.unassignedId as string;
});

async function payday(on: string, received: number, lines: { subsectionId: string; amountCents: number }[]) {
  return allocateIncome({
    incomeSourceId: paycheck,
    locationId: checking,
    amountCents: received,
    occurredOn: on,
    planningDate: on,
    lines,
  });
}

describe('allocating an income', () => {
  it('logs the income and splits it in one go; what is left is the spending money', async () => {
    const setup = await getAllocationSetup(paycheck, '2026-11-30');
    expect(setup.income.subsections.map((s) => [s.subsection.name, s.contributionCents])).toEqual([
      ['Rent', 40000],
      ['Emergency fund', 6250],
    ]);
    expect(setup.closing).toBeNull();
    expect(setup.locations.map((l) => l.name)).toEqual(['Checking', 'Cash']);

    await payday('2026-11-30', 125000, [
      { subsectionId: rent, amountCents: 40000 },
      { subsectionId: emergency, amountCents: 8250 },
    ]);
    expect(await getSubsectionBalance(rent)).toBe(40000);
    expect(await getSubsectionBalance(remainder)).toBe(125000 - 48250);
    const period = await getSpendingPeriod('USD', '2026-12-01');
    expect(period?.started).toBe(true);
    expect(period?.summary).toMatchObject({
      carriedCents: 0,
      fromIncomeCents: 76750,
      availableCents: 76750,
      leftCents: 76750,
    });
    const plan = await getPlanOverview('2026-12-01');
    expect(plan.incomes[0]).toMatchObject({ due: false, nextPeriod: { start: '2026-12-07' } });
  });

  it('refuses to allocate more than was received, and writes nothing', async () => {
    await expect(payday('2026-11-30', 30000, [{ subsectionId: rent, amountCents: 40000 }])).rejects.toThrow(
      /more than was received/,
    );
    expect(await getSubsectionBalance(remainder)).toBe(0);
  });

  it('with nothing for the subsections, the income alone starts the period', async () => {
    await payday('2026-11-30', 30000, []);
    expect((await getSpendingPeriod('USD', '2026-12-01'))?.summary).toMatchObject({ availableCents: 30000 });
  });

  it('pays a planned same-currency self-loan out of the income', async () => {
    const car = await createSubsection({
      name: 'Car',
      currency: 'USD',
      role: 'obligatory',
      fundedByIncomeSourceId: paycheck,
    });
    await createLoan({
      name: 'Car repair',
      borrowerSubsectionId: car,
      lenders: [{ subsectionId: unassigned, principalCents: 20000 }],
      occurredOn: '2026-11-29',
      repayAmountCents: 5000,
      repayCadence: 'weekly',
    });
    const setup = await getAllocationSetup(paycheck, '2026-11-30');
    expect(setup.loans).toMatchObject([{ name: 'Car repair', plannedCents: 5000, balanceCents: 20000 }]);
    const loan = setup.loans[0];
    await allocateIncome({
      incomeSourceId: paycheck,
      locationId: checking,
      amountCents: 120000,
      occurredOn: '2026-11-30',
      planningDate: '2026-11-30',
      lines: [{ subsectionId: rent, amountCents: 40000 }],
      repayments: [{ loanId: loan?.loanId as string, lenders: [{ subsectionId: unassigned, amountCents: 5000 }] }],
    });
    expect((await getLoanBalances())[0]?.balanceCents).toBe(15000);
    expect(await getSubsectionBalance(remainder)).toBe(120000 - 45000);
  });
});

describe('spends and the spending period', () => {
  it('shows spends and untracked gaps, and an edit or delete replaces the spend', async () => {
    await payday('2026-11-30', 120000, [{ subsectionId: rent, amountCents: 40000 }]);
    const [groceries] = await listSpendingCategories();
    const spend = await logSpend({
      locationId: visa,
      amountCents: 4250,
      occurredOn: '2026-12-02',
      spendingCategoryId: groceries?.id,
      note: 'Costco',
    });
    await logSpend({ locationId: cash, amountCents: 820, occurredOn: '2026-12-01' });
    const period = await getSpendingPeriod('USD', '2026-12-02');
    if (!period) throw new Error('no period');
    expect((await getSpendingItems(period)).map((i) => [i.amountCents, i.categoryName, i.locationName])).toEqual([
      [4250, groceries?.name, 'Visa'],
      [820, null, 'Cash'],
    ]);

    const edited = await editSpend(spend, { locationId: visa, amountCents: 4500, occurredOn: '2026-12-02' });
    await expect(editSpend(spend, { locationId: visa, amountCents: 1, occurredOn: '2026-12-02' })).rejects.toThrow(
      /already changed/,
    );
    await deleteSpend(edited);
    const after = await getSpendingPeriod('USD', '2026-12-02');
    expect((await getSpendingItems(after as NonNullable<typeof after>)).map((i) => i.amountCents)).toEqual([820]);
    expect(after?.summary).toMatchObject({ spentCents: 820, leftCents: 80000 - 820 });
    // The card is back where it was: nothing owed.
    expect((await getAccounts()).find((a) => a.id === visa)?.balanceCents).toBe(0);
  });

  it('closes a week with leftover: part moves to a goal, the card is topped up, the rest carries', async () => {
    await payday('2026-11-30', 120000, [{ subsectionId: rent, amountCents: 40000 }]);
    await logSpend({ locationId: visa, amountCents: 8770, occurredOn: '2026-12-03' });
    const lastWeek = (await getSpendingPeriod('USD', '2026-12-06'))?.summary;
    expect(lastWeek?.leftCents).toBe(80000 - 8770);

    const setup = await getAllocationSetup(paycheck, '2026-12-07');
    expect(setup.closing?.period).toEqual({ start: '2026-11-30', end: '2026-12-06' });
    const [card] = await getCardTopUps('USD');
    expect(card?.suggestedCents).toBe(10000 + 8770);

    await closeSpendingPeriod({
      currency: 'USD',
      moveTo: { subsectionId: emergency, amountCents: 50000 },
      cardPayment: { fromLocationId: checking, toLocationId: visa, amountCents: card?.suggestedCents ?? 0 },
      occurredOn: '2026-12-07',
    });
    await payday('2026-12-07', 120000, [{ subsectionId: rent, amountCents: 40000 }]);

    const closed = (await getSpendingPeriod('USD', '2026-12-06'))?.summary;
    expect(closed).toMatchObject({ movedOutCents: 50000, leftCents: 80000 - 8770 - 50000 });
    const thisWeek = (await getSpendingPeriod('USD', '2026-12-07'))?.summary;
    expect(thisWeek).toMatchObject({ carriedCents: 21230, fromIncomeCents: 80000, availableCents: 101230 });
    expect(await getSubsectionBalance(emergency)).toBe(50000);
    expect((await getAccounts()).find((a) => a.id === visa)?.balanceCents).toBe(10000);
  });

  it('an overspent week carries into the next one, or is covered from a subsection', async () => {
    await payday('2026-11-30', 120000, [{ subsectionId: rent, amountCents: 40000 }]);
    await logSpend({ locationId: visa, amountCents: 84000, occurredOn: '2026-12-05' });
    expect((await getSpendingPeriod('USD', '2026-12-06'))?.summary?.leftCents).toBe(-4000);

    await closeSpendingPeriod({
      currency: 'USD',
      coverFrom: { subsectionId: unassigned, amountCents: 1000 },
      occurredOn: '2026-12-07',
    });
    await payday('2026-12-07', 120000, []);
    expect((await getSpendingPeriod('USD', '2026-12-07'))?.summary).toMatchObject({
      carriedCents: -3000,
      availableCents: 117000,
    });
  });
});

describe('bills', () => {
  it('logs a bill over its estimate, covers the shortfall, raises the estimate and moves the due date', async () => {
    const electricity = await createSubsection({
      name: 'Electricity',
      currency: 'USD',
      role: 'obligatory',
      fundedByIncomeSourceId: paycheck,
      planKind: 'recurring',
      amountCents: 15000,
      cadence: 'monthly',
      nextDueDate: '2026-12-02',
      startingBalanceCents: 15000,
    });
    await payday('2026-11-30', 120000, []);
    const payables = await getPayables();
    expect(payables[0]).toMatchObject({ name: 'Electricity', estimateCents: 15000, nextDueDate: '2026-12-02' });

    await logExpense({
      subsectionId: electricity,
      locationId: checking,
      amountCents: 17000,
      occurredOn: '2026-11-30',
      coverFromSpendingCents: 2000,
      newEstimateCents: 17000,
    });
    expect(await getSubsectionBalance(electricity)).toBe(0);
    expect(await getSubsectionBalance(remainder)).toBe(120000 - 2000);
    expect(await getSubsection(electricity)).toMatchObject({ amountCents: 17000, nextDueDate: '2027-01-02' });
  });

  it('a bill charged in another currency keeps the original amount and the rate', async () => {
    const subs = await createSubsection({
      name: 'Subscriptions',
      currency: 'USD',
      role: 'obligatory',
      fundedByIncomeSourceId: paycheck,
    });
    const phone = await createLineItem({
      subsectionId: subs,
      name: 'Mexico phone plan',
      estimateCents: 34900,
      paymentCurrency: 'MXN',
      cadence: 'monthly',
      nextDueDate: '2026-12-03',
    });
    const id = await logExpense({
      subsectionId: subs,
      lineItemId: phone,
      locationId: visa,
      amountCents: 1934,
      original: { amountCents: 34900, currency: 'MXN' },
      occurredOn: '2026-12-02',
    });
    const entry = await getEntry(id);
    expect(entry?.lineItemId).toBe(phone);
    expect(entry?.lines.find((l) => l.subsectionId === subs)).toMatchObject({
      amountCents: -1934,
      origAmountCents: -34900,
      origCurrency: 'MXN',
      rateE8: 5_541_547, // USD per MXN: 19.34 ÷ 349
    });
    expect((await getLineItem(phone)).nextDueDate).toBe('2027-01-03');
    await expect(
      logExpense({
        subsectionId: subs,
        locationId: await createLocation({ name: 'MXN', currency: 'MXN', kind: 'bank' }),
        amountCents: 100,
        occurredOn: '2026-12-02',
      }),
    ).rejects.toThrow(/USD account/);
  });
});

describe('Unassigned', () => {
  it('unexpected money waits in Unassigned and is split from there', async () => {
    await payday('2026-11-30', 120000, []);
    const before = await getSubsectionBalance(unassigned);
    await logIncome({ locationId: checking, amountCents: 12000, occurredOn: '2026-12-02', note: 'Tax refund' });
    expect(await getSubsectionBalance(unassigned)).toBe(before + 12000);
    expect(await getLatestInflow('USD')).toMatchObject({
      note: 'Tax refund',
      amountCents: 12000,
      locationName: 'Checking',
    });

    await assignUnassigned({
      currency: 'USD',
      toSpendingCents: 7000,
      topUps: [{ subsectionId: emergency, amountCents: 5000 }],
    });
    expect(await getSubsectionBalance(emergency)).toBe(5000);
    expect((await getSpendingPeriod('USD', '2026-12-02'))?.summary?.addedCents).toBe(7000);
    await expect(assignUnassigned({ currency: 'USD', toSpendingCents: before + 1 })).rejects.toThrow(
      /more than is waiting/,
    );
  });
});

describe('counting accounts', () => {
  it('turns the gaps marked untracked into adjustments and leaves the others open', async () => {
    await payday('2026-11-30', 120000, []);
    expect(await getLastCountDate()).toBeNull();
    const result = await countAccounts({
      asOf: '2026-12-02',
      counts: [
        { locationId: checking, actualCents: 220000 },
        { locationId: cash, actualCents: 7200 },
        { locationId: visa, actualCents: -1000 },
      ],
      untrackedLocationIds: [cash],
    });
    expect(result.status).toBe('gap_open');
    expect(await getLastCountDate()).toBe('2026-12-02');
    const period = await getSpendingPeriod('USD', '2026-12-02');
    expect(period?.summary?.untrackedCents).toBe(12800);
    expect(
      (await getSpendingItems(period as NonNullable<typeof period>)).map((i) => [
        i.kind,
        i.amountCents,
        i.locationName,
      ]),
    ).toEqual([['adjustment', 12800, 'Cash']]);
    const cards = await getAccounts();
    // Per account: Cash's gap became an adjustment; Visa's stays open.
    expect(cards.find((a) => a.id === cash)?.lastCount).toMatchObject({ status: 'gap_adjusted' });
    expect(cards.find((a) => a.id === visa)?.lastCount).toMatchObject({ status: 'gap_open' });
  });
});
