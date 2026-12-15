/** A movement's detail: undo and edit state. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetTestDb } from '../test-db';
import {
  createLocation,
  getMovementDetail,
  listBuckets,
  listMovements,
  recordMovement,
  replaceMovement,
  reverseMovement,
  setUp,
} from './index';

vi.mock('@/db-v2/client', async () => ({ db: (await import('../test-db')).testDb }));

beforeEach(resetTestDb);

describe('movement detail', () => {
  it('knows when a movement was undone or edited, and pages through history', async () => {
    const { locationId: checking } = await setUp({
      name: 'Home',
      homeCurrency: 'USD',
      firstLocation: { name: 'Checking', kind: 'checking' },
    });
    const work = await createLocation({ name: 'Work', kind: 'outside', currency: 'USD' });
    const u = (await listBuckets()).find((b) => b.systemRole === 'unassigned')?.id as string;
    const input = {
      occurredOn: '2026-12-11',
      from: { locationId: work, bucketId: u },
      to: { locationId: checking, bucketId: u },
    };
    const a = await recordMovement({ ...input, amountOut: 100 });
    expect((await getMovementDetail(a)).canChange).toBe(true);

    const undo = await reverseMovement(a, '2026-12-12');
    const undone = await getMovementDetail(a);
    expect(undone.canChange).toBe(false);
    expect(undone.undoneBy?.id).toBe(undo);
    const reversal = await getMovementDetail(undo);
    expect(reversal.undoes?.id).toBe(a);
    expect(reversal.canChange).toBe(false);

    const b = await recordMovement({ ...input, amountOut: 200 });
    const c = await replaceMovement(b, { ...input, amountOut: 250 }, '2026-12-13');
    expect((await getMovementDetail(b)).canChange).toBe(false);
    expect((await getMovementDetail(c)).canChange).toBe(true);

    expect(await listMovements({ limit: 2 })).toHaveLength(2);
    expect(await listMovements({ limit: 2, offset: 4 })).toHaveLength(1);
  });
});
