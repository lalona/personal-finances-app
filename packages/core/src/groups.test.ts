import { describe, expect, it } from 'vitest';
import { fillFromGroup, GROUP_NAME_MAX, groupAccountRows, parseGroupName } from './groups';

const row = (subsectionId: string, cents: number, system = false) => ({ subsectionId, cents, system });

describe('groupAccountRows (M12)', () => {
  const groups = [
    { id: 'g-fun', name: 'Fun', position: 2 },
    { id: 'g-bills', name: 'Bills', position: 1 },
    { id: 'g-empty', name: 'Travel', position: 3 },
  ];
  const members = new Map([
    ['rent', 'g-bills'],
    ['power', 'g-bills'],
    ['night', 'g-fun'],
    ['trip', 'g-empty'],
  ]);

  it('puts groups first by position, then ungrouped subsections, then spending money and Unassigned', () => {
    const rows = [
      row('pool', 42400, true),
      row('night', 12000),
      row('power', 10000),
      row('car', 5000),
      row('rent', 80000),
    ];
    const out = groupAccountRows(rows, groups, members);
    expect(out.map((r) => (r.kind === 'group' ? `group:${r.group.name}` : r.row.subsectionId))).toEqual([
      'group:Bills',
      'group:Fun',
      'car',
      'pool',
    ]);
    const bills = out[0];
    expect(bills?.kind === 'group' && bills.totalCents).toBe(90000);
    expect(bills?.kind === 'group' && bills.rows.map((r) => r.subsectionId)).toEqual(['power', 'rent']);
  });

  it('hides a group with no money in the account', () => {
    const out = groupAccountRows([row('rent', 100)], groups, members);
    expect(out.filter((r) => r.kind === 'group').map((r) => r.kind === 'group' && r.group.name)).toEqual(['Bills']);
  });

  it('never groups spending money or Unassigned, and the totals still add up to the rows', () => {
    const rows = [row('rent', -500), row('pool', 300, true)];
    const out = groupAccountRows(rows, groups, new Map([...members, ['pool', 'g-bills']]));
    const sum = out.reduce((s, r) => s + (r.kind === 'group' ? r.totalCents : r.row.cents), 0);
    expect(sum).toBe(-200);
    expect(out.at(-1)).toEqual({ kind: 'row', row: rows[1] });
  });
});

describe('parseGroupName (M12)', () => {
  it('trims and squeezes spaces', () => {
    expect(parseGroupName('  Monthly   bills ')).toEqual({ ok: true, name: 'Monthly bills' });
  });
  it('refuses empty and too-long names', () => {
    expect(parseGroupName('   ').ok).toBe(false);
    expect(parseGroupName('x'.repeat(GROUP_NAME_MAX + 1)).ok).toBe(false);
  });
});

describe('fillFromGroup (M13)', () => {
  const bills = [
    { subsectionId: 'rent', availableCents: 80000 },
    { subsectionId: 'power', availableCents: 10000 },
    { subsectionId: 'net', availableCents: 5000 },
  ];
  it('splits in proportion to what each has in the account', () => {
    expect(fillFromGroup(9500, bills)).toEqual({
      parts: [
        { subsectionId: 'rent', amountCents: 8000 },
        { subsectionId: 'power', amountCents: 1000 },
        { subsectionId: 'net', amountCents: 500 },
      ],
      leftCents: 0,
    });
  });
  it('adds up exactly when it does not divide evenly', () => {
    const { parts } = fillFromGroup(1000, bills);
    expect(parts.reduce((s, p) => s + p.amountCents, 0)).toBe(1000);
  });
  it('never takes more than the group has; the rest is left to assign', () => {
    expect(fillFromGroup(100000, bills)).toEqual({
      parts: [
        { subsectionId: 'rent', amountCents: 80000 },
        { subsectionId: 'power', amountCents: 10000 },
        { subsectionId: 'net', amountCents: 5000 },
      ],
      leftCents: 5000,
    });
  });
  it('leaves out subsections with nothing in the account', () => {
    const out = fillFromGroup(500, [...bills.slice(0, 1), { subsectionId: 'owes', availableCents: -300 }]);
    expect(out.parts).toEqual([{ subsectionId: 'rent', amountCents: 500 }]);
    expect(fillFromGroup(500, [{ subsectionId: 'x', availableCents: 0 }])).toEqual({ parts: [], leftCents: 500 });
  });
});
