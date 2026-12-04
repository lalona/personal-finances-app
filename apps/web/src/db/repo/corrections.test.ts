/** Milestone 14: corrections, differences kept in the Corrections pool, never spending money. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetTestDb } from '../test-db';
import {
  addToGroup,
  countAccounts,
  createHousehold,
  createLocation,
  getAccounts,
  getCorrectionPoolId,
  getCurrencyPools,
  getHistory,
  getOpenGaps,
  getPlanOverview,
  getShareRows,
  undoEntry,
} from './index';

vi.mock('@/db/client', async () => ({ db: (await import('../test-db')).testDb }));

let dad: string;
let card: string;
let checking: string;

const share = async (locationId: string, subsectionId: string | null) =>
  (await getShareRows({ locationId })).find((r) => r.subsectionId === subsectionId)?.cents ?? 0;
const balance = async (id: string) => (await getAccounts()).find((a) => a.id === id)?.balanceCents;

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
  checking = await createLocation({ name: 'FCB Main', currency: 'USD', kind: 'bank', openingBalanceCents: 100000 });
  card = await createLocation({
    name: 'BOF Credit',
    currency: 'USD',
    kind: 'credit_card',
    openingBalanceCents: -120000,
  });
  dad = await createLocation({ name: 'Dad Savings', currency: 'MXN', kind: 'bank', openingBalanceCents: 15000000 });
});

describe('corrections (M14)', () => {
  it('correcting a balance puts the difference in Corrections; spending money and Unassigned stay', async () => {
    const mxn = await getCurrencyPools('MXN');
    expect(await getCorrectionPoolId('MXN')).toBeNull();
    await countAccounts({
      asOf: '2026-12-04',
      counts: [{ locationId: dad, actualCents: 14860500 }],
      untrackedLocationIds: [],
      correctionLocationIds: [dad],
      note: 'Starting balance was rounded',
    });
    const corrections = await getCorrectionPoolId('MXN');
    expect(corrections).not.toBeNull();
    expect(await balance(dad)).toBe(14860500);
    expect(await share(dad, corrections)).toBe(-139500);
    expect(await share(dad, mxn?.remainderId ?? null)).toBe(0);
    expect(await share(dad, mxn?.unassignedId ?? null)).toBe(15000000);
    const [item] = (await getHistory()).filter((i) => i.tag === 'Correction');
    expect(item).toMatchObject({
      title: 'Correction',
      subtitle: 'Starting balance was rounded · Dad Savings',
      amountCents: 139500,
      direction: 'out',
    });
    expect(await getOpenGaps()).toEqual([]);
  });

  it('a card owing more: the extra is Corrections’ debt on the card, not borrowed from the week', async () => {
    const before = (await getAccounts()).find((a) => a.id === card)?.card;
    await countAccounts({
      asOf: '2026-12-04',
      counts: [{ locationId: card, actualCents: -125000 }],
      untrackedLocationIds: [],
      correctionLocationIds: [card],
    });
    const after = (await getAccounts()).find((a) => a.id === card)?.card;
    expect(await balance(card)).toBe(-125000);
    expect(await share(card, await getCorrectionPoolId('USD'))).toBe(-5000);
    expect(after?.borrowedCents).toBe(before?.borrowedCents);
    expect(after?.spendingCents).toBe(before?.spendingCents);
    // Found money is a positive correction.
    await countAccounts({
      asOf: '2026-12-05',
      counts: [{ locationId: card, actualCents: -124000 }],
      untrackedLocationIds: [],
      correctionLocationIds: [card],
    });
    expect(await share(card, await getCorrectionPoolId('USD'))).toBe(-4000);
    expect((await getHistory()).filter((i) => i.tag === 'Correction').map((i) => i.direction)).toEqual(['in', 'out']);
  });

  it('one count can record one gap as untracked spending and another as a correction', async () => {
    const usd = await getCurrencyPools('USD');
    await countAccounts({
      asOf: '2026-12-04',
      counts: [
        { locationId: checking, actualCents: 99000 },
        { locationId: dad, actualCents: 15010000 },
      ],
      untrackedLocationIds: [checking],
      correctionLocationIds: [dad],
    });
    expect(await share(checking, usd?.remainderId ?? null)).toBe(-1000);
    expect(await share(dad, await getCorrectionPoolId('MXN'))).toBe(10000);
    expect((await getHistory()).map((i) => i.title)).toEqual(expect.arrayContaining(['Untracked', 'Correction']));
  });

  it('undoing a correction puts the balance back and reopens the gap', async () => {
    await countAccounts({
      asOf: '2026-12-04',
      counts: [{ locationId: dad, actualCents: 14860500 }],
      untrackedLocationIds: [],
      correctionLocationIds: [dad],
    });
    const [item] = (await getHistory()).filter((i) => i.tag === 'Correction');
    await undoEntry(item?.entryId as string);
    expect(await balance(dad)).toBe(15000000);
    expect(await share(dad, await getCorrectionPoolId('MXN'))).toBe(0);
    expect((await getOpenGaps()).map((g) => g.locationId)).toEqual([dad]);
    // The undo is tagged Undo, not Correction.
    const undo = (await getHistory({ showCorrections: true })).find((i) => i.title.startsWith('Undid'));
    expect(undo?.tag).toBe('Undo');
  });

  it('Corrections is a built-in pool: not in the plan, never grouped, one per currency', async () => {
    for (const day of ['2026-12-04', '2026-12-05']) {
      await countAccounts({
        asOf: day,
        counts: [{ locationId: dad, actualCents: day === '2026-12-04' ? 14990000 : 14980000 }],
        untrackedLocationIds: [],
        correctionLocationIds: [dad],
      });
    }
    const corrections = await getCorrectionPoolId('MXN');
    expect(await share(dad, corrections)).toBe(-20000);
    const plan = await getPlanOverview();
    const planned = [...plan.incomes.flatMap((i) => i.subsections), ...plan.byHand].map((p) => p.subsection.id);
    expect(planned).not.toContain(corrections);
    await expect(addToGroup({ locationId: dad, subsectionId: corrections as string, newName: 'X' })).rejects.toThrow(
      'never grouped',
    );
  });
});
