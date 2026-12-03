/**
 * Repository tests against an in-memory SQLite database with every migration applied.
 * They run the worked examples from plan/data-model.md and plan/weekly-spending.md end to end.
 */
import {
  buildAllocation,
  buildExpense,
  buildSpend,
  convert,
  convertInverse,
  LedgerError,
  rateE8,
  splitByWeights,
  subsectionLine,
} from '@sfa/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { rawTestDb, resetTestDb } from '../test-db';
import {
  adjustReconciliationGaps,
  createHousehold,
  createIncomeSource,
  createLoan,
  createLocation,
  createSubsection,
  ensureCurrencyPools,
  getCurrencyPools,
  getCurrencyTotals,
  getEntry,
  getHousehold,
  getLoanBalances,
  getLocationBalances,
  getSpendingPeriod,
  getSubsectionBalances,
  listSpendingCategories,
  listSubsections,
  logIncome,
  logSpend,
  RepoError,
  recordReconciliation,
  repayLoan,
  replaceEntry,
  reverseEntry,
  writeEntry,
} from './index';

vi.mock('@/db/client', async () => ({ db: (await import('../test-db')).testDb }));

beforeEach(async () => {
  await resetTestDb();
  await createHousehold({ name: 'Home', homeCurrency: 'USD', ownerName: 'Alex' });
});

async function usdPools() {
  const pools = await getCurrencyPools('USD');
  if (!pools) throw new Error('no USD pools');
  return pools;
}

async function subsectionBalance(id: string) {
  const row = (await getSubsectionBalances()).find((b) => b.subsectionId === id);
  return row?.balanceCents;
}

async function locationBalance(id: string) {
  const row = (await getLocationBalances()).find((b) => b.locationId === id);
  return row?.balanceCents;
}

/** The balancing rule, checked on the whole database: per currency, subsections = locations. */
async function expectLedgerBalances() {
  const subs = await getSubsectionBalances();
  for (const { currency, totalCents } of await getCurrencyTotals()) {
    const planned = subs.filter((s) => s.currency === currency).reduce((sum, s) => sum + s.balanceCents, 0);
    expect(planned, currency).toBe(totalCents);
  }
}

describe('first run', () => {
  it('creates the household, the owner, starter categories and the home currency pools', async () => {
    expect(await getHousehold()).toMatchObject({ name: 'Home', homeCurrency: 'USD', weeksPerMonth: '4' });
    expect((await listSpendingCategories()).map((c) => c.name)).toEqual(['Gas', 'Groceries', 'Other']);
    const subs = await listSubsections({ currency: 'USD' });
    expect(subs.map((s) => [s.name, s.role]).sort()).toEqual([
      ['Spending money', 'remainder'],
      ['Unassigned', 'unassigned'],
    ]);
    await expect(createHousehold({ name: 'Again', homeCurrency: 'USD', ownerName: 'Alex' })).rejects.toThrow(
      /already has a household/,
    );
  });

  it('creates a currency’s pools once, when it is first used', async () => {
    expect(await getCurrencyPools('MXN')).toBeNull();
    const first = await ensureCurrencyPools('MXN');
    expect(await ensureCurrencyPools('MXN')).toEqual(first);
    await createLocation({ name: 'MXN bank', currency: 'MXN', kind: 'bank' });
    expect(await listSubsections({ currency: 'MXN' })).toHaveLength(2);
  });

  it('creating a location or subsection in a new currency creates its pools', async () => {
    await createSubsection({ name: 'Trip', currency: 'EUR', role: 'goal' });
    expect(await getCurrencyPools('EUR')).not.toBeNull();
  });
});

describe('worked example 1: weekly paycheck, log and allocate', () => {
  it('leaves $750 of spending money and balances USD', async () => {
    const checking = await createLocation({ name: 'Checking', currency: 'USD', kind: 'bank' });
    const paycheck = await createIncomeSource({
      name: 'Weekly paycheck',
      currency: 'USD',
      cadence: 'weekly',
      anchorDate: '2026-11-30',
      minExpectedCents: 125000,
      isSpendingPeriodSource: true,
      defaultLocationId: checking,
    });
    const rent = await createSubsection({
      name: 'Rent',
      currency: 'USD',
      role: 'obligatory',
      fundedByIncomeSourceId: paycheck,
    });
    const electricity = await createSubsection({
      name: 'Electricity',
      currency: 'USD',
      role: 'obligatory',
      fundedByIncomeSourceId: paycheck,
    });
    const emergency = await createSubsection({
      name: 'Emergency fund',
      currency: 'USD',
      role: 'goal',
      fundedByIncomeSourceId: paycheck,
    });
    expect(
      (await listSubsections({ currency: 'USD' })).filter((s) => s.priority !== null).map((s) => s.priority),
    ).toEqual([1, 2, 3]);

    const incomeId = await logIncome({
      incomeSourceId: paycheck,
      locationId: checking,
      amountCents: 125000,
      occurredOn: '2026-11-30',
    });
    const pools = await usdPools();
    const allocationId = await writeEntry(
      buildAllocation({
        occurredOn: '2026-11-30',
        planningDate: '2026-11-30',
        parentEntryId: incomeId,
        currency: 'USD',
        fromSubsectionId: pools.remainderId,
        to: [
          { subsectionId: rent, amountCents: 40000 },
          { subsectionId: electricity, amountCents: 3750 },
          { subsectionId: emergency, amountCents: 6250 },
        ],
      }),
    );

    expect(await getEntry(incomeId)).toMatchObject({
      kind: 'income',
      occurredOn: '2026-11-30',
      planningDate: '2026-11-30',
    });
    expect((await getEntry(allocationId))?.parentEntryId).toBe(incomeId);
    expect(await subsectionBalance(pools.remainderId)).toBe(75000);
    expect(await subsectionBalance(rent)).toBe(40000);
    expect(await subsectionBalance(electricity)).toBe(3750);
    expect(await subsectionBalance(emergency)).toBe(6250);
    expect(await locationBalance(checking)).toBe(125000);
    expect(await getCurrencyTotals()).toEqual([{ currency: 'USD', totalCents: 125000 }]);
    await expectLedgerBalances();
  });
});

describe('worked example 2: tenant pays early', () => {
  it('stores the received date and the planning date the user picked', async () => {
    const checking = await createLocation({ name: 'Checking', currency: 'USD', kind: 'bank' });
    const rental = await createIncomeSource({
      name: 'Rental income',
      currency: 'USD',
      cadence: 'monthly',
      anchorDate: '2026-12-01',
    });
    const id = await logIncome({
      incomeSourceId: rental,
      locationId: checking,
      amountCents: 300000,
      occurredOn: '2026-11-20',
      planningDate: '2026-12-01',
    });
    expect(await getEntry(id)).toMatchObject({ occurredOn: '2026-11-20', planningDate: '2026-12-01' });
  });

  it('defaults the planning date to the start of the cadence period the money arrived in', async () => {
    const checking = await createLocation({ name: 'Checking', currency: 'USD', kind: 'bank' });
    const paycheck = await createIncomeSource({
      name: 'Paycheck',
      currency: 'USD',
      cadence: 'weekly',
      anchorDate: '2026-11-30',
    });
    const id = await logIncome({
      incomeSourceId: paycheck,
      locationId: checking,
      amountCents: 125000,
      occurredOn: '2026-12-03',
    });
    expect((await getEntry(id))?.planningDate).toBe('2026-11-30');
  });

  it('an unexpected inflow waits in Unassigned', async () => {
    const checking = await createLocation({ name: 'Checking', currency: 'USD', kind: 'bank' });
    await logIncome({ locationId: checking, amountCents: 12000, occurredOn: '2026-12-03' });
    const pools = await usdPools();
    expect(await subsectionBalance(pools.unassignedId)).toBe(12000);
    expect(await subsectionBalance(pools.remainderId)).toBe(0);
  });
});

describe('worked example 3: variable bill', () => {
  it('a $170 bill against $150 set aside leaves Electricity at −$20', async () => {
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
      planKind: 'line_items',
      startingBalanceCents: 15000,
    });
    await writeEntry(
      buildExpense({
        occurredOn: '2026-12-05',
        currency: 'USD',
        from: [{ subsectionId: electricity, amountCents: 17000 }],
        paidWith: [{ locationId: checking, amountCents: 17000 }],
      }),
    );
    expect(await subsectionBalance(electricity)).toBe(-2000);
    expect(await locationBalance(checking)).toBe(83000);
    // The opening balance waited in Unassigned; the starting balance came out of it.
    expect(await subsectionBalance((await usdPools()).unassignedId)).toBe(85000);
    await expectLedgerBalances();
  });
});

describe('worked example 4: cross-currency self-loan', () => {
  async function setUp() {
    const checking = await createLocation({ name: 'Checking', currency: 'USD', kind: 'bank' });
    const mxnBank = await createLocation({
      name: 'MXN bank',
      currency: 'MXN',
      kind: 'bank',
      openingBalanceCents: 2_000_000,
    });
    const mxnEmergency = await createSubsection({
      name: 'Emergency fund',
      currency: 'MXN',
      role: 'goal',
      startingBalanceCents: 1_500_000,
    });
    const carRepair = await createSubsection({ name: 'Car repair', currency: 'USD', role: 'obligatory' });
    const { loanId } = await createLoan({
      name: 'Car repair from emergency fund',
      borrowerSubsectionId: carRepair,
      lenders: [{ subsectionId: mxnEmergency, principalCents: 1_000_000 }],
      occurredOn: '2026-12-02',
      conversion: {
        fromLocationId: mxnBank,
        toLocationId: checking,
        receivedCents: convertInverse(1_000_000, 'USD', 'MXN', rateE8(1_725_000_000)),
      },
      repayAmountCents: 30000,
      repayCadence: 'monthly',
      repayStartDate: '2027-01-04',
    });
    return { checking, mxnBank, mxnEmergency, carRepair, loanId };
  }

  it('MXN 10,000 lent, $300 repaid at 18.10, MXN 4,570 owed', async () => {
    const { checking, mxnBank, mxnEmergency, carRepair, loanId } = await setUp();
    expect(await subsectionBalance(carRepair)).toBe(57971);
    expect(await locationBalance(checking)).toBe(57971);
    expect(await subsectionBalance(mxnEmergency)).toBe(500_000);
    expect((await getLoanBalances())[0]).toMatchObject({ loanId, lenderCurrency: 'MXN', balanceCents: 1_000_000 });

    await repayLoan({
      loanId,
      amountCents: 30000,
      lenders: [{ subsectionId: mxnEmergency, amountCents: convert(30000, 'USD', 'MXN', rateE8(1_810_000_000)) }],
      occurredOn: '2027-01-04',
      conversion: { fromLocationId: checking, toLocationId: mxnBank },
    });

    const [loan] = await getLoanBalances();
    expect(loan).toMatchObject({ principalCents: 1_000_000, balanceCents: 457_000, closedAt: null });
    expect(loan?.lenders).toEqual([
      { subsectionId: mxnEmergency, principalCents: 1_000_000, repaidCents: 543_000, balanceCents: 457_000 },
    ]);
    expect(await subsectionBalance(carRepair)).toBe(27971);
    expect(await subsectionBalance(mxnEmergency)).toBe(1_043_000);
    expect(await locationBalance(mxnBank)).toBe(1_543_000);
    await expectLedgerBalances();
  });

  it('closes the loan when it is paid off, and reopens it if that repayment is undone', async () => {
    const { checking, mxnBank, mxnEmergency, loanId } = await setUp();
    const payoff = await repayLoan({
      loanId,
      amountCents: 57971,
      lenders: [{ subsectionId: mxnEmergency, amountCents: 1_000_000 }],
      occurredOn: '2027-01-04',
      conversion: { fromLocationId: checking, toLocationId: mxnBank },
    });
    expect(await getLoanBalances()).toEqual([]);
    const [closed] = await getLoanBalances({ includeClosed: true });
    expect(closed?.balanceCents).toBe(0);
    expect(closed?.closedAt).not.toBeNull();

    await reverseEntry(payoff);
    expect((await getLoanBalances())[0]).toMatchObject({ balanceCents: 1_000_000, closedAt: null });
  });
});

describe('self-loan from two lenders', () => {
  it('splits a repayment by share of principal', async () => {
    await createLocation({ name: 'Checking', currency: 'USD', kind: 'bank', openingBalanceCents: 500_000 });
    const emergency = await createSubsection({
      name: 'Emergency',
      currency: 'USD',
      role: 'goal',
      startingBalanceCents: 200_000,
    });
    const vacation = await createSubsection({
      name: 'Vacation',
      currency: 'USD',
      role: 'goal',
      startingBalanceCents: 100_000,
    });
    const carRepair = await createSubsection({ name: 'Car repair', currency: 'USD', role: 'obligatory' });
    const { loanId } = await createLoan({
      name: 'Spread across savings',
      borrowerSubsectionId: carRepair,
      lenders: [
        { subsectionId: emergency, principalCents: 60_000 },
        { subsectionId: vacation, principalCents: 40_000 },
      ],
      occurredOn: '2026-12-02',
    });
    const [toEmergency, toVacation] = splitByWeights(10_001, [60_000, 40_000]);
    await repayLoan({
      loanId,
      amountCents: 10_001,
      lenders: [
        { subsectionId: emergency, amountCents: toEmergency as number },
        { subsectionId: vacation, amountCents: toVacation as number },
      ],
      occurredOn: '2026-12-09',
    });
    const [loan] = await getLoanBalances();
    expect(loan?.balanceCents).toBe(89_999);
    expect(loan?.lenders.map((l) => l.balanceCents)).toEqual([53_999, 36_000]);
    expect(await subsectionBalance(carRepair)).toBe(89_999);
    await expectLedgerBalances();
  });

  it('refuses a repayment to a subsection that did not lend', async () => {
    await createLocation({ name: 'Checking', currency: 'USD', kind: 'bank' });
    const emergency = await createSubsection({
      name: 'Emergency',
      currency: 'USD',
      role: 'goal',
      startingBalanceCents: 100,
    });
    const other = await createSubsection({ name: 'Other', currency: 'USD', role: 'goal' });
    const carRepair = await createSubsection({ name: 'Car repair', currency: 'USD', role: 'obligatory' });
    const { loanId } = await createLoan({
      name: 'Loan',
      borrowerSubsectionId: carRepair,
      lenders: [{ subsectionId: emergency, principalCents: 100 }],
      occurredOn: '2026-12-02',
    });
    await expect(
      repayLoan({
        loanId,
        amountCents: 100,
        lenders: [{ subsectionId: other, amountCents: 100 }],
        occurredOn: '2026-12-09',
      }),
    ).rejects.toThrow(/lenders/);
  });
});

describe('worked example 5: reconciliation gap', () => {
  it('a −$128 gap in Cash becomes untracked spending', async () => {
    const checking = await createLocation({
      name: 'Checking',
      currency: 'USD',
      kind: 'bank',
      openingBalanceCents: 214000,
    });
    const cash = await createLocation({ name: 'Cash', currency: 'USD', kind: 'cash', openingBalanceCents: 20000 });

    const count = await recordReconciliation({
      asOf: '2026-12-05',
      counts: [
        { locationId: checking, actualCents: 214000 },
        { locationId: cash, actualCents: 7200 },
      ],
    });
    expect(count.status).toBe('gap_open');
    expect(count.balances).toEqual([
      { locationId: checking, actualCents: 214000, expectedCents: 214000, differenceCents: 0 },
      { locationId: cash, actualCents: 7200, expectedCents: 20000, differenceCents: -12800 },
    ]);

    const [adjustmentId] = await adjustReconciliationGaps(count.id);
    const adjustment = await getEntry(adjustmentId as string);
    expect(adjustment).toMatchObject({ kind: 'adjustment', reconciliationId: count.id, occurredOn: '2026-12-05' });
    const pools = await usdPools();
    expect(adjustment?.lines.map((l) => [l.subsectionId ?? l.locationId, l.amountCents])).toEqual([
      [pools.remainderId, -12800],
      [cash, -12800],
    ]);
    expect(await locationBalance(cash)).toBe(7200);
    expect(await subsectionBalance(pools.remainderId)).toBe(-12800);
    await expectLedgerBalances();
    await expect(adjustReconciliationGaps(count.id)).rejects.toThrow(/no open gap/);

    // The next count starts from zero difference.
    const next = await recordReconciliation({ asOf: '2026-12-06', counts: [{ locationId: cash, actualCents: 7200 }] });
    expect(next.status).toBe('matched');
  });
});

describe('ledger rules in the repository', () => {
  it('refuses an entry that does not balance', async () => {
    const pools = await usdPools();
    const rent = await createSubsection({ name: 'Rent', currency: 'USD', role: 'obligatory' });
    const bad = buildAllocation({
      occurredOn: '2026-12-01',
      currency: 'USD',
      fromSubsectionId: pools.remainderId,
      to: [{ subsectionId: rent, amountCents: 100 }],
    });
    bad.lines[1] = subsectionLine(rent, 'USD', 99);
    await expect(writeEntry(bad)).rejects.toThrow(LedgerError);
  });

  it('refuses a line whose currency is not its subsection’s or location’s', async () => {
    const mxnBank = await createLocation({ name: 'MXN bank', currency: 'MXN', kind: 'bank' });
    const pools = await usdPools();
    await expect(
      writeEntry(buildSpend({ occurredOn: '2026-12-01', pools, locationId: mxnBank, amountCents: 100 })),
    ).rejects.toThrow(RepoError);
  });

  it('refuses an income source landing in a location of another currency', async () => {
    const mxnBank = await createLocation({ name: 'MXN bank', currency: 'MXN', kind: 'bank' });
    const paycheck = await createIncomeSource({
      name: 'Paycheck',
      currency: 'USD',
      cadence: 'weekly',
      anchorDate: '2026-11-30',
    });
    await expect(
      logIncome({ incomeSourceId: paycheck, locationId: mxnBank, amountCents: 100, occurredOn: '2026-12-01' }),
    ).rejects.toThrow(/cannot land/);
  });

  it('the database itself refuses to change or delete ledger rows', async () => {
    const checking = await createLocation({ name: 'Checking', currency: 'USD', kind: 'bank' });
    await logIncome({ locationId: checking, amountCents: 100, occurredOn: '2026-12-01' });
    const raw = rawTestDb();
    expect(() => raw.exec("UPDATE entry SET note = 'x'")).toThrow(/append-only/);
    expect(() => raw.exec('DELETE FROM entry_line')).toThrow(/append-only/);
  });

  it('at most one spending-period source per currency', async () => {
    const source = {
      currency: 'USD',
      cadence: 'weekly',
      anchorDate: '2026-11-30',
      isSpendingPeriodSource: true,
    } as const;
    await createIncomeSource({ name: 'Paycheck', ...source });
    await expect(createIncomeSource({ name: 'Second job', ...source })).rejects.toThrow();
  });
});

describe('reversal and editing', () => {
  it('undo writes a reversal that restores every balance', async () => {
    const visa = await createLocation({ name: 'Visa', currency: 'USD', kind: 'credit_card', prepayCents: 10000 });
    const pools = await usdPools();
    const spend = await logSpend({ locationId: visa, amountCents: 4520, occurredOn: '2026-12-02' });
    expect(await locationBalance(visa)).toBe(-4520);

    const reversalId = await reverseEntry(spend);
    expect(await getEntry(reversalId)).toMatchObject({
      kind: 'reversal',
      reversesEntryId: spend,
      occurredOn: '2026-12-02',
    });
    expect(await locationBalance(visa)).toBe(0);
    expect(await subsectionBalance(pools.remainderId)).toBe(0);
    await expect(reverseEntry(spend)).rejects.toThrow(/already been reversed/);
    await expect(reverseEntry(reversalId)).rejects.toThrow(/cannot be reversed/);
  });

  it('edit = reversal + new entry, and history keeps the original', async () => {
    const visa = await createLocation({ name: 'Visa', currency: 'USD', kind: 'credit_card' });
    const pools = await usdPools();
    const original = await logSpend({ locationId: visa, amountCents: 4520, occurredOn: '2026-12-02' });
    const edited = await replaceEntry(
      original,
      buildSpend({ occurredOn: '2026-12-02', pools, locationId: visa, amountCents: 4250, note: 'Costco' }),
    );
    expect(await locationBalance(visa)).toBe(-4250);
    expect((await getEntry(original))?.lines[0]?.amountCents).toBe(-4520);
    expect((await getEntry(edited))?.note).toBe('Costco');
    await expect(
      replaceEntry(original, buildSpend({ occurredOn: '2026-12-02', pools, locationId: visa, amountCents: 1 })),
    ).rejects.toThrow(/already been reversed/);
  });

  it('a failed edit writes nothing', async () => {
    const visa = await createLocation({ name: 'Visa', currency: 'USD', kind: 'credit_card' });
    const mxnBank = await createLocation({ name: 'MXN bank', currency: 'MXN', kind: 'bank' });
    const pools = await usdPools();
    const original = await logSpend({ locationId: visa, amountCents: 4520, occurredOn: '2026-12-02' });
    await expect(
      replaceEntry(original, buildSpend({ occurredOn: '2026-12-02', pools, locationId: mxnBank, amountCents: 1 })),
    ).rejects.toThrow(RepoError);
    expect(await locationBalance(visa)).toBe(-4520);
    expect(await reverseEntry(original)).toBeTruthy();
  });
});

describe('spending periods (weekly-spending.md)', () => {
  async function setUp() {
    const checking = await createLocation({ name: 'Checking', currency: 'USD', kind: 'bank' });
    const cash = await createLocation({ name: 'Cash', currency: 'USD', kind: 'cash', openingBalanceCents: 10000 });
    const visa = await createLocation({
      name: 'Visa',
      currency: 'USD',
      kind: 'credit_card',
      selfCapCents: 30000,
      prepayCents: 10000,
    });
    const paycheck = await createIncomeSource({
      name: 'Weekly paycheck',
      currency: 'USD',
      cadence: 'weekly',
      anchorDate: '2026-11-30',
      isSpendingPeriodSource: true,
      defaultLocationId: checking,
    });
    const bills = await createSubsection({
      name: 'Bills',
      currency: 'USD',
      role: 'obligatory',
      fundedByIncomeSourceId: paycheck,
    });
    const pools = await usdPools();
    const categories = Object.fromEntries((await listSpendingCategories()).map((c) => [c.name, c.id]));

    async function payday(date: string) {
      const incomeId = await logIncome({
        incomeSourceId: paycheck,
        locationId: checking,
        amountCents: 125000,
        occurredOn: date,
      });
      await writeEntry(
        buildAllocation({
          occurredOn: date,
          planningDate: date,
          parentEntryId: incomeId,
          currency: 'USD',
          fromSubsectionId: pools.remainderId,
          to: [{ subsectionId: bills, amountCents: 90000 }],
        }),
      );
    }
    return { checking, cash, visa, pools, categories, payday };
  }

  it('not started until this period’s paycheck is allocated', async () => {
    await setUp();
    const period = await getSpendingPeriod('USD', '2026-12-02');
    expect(period).toMatchObject({ period: { start: '2026-11-30', end: '2026-12-06' }, started: false, summary: null });
    expect(await getSpendingPeriod('MXN', '2026-12-02')).toBeNull();
  });

  it('a normal week: $350 available, $205 spent, $60 untracked, $85 left', async () => {
    const { cash, visa, categories, payday } = await setUp();
    await payday('2026-11-30');
    await logSpend({
      locationId: visa,
      amountCents: 12000,
      occurredOn: '2026-12-01',
      spendingCategoryId: categories.Groceries,
    });
    await logSpend({
      locationId: visa,
      amountCents: 5000,
      occurredOn: '2026-12-02',
      spendingCategoryId: categories.Gas,
    });
    await logSpend({ locationId: cash, amountCents: 3500, occurredOn: '2026-12-03' });
    // A corrected spend does not count twice.
    const typo = await logSpend({ locationId: cash, amountCents: 999, occurredOn: '2026-12-03' });
    await reverseEntry(typo);
    // Cash should hold $100 − $35 = $65; a count finds $5, so $60 went untracked.
    const count = await recordReconciliation({ asOf: '2026-12-05', counts: [{ locationId: cash, actualCents: 500 }] });
    await adjustReconciliationGaps(count.id);

    const period = await getSpendingPeriod('USD', '2026-12-05');
    expect(period?.started).toBe(true);
    expect(period?.summary).toMatchObject({
      carriedCents: 0,
      fromIncomeCents: 35000,
      availableCents: 35000,
      spentCents: 20500,
      untrackedCents: 6000,
      leftCents: 8500,
    });
    expect(period?.summary?.byCategory).toEqual([
      { spendingCategoryId: categories.Groceries, spentCents: 12000 },
      { spendingCategoryId: categories.Gas, spentCents: 5000 },
      { spendingCategoryId: null, spentCents: 3500 },
    ]);
  });

  it('an overspent week: next week starts $40 lower ($310)', async () => {
    const { visa, payday } = await setUp();
    await payday('2026-11-30');
    await logSpend({ locationId: visa, amountCents: 39000, occurredOn: '2026-12-04' });
    await payday('2026-12-07');

    const lastWeek = await getSpendingPeriod('USD', '2026-12-06');
    expect(lastWeek?.summary).toMatchObject({ availableCents: 35000, spentCents: 39000, leftCents: -4000 });
    const thisWeek = await getSpendingPeriod('USD', '2026-12-07');
    expect(thisWeek?.period).toEqual({ start: '2026-12-07', end: '2026-12-13' });
    expect(thisWeek?.summary).toMatchObject({
      carriedCents: -4000,
      fromIncomeCents: 35000,
      availableCents: 31000,
      leftCents: 31000,
    });
  });
});
