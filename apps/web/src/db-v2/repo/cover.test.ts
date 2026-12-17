/** Covers: money that left a place now, put back later from another source and maybe another currency. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetTestDb } from '../test-db';
import {
  addToCover,
  createBucket,
  createCover,
  createLocation,
  getComingUp,
  getLocationBalances,
  getOccurrence,
  getOccurrences,
  getOpenCovers,
  getRepeatingCover,
  listBuckets,
  listLocations,
  recordMovement,
  recordMovementWithCover,
  recordOccurrence,
  reverseMovement,
  setUp,
} from './index';

vi.mock('@/db-v2/client', async () => ({ db: (await import('../test-db')).testDb }));

beforeEach(resetTestDb);

async function household() {
  const { locationId: checking } = await setUp({
    name: 'Home',
    homeCurrency: 'USD',
    firstLocation: { name: 'US Checking', kind: 'checking' },
  });
  const card = await createLocation({ name: 'MX card', kind: 'credit_card', currency: 'MXN' });
  const spentMxn = await createLocation({ name: 'Gastos', kind: 'outside', currency: 'MXN' });
  const bills = await createBucket({ name: 'Monthly bills', kind: 'bill', target: { type: 'none' } });
  const spending = (await listBuckets()).find((b) => b.name === 'Weekly spending')?.id as string;
  const spent = (await listLocations()).find((l) => l.systemRole === 'spent')?.id as string;
  return { checking, card, spentMxn, bills, spending, spent };
}

describe('covers', () => {
  it('adds a month of card spends to one cover and recovers it in USD, in two parts', async () => {
    const h = await household();
    const spend = (amount: number, on: string) => ({
      occurredOn: on,
      from: { locationId: h.card, bucketId: h.spending },
      to: { locationId: h.spentMxn, bucketId: h.spending },
      amountOut: amount,
    });
    const first = await recordMovementWithCover(spend(30000, '2026-12-05'), {
      source: { locationId: h.checking, bucketId: h.bills },
      dueOn: '2026-12-31',
      note: 'Card',
    });
    const [open] = await getOpenCovers({ locationId: h.card, bucketId: h.spending });
    expect(open).toMatchObject({ currency: 'MXN', expectedAmount: 30000, cover: { movementIds: [first] } });
    await recordMovementWithCover(spend(20000, '2026-12-12'), { addTo: open?.plannedId as string });

    const [due] = await getComingUp('2026-12-31');
    expect(due).toMatchObject({
      showOn: '2026-12-31',
      expectedAmount: 50000,
      currency: 'MXN',
      plan: { kind: 'cover' },
    });

    // $17 USD arrives as MXN 300: MXN 200 left.
    const id = open?.plannedId as string;
    const recover = (usd: number, mxn: number) =>
      recordOccurrence(id, '2026-12-31', {
        occurredOn: '2026-12-31',
        from: { locationId: h.checking, bucketId: h.bills },
        to: { locationId: h.card, bucketId: h.spending },
        amountOut: usd,
        amountIn: mxn,
      });
    const part = await recover(1700, 30000);
    expect(await getOccurrence(id, '2026-12-31')).toMatchObject({ status: 'due', expectedAmount: 20000 });
    await recover(1150, 20000);
    expect((await getOccurrence(id, '2026-12-31'))?.status).toBe('done');
    expect(await getOpenCovers({ locationId: h.card, bucketId: h.spending })).toEqual([]);
    expect((await getLocationBalances()).get(h.card)).toBe(0);

    // Undoing a recovery makes it due again.
    await reverseMovement(part, '2027-01-02');
    expect(await getOccurrence(id, '2026-12-31')).toMatchObject({ status: 'due', expectedAmount: 30000 });
  });

  it('covers money taken from a bucket, and a typed amount with no movement', async () => {
    const h = await household();
    const mortgage = await createBucket({ name: 'Mortgage savings', kind: 'goal', target: { type: 'none' } });
    const taken = await recordMovement({
      occurredOn: '2026-12-15',
      from: { locationId: h.checking, bucketId: mortgage },
      to: { locationId: h.spent, bucketId: mortgage },
      amountOut: 8000,
    });
    const cover = await createCover({
      place: { locationId: h.checking, bucketId: mortgage },
      source: { locationId: h.checking, bucketId: h.bills },
      dueOn: '2026-12-22',
      movementIds: [taken],
    });
    expect(await getOccurrence(cover, '2026-12-22')).toMatchObject({ expectedAmount: 8000, currency: 'USD' });

    // Undoing what it covers leaves nothing to cover.
    await reverseMovement(taken, '2026-12-16');
    expect((await getOccurrence(cover, '2026-12-22'))?.status).toBe('done');

    const typed = await createCover({
      place: { locationId: h.checking, bucketId: mortgage },
      source: { locationId: h.checking, bucketId: h.bills },
      dueOn: '2026-12-29',
      amount: 4500,
    });
    expect(await getOccurrence(typed, '2026-12-29')).toMatchObject({ expectedAmount: 4500, status: 'due' });
  });

  it('refuses a cover of an outside place, and a movement from another place', async () => {
    const h = await household();
    await expect(
      createCover({
        place: { locationId: h.spent, bucketId: h.spending },
        source: { locationId: h.checking, bucketId: h.bills },
        dueOn: '2026-12-22',
        amount: 100,
      }),
    ).rejects.toThrow(/one of your locations/);
    const cover = await createCover({
      place: { locationId: h.checking, bucketId: h.spending },
      source: { locationId: h.checking, bucketId: h.bills },
      dueOn: '2026-12-22',
      amount: 100,
    });
    const other = await recordMovement({
      occurredOn: '2026-12-15',
      from: { locationId: h.card, bucketId: h.spending },
      to: { locationId: h.spentMxn, bucketId: h.spending },
      amountOut: 100,
    });
    await expect(addToCover(cover, other)).rejects.toThrow(/same place/);
  });
});

describe('repeating covers', () => {
  it('covers each month of card spends by itself, leaving out a spend a one-off cover covers', async () => {
    const h = await household();
    const card = { locationId: h.card, bucketId: h.spending };
    const spend = (amount: number, on: string) =>
      recordMovement({
        occurredOn: on,
        from: card,
        to: { locationId: h.spentMxn, bucketId: h.spending },
        amountOut: amount,
      });
    const id = await createCover({
      place: card,
      source: { locationId: h.checking, bucketId: h.bills },
      dueOn: '2026-12-31',
      repeat: 'month',
      note: 'MX card',
    });
    expect((await getRepeatingCover(card))?.id).toBe(id);
    expect(await getRepeatingCover({ locationId: h.checking, bucketId: h.bills })).toBeNull();

    await spend(30000, '2026-12-05');
    await spend(20000, '2026-12-20');
    // This one has its own one-off cover: not counted twice.
    await recordMovementWithCover(
      { occurredOn: '2026-12-21', from: card, to: { locationId: h.spentMxn, bucketId: h.spending }, amountOut: 9900 },
      { source: { locationId: h.checking, bucketId: h.spending }, dueOn: '2026-12-28' },
    );
    const dec = (await getComingUp('2026-12-31')).find((o) => o.plannedId === id);
    expect(dec).toMatchObject({ dueOn: '2026-12-31', currency: 'MXN', expectedAmount: 50000 });
    expect(dec?.cover).toMatchObject({ total: 50000, periodStart: '2026-12-01' });

    // Part of it comes back from USD in January; January's own spends make January's cover.
    await recordOccurrence(id, '2026-12-31', {
      occurredOn: '2027-01-02',
      from: { locationId: h.checking, bucketId: h.bills },
      to: card,
      amountOut: 1700,
      amountIn: 30000,
    });
    await spend(10000, '2027-01-03');
    const periods = (await getOccurrences('2027-01-31')).filter((o) => o.plannedId === id);
    expect(periods.map((o) => [o.dueOn, o.expectedAmount, o.status])).toEqual([
      ['2026-12-31', 20000, 'due'],
      ['2027-01-31', 10000, 'due'],
    ]);
    // A one-off cover can't be joined to a repeating one.
    expect((await getOpenCovers(card)).every((o) => o.plan.repeat === 'once')).toBe(true);
  });

  it('takes no amount or movements', async () => {
    const h = await household();
    await expect(
      createCover({
        place: { locationId: h.card, bucketId: h.spending },
        source: { locationId: h.checking, bucketId: h.bills },
        dueOn: '2026-12-31',
        repeat: 'week',
        amount: 100,
      }),
    ).rejects.toThrow(/takes no amount/);
  });
});
