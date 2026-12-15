/** The location and bucket screens' data, against an in-memory v2 database. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetTestDb } from '../test-db';
import {
  createBucket,
  createGroup,
  createLocation,
  getBucketDetail,
  getLocationDetail,
  listBuckets,
  recordMovement,
  setUp,
} from './index';

vi.mock('@/db-v2/client', async () => ({ db: (await import('../test-db')).testDb }));

beforeEach(resetTestDb);

const pair = (locationId: string, bucketId: string) => ({ locationId, bucketId });

describe('location and bucket details', () => {
  it('break a location down by group and bucket, and show where a bucket is with its weekly amount', async () => {
    const { locationId: savings } = await setUp({
      name: 'Home',
      homeCurrency: 'USD',
      firstLocation: { name: 'Savings FCB', kind: 'savings' },
    });
    const checking = await createLocation({ name: 'Checking BOF', kind: 'checking', currency: 'USD' });
    const work = await createLocation({ name: 'Work', kind: 'outside', currency: 'USD' });
    const u = (await listBuckets()).find((b) => b.systemRole === 'unassigned')?.id as string;
    const mortgage = await createBucket({
      name: 'Mortgage savings',
      kind: 'goal',
      targetCurrency: 'USD',
      target: { type: 'by_date', amount: 600000, date: '2027-06-30' },
    });
    const bills = await createBucket({ name: 'Monthly bills', kind: 'bill', target: { type: 'none' } });
    const on = '2026-12-11';
    await recordMovement({ occurredOn: on, from: pair(work, u), to: pair(savings, mortgage), amountOut: 60000 });
    await recordMovement({ occurredOn: on, from: pair(work, u), to: pair(savings, bills), amountOut: 2000 });
    await recordMovement({ occurredOn: on, from: pair(work, u), to: pair(checking, mortgage), amountOut: 20000 });
    await createGroup(savings, 'Long term', [mortgage]);

    const detail = await getLocationDetail(savings);
    expect(detail.total).toBe(62000);
    expect(detail.used).toBe(true);
    expect(detail.groups).toEqual([
      {
        id: expect.any(String),
        name: 'Long term',
        total: 60000,
        buckets: [{ bucketId: mortgage, balance: 60000, shareBp: 9677 }],
      },
    ]);
    expect(detail.ungrouped).toEqual([{ bucketId: bills, balance: 2000, shareBp: 323 }]);

    const b = await getBucketDetail(mortgage, '2026-12-15');
    expect(b.places.map((p) => [p.locationId, p.balance])).toEqual([
      [savings, 60000],
      [checking, 20000],
    ]);
    expect(b.totals.get('USD')).toBe(80000);
    // The week started Friday Dec 11, before any of it came in: this week's amount is worked out from $0.
    const weekly = Math.ceil(600000 / 29);
    expect(b.progress).toMatchObject({ weekly, putIn: 80000, status: { kind: 'ahead', amount: 80000 - weekly } });
    expect((await getBucketDetail(bills)).progress).toBeNull();
  });
});
