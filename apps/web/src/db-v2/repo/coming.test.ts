/** Coming up: a plan's occurrences, moved, skipped and recorded. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetTestDb } from '../test-db';
import {
  changeOccurrence,
  createBucket,
  createPlanned,
  getComingUp,
  getOccurrence,
  getPlanned,
  listLocations,
  recordOccurrence,
  reverseMovement,
  setUp,
  skipOccurrence,
} from './index';

vi.mock('@/db-v2/client', async () => ({ db: (await import('../test-db')).testDb }));

beforeEach(resetTestDb);

describe('Coming up', () => {
  it('shows a monthly bill, moves, skips and records occurrences', async () => {
    const { locationId: savings } = await setUp({
      name: 'Home',
      homeCurrency: 'USD',
      firstLocation: { name: 'Savings', kind: 'savings' },
    });
    const bills = await createBucket({ name: 'Monthly bills', kind: 'bill', target: { type: 'none' } });
    const spent = (await listLocations()).find((l) => l.systemRole === 'spent')?.id as string;
    const id = await createPlanned({
      from: { locationId: savings, bucketId: bills },
      to: { locationId: spent, bucketId: bills },
      expectedAmount: 6000,
      firstOn: '2026-12-20',
      repeat: 'month',
      note: 'Phone',
    });
    expect((await getPlanned(id)).note).toBe('Phone');

    // Two weeks from Dec 15: only Dec 20.
    expect((await getComingUp('2026-12-29')).map((o) => o.showOn)).toEqual(['2026-12-20']);

    await changeOccurrence(id, '2026-12-20', { newOn: '2026-12-22' });
    const moved = await getOccurrence(id, '2026-12-20');
    expect(moved).toMatchObject({ showOn: '2026-12-22', status: 'due' });

    await skipOccurrence(id, '2027-01-20');
    expect((await getComingUp('2027-02-05')).map((o) => o.dueOn)).toEqual(['2026-12-20']);

    const m = await recordOccurrence(id, '2026-12-20', {
      occurredOn: '2026-12-22',
      from: { locationId: savings, bucketId: bills },
      to: { locationId: spent, bucketId: bills },
      amountOut: 6240,
    });
    expect((await getOccurrence(id, '2026-12-20'))?.status).toBe('done');
    expect(await getComingUp('2027-02-05')).toEqual([]);

    // Undoing the recorded movement makes it due again.
    await reverseMovement(m, '2026-12-23');
    expect((await getOccurrence(id, '2026-12-20'))?.status).toBe('due');
    expect(await getOccurrence(id, '2026-12-21')).toBeNull();
  });
});
