/** Buckets kept in each location: from history, from use, by choice, and the rules for stopping. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetTestDb } from '../test-db';
import {
  createBucket,
  createLocation,
  getBucketLocationIds,
  getKeptBuckets,
  getLocationBucketIds,
  listBuckets,
  recordMovement,
  setBucketLocations,
  setLocationBuckets,
  setUp,
} from './index';

vi.mock('@/db-v2/client', async () => ({ db: (await import('../test-db')).testDb }));

beforeEach(resetTestDb);

describe('kept buckets', () => {
  it('keeps a bucket where a movement uses it, offers money and Unassigned, and stops only empty ones', async () => {
    const { locationId: checking } = await setUp({
      name: 'Home',
      homeCurrency: 'USD',
      firstLocation: { name: 'Checking', kind: 'checking' },
    });
    const savings = await createLocation({ name: 'Savings', kind: 'savings', currency: 'USD' });
    const work = await createLocation({ name: 'Work', kind: 'outside', currency: 'USD' });
    const trip = await createBucket({ name: 'Trip', kind: 'goal', target: { type: 'none' } });
    const tithe = await createBucket({ name: 'Tithe', kind: 'goal', target: { type: 'none' } });
    const all = await listBuckets();
    const unassigned = all.find((b) => b.systemRole === 'unassigned')?.id as string;
    const spending = all.find((b) => b.name === 'Weekly spending')?.id as string;

    // Setup keeps Weekly spending in the first account; a new location offers only Unassigned.
    expect([...((await getKeptBuckets()).get(checking) ?? [])].sort()).toEqual([unassigned, spending].sort());
    expect([...((await getKeptBuckets()).get(savings) ?? [])]).toEqual([unassigned]);
    expect((await getKeptBuckets()).has(work)).toBe(false);

    // A movement keeps its bucket in your location (not in the outside one).
    await recordMovement({
      occurredOn: '2026-12-15',
      from: { locationId: work, bucketId: trip },
      to: { locationId: savings, bucketId: trip },
      amountOut: 5000,
    });
    expect(await getLocationBucketIds(savings)).toEqual([trip]);
    expect(await getBucketLocationIds(trip)).toEqual([savings]);

    // By choice.
    await setLocationBuckets(checking, [tithe, trip]);
    expect((await getLocationBucketIds(checking)).sort()).toEqual([tithe, trip].sort());
    await setBucketLocations(tithe, [savings]);
    expect(await getBucketLocationIds(tithe)).toEqual([savings]);
    expect(await getLocationBucketIds(checking)).toEqual([trip]);

    // Trip holds money in Savings: it can't stop being kept there.
    await expect(setLocationBuckets(savings, [tithe])).rejects.toThrow(/still holds money in Savings/);
    await expect(setBucketLocations(trip, [work])).rejects.toThrow(/your own locations/);

    // Stopping, then using it again, keeps it again.
    await setLocationBuckets(checking, []);
    expect(await getLocationBucketIds(checking)).toEqual([]);
    await recordMovement({
      occurredOn: '2026-12-15',
      from: { locationId: work, bucketId: unassigned },
      to: { locationId: checking, bucketId: trip },
      amountOut: 100,
    });
    expect(await getLocationBucketIds(checking)).toEqual([trip]);
    const offered = (await getKeptBuckets()).get(savings);
    expect(offered?.has(trip) && offered.has(tithe) && offered.has(unassigned)).toBe(true);
  });
});
