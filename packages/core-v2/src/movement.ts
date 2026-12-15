import { type Cents, cents, impliedRate, type RateE8 } from '@sfa/core';
import { type Location, type Movement, pairKey } from './model';

export type MovementError =
  | 'amount_not_positive'
  | 'same_pair'
  | 'unknown_location'
  | 'archived_location'
  | 'outside_to_outside'
  | 'amounts_differ_in_one_currency';

/**
 * Checks a movement before it is written. Returns every problem found; an empty list means it's valid.
 * Bucket existence is the repository's job; this checks the rules between the two sides.
 */
export function validateMovement(movement: Movement, locations: ReadonlyMap<string, Location>): MovementError[] {
  const errors: MovementError[] = [];
  if (!isPositive(movement.amountOut) || !isPositive(movement.amountIn)) errors.push('amount_not_positive');
  if (pairKey(movement.from) === pairKey(movement.to)) errors.push('same_pair');

  const from = locations.get(movement.from.locationId);
  const to = locations.get(movement.to.locationId);
  if (!from || !to) {
    errors.push('unknown_location');
    return errors;
  }
  // A reversal may touch an archived location: it only undoes what was already there.
  if (!movement.reversesId && (from.archivedAt || to.archivedAt)) errors.push('archived_location');
  if (from.owner === 'outside' && to.owner === 'outside') errors.push('outside_to_outside');
  if (from.currency === to.currency && movement.amountOut !== movement.amountIn) {
    errors.push('amounts_differ_in_one_currency');
  }
  return errors;
}

function isPositive(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

/** The rate of a movement between currencies, worked out from its two amounts: units of `to` per one `from`. */
export function movementRate(movement: Movement, locations: ReadonlyMap<string, Location>): RateE8 | null {
  const from = locations.get(movement.from.locationId);
  const to = locations.get(movement.to.locationId);
  if (!from || !to || from.currency === to.currency) return null;
  return impliedRate(movement.amountOut, from.currency, movement.amountIn, to.currency);
}

/**
 * The movement that undoes `original`: the same amounts going the other way. Movements are never
 * edited or deleted; an edit is a reversal plus a new movement.
 */
export function reverseMovement(original: Movement, id: string, occurredOn: string): Movement {
  return {
    id,
    occurredOn,
    from: original.to,
    to: original.from,
    amountOut: cents(original.amountIn),
    amountIn: cents(original.amountOut),
    note: original.note ?? null,
    reversesId: original.id,
    plannedId: null,
    plannedOn: null,
    loanId: original.loanId ?? null,
    loanRole: original.loanRole ?? null,
  };
}

/**
 * Movements that still count: neither a reversal nor reversed. Sums by direction (balances) don't need
 * this, because a reversal cancels its original; sums by role (loans, planned occurrences) do.
 */
export function liveMovements(movements: readonly Movement[]): Movement[] {
  const reversed = new Set<string>();
  for (const m of movements) if (m.reversesId) reversed.add(m.reversesId);
  return movements.filter((m) => !m.reversesId && !reversed.has(m.id));
}

/** Convenience for building movements in one currency. */
export function oneCurrency(amount: number): { amountOut: Cents; amountIn: Cents } {
  return { amountOut: cents(amount), amountIn: cents(amount) };
}
