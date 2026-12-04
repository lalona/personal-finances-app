/** Milestone 15: moving money between subsections inside one account. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetTestDb } from '../test-db';
import {
  assignUnassigned,
  countAccounts,
  createHousehold,
  createLocation,
  createSubsection,
  getAccounts,
  getBuckets,
  getCorrectionPoolId,
  getCurrencyPools,
  getHistory,
  listIncomeSources,
  moveBetweenSubsections,
  undoEntry,
} from './index';

vi.mock('@/db/client', async () => ({ db: (await import('../test-db')).testDb }));

let main: string;
let saving: string;
let dad: string;
let rent: string;
let predial: string;

const here = async (locationId: string, subsectionId: string | null) =>
  (await getBuckets(locationId)).buckets.find((b) => b.subsectionId === subsectionId)?.hereCents ?? 0;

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
        anchorDate: '2026-11-02',
        minExpectedCents: 125000,
        isSpendingPeriodSource: true,
      },
    ],
  });
  const paycheck = (await listIncomeSources())[0]?.id as string;
  main = await createLocation({ name: 'FCB Main', currency: 'USD', kind: 'bank', openingBalanceCents: 100000 });
  saving = await createLocation({ name: 'FCB Saving', currency: 'USD', kind: 'bank', openingBalanceCents: 50000 });
  dad = await createLocation({ name: 'Dad Savings', currency: 'MXN', kind: 'bank', openingBalanceCents: 15000000 });
  const sub = (name: string, currency: string) =>
    createSubsection({
      name,
      currency,
      role: 'obligatory',
      fundedByIncomeSourceId: currency === 'USD' ? paycheck : null,
      planKind: 'none',
    });
  rent = await sub('Rent', 'USD');
  predial = await sub('San Cosme predial', 'MXN');
  await assignUnassigned({ currency: 'USD', topUps: [{ subsectionId: rent, amountCents: 80000 }] });
  await assignUnassigned({ currency: 'MXN', topUps: [{ subsectionId: predial, amountCents: 400000 }] });
});

describe('moving money between subsections (M15)', () => {
  it('explains a correction: the predial money goes to Corrections and clears it', async () => {
    await countAccounts({
      asOf: '2026-12-04',
      counts: [{ locationId: dad, actualCents: 14860500 }],
      untrackedLocationIds: [],
      correctionLocationIds: [dad],
    });
    const corrections = await getCorrectionPoolId('MXN');
    expect(await here(dad, corrections)).toBe(-139500);
    await moveBetweenSubsections({
      locationId: dad,
      fromSubsectionId: predial,
      toSubsectionId: corrections as string,
      amountCents: 139500,
      note: 'It was the predial',
    });
    expect(await here(dad, corrections)).toBe(0);
    expect(await here(dad, predial)).toBe(400000 - 139500);
    expect((await getAccounts()).find((a) => a.id === dad)?.balanceCents).toBe(14860500);
    const [item] = await getHistory();
    expect(item).toMatchObject({
      title: 'San Cosme predial → Corrections',
      subtitle: 'It was the predial',
      amountCents: 139500,
      tag: 'Planning',
    });
  });

  it('stays inside the chosen account and never changes account balances', async () => {
    const pools = await getCurrencyPools('USD');
    const balances = async () => (await getAccounts()).map((a) => a.balanceCents);
    const before = await balances();
    await moveBetweenSubsections({
      locationId: main,
      fromSubsectionId: rent,
      toSubsectionId: pools?.unassignedId as string,
      amountCents: 10000,
    });
    expect(await balances()).toEqual(before);
    expect(await here(main, rent)).toBe(70000);
    expect(await here(saving, rent)).toBe(0);
    // A subsection can go below zero in an account (it is shown; nothing stops it).
    await moveBetweenSubsections({
      locationId: saving,
      fromSubsectionId: rent,
      toSubsectionId: pools?.remainderId as string,
      amountCents: 5000,
    });
    expect(await here(saving, rent)).toBe(-5000);
    expect(await here(saving, pools?.remainderId ?? null)).toBe(5000);
  });

  it('undo puts it back', async () => {
    const pools = await getCurrencyPools('USD');
    const id = await moveBetweenSubsections({
      locationId: main,
      fromSubsectionId: pools?.unassignedId as string,
      toSubsectionId: rent,
      amountCents: 2500,
    });
    expect(await here(main, rent)).toBe(82500);
    await undoEntry(id);
    expect(await here(main, rent)).toBe(80000);
  });

  it('refuses the same subsection, other currencies, and zero', async () => {
    await expect(
      moveBetweenSubsections({ locationId: main, fromSubsectionId: rent, toSubsectionId: rent, amountCents: 100 }),
    ).rejects.toThrow('two different');
    await expect(
      moveBetweenSubsections({ locationId: main, fromSubsectionId: rent, toSubsectionId: predial, amountCents: 100 }),
    ).rejects.toThrow('Only active USD');
    const pools = await getCurrencyPools('USD');
    await expect(
      moveBetweenSubsections({
        locationId: main,
        fromSubsectionId: rent,
        toSubsectionId: pools?.unassignedId as string,
        amountCents: 0,
      }),
    ).rejects.toThrow('above zero');
  });

  it('lists the subsections first, then spending money, Unassigned and Corrections', async () => {
    await countAccounts({
      asOf: '2026-12-04',
      counts: [{ locationId: main, actualCents: 99000 }],
      untrackedLocationIds: [],
      correctionLocationIds: [main],
    });
    expect((await getBuckets(main)).buckets.map((b) => b.name)).toEqual([
      'Rent',
      'Spending money',
      'Unassigned',
      'Corrections',
    ]);
  });
});
