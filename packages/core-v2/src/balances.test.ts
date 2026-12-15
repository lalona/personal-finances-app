import { cents } from '@sfa/core';
import { describe, expect, it } from 'vitest';
import { bucketBalances, locationBalances, locationComposition, pairBalances } from './balances';
import type { Location, Movement } from './model';
import { oneCurrency, reverseMovement } from './movement';

const loc = (id: string, currency: string, owner: Location['owner'] = 'mine'): Location => ({
  id,
  name: id,
  currency,
  owner,
  kind: owner === 'outside' ? 'outside' : 'checking',
});

const locations = new Map(
  [
    loc('work', 'USD', 'outside'),
    loc('checking', 'USD'),
    loc('savings', 'USD'),
    loc('card', 'USD'),
    loc('payer', 'MXN', 'outside'),
    loc('cash', 'MXN'),
    loc('dad', 'MXN'),
  ].map((l) => [l.id, l]),
);

let seq = 0;
const move = (from: string, to: string, amount: number, extra: Partial<Movement> = {}): Movement => {
  const [fl, fb] = from.split('/') as [string, string];
  const [tl, tb] = to.split('/') as [string, string];
  seq += 1;
  return {
    id: `m${seq}`,
    occurredOn: '2026-12-15',
    from: { locationId: fl, bucketId: fb },
    to: { locationId: tl, bucketId: tb },
    ...oneCurrency(amount),
    ...extra,
  };
};

const balanceOf = (rows: ReturnType<typeof pairBalances>, location: string, bucket: string) =>
  rows.find((r) => r.locationId === location && r.bucketId === bucket)?.balance ?? 0;

describe('the USD example from the plan', () => {
  const movements = [
    move('work/work', 'checking/unassigned', 10000),
    move('checking/unassigned', 'savings/monthly-bills', 2000),
    move('checking/unassigned', 'savings/mortgage', 2000),
    move('checking/unassigned', 'card/debt', 5000),
    move('checking/unassigned', 'card/weekly', 5000),
  ];
  const rows = pairBalances(movements, locations);

  it('gives each location/bucket pair its balance', () => {
    expect(balanceOf(rows, 'work', 'work')).toBe(-10000);
    expect(balanceOf(rows, 'checking', 'unassigned')).toBe(-4000);
    expect(balanceOf(rows, 'savings', 'monthly-bills')).toBe(2000);
    expect(balanceOf(rows, 'savings', 'mortgage')).toBe(2000);
    expect(balanceOf(rows, 'card', 'debt')).toBe(5000);
    expect(balanceOf(rows, 'card', 'weekly')).toBe(5000);
  });

  it('sums a location from its buckets', () => {
    const byLocation = locationBalances(rows);
    expect(byLocation.get('savings')).toBe(4000);
    expect(byLocation.get('card')).toBe(10000);
  });

  it('counts only your own locations in a bucket', () => {
    const byBucket = bucketBalances(rows, locations);
    expect(byBucket.has('work')).toBe(false);
    expect(byBucket.get('unassigned')?.get('USD')).toBe(-4000);
  });

  it('keeps every movement balanced: all pairs together sum to zero', () => {
    expect(rows.reduce((sum, r) => sum + r.balance, 0)).toBe(0);
  });
});

describe('the MXN example from the plan', () => {
  const rows = pairBalances(
    [
      move('payer/payer', 'cash/unassigned', 980000),
      move('cash/unassigned', 'dad/unassigned', 900000),
      move('dad/unassigned', 'dad/orvi', 500000),
    ],
    locations,
  );

  it('leaves 800 in cash, 4,000 unassigned and 5,000 for Orvi at Dad', () => {
    expect(balanceOf(rows, 'cash', 'unassigned')).toBe(80000);
    expect(balanceOf(rows, 'dad', 'unassigned')).toBe(400000);
    expect(balanceOf(rows, 'dad', 'orvi')).toBe(500000);
  });

  it('breaks a location down into its buckets with shares', () => {
    expect(locationComposition(rows, 'dad')).toEqual([
      { bucketId: 'orvi', balance: 500000, shareBp: 5556 },
      { bucketId: 'unassigned', balance: 400000, shareBp: 4444 },
    ]);
  });
});

describe('changing currency', () => {
  it('takes the amount out in one currency and puts the amount in in the other', () => {
    const m = move('checking/unassigned', 'cash/unassigned', 0, { amountOut: cents(10000), amountIn: cents(172000) });
    const rows = pairBalances([m], locations);
    expect(balanceOf(rows, 'checking', 'unassigned')).toBe(-10000);
    expect(balanceOf(rows, 'cash', 'unassigned')).toBe(172000);
    const byBucket = bucketBalances(rows, locations);
    expect(byBucket.get('unassigned')?.get('USD')).toBe(-10000);
    expect(byBucket.get('unassigned')?.get('MXN')).toBe(172000);
  });
});

describe('reversals', () => {
  it('cancel their original in every balance', () => {
    const original = move('checking/unassigned', 'cash/unassigned', 0, {
      amountOut: cents(10000),
      amountIn: cents(172000),
    });
    const rows = pairBalances([original, reverseMovement(original, 'r1', '2026-12-16')], locations);
    expect(rows.every((r) => r.balance === 0)).toBe(true);
  });
});
