/** Milestone 12: groups of subsections inside one account, only to see their total. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetTestDb } from '../test-db';
import {
  addToGroup,
  archiveLocation,
  archiveSubsection,
  createHousehold,
  createLocation,
  createSubsection,
  getAccountGroups,
  getCurrencyPools,
  getHistory,
  listIncomeSources,
  removeFromGroup,
  removeGroup,
  renameGroup,
} from './index';

vi.mock('@/db/client', async () => ({ db: (await import('../test-db')).testDb }));

let checking: string;
let savings: string;
let euros: string;
let rent: string;
let power: string;
let fun: string;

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
  checking = await createLocation({ name: 'Checking', currency: 'USD', kind: 'bank', openingBalanceCents: 0 });
  savings = await createLocation({ name: 'Savings', currency: 'USD', kind: 'bank', openingBalanceCents: 0 });
  euros = await createLocation({ name: 'Euros', currency: 'EUR', kind: 'bank', openingBalanceCents: 0 });
  const sub = (name: string) =>
    createSubsection({
      name,
      currency: 'USD',
      role: 'obligatory',
      fundedByIncomeSourceId: paycheck,
      planKind: 'recurring',
      amountCents: 1000,
      cadence: 'monthly',
    });
  rent = await sub('Rent');
  power = await sub('Electricity');
  fun = await sub('Night out');
});

describe('account groups (M12)', () => {
  it('creates a group from a new name and reuses it by name, ignoring case', async () => {
    const bills = await addToGroup({ locationId: checking, subsectionId: rent, newName: '  Bills ' });
    expect(await addToGroup({ locationId: checking, subsectionId: power, newName: 'bills' })).toBe(bills);
    const g = await getAccountGroups(checking);
    expect(g.groups.map((x) => x.name)).toEqual(['Bills']);
    expect(g.memberOf.get(rent)).toBe(bills);
    expect(g.memberOf.get(power)).toBe(bills);
  });

  it('keeps one group per subsection per account, and groups belong to one account', async () => {
    const bills = await addToGroup({ locationId: checking, subsectionId: rent, newName: 'Bills' });
    const monthly = await addToGroup({ locationId: checking, subsectionId: power, newName: 'Monthly' });
    await addToGroup({ locationId: checking, subsectionId: rent, groupId: monthly });
    expect((await getAccountGroups(checking)).memberOf.get(rent)).toBe(monthly);
    // The emptied group stays, so it can be picked again.
    expect((await getAccountGroups(checking)).groups.map((g) => g.id)).toEqual([bills, monthly]);
    // Savings has its own groups; Checking's can't be used there.
    expect((await getAccountGroups(savings)).groups).toEqual([]);
    await expect(addToGroup({ locationId: savings, subsectionId: rent, groupId: bills })).rejects.toThrow(
      'another account',
    );
    await addToGroup({ locationId: savings, subsectionId: rent, newName: 'Bills' });
    expect((await getAccountGroups(checking)).memberOf.get(rent)).toBe(monthly);
  });

  it('refuses spending money, Unassigned, other currencies and empty names', async () => {
    const pools = await getCurrencyPools('USD');
    await expect(
      addToGroup({ locationId: checking, subsectionId: pools?.remainderId as string, newName: 'X' }),
    ).rejects.toThrow('never grouped');
    await expect(
      addToGroup({ locationId: checking, subsectionId: pools?.unassignedId as string, newName: 'X' }),
    ).rejects.toThrow('never grouped');
    await expect(addToGroup({ locationId: euros, subsectionId: rent, newName: 'X' })).rejects.toThrow('Only EUR');
    await expect(addToGroup({ locationId: checking, subsectionId: rent, newName: '  ' })).rejects.toThrow('name');
  });

  it('renames, removes from a group and removes a group', async () => {
    const bills = await addToGroup({ locationId: checking, subsectionId: rent, newName: 'Bills' });
    await addToGroup({ locationId: checking, subsectionId: power, groupId: bills });
    await addToGroup({ locationId: checking, subsectionId: fun, newName: 'Fun' });
    await expect(renameGroup(bills, 'fun')).rejects.toThrow('already has a group called fun');
    await renameGroup(bills, 'Monthly bills');
    await removeFromGroup({ locationId: checking, subsectionId: power });
    let g = await getAccountGroups(checking);
    expect(g.groups.map((x) => x.name)).toEqual(['Monthly bills', 'Fun']);
    expect([...g.memberOf.keys()]).toEqual(expect.arrayContaining([rent, fun]));
    expect(g.memberOf.has(power)).toBe(false);
    await removeGroup(bills);
    g = await getAccountGroups(checking);
    expect(g.groups.map((x) => x.name)).toEqual(['Fun']);
    expect(g.memberOf.has(rent)).toBe(false);
    // A removed group's name can be used again.
    await addToGroup({ locationId: checking, subsectionId: rent, newName: 'Monthly bills' });
  });

  it('archiving a subsection takes it out of its groups; nothing is written to the ledger', async () => {
    await addToGroup({ locationId: checking, subsectionId: rent, newName: 'Bills' });
    await addToGroup({ locationId: savings, subsectionId: rent, newName: 'Bills' });
    await archiveSubsection(rent);
    expect((await getAccountGroups(checking)).memberOf.size).toBe(0);
    expect((await getAccountGroups(savings)).memberOf.size).toBe(0);
    expect((await getHistory()).filter((e) => e.kind !== 'opening_balance')).toEqual([]);
  });

  it('archiving an account archives its groups', async () => {
    await addToGroup({ locationId: savings, subsectionId: rent, newName: 'Bills' });
    await archiveLocation(savings);
    expect(await getAccountGroups(savings)).toEqual({ groups: [], memberOf: new Map() });
  });
});
