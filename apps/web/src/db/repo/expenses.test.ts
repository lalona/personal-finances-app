/**
 * M16: Log expense from a subsection's screen picks what to pay: the subsection itself, or for a
 * subsection planned from bills, the bill due soonest (the first bill when none has a date).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetTestDb } from '../test-db';
import {
  archiveLineItem,
  createHousehold,
  createLineItem,
  createSubsection,
  getCurrencyPools,
  getPayables,
  payKeyForSubsection,
} from './index';

vi.mock('@/db/client', async () => ({ db: (await import('../test-db')).testDb }));

beforeEach(async () => {
  await resetTestDb();
  await createHousehold({
    name: 'Our household',
    homeCurrency: 'USD',
    incomeSources: [
      {
        name: 'Weekly paycheck',
        currency: 'USD',
        cadence: 'weekly',
        anchorDate: '2026-11-30',
        minExpectedCents: 120000,
        isSpendingPeriodSource: true,
      },
    ],
  });
});

describe('payKeyForSubsection', () => {
  it('pays a subsection that isn’t planned from bills directly', async () => {
    const rent = await createSubsection({
      name: 'Rent',
      currency: 'USD',
      role: 'obligatory',
      planKind: 'recurring',
      amountCents: 160000,
      cadence: 'monthly',
    });
    const vacation = await createSubsection({ name: 'Vacation', currency: 'USD', role: 'goal' });
    const payables = await getPayables();
    expect(payKeyForSubsection(payables, rent)).toBe(`sub:${rent}`);
    expect(payKeyForSubsection(payables, vacation)).toBe(`sub:${vacation}`);
  });

  it('picks the bill due soonest, else the first bill', async () => {
    const subs = await createSubsection({ name: 'Subscriptions', currency: 'USD', role: 'obligatory' });
    const first = await createLineItem({
      subsectionId: subs,
      name: 'Netflix',
      estimateCents: 1549,
      cadence: 'monthly',
    });
    await createLineItem({ subsectionId: subs, name: 'Music', estimateCents: 1199, cadence: 'monthly' });
    expect(payKeyForSubsection(await getPayables(), subs)).toBe(`item:${first}`);

    await createLineItem({
      subsectionId: subs,
      name: 'Phone',
      estimateCents: 4000,
      cadence: 'monthly',
      nextDueDate: '2026-12-20',
    });
    const soonest = await createLineItem({
      subsectionId: subs,
      name: 'Internet',
      estimateCents: 6000,
      cadence: 'monthly',
      nextDueDate: '2026-12-08',
    });
    expect(payKeyForSubsection(await getPayables(), subs)).toBe(`item:${soonest}`);

    // Every bill archived: the subsection is paid directly again.
    for (const p of (await getPayables()).filter((x) => x.subsectionId === subs)) {
      await archiveLineItem(p.lineItemId as string);
    }
    expect(payKeyForSubsection(await getPayables(), subs)).toBe(`sub:${subs}`);
  });

  it('has nothing to pay for spending money and Unassigned', async () => {
    await createSubsection({ name: 'Rent', currency: 'USD', role: 'obligatory' });
    const pools = await getCurrencyPools('USD');
    const payables = await getPayables();
    expect(payKeyForSubsection(payables, pools?.remainderId as string)).toBeNull();
    expect(payKeyForSubsection(payables, pools?.unassignedId as string)).toBeNull();
  });
});
