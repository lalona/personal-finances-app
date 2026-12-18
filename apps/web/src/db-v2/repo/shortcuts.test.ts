/** Saved movements (shortcuts, M33). */
import type { IsoDate } from '@sfa/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetTestDb } from '../test-db';
import {
  archiveLocation,
  archiveShortcut,
  createLocation,
  createShortcut,
  getShortcut,
  homeShortcuts,
  listBuckets,
  listLocations,
  listShortcuts,
  moveShortcut,
  recordMovement,
  reverseMovement,
  setUp,
  updateShortcut,
} from './index';

vi.mock('@/db-v2/client', async () => ({ db: (await import('../test-db')).testDb }));

beforeEach(resetTestDb);

const d = (s: string) => s as IsoDate;

async function household() {
  const { locationId: checking } = await setUp({
    name: 'Home',
    homeCurrency: 'USD',
    firstLocation: { name: 'Checking', kind: 'checking' },
  });
  const spending = (await listBuckets()).find((b) => b.name === 'Weekly spending')?.id as string;
  const spent = (await listLocations()).find((l) => l.systemRole === 'spent')?.id as string;
  const from = { locationId: checking, bucketId: spending };
  const to = { locationId: spent, bucketId: spending };
  return { checking, spending, spent, from, to };
}

describe('shortcuts', () => {
  it('saves, reorders, edits and archives', async () => {
    const h = await household();
    const groceries = await createShortcut({ name: ' Groceries ', from: h.from, to: h.to, showOn: 'add' });
    const rent = await createShortcut({ name: 'Rent', from: h.from, to: h.to, amount: 120000, showOn: 'home' });
    expect((await listShortcuts()).map((s) => s.name)).toEqual(['Groceries', 'Rent']);
    expect(await getShortcut(rent)).toMatchObject({ amount: 120000, currency: 'USD', showOn: 'home' });
    expect((await getShortcut(groceries)).amount).toBeNull();

    await moveShortcut(rent, -1);
    expect((await listShortcuts()).map((s) => s.name)).toEqual(['Rent', 'Groceries']);
    await moveShortcut(rent, -1);
    expect((await listShortcuts()).map((s) => s.name)).toEqual(['Rent', 'Groceries']);

    await updateShortcut(groceries, { name: 'Food', from: h.from, to: h.to, amount: null, showOn: 'add' });
    await archiveShortcut(rent);
    expect((await listShortcuts()).map((s) => s.name)).toEqual(['Food']);
    expect((await getShortcut(rent)).archived).toBe(true);
  });

  it('refuses a shortcut with no name, the same place twice, a bad amount or no schedule', async () => {
    const h = await household();
    await expect(createShortcut({ name: '', from: h.from, to: h.from, amount: 0, showOn: 'schedule' })).rejects.toThrow(
      'The shortcut needs a name. From and to are the same location and bucket. Amounts must be more than zero. Choose when it shows on Home',
    );
  });

  it('can leave Add movement, as long as it shows on Home', async () => {
    const h = await household();
    await expect(
      createShortcut({ name: 'Rent', from: h.from, to: h.to, inAddMovement: false, showOn: 'add' }),
    ).rejects.toThrow('Show it in Add movement or on Home');
    const id = await createShortcut({ name: 'Rent', from: h.from, to: h.to, inAddMovement: false, showOn: 'home' });
    expect(await getShortcut(id)).toMatchObject({ inAddMovement: false, showOn: 'home' });
    expect(
      (await getShortcut(await createShortcut({ name: 'Gas', from: h.from, to: h.to, showOn: 'add' }))).inAddMovement,
    ).toBe(true);
  });

  it('keeps a shortcut whose location is archived, refusing only new saves on it', async () => {
    const h = await household();
    const card = await createLocation({ name: 'Card', kind: 'credit_card', currency: 'USD' });
    const id = await createShortcut({
      name: 'Card',
      from: { locationId: card, bucketId: h.spending },
      to: h.to,
      showOn: 'add',
    });
    await archiveLocation(card);
    expect((await listShortcuts()).map((s) => s.id)).toEqual([id]);
    await expect(
      updateShortcut(id, { name: 'Card', from: { locationId: card, bucketId: h.spending }, to: h.to, showOn: 'add' }),
    ).rejects.toThrow('That location is archived');
  });

  it('shows on Home always, or on its days until used or put off', async () => {
    const h = await household();
    const always = await createShortcut({ name: 'Coffee', from: h.from, to: h.to, showOn: 'home' });
    await createShortcut({ name: 'Groceries', from: h.from, to: h.to, showOn: 'add' });
    const rent = await createShortcut({
      name: 'Rent',
      from: h.from,
      to: h.to,
      showOn: 'schedule',
      schedule: { firstOn: '2026-11-01', repeat: 'month', interval: 1, showDays: 3 },
    });
    const names = async (today: string, notNow: Record<string, string> = {}) =>
      (await homeShortcuts(d(today), notNow)).map((s) => `${s.shortcut.name}${s.dueOn ? `@${s.dueOn}` : ''}`);

    expect(await names('2026-12-04')).toEqual(['Coffee']);
    expect(await names('2026-12-03')).toEqual(['Coffee', 'Rent@2026-12-01']);
    expect(await names('2026-12-03', { [rent]: '2026-12-01' })).toEqual(['Coffee']);
    expect(await names('2026-12-03', { [rent]: '2026-11-01' })).toEqual(['Coffee', 'Rent@2026-12-01']);

    const paid = await recordMovement({
      occurredOn: '2026-12-02',
      from: h.from,
      to: h.to,
      amountOut: 500,
      shortcutId: rent,
    });
    expect(await names('2026-12-03')).toEqual(['Coffee']);
    expect(await names('2027-01-01')).toEqual(['Coffee', 'Rent@2027-01-01']);
    // Undoing the movement brings it back.
    await reverseMovement(paid, '2026-12-03');
    expect(await names('2026-12-03')).toEqual(['Coffee', 'Rent@2026-12-01']);
    expect(always).toBeTruthy();
  });
});
