import { cents, rateE8 } from '@sfa/core';
import { describe, expect, it } from 'vitest';
import type { Location, Movement } from './model';
import { liveMovements, movementRate, oneCurrency, reverseMovement, validateMovement } from './movement';

const locations = new Map<string, Location>([
  ['work', { id: 'work', name: 'Work', currency: 'USD', owner: 'outside', kind: 'outside' }],
  ['store', { id: 'store', name: 'Spending', currency: 'USD', owner: 'outside', kind: 'outside' }],
  ['checking', { id: 'checking', name: 'Checking FCB', currency: 'USD', owner: 'mine', kind: 'checking' }],
  ['cash', { id: 'cash', name: 'Cash', currency: 'MXN', owner: 'mine', kind: 'cash' }],
  ['old', { id: 'old', name: 'Old', currency: 'USD', owner: 'mine', kind: 'checking', archivedAt: '2026-01-01' }],
]);

const base = (over: Partial<Movement> = {}): Movement => ({
  id: 'm1',
  occurredOn: '2026-12-15',
  from: { locationId: 'checking', bucketId: 'unassigned' },
  to: { locationId: 'checking', bucketId: 'rent' },
  ...oneCurrency(2000),
  ...over,
});

describe('validateMovement', () => {
  it('accepts a move between buckets inside one location', () => {
    expect(validateMovement(base(), locations)).toEqual([]);
  });

  it('refuses zero, negative and fractional amounts', () => {
    expect(validateMovement(base(oneCurrency(0)), locations)).toContain('amount_not_positive');
    expect(validateMovement(base({ amountOut: -5 as never, amountIn: -5 as never }), locations)).toContain(
      'amount_not_positive',
    );
    expect(validateMovement(base({ amountOut: 1.5 as never, amountIn: 1.5 as never }), locations)).toContain(
      'amount_not_positive',
    );
  });

  it('refuses a movement from a pair to itself', () => {
    expect(validateMovement(base({ to: { locationId: 'checking', bucketId: 'unassigned' } }), locations)).toContain(
      'same_pair',
    );
  });

  it('refuses money going from one outside location to another', () => {
    const m = base({ from: { locationId: 'work', bucketId: 'work' }, to: { locationId: 'store', bucketId: 'x' } });
    expect(validateMovement(m, locations)).toContain('outside_to_outside');
  });

  it('needs equal amounts in one currency, and allows different ones across currencies', () => {
    expect(validateMovement(base({ amountOut: cents(100), amountIn: cents(99) }), locations)).toContain(
      'amounts_differ_in_one_currency',
    );
    const exchange = base({
      to: { locationId: 'cash', bucketId: 'unassigned' },
      amountOut: cents(10000),
      amountIn: cents(172000),
    });
    expect(validateMovement(exchange, locations)).toEqual([]);
  });

  it('refuses unknown and archived locations, but lets a reversal touch an archived one', () => {
    expect(validateMovement(base({ to: { locationId: 'nope', bucketId: 'x' } }), locations)).toContain(
      'unknown_location',
    );
    const toOld = base({ to: { locationId: 'old', bucketId: 'x' } });
    expect(validateMovement(toOld, locations)).toContain('archived_location');
    expect(validateMovement({ ...toOld, reversesId: 'm0' }, locations)).toEqual([]);
  });
});

describe('movementRate', () => {
  it('works out the rate from the two amounts', () => {
    const m = base({ to: { locationId: 'cash', bucketId: 'u' }, amountOut: cents(10000), amountIn: cents(172000) });
    expect(movementRate(m, locations)).toBe(rateE8(1_720_000_000));
  });

  it('is null in one currency', () => {
    expect(movementRate(base(), locations)).toBeNull();
  });
});

describe('reversals', () => {
  it('swap the sides and the amounts and point at the original', () => {
    const m = base({ to: { locationId: 'cash', bucketId: 'u' }, amountOut: cents(10000), amountIn: cents(172000) });
    const r = reverseMovement(m, 'r1', '2026-12-16');
    expect(r.from).toEqual(m.to);
    expect(r.to).toEqual(m.from);
    expect(r.amountOut).toBe(172000);
    expect(r.amountIn).toBe(10000);
    expect(r.reversesId).toBe('m1');
    expect(validateMovement(r, locations)).toEqual([]);
  });

  it('leave neither the original nor the reversal live', () => {
    const m = base();
    const other = base({ id: 'm2' });
    expect(liveMovements([m, reverseMovement(m, 'r1', '2026-12-16'), other]).map((x) => x.id)).toEqual(['m2']);
  });
});
