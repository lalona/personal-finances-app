/**
 * Milestone 8: where the money sits. After any sequence of entries every account balance is the
 * sum of the shares in it; allocations suggest moves; bills default to the main account and can
 * take the rest from other accounts; card payments say whose debt they pay; the one-time placement.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { rawTestDb, resetTestDb } from '../test-db';
import {
  adjustReconciliationGaps,
  allocateIncome,
  archiveLocation,
  assignUnassigned,
  closeSpendingPeriod,
  confirmPlacement,
  countAccounts,
  createHousehold,
  createLoan,
  createLocation,
  createSubsection,
  editSpend,
  getArchivePlan,
  getCurrencyPools,
  getKeptIn,
  getLocationBalances,
  getPendingMoves,
  getPlacementState,
  getShareRows,
  getShortfall,
  getSubsectionBalances,
  getTransferPrefill,
  isPlaced,
  listIncomeSources,
  logExpense,
  logIncome,
  logSpend,
  markMoveDone,
  repayLoan,
  setKeptIn,
  skipMove,
  transferMoney,
  undoEntry,
} from './index';

vi.mock('@/db/client', async () => ({ db: (await import('../test-db')).testDb }));

let paycheck: string;
let checking: string;
let savings: string;
let cash: string;
let visa: string;
let rent: string;
let emergency: string;
let vacation: string;
let remainder: string;

async function household() {
  await createHousehold({
    name: 'Our household',
    homeCurrency: 'USD',
    incomeSources: [
      {
        name: 'Weekly paycheck',
        currency: 'USD',
        cadence: 'weekly',
        anchorDate: '2026-11-02',
        minExpectedCents: 125000,
        isSpendingPeriodSource: true,
      },
    ],
  });
  paycheck = (await listIncomeSources())[0]?.id as string;
}

async function accountsAndSubsections() {
  checking = await createLocation({ name: 'Checking', currency: 'USD', kind: 'bank', openingBalanceCents: 200000 });
  savings = await createLocation({ name: 'Savings', currency: 'USD', kind: 'bank', openingBalanceCents: 100000 });
  cash = await createLocation({ name: 'Cash', currency: 'USD', kind: 'cash', openingBalanceCents: 20000 });
  visa = await createLocation({ name: 'Visa', currency: 'USD', kind: 'credit_card' });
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
    mainLocationId: savings,
    otherLocationIds: [cash],
    startingBalanceCents: 100000,
  });
  vacation = await createSubsection({
    name: 'Summer vacation',
    currency: 'USD',
    role: 'goal',
    fundedByIncomeSourceId: paycheck,
    mainLocationId: savings,
  });
  remainder = (await getCurrencyPools('USD'))?.remainderId as string;
}

/** The invariant: every account is the sum of its shares, every subsection the sum of its own. */
async function expectSharesAddUp() {
  const shares = await getShareRows();
  for (const loc of await getLocationBalances()) {
    const sum = shares.filter((s) => s.locationId === loc.locationId).reduce((s, x) => s + x.cents, 0);
    expect(sum, `shares in ${loc.name}`).toBe(loc.balanceCents);
  }
  for (const sub of await getSubsectionBalances()) {
    const sum = shares.filter((s) => s.subsectionId === sub.subsectionId).reduce((s, x) => s + x.cents, 0);
    expect(sum, `shares of ${sub.name}`).toBe(sub.balanceCents);
  }
  expect(
    rawTestDb().selectValue('SELECT count(*) FROM v_share_balance WHERE location_id IS NULL AND balance_cents <> 0'),
  ).toBe(0);
}

const share = async (sub: string, loc: string) =>
  (await getShareRows({ subsectionId: sub })).find((s) => s.locationId === loc)?.cents ?? 0;

async function payday(on = '2026-11-30') {
  return allocateIncome({
    incomeSourceId: paycheck,
    locationId: checking,
    amountCents: 125000,
    occurredOn: on,
    planningDate: on,
    lines: [
      { subsectionId: rent, amountCents: 40000 },
      { subsectionId: emergency, amountCents: 6250 },
      { subsectionId: vacation, amountCents: 9215 },
    ],
  });
}

describe('a new household', () => {
  beforeEach(async () => {
    await resetTestDb();
    await household();
    await accountsAndSubsections();
  });

  it('tracks where money is from the start, with default main accounts', async () => {
    expect(await isPlaced()).toBe(true);
    expect((await getKeptIn(rent)).mainLocationId).toBe(checking);
    expect(await getKeptIn(emergency)).toEqual({ mainLocationId: savings, otherLocationIds: [cash] });
    expect((await getKeptIn(remainder)).mainLocationId).toBe(checking);
    // The starting balance came out of Unassigned's money in Savings, its main account.
    expect(await share(emergency, savings)).toBe(100000);
    await expectSharesAddUp();
  });

  it('allocating a paycheck suggests moving new money to main accounts; Done, partly done, Skip', async () => {
    const { incomeEntryId } = await payday();
    expect(await share(remainder, checking)).toBe(125000 - 55465);
    expect(await share(emergency, checking)).toBe(6250);
    const moves = await getPendingMoves();
    expect(moves.map((m) => [m.subsectionName, m.fromName, m.toName, m.amountCents])).toEqual([
      ['Emergency fund', 'Checking', 'Savings', 6250],
      ['Summer vacation', 'Checking', 'Savings', 9215],
    ]);
    expect(moves[0]?.sourceLabel).toBe('weekly paycheck, Nov 30');

    await markMoveDone(moves[0]?.id as string, { occurredOn: '2026-12-01' });
    expect(await share(emergency, checking)).toBe(0);
    expect(await share(emergency, savings)).toBe(106250);
    await markMoveDone(moves[1]?.id as string, { amountCents: 5000, occurredOn: '2026-12-01' });
    const left = await getPendingMoves();
    expect(left.map((m) => [m.subsectionName, m.amountCents])).toEqual([['Summer vacation', 4215]]);
    await skipMove(left[0]?.id as string);
    expect(await getPendingMoves()).toEqual([]);
    expect((await getShareRows({ subsectionId: vacation })).find((s) => s.locationId === checking)?.status).toBe(
      'out_of_place',
    );
    await expectSharesAddUp();
    void incomeEntryId;
  });

  it('undoing the allocation cancels its moves; undoing a Done move makes it pending again', async () => {
    const { incomeEntryId } = await payday();
    const [first] = await getPendingMoves();
    const transfer = await markMoveDone(first?.id as string);
    await undoEntry(transfer);
    expect((await getPendingMoves()).map((m) => m.subsectionName)).toEqual(['Emergency fund', 'Summer vacation']);
    await undoEntry(incomeEntryId);
    expect(await getPendingMoves()).toEqual([]);
    await expectSharesAddUp();
  });

  it('a bill from an account where the subsection has too little takes the rest from another', async () => {
    const short = await getShortfall({ subsectionId: emergency, locationId: cash, amountCents: 8000 });
    expect(short?.plan.heldCents).toBe(0);
    expect(short?.plan.takeFrom).toEqual([{ locationId: savings, cents: 8000 }]);
    // Cash held Unassigned's $200: it stands in, and now counts as being in Savings.
    expect(short?.plan.swapWith.map((s) => [short.names[s.subsectionId], s.cents])).toEqual([['Unassigned', 8000]]);
    const id = await logExpense({
      subsectionId: emergency,
      locationId: cash,
      amountCents: 8000,
      occurredOn: '2026-11-30',
      takeFromOtherAccounts: true,
    });
    expect(await share(emergency, savings)).toBe(92000);
    expect(await share(emergency, cash)).toBe(0);
    expect((await getPendingMoves()).map((m) => [m.subsectionName, m.fromName, m.toName, m.amountCents])).toEqual([
      ['Unassigned', 'Savings', 'Cash', 8000],
    ]);
    await expectSharesAddUp();
    await undoEntry(id);
    expect(await share(emergency, savings)).toBe(100000);
    expect(await getPendingMoves()).toEqual([]);
    await expectSharesAddUp();
  });

  it("refuses the swap when the account itself doesn't hold enough", async () => {
    await expect(getShortfall({ subsectionId: emergency, locationId: cash, amountCents: 30000 })).rejects.toThrow(
      /doesn't hold enough/,
    );
    expect(await getShortfall({ subsectionId: emergency, locationId: visa, amountCents: 30000 })).toBeNull();
  });

  it('paying the card clears what each subsection owes on it, oldest first', async () => {
    await payday();
    await logSpend({ locationId: visa, amountCents: 6540, occurredOn: '2026-11-30' });
    await logExpense({ subsectionId: rent, locationId: visa, amountCents: 2000, occurredOn: '2026-12-01' });
    expect(await share(remainder, visa)).toBe(-6540);
    const prefill = await getTransferPrefill({ fromLocationId: checking, toLocationId: visa, amountCents: 8540 });
    expect(prefill.isCardPayment).toBe(true);
    expect(prefill.parts).toEqual([
      { subsectionId: remainder, amountCents: 6540 },
      { subsectionId: rent, amountCents: 2000 },
    ]);
    await transferMoney({
      fromLocationId: checking,
      toLocationId: visa,
      amountCents: 8540,
      occurredOn: '2026-12-02',
      parts: prefill.parts,
    });
    expect(await share(remainder, visa)).toBe(0);
    expect(await share(rent, visa)).toBe(0);
    await expect(
      transferMoney({
        fromLocationId: checking,
        toLocationId: savings,
        amountCents: 100,
        occurredOn: '2026-12-02',
        parts: [{ subsectionId: remainder, amountCents: 50 }],
      }),
    ).rejects.toThrow(/whose money/);
    await expectSharesAddUp();
  });

  it('a move between bank accounts defaults to money that belongs there, then spending money', async () => {
    await payday();
    const prefill = await getTransferPrefill({ fromLocationId: checking, toLocationId: savings, amountCents: 20000 });
    expect(prefill.parts).toEqual([
      { subsectionId: vacation, amountCents: 9215 },
      { subsectionId: emergency, amountCents: 6250 },
      { subsectionId: remainder, amountCents: 4535 },
    ]);
  });

  it('keeps the shares adding up through every kind of entry', async () => {
    const { incomeEntryId } = await payday();
    await closeSpendingPeriod({
      currency: 'USD',
      moveTo: { subsectionId: vacation, amountCents: 1000 },
      cardPayment: null,
    });
    const spend = await logSpend({ locationId: cash, amountCents: 1500, occurredOn: '2026-12-01' });
    await editSpend(spend, { locationId: checking, amountCents: 1700, occurredOn: '2026-12-01' });
    await logIncome({ locationId: cash, amountCents: 5000, occurredOn: '2026-12-01' });
    await assignUnassigned({ currency: 'USD', topUps: [{ subsectionId: vacation, amountCents: 5000 }] });
    const count = await countAccounts({
      asOf: '2026-12-02',
      counts: [{ locationId: cash, actualCents: 20000 }],
      untrackedLocationIds: [],
    });
    await adjustReconciliationGaps(count.id, '2026-12-02');
    const { loanId } = await createLoan({
      name: 'Laptop',
      borrowerSubsectionId: rent,
      lenders: [{ subsectionId: emergency, principalCents: 30000 }],
      occurredOn: '2026-12-02',
    });
    await repayLoan({
      loanId,
      amountCents: 10000,
      lenders: [{ subsectionId: emergency, amountCents: 10000 }],
      occurredOn: '2026-12-03',
    });
    await logExpense({
      subsectionId: rent,
      locationId: checking,
      amountCents: 160000,
      occurredOn: '2026-12-03',
      coverFromSpendingCents: 50000,
    });
    await expectSharesAddUp();
    await undoEntry(incomeEntryId);
    await expectSharesAddUp();
  });

  it('changing the main account moves nothing; money elsewhere is then out of place', async () => {
    await setKeptIn(emergency, { mainLocationId: cash, otherLocationIds: [] });
    expect(await getKeptIn(emergency)).toEqual({ mainLocationId: cash, otherLocationIds: [] });
    expect(await share(emergency, savings)).toBe(100000);
    expect((await getShareRows({ subsectionId: emergency }))[0]?.status).toBe('out_of_place');
  });

  it('fixing the split is a placement that keeps every account matching', async () => {
    const state = await getPlacementState({ currency: 'USD' });
    expect(state.placed).toBe(true);
    await expect(confirmPlacement({ splits: { [emergency]: { [cash]: 100000 } } })).rejects.toThrow(/match/);
    await confirmPlacement({
      splits: {
        [emergency]: { [savings]: 80000, [cash]: 20000 },
        [(await getCurrencyPools('USD'))?.unassignedId as string]: (() => {
          const u = state.currencies[0]?.subsections.find((s) => s.role === 'unassigned')?.split ?? {};
          return { ...u, [cash]: (u[cash] ?? 0) - 20000, [savings]: (u[savings] ?? 0) + 20000 };
        })(),
      },
    });
    expect(await share(emergency, cash)).toBe(20000);
    await expectSharesAddUp();
  });

  it('archives an account whose shares cancel out by moving them, and gives its subsections a new main', async () => {
    await logExpense({ subsectionId: rent, locationId: visa, amountCents: 2000, occurredOn: '2026-12-01' });
    await transferMoney({
      fromLocationId: checking,
      toLocationId: visa,
      amountCents: 2000,
      occurredOn: '2026-12-01',
      parts: [{ subsectionId: remainder, amountCents: 2000 }],
    });
    expect(await share(rent, visa)).toBe(-2000);
    expect(await share(remainder, visa)).toBe(2000);
    await setKeptIn(vacation, { mainLocationId: cash, otherLocationIds: [] });
    const plan = await getArchivePlan(cash);
    expect(plan.mainsHere.map((m) => m.name)).toEqual(['Summer vacation']);
    const visaPlan = await getArchivePlan(visa);
    expect(visaPlan.shares.map((s) => [s.name, s.cents])).toEqual([
      ['Spending money', 2000],
      ['Rent', -2000],
    ]);
    await archiveLocation(visa, {}, { moveSharesTo: checking });
    expect(await share(rent, checking)).toBe(-2000);
    await expectSharesAddUp();
  });
});

describe('a household from before M8', () => {
  beforeEach(async () => {
    await resetTestDb();
    await household();
    rawTestDb().exec('UPDATE household SET placed_at = NULL');
    await accountsAndSubsections();
    await payday();
  });

  it('works as before until money is placed: no shares, no suggested moves', async () => {
    expect(await isPlaced()).toBe(false);
    expect(await getPendingMoves()).toEqual([]);
    expect(await getShareRows()).toEqual([]);
    expect(rawTestDb().selectValue('SELECT count(*) FROM entry_line WHERE held_location_id IS NOT NULL')).toBe(0);
  });

  it('places everything once, checked against account balances', async () => {
    const state = await getPlacementState();
    const usd = state.currencies[0];
    expect(usd?.subsections.find((s) => s.subsectionId === emergency)?.split).toEqual({ [savings]: 106250 });
    // Pre-filled in main accounts: Checking holds more than is placed there, Savings less.
    const splits = Object.fromEntries(usd?.subsections.map((s) => [s.subsectionId, s.split]) ?? []);
    await expect(confirmPlacement({ splits })).rejects.toThrow(/don't match yet/);
    splits[emergency] = { [savings]: 100000, [checking]: 6250 };
    splits[vacation] = { [checking]: 9215 };
    const unassigned = usd?.subsections.find((s) => s.role === 'unassigned');
    const u = unassigned?.balanceCents ?? 0;
    splits[unassigned?.subsectionId as string] = { [checking]: u - 20000 - 9215 - 6250 + 15465, [cash]: 20000 };
    // Whatever's left: fill accounts exactly.
    const totals = new Map<string, number>();
    for (const split of Object.values(splits))
      for (const [l, c] of Object.entries(split)) totals.set(l, (totals.get(l) ?? 0) + c);
    const balances = await getLocationBalances();
    const diffChecking =
      (balances.find((b) => b.locationId === checking)?.balanceCents ?? 0) - (totals.get(checking) ?? 0);
    const diffSavings =
      (balances.find((b) => b.locationId === savings)?.balanceCents ?? 0) - (totals.get(savings) ?? 0);
    const us = splits[unassigned?.subsectionId as string] as Record<string, number>;
    us[checking] = (us[checking] ?? 0) + diffChecking;
    us[savings] = (us[savings] ?? 0) + diffSavings;
    await confirmPlacement({ splits });
    expect(await isPlaced()).toBe(true);
    await expectSharesAddUp();
    // The one-time placement can't be undone.
    const placement = rawTestDb().selectValue("SELECT id FROM entry WHERE kind = 'placement'") as string;
    await expect(undoEntry(placement)).rejects.toThrow(/can't be undone/);
    // From now on, entries are placed and allocations suggest moves.
    await payday('2026-12-07');
    expect((await getPendingMoves()).length).toBe(2);
    await expectSharesAddUp();
  });
});

describe('M10: confirming with money not sorted yet', () => {
  beforeEach(async () => {
    await resetTestDb();
    await household();
    rawTestDb().exec('UPDATE household SET placed_at = NULL');
    await accountsAndSubsections();
    await payday();
  });

  it('places the pre-filled splits as they are; each account’s difference is Unassigned’s money there', async () => {
    const usd = (await getPlacementState()).currencies[0];
    const splits = Object.fromEntries(usd?.subsections.map((s) => [s.subsectionId, s.split]) ?? []);
    const unassignedId = (await getCurrencyPools('USD'))?.unassignedId as string;
    const unassignedBefore =
      (await getSubsectionBalances()).find((s) => s.subsectionId === unassignedId)?.balanceCents ?? 0;
    await expect(confirmPlacement({ splits })).rejects.toThrow(/don't match yet/);

    await confirmPlacement({ splits, leaveUnsorted: true });
    expect(await isPlaced()).toBe(true);
    await expectSharesAddUp();
    // Every subsection kept its pre-filled split...
    expect(await share(emergency, savings)).toBe(106250);
    // ...Unassigned's total didn't change, and the differences sit in it per account.
    expect((await getSubsectionBalances()).find((s) => s.subsectionId === unassignedId)?.balanceCents).toBe(
      unassignedBefore,
    );
    const placed = new Map<string, number>();
    for (const row of await getShareRows())
      if (row.subsectionId !== unassignedId) placed.set(row.locationId, (placed.get(row.locationId) ?? 0) + row.cents);
    for (const b of await getLocationBalances()) {
      expect(await share(unassignedId, b.locationId), b.name).toBe(b.balanceCents - (placed.get(b.locationId) ?? 0));
    }
  });

  it('still refuses a subsection whose own split doesn’t add up to its balance', async () => {
    await expect(
      confirmPlacement({ splits: { [emergency]: { [savings]: 1 } }, leaveUnsorted: true }),
    ).rejects.toThrow();
    expect(await isPlaced()).toBe(false);
  });

  it('Fix the split later can leave the rest unsorted too', async () => {
    const usd = (await getPlacementState()).currencies[0];
    const splits = Object.fromEntries(usd?.subsections.map((s) => [s.subsectionId, s.split]) ?? []);
    await confirmPlacement({ splits, leaveUnsorted: true });
    await confirmPlacement({ splits: { [emergency]: { [savings]: 100000, [cash]: 6250 } }, leaveUnsorted: true });
    expect(await share(emergency, cash)).toBe(6250);
    await expectSharesAddUp();
  });
});
