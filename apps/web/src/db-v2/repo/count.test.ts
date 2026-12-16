/** The Count screen's data and saving a count with its balancing movements. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetTestDb } from '../test-db';
import {
  createLocation,
  getCountScreen,
  getLocationDetail,
  listBuckets,
  recordMovement,
  saveCount,
  setUp,
} from './index';

vi.mock('@/db-v2/client', async () => ({ db: (await import('../test-db')).testDb }));

beforeEach(resetTestDb);

describe('counting', () => {
  it('offers Spent and Corrections, and saves a count that balances', async () => {
    const { locationId: checking } = await setUp({
      name: 'Home',
      homeCurrency: 'USD',
      firstLocation: { name: 'Checking', kind: 'checking' },
    });
    const work = await createLocation({ name: 'Work', kind: 'outside', currency: 'USD' });
    const u = (await listBuckets()).find((b) => b.systemRole === 'unassigned')?.id as string;
    await recordMovement({
      occurredOn: '2026-12-11',
      from: { locationId: work, bucketId: u },
      to: { locationId: checking, bucketId: u },
      amountOut: 77000,
    });

    const screen = await getCountScreen(checking);
    expect(screen.detail.total).toBe(77000);
    expect(screen.unassignedId).toBe(u);
    expect(screen.buckets.find((b) => b.id === screen.correctionsId)?.name).toBe('Corrections');
    await expect(getCountScreen(work)).rejects.toThrow(/your own/);
    expect((await getLocationDetail(checking)).lastCountedOn).toBeNull();

    const missing = {
      occurredOn: '2026-12-15',
      from: { locationId: checking, bucketId: u },
      to: { locationId: screen.spentId, bucketId: screen.correctionsId },
    };
    await expect(
      saveCount({ locationId: checking, countedOn: '2026-12-15', actualAmount: 73300, movements: [] }),
    ).rejects.toThrow(/-3700 cents/);
    await saveCount({
      locationId: checking,
      countedOn: '2026-12-15',
      actualAmount: 73300,
      movements: [
        { ...missing, amountOut: 3000 },
        { ...missing, amountOut: 700 },
      ],
    });
    const after = await getLocationDetail(checking);
    expect(after.total).toBe(73300);
    expect(after.lastCountedOn).toBe('2026-12-15');
  });
});
