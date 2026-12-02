/**
 * Milestone 4: moving money between accounts and currencies, and self-loans on their screens:
 * details with history, plan changes, and cross-currency repayments set aside in an allocation.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetTestDb } from '../test-db';
import {
  addExchangeRate,
  allocateIncome,
  convertMoney,
  createHousehold,
  createLoan,
  createLocation,
  createSubsection,
  getAccounts,
  getAllocationSetup,
  getCurrencyPools,
  getEntry,
  getLoanDetails,
  getSubsectionBalance,
  listIncomeSources,
  repayLoan,
  reverseEntry,
  transferMoney,
  updateLoanPlan,
} from './index';

vi.mock('@/db/client', async () => ({ db: (await import('../test-db')).testDb }));

let paycheck: string;
let checking: string;
let cash: string;
let mxnBank: string;
let mxnEmergency: string;
let carRepair: string;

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
        anchorDate: '2026-11-30',
        minExpectedCents: 120000,
        isSpendingPeriodSource: true,
      },
    ],
  });
  paycheck = (await listIncomeSources())[0]?.id as string;
  checking = await createLocation({ name: 'Checking', currency: 'USD', kind: 'bank', openingBalanceCents: 214000 });
  cash = await createLocation({ name: 'Cash', currency: 'USD', kind: 'cash', openingBalanceCents: 20000 });
  mxnBank = await createLocation({ name: 'MXN bank', currency: 'MXN', kind: 'bank', openingBalanceCents: 2_430_000 });
  mxnEmergency = await createSubsection({
    name: 'Emergency fund',
    currency: 'MXN',
    role: 'goal',
    startingBalanceCents: 1_500_000,
  });
  carRepair = await createSubsection({
    name: 'Car repair',
    currency: 'USD',
    role: 'obligatory',
    fundedByIncomeSourceId: paycheck,
  });
  await addExchangeRate({
    fromCurrency: 'USD',
    toCurrency: 'MXN',
    rateE8: 1_700_000_000,
    kind: 'planning',
    effectiveDate: '2026-01-01',
  });
});

describe('moving money', () => {
  it('between accounts: only where the money sits changes', async () => {
    const usd = await getCurrencyPools('USD');
    const unassignedBefore = await getSubsectionBalance(usd?.unassignedId as string);
    await transferMoney({ fromLocationId: checking, toLocationId: cash, amountCents: 10000, occurredOn: '2026-12-02' });
    expect(await balanceOf(checking)).toBe(204000);
    expect(await balanceOf(cash)).toBe(30000);
    expect(await getSubsectionBalance(usd?.unassignedId as string)).toBe(unassignedBefore);
  });

  it('refuses a transfer across currencies', async () => {
    await expect(
      transferMoney({ fromLocationId: checking, toLocationId: mxnBank, amountCents: 100, occurredOn: '2026-12-02' }),
    ).rejects.toThrow(/same currency/);
  });

  it('converting moves the planned money too and keeps the actual rate', async () => {
    const usd = await getCurrencyPools('USD');
    const id = await convertMoney({
      fromLocationId: checking,
      fromSubsectionId: usd?.unassignedId as string,
      amountCents: 30000,
      toLocationId: mxnBank,
      toSubsectionId: mxnEmergency,
      receivedCents: 543000,
      occurredOn: '2026-12-02',
    });
    expect(await balanceOf(checking)).toBe(184000);
    expect(await balanceOf(mxnBank)).toBe(2_973_000);
    expect(await getSubsectionBalance(mxnEmergency)).toBe(2_043_000);
    const entry = await getEntry(id);
    expect(entry?.lines.find((l) => l.subsectionId === mxnEmergency)).toMatchObject({
      origAmountCents: 30000,
      origCurrency: 'USD',
      rateE8: 1_810_000_000,
    });
  });

  it('refuses planned money in the wrong currency', async () => {
    await expect(
      convertMoney({
        fromLocationId: checking,
        fromSubsectionId: mxnEmergency,
        amountCents: 100,
        toLocationId: mxnBank,
        toSubsectionId: mxnEmergency,
        receivedCents: 1700,
        occurredOn: '2026-12-02',
      }),
    ).rejects.toThrow(/USD subsection/);
  });
});

describe('self-loans on the screens', () => {
  async function borrow() {
    const { loanId } = await createLoan({
      name: 'Car repair',
      borrowerSubsectionId: carRepair,
      lenders: [{ subsectionId: mxnEmergency, principalCents: 1_000_000 }],
      occurredOn: '2026-11-02',
      conversion: { fromLocationId: mxnBank, toLocationId: checking, receivedCents: 57971 },
      repayAmountCents: 5000,
      repayCadence: 'weekly',
      repayStartDate: '2026-11-30',
    });
    return loanId;
  }

  it('shows who lent, the plan and the history, newest first; undone entries drop out', async () => {
    const loanId = await borrow();
    const repayment = await repayLoan({
      loanId,
      amountCents: 30000,
      lenders: [{ subsectionId: mxnEmergency, amountCents: 543000 }],
      occurredOn: '2026-11-23',
      conversion: { fromLocationId: checking, toLocationId: mxnBank },
    });
    let [loan] = await getLoanDetails();
    expect(loan).toMatchObject({
      name: 'Car repair',
      balanceCents: 457000,
      borrower: { id: carRepair, name: 'Car repair', currency: 'USD' },
      lenders: [{ subsectionId: mxnEmergency, name: 'Emergency fund', principalCents: 1_000_000 }],
      repayAmountCents: 5000,
      repayCadence: 'weekly',
      fundedBy: { id: paycheck, name: 'Weekly paycheck' },
    });
    expect(loan?.history).toEqual([
      expect.objectContaining({ kind: 'loan_repayment', lenderCents: 543000, otherCents: 30000, otherCurrency: 'USD' }),
      expect.objectContaining({ kind: 'loan_draw', lenderCents: 1_000_000, otherCents: 57971, otherCurrency: 'USD' }),
    ]);
    await reverseEntry(repayment);
    [loan] = await getLoanDetails();
    expect(loan?.balanceCents).toBe(1_000_000);
    expect(loan?.history.map((h) => h.kind)).toEqual(['loan_draw']);
  });

  it('changes the plan, or drops it', async () => {
    const loanId = await borrow();
    await updateLoanPlan(loanId, { repayAmountCents: 7500 });
    expect((await getLoanDetails())[0]).toMatchObject({ repayAmountCents: 7500, repayCadence: 'weekly' });
    await updateLoanPlan(loanId, { repayAmountCents: null });
    expect((await getLoanDetails())[0]).toMatchObject({ repayAmountCents: null, repayCadence: null });
    await expect(updateLoanPlan(loanId, { repayAmountCents: -1 })).rejects.toThrow(/repayment/);
  });

  it('an allocation sets a cross-currency repayment aside in the borrower', async () => {
    const loanId = await borrow();
    const setup = await getAllocationSetup(paycheck, '2026-11-30');
    expect(setup.loans).toEqual([
      expect.objectContaining({
        loanId,
        plannedCents: 5000,
        lenderCurrency: 'MXN',
        setAsideIn: { subsectionId: carRepair, name: 'Car repair' },
      }),
    ]);
    const before = await getSubsectionBalance(carRepair);
    await allocateIncome({
      incomeSourceId: paycheck,
      locationId: checking,
      amountCents: 120000,
      occurredOn: '2026-11-30',
      planningDate: '2026-11-30',
      lines: [{ subsectionId: carRepair, amountCents: 5000 }],
    });
    expect(await getSubsectionBalance(carRepair)).toBe(before + 5000);
    expect((await getLoanDetails())[0]?.balanceCents).toBe(1_000_000);
  });
});
