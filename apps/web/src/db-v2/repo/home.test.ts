/** First-run setup and Home's weekly spending card, against an in-memory v2 database. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetTestDb } from '../test-db';
import {
  archiveLocation,
  createLocation,
  getHousehold,
  getSpendingCard,
  listBuckets,
  listLocations,
  RepoError,
  recordMovement,
  reverseMovement,
  setUp,
  updateHousehold,
  updateLocation,
} from './index';

vi.mock('@/db-v2/client', async () => ({ db: (await import('../test-db')).testDb }));

beforeEach(resetTestDb);

describe('setUp', () => {
  it('creates the household, Unassigned, Weekly spending with its plan and the first location', async () => {
    const ids = await setUp({
      name: 'Home',
      homeCurrency: 'usd',
      firstLocation: { name: 'Checking FCB', kind: 'checking' },
      weeklySpending: 20000,
    });
    const h = await getHousehold();
    expect(h?.homeCurrency).toBe('USD');
    expect(h?.spendingBucketId).toBe(ids.spendingBucketId);
    expect((await listBuckets()).map((b) => [b.name, b.targetType, b.targetAmount])).toEqual([
      ['Unassigned', 'none', null],
      ['Weekly spending', 'repeats', 20000],
    ]);
    expect((await listLocations()).map((l) => [l.name, l.currency, l.owner, l.systemRole])).toEqual([
      ['Checking FCB', 'USD', 'mine', null],
      ['Spent', 'USD', 'outside', 'spent'],
    ]);
  });

  it('runs once and checks its input', async () => {
    await expect(
      setUp({ name: 'Home', homeCurrency: 'US', firstLocation: { name: 'Cash', kind: 'cash' } }),
    ).rejects.toThrow(RepoError);
    await setUp({ name: 'Home', homeCurrency: 'MXN', firstLocation: { name: 'Cash', kind: 'cash' } });
    await expect(
      setUp({ name: 'Again', homeCurrency: 'MXN', firstLocation: { name: 'Cash', kind: 'cash' } }),
    ).rejects.toThrow(/already/);
  });
});

describe('the weekly spending card', () => {
  it('shows what is left, what was spent this week less undone spending, and the days left (the mockup)', async () => {
    const { spendingBucketId: weekly, locationId: checking } = await setUp({
      name: 'Home',
      homeCurrency: 'USD',
      firstLocation: { name: 'Checking FCB', kind: 'checking' },
      weeklySpending: 20000,
    });
    const card = await createLocation({ name: 'Credit card BOF', kind: 'credit_card', currency: 'USD' });
    const work = await createLocation({ name: 'Work', kind: 'outside', currency: 'USD' });
    const dad = await createLocation({ name: 'Dad account', kind: 'outside', currency: 'USD' });
    const spending = (await listLocations()).find((l) => l.systemRole === 'spent')?.id as string;
    const buckets = await listBuckets();
    const u = buckets.find((b) => b.systemRole === 'unassigned')?.id as string;
    const pair = (locationId: string, bucketId: string) => ({ locationId, bucketId });

    await recordMovement({ occurredOn: '2026-12-11', from: pair(work, u), to: pair(checking, u), amountOut: 100000 });
    await recordMovement({
      occurredOn: '2026-12-11',
      from: pair(checking, u),
      to: pair(card, weekly),
      amountOut: 20000,
    });
    // Last week's spending doesn't count this week.
    await recordMovement({
      occurredOn: '2026-12-10',
      from: pair(card, weekly),
      to: pair(spending, weekly),
      amountOut: 1000,
    });
    await recordMovement({
      occurredOn: '2026-12-12',
      from: pair(card, weekly),
      to: pair(spending, weekly),
      amountOut: 6000,
    });
    const refunded = await recordMovement({
      occurredOn: '2026-12-13',
      from: pair(card, weekly),
      to: pair(spending, weekly),
      amountOut: 500,
    });
    await reverseMovement(refunded, '2026-12-14');
    // Money to another outside location isn't spending.
    await recordMovement({ occurredOn: '2026-12-14', from: pair(card, weekly), to: pair(dad, weekly), amountOut: 300 });

    expect(await getSpendingCard('2026-12-15')).toEqual({
      bucketId: weekly,
      currency: 'USD',
      left: 20000 - 1000 - 6000 - 300,
      spent: 6000,
      weekly: 20000,
      week: { start: '2026-12-11', end: '2026-12-17' },
      daysLeft: 3,
    });
  });

  it('keeps the built-in Spent location', async () => {
    await setUp({ name: 'Home', homeCurrency: 'USD', firstLocation: { name: 'Cash', kind: 'cash' } });
    const spent = (await listLocations()).find((l) => l.systemRole === 'spent')?.id as string;
    await expect(archiveLocation(spent)).rejects.toThrow(/built in/);
    await expect(updateLocation(spent, { currency: 'MXN' })).rejects.toThrow(/built in/);
  });

  it('is empty until a spending bucket is chosen', async () => {
    await setUp({ name: 'Home', homeCurrency: 'USD', firstLocation: { name: 'Cash', kind: 'cash' } });
    await updateHousehold({ spendingBucketId: null });
    expect(await getSpendingCard('2026-12-15')).toBeNull();
  });
});
