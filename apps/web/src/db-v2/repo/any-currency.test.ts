/** Plans and loan repayments in either currency of the way (M29). */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetTestDb } from '../test-db';
import {
  createBucket,
  createLoan,
  createLocation,
  createPlanned,
  getComingUp,
  getLoans,
  recordOccurrence,
  setUp,
} from './index';

vi.mock('@/db-v2/client', async () => ({ db: (await import('../test-db')).testDb }));

beforeEach(resetTestDb);

async function household() {
  const { locationId: usd } = await setUp({
    name: 'Home',
    homeCurrency: 'USD',
    firstLocation: { name: 'US Checking', kind: 'checking' },
  });
  const mxn = await createLocation({ name: 'Dad Savings', kind: 'savings', currency: 'MXN' });
  const eur = await createLocation({ name: 'Euro account', kind: 'savings', currency: 'EUR' });
  const mortgage = await createBucket({ name: 'Mortgage', kind: 'goal', target: { type: 'none' } });
  const tithe = await createBucket({ name: 'Tithe', kind: 'goal', target: { type: 'none' } });
  return { usd, mxn, eur, mortgage, tithe };
}

describe('plans in any currency', () => {
  it('keeps a plan in the arriving currency, and refuses a third currency', async () => {
    const h = await household();
    const plan = {
      from: { locationId: h.mxn, bucketId: h.tithe },
      to: { locationId: h.usd, bucketId: h.tithe },
      expectedAmount: 20000,
      firstOn: '2026-12-20',
      repeat: 'once' as const,
    };
    await createPlanned({ ...plan, expectedCurrency: 'USD' });
    const [o] = await getComingUp('2026-12-31');
    expect(o).toMatchObject({ currency: 'USD', expectedAmount: 20000 });
    await createPlanned(plan);
    expect((await getComingUp('2026-12-31')).map((x) => x.currency).sort()).toEqual(['MXN', 'USD']);
    await expect(createPlanned({ ...plan, expectedCurrency: 'EUR' })).rejects.toThrow(/comes from or where it goes/);
  });

  it('a USD loan paid back from MXN: reminders keep their amount and stop once repaid', async () => {
    const h = await household();
    const { loanId } = await createLoan({
      name: 'Tithe from Mortgage',
      taken: {
        occurredOn: '2026-12-15',
        from: { locationId: h.usd, bucketId: h.mortgage },
        to: { locationId: h.usd, bucketId: h.tithe },
        amountOut: 20000,
      },
      repayment: {
        from: { locationId: h.mxn, bucketId: h.tithe },
        to: { locationId: h.usd, bucketId: h.mortgage },
        expectedAmount: 180000,
        expectedCurrency: 'MXN',
        firstOn: '2026-12-22',
        repeat: 'week',
      },
    });
    const due = (await getComingUp('2027-01-05')).filter((o) => o.plan.loanId === loanId);
    expect(due.map((o) => [o.showOn, o.currency, o.expectedAmount])).toEqual([
      ['2026-12-22', 'MXN', 180000],
      ['2026-12-29', 'MXN', 180000],
      ['2027-01-05', 'MXN', 180000],
    ]);
    // MXN 1,800 arrives as USD 100, then 1,800 more as 100: repaid, and the reminders stop.
    for (const on of ['2026-12-22', '2026-12-29']) {
      await recordOccurrence(due[0]?.plannedId as string, on, {
        occurredOn: on,
        from: { locationId: h.mxn, bucketId: h.tithe },
        to: { locationId: h.usd, bucketId: h.mortgage },
        amountOut: 180000,
        amountIn: 10000,
      });
    }
    expect(await getLoans({ today: '2026-12-30' })).toEqual([]);
    expect((await getComingUp('2027-01-05')).filter((o) => o.plan.loanId === loanId && o.status === 'due')).toEqual([]);
  });
});
