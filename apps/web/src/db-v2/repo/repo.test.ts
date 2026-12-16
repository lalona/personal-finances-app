/**
 * v2 repository tests against an in-memory SQLite database with every v2 migration applied. They replay
 * the examples in plan/v2/spec.md end to end.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { migrations } from '../migrations';
import { rawTestDb, resetTestDb } from '../test-db';
import {
  archiveBucket,
  archiveGroup,
  archiveLocation,
  changeOccurrence,
  createBucket,
  createGroup,
  createHousehold,
  createLoan,
  createLocation,
  createPlanned,
  getBucketBalances,
  getBucketProgress,
  getComingUp,
  getCountView,
  getLoanDetail,
  getLoanRemaining,
  getLoans,
  getLocationBalances,
  getLocationComposition,
  getOccurrences,
  getPairBalances,
  listBuckets,
  listGroups,
  listMovements,
  RepoError,
  recordMovement,
  recordOccurrence,
  replaceMovement,
  requireContext,
  reverseMovement,
  saveCount,
  setGroupBuckets,
  skipOccurrence,
  systemBucketId,
} from './index';

vi.mock('@/db-v2/client', async () => ({ db: (await import('../test-db')).testDb }));

beforeEach(async () => {
  await resetTestDb();
  await createHousehold({ name: 'Home' });
});

const pair = (locationId: string, bucketId: string) => ({ locationId, bucketId });
const balanceOf = async (locationId: string, bucketId: string) =>
  (await getPairBalances()).find((p) => p.locationId === locationId && p.bucketId === bucketId)?.balance ?? 0;
const unassigned = async () => systemBucketId(await requireContext(), 'unassigned');
const bucketNamed = async (name: string) => createBucket({ name, kind: 'none', target: { type: 'none' } });

describe('the v2 database file', () => {
  it('is migrated, marked as v2 and tracks its own version', () => {
    const db = rawTestDb();
    expect(db.selectValue('PRAGMA user_version')).toBe(migrations.length);
    expect(db.selectValue("SELECT value FROM app_meta WHERE key = 'schema'")).toBe('v2');
    expect(db.selectValue("SELECT count(*) FROM sqlite_master WHERE name = 'entry'")).toBe(0);
  });

  it('refuses to change or delete a movement', async () => {
    const work = await createLocation({ name: 'Work', kind: 'outside', currency: 'USD' });
    const checking = await createLocation({ name: 'Checking FCB', kind: 'checking', currency: 'USD' });
    const u = await unassigned();
    const id = await recordMovement({
      occurredOn: '2026-12-11',
      from: pair(work, 'x'),
      to: pair(checking, u),
      amountOut: 1,
    }).catch(() => null);
    expect(id).toBeNull(); // bucket 'x' doesn't exist
    const work2 = await bucketNamed('Work');
    const real = await recordMovement({
      occurredOn: '2026-12-11',
      from: pair(work, work2),
      to: pair(checking, u),
      amountOut: 100,
    });
    expect(() => rawTestDb().exec(`UPDATE movement SET amount_out = 5 WHERE id = '${real}'`)).toThrow(/append-only/);
    expect(() => rawTestDb().exec(`DELETE FROM movement WHERE id = '${real}'`)).toThrow(/append-only/);
  });
});

describe('setup', () => {
  it('creates the household once, with Unassigned', async () => {
    const buckets = await listBuckets();
    expect(buckets.map((b) => [b.name, b.systemRole])).toEqual([['Unassigned', 'unassigned']]);
    await expect(createHousehold({ name: 'Again' })).rejects.toThrow(RepoError);
  });

  it('creates Corrections the first time it is needed', async () => {
    const ctx = await requireContext();
    const first = await systemBucketId(ctx, 'correction');
    expect(await systemBucketId(ctx, 'correction')).toBe(first);
    await expect(archiveBucket(first)).rejects.toThrow(/built in/);
  });
});

describe('the USD example from the spec', () => {
  it('leaves each location/bucket pair with the balance the spec gives', async () => {
    const work = await createLocation({ name: 'Work', kind: 'outside', currency: 'USD' });
    const checking = await createLocation({ name: 'Checking FCB', kind: 'checking', currency: 'USD' });
    const savings = await createLocation({ name: 'Savings FCB', kind: 'savings', currency: 'USD' });
    const card = await createLocation({ name: 'Credit card BOF', kind: 'credit_card', currency: 'usd' });
    const u = await unassigned();
    const [workB, bills, mortgage, debt, weekly] = await Promise.all(
      ['Work', 'Monthly bills', 'Mortgage savings', 'Debt', 'Weekly spending'].map(bucketNamed),
    );
    const on = '2026-12-11';
    await recordMovement({
      occurredOn: on,
      from: pair(work, workB as string),
      to: pair(checking, u),
      amountOut: 10000,
    });
    await recordMovement({
      occurredOn: on,
      from: pair(checking, u),
      to: pair(savings, bills as string),
      amountOut: 2000,
    });
    await recordMovement({
      occurredOn: on,
      from: pair(checking, u),
      to: pair(savings, mortgage as string),
      amountOut: 2000,
    });
    await recordMovement({ occurredOn: on, from: pair(checking, u), to: pair(card, debt as string), amountOut: 5000 });
    await recordMovement({
      occurredOn: on,
      from: pair(checking, u),
      to: pair(card, weekly as string),
      amountOut: 5000,
    });

    expect(await balanceOf(work, workB as string)).toBe(-10000);
    expect(await balanceOf(checking, u)).toBe(-4000);
    expect(await balanceOf(savings, bills as string)).toBe(2000);
    expect(await balanceOf(card, weekly as string)).toBe(5000);

    const locations = await getLocationBalances();
    expect(locations.get(savings)).toBe(4000);
    expect(locations.get(card)).toBe(10000);

    const buckets = await getBucketBalances();
    expect(buckets.has(workB as string)).toBe(false);
    expect(buckets.get(u)?.get('USD')).toBe(-4000);

    const history = await listMovements({ locationId: savings });
    expect(history).toHaveLength(2);
  });
});

describe('the MXN example and a currency change', () => {
  it('keeps each currency apart and records both amounts of an exchange', async () => {
    const payer = await createLocation({ name: 'Payer', kind: 'outside', currency: 'MXN' });
    const cash = await createLocation({ name: 'Cash', kind: 'cash', currency: 'MXN' });
    const dad = await createLocation({ name: 'Dad account', kind: 'someone_else', currency: 'MXN' });
    const checking = await createLocation({ name: 'Checking FCB', kind: 'checking', currency: 'USD' });
    const u = await unassigned();
    const payerB = await bucketNamed('Payer');
    const orvi = await bucketNamed('Orvi');
    const on = '2026-12-12';
    await recordMovement({ occurredOn: on, from: pair(payer, payerB), to: pair(cash, u), amountOut: 980000 });
    await recordMovement({ occurredOn: on, from: pair(cash, u), to: pair(dad, u), amountOut: 900000 });
    await recordMovement({ occurredOn: on, from: pair(dad, u), to: pair(dad, orvi), amountOut: 500000 });

    expect(await balanceOf(cash, u)).toBe(80000);
    const dadView = await getLocationComposition(dad);
    expect(dadView.total).toBe(900000);
    expect(dadView.buckets.map((b) => [b.bucketId, b.balance, b.shareBp])).toEqual([
      [orvi, 500000, 5556],
      [u, 400000, 4444],
    ]);

    await expect(
      recordMovement({ occurredOn: on, from: pair(cash, u), to: pair(dad, orvi), amountOut: 100, amountIn: 99 }),
    ).rejects.toThrow(/must be equal/);

    await recordMovement({
      occurredOn: on,
      from: pair(checking, u),
      to: pair(cash, u),
      amountOut: 10000,
      amountIn: 172000,
    });
    const byBucket = await getBucketBalances();
    expect(byBucket.get(u)?.get('USD')).toBe(-10000);
    expect(byBucket.get(u)?.get('MXN')).toBe(80000 + 400000 + 172000);
  });
});

describe('fixing movements', () => {
  it('undoes with a reversal, and saves an edit as a reversal plus a new movement', async () => {
    const work = await createLocation({ name: 'Work', kind: 'outside', currency: 'USD' });
    const checking = await createLocation({ name: 'Checking', kind: 'checking', currency: 'USD' });
    const u = await unassigned();
    const workB = await bucketNamed('Work');
    const id = await recordMovement({
      occurredOn: '2026-12-11',
      from: pair(work, workB),
      to: pair(checking, u),
      amountOut: 10000,
    });

    const newId = await replaceMovement(
      id,
      { occurredOn: '2026-12-11', from: pair(work, workB), to: pair(checking, u), amountOut: 9500 },
      '2026-12-15',
    );
    expect(await balanceOf(checking, u)).toBe(9500);
    await expect(reverseMovement(id, '2026-12-15')).rejects.toThrow(/already been undone/);

    const reversal = await reverseMovement(newId, '2026-12-15');
    expect(await balanceOf(checking, u)).toBe(0);
    await expect(reverseMovement(reversal, '2026-12-15')).rejects.toThrow(/undoes another/);
    expect(await listMovements()).toHaveLength(4);
  });
});

describe('archiving', () => {
  it('waits until a location or bucket holds nothing, then refuses new movements there', async () => {
    const work = await createLocation({ name: 'Work', kind: 'outside', currency: 'USD' });
    const old = await createLocation({ name: 'Old bank', kind: 'checking', currency: 'USD' });
    const checking = await createLocation({ name: 'Checking', kind: 'checking', currency: 'USD' });
    const u = await unassigned();
    const workB = await bucketNamed('Work');
    const trip = await bucketNamed('Trip');
    await recordMovement({ occurredOn: '2026-12-11', from: pair(work, workB), to: pair(old, trip), amountOut: 500 });

    await expect(archiveLocation(old)).rejects.toThrow(/still holds money/);
    await expect(archiveBucket(trip)).rejects.toThrow(/still holds money/);
    await recordMovement({ occurredOn: '2026-12-12', from: pair(old, trip), to: pair(checking, u), amountOut: 500 });
    await archiveLocation(old);
    await archiveBucket(trip);
    await archiveLocation(work); // outside: its negative balance isn't yours

    await expect(
      recordMovement({ occurredOn: '2026-12-13', from: pair(checking, u), to: pair(old, u), amountOut: 1 }),
    ).rejects.toThrow(/archived/);
  });
});

describe('bucket plans', () => {
  it('give the weekly amounts from the spec', async () => {
    const bills = await createBucket({
      name: 'Monthly bills',
      kind: 'bill',
      targetCurrency: 'USD',
      target: {
        type: 'items',
        items: [
          { name: 'Phone', amount: 6000, every: 'month', interval: 1, nextDue: '2026-12-20' },
          { name: 'Internet', amount: 7000, every: 'month', interval: 1, nextDue: '2026-12-28' },
          { name: 'Car insurance', amount: 60000, every: 'month', interval: 6, nextDue: '2027-03-01' },
        ],
      },
    });
    const mortgage = await createBucket({
      name: 'Mortgage savings',
      kind: 'goal',
      targetCurrency: 'USD',
      target: { type: 'by_date', amount: 600000, date: '2027-06-30' },
    });
    const work = await createLocation({ name: 'Work', kind: 'outside', currency: 'USD' });
    const savings = await createLocation({ name: 'Savings', kind: 'savings', currency: 'USD' });
    const workB = await bucketNamed('Work');
    await recordMovement({
      occurredOn: '2026-12-11',
      from: pair(work, workB),
      to: pair(savings, mortgage),
      amountOut: 100000,
    });

    const progress = await getBucketProgress('2026-12-15');
    expect(progress.get(bills)?.weekly).toBe(1396 + 1628 + 2326);
    // The $1,000 came in on Friday Dec 11, the first day of the week: this week's amount starts from $0.
    expect(progress.get(mortgage)?.weekly).toBe(Math.ceil(600000 / 29));
    expect(progress.get(mortgage)?.status).toEqual({ kind: 'ahead', amount: 100000 - Math.ceil(600000 / 29) });
    expect(progress.get(bills)?.status).toEqual({ kind: 'behind', amount: 1396 + 1628 + 2326 });
  });

  it('refuses a target without a currency', async () => {
    await expect(
      createBucket({ name: 'Trip', kind: 'goal', target: { type: 'by_date', amount: 1, date: '2027-01-01' } }),
    ).rejects.toThrow(/currency/);
  });
});

describe('a loan paid back weekly (the spec example)', () => {
  it('reminds four times, expects what is left, and lets an undo bring a reminder back', async () => {
    const checkingBof = await createLocation({ name: 'Checking BOF', kind: 'checking', currency: 'USD' });
    const checking = await createLocation({ name: 'Checking', kind: 'checking', currency: 'USD' });
    const cash = await createLocation({ name: 'Cash', kind: 'cash', currency: 'USD' });
    const work = await createLocation({ name: 'Work', kind: 'outside', currency: 'USD' });
    const mortgage = await bucketNamed('Mortgage savings');
    const tithe = await bucketNamed('Tithe');
    const workB = await bucketNamed('Work');
    await recordMovement({
      occurredOn: '2026-12-11',
      from: pair(work, workB),
      to: pair(checkingBof, mortgage),
      amountOut: 100000,
    });
    await recordMovement({
      occurredOn: '2026-12-11',
      from: pair(work, workB),
      to: pair(checking, tithe),
      amountOut: 50000,
    });

    const { loanId, plannedId } = await createLoan({
      name: 'Tithe from Mortgage savings',
      taken: { occurredOn: '2026-12-15', from: pair(checkingBof, mortgage), to: pair(cash, tithe), amountOut: 20000 },
      repayment: {
        from: pair(checking, tithe),
        to: pair(checkingBof, mortgage),
        expectedAmount: 5000,
        firstOn: '2026-12-17',
        repeat: 'week',
      },
    });
    // Gone from Mortgage savings until repaid.
    expect((await getBucketBalances()).get(mortgage)?.get('USD')).toBe(80000);

    const due = await getComingUp('2027-01-31');
    expect(due.map((o) => [o.showOn, o.expectedAmount])).toEqual([
      ['2026-12-17', 5000],
      ['2026-12-24', 5000],
      ['2026-12-31', 5000],
      ['2027-01-07', 5000],
    ]);

    const paid = await recordOccurrence(plannedId as string, '2026-12-17', {
      occurredOn: '2026-12-17',
      from: pair(checking, tithe),
      to: pair(checkingBof, mortgage),
      amountOut: 3000,
    });
    expect(await getLoanRemaining(loanId)).toBe(17000);
    expect((await getComingUp('2027-01-31')).map((o) => o.expectedAmount)).toEqual([5000, 5000, 5000, 2000]);
    await expect(
      recordOccurrence(plannedId as string, '2026-12-17', {
        occurredOn: '2026-12-17',
        from: pair(checking, tithe),
        to: pair(checkingBof, mortgage),
        amountOut: 1,
      }),
    ).rejects.toThrow(/already recorded/);
    const [summary] = await getLoans({ today: '2026-12-18' });
    expect(summary).toMatchObject({
      id: loanId,
      name: 'Tithe from Mortgage savings',
      remaining: 17000,
      currency: 'USD',
    });
    expect(summary?.taken?.from).toEqual(pair(checkingBof, mortgage));
    expect(summary?.next).toMatchObject({ dueOn: '2026-12-24', expectedAmount: 5000 });
    const detail = await getLoanDetail(loanId, '2026-12-18');
    expect(detail.repayments.map((m) => m.amountIn)).toEqual([3000]);
    expect(detail.upcoming.map((o) => o.expectedAmount)).toEqual([5000, 5000, 5000, 2000]);

    await reverseMovement(paid, '2026-12-18');
    expect(await getLoanRemaining(loanId)).toBe(20000);
    expect((await getComingUp('2026-12-20'))[0]?.dueOn).toBe('2026-12-17');
  });
});

describe('planned movements', () => {
  it('skip and move occurrences', async () => {
    const savings = await createLocation({ name: 'Savings', kind: 'savings', currency: 'USD' });
    const phoneCo = await createLocation({ name: 'Phone company', kind: 'outside', currency: 'USD' });
    const bills = await bucketNamed('Monthly bills');
    const phone = await bucketNamed('Phone');
    const id = await createPlanned({
      from: pair(savings, bills),
      to: pair(phoneCo, phone),
      expectedAmount: 6000,
      firstOn: '2027-01-31',
      repeat: 'month',
    });
    await skipOccurrence(id, '2027-02-28');
    await changeOccurrence(id, '2027-03-31', { newOn: '2027-04-02', newAmount: 6500 });
    const list = await getOccurrences('2027-04-30');
    expect(list.map((o) => [o.dueOn, o.showOn, o.status, o.expectedAmount])).toEqual([
      ['2027-01-31', '2027-01-31', 'due', 6000],
      ['2027-02-28', '2027-02-28', 'skipped', 6000],
      ['2027-03-31', '2027-04-02', 'due', 6500],
      ['2027-04-30', '2027-04-30', 'due', 6000],
    ]);
    await expect(
      createPlanned({
        from: pair(phoneCo, phone),
        to: pair(phoneCo, bills),
        expectedAmount: 1,
        firstOn: '2027-01-01',
        repeat: 'once',
      }),
    ).rejects.toThrow(/outside/);
  });
});

describe('counting', () => {
  it('shows what a location should hold and saves the movements that explain a difference', async () => {
    const work = await createLocation({ name: 'Work', kind: 'outside', currency: 'USD' });
    const spending = await createLocation({ name: 'Spending', kind: 'outside', currency: 'USD' });
    const checking = await createLocation({ name: 'Checking FCB', kind: 'checking', currency: 'USD' });
    const u = await unassigned();
    const [workB, tithe, bills, untracked] = await Promise.all(
      ['Work', 'Tithe', 'Monthly bills', 'Untracked'].map(bucketNamed),
    );
    const on = '2026-12-11';
    await recordMovement({
      occurredOn: on,
      from: pair(work, workB as string),
      to: pair(checking, u),
      amountOut: 42000,
    });
    await recordMovement({
      occurredOn: on,
      from: pair(work, workB as string),
      to: pair(checking, tithe as string),
      amountOut: 22000,
    });
    await recordMovement({
      occurredOn: on,
      from: pair(work, workB as string),
      to: pair(checking, bills as string),
      amountOut: 13000,
    });

    const view = await getCountView(checking);
    expect(view.expected).toBe(77000);
    expect(view.buckets.map((b) => b.shareBp)).toEqual([5455, 2857, 1688]);

    const explain = { occurredOn: '2026-12-15', from: pair(checking, u), to: pair(spending, untracked as string) };
    await expect(
      saveCount({ locationId: checking, countedOn: '2026-12-15', actualAmount: 73300, movements: [] }),
    ).rejects.toThrow(/-3700 cents/);
    expect(await listMovements({ locationId: checking })).toHaveLength(3);

    await saveCount({
      locationId: checking,
      countedOn: '2026-12-15',
      actualAmount: 73300,
      movements: [{ ...explain, amountOut: 3700 }],
    });
    expect((await getLocationBalances()).get(checking)).toBe(73300);
    const counted = rawTestDb().selectValue('SELECT count(*) FROM movement WHERE count_id IS NOT NULL');
    expect(counted).toBe(1);
  });
});

describe('bucket groups', () => {
  it('group buckets inside a location without touching any balance', async () => {
    const savings = await createLocation({ name: 'Savings FCB', kind: 'savings', currency: 'USD' });
    const [mortgage, bills, trip] = await Promise.all(['Mortgage savings', 'Monthly bills', 'Trip'].map(bucketNamed));
    const longTerm = await createGroup(savings, 'Long term', [mortgage as string, trip as string]);
    const billsGroup = await createGroup(savings, 'Bills', [bills as string]);
    // Trip moves to Bills: a bucket is in at most one group per location.
    await setGroupBuckets(billsGroup, [bills as string, trip as string]);
    expect(await listGroups(savings)).toEqual([
      { id: billsGroup, name: 'Bills', bucketIds: [bills, trip] },
      { id: longTerm, name: 'Long term', bucketIds: [mortgage] },
    ]);
    await archiveGroup(longTerm);
    expect((await listGroups(savings)).map((g) => g.name)).toEqual(['Bills']);
    expect(await getPairBalances()).toEqual([]);
  });
});
