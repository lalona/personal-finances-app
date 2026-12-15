import type { CurrencyCode } from '@sfa/core';
import { type Location, type Movement, type Pair, pairKey } from './model';

export interface PairBalance extends Pair {
  currency: CurrencyCode;
  balance: number;
}

/**
 * The balance of every location/bucket pair: what came in minus what went out, in the location's currency.
 * Nothing stores a balance; this is the single place they come from.
 */
export function pairBalances(movements: readonly Movement[], locations: ReadonlyMap<string, Location>): PairBalance[] {
  const byKey = new Map<string, PairBalance>();
  const add = (pair: Pair, amount: number) => {
    const location = locations.get(pair.locationId);
    if (!location) throw new Error(`Unknown location ${pair.locationId}`);
    const key = pairKey(pair);
    const row = byKey.get(key) ?? { ...pair, currency: location.currency, balance: 0 };
    row.balance += amount;
    byKey.set(key, row);
  };
  for (const m of movements) {
    add(m.from, -m.amountOut);
    add(m.to, m.amountIn);
  }
  return [...byKey.values()];
}

/** Each location's balance: the sum of its pairs. */
export function locationBalances(pairs: readonly PairBalance[]): Map<string, number> {
  const result = new Map<string, number>();
  for (const p of pairs) result.set(p.locationId, (result.get(p.locationId) ?? 0) + p.balance);
  return result;
}

/**
 * Each bucket's balance per currency, counting only your own locations: money at Work or at a store
 * isn't yours.
 */
export function bucketBalances(
  pairs: readonly PairBalance[],
  locations: ReadonlyMap<string, Location>,
): Map<string, Map<CurrencyCode, number>> {
  const result = new Map<string, Map<CurrencyCode, number>>();
  for (const p of pairs) {
    if (locations.get(p.locationId)?.owner !== 'mine') continue;
    const perCurrency = result.get(p.bucketId) ?? new Map<CurrencyCode, number>();
    perCurrency.set(p.currency, (perCurrency.get(p.currency) ?? 0) + p.balance);
    result.set(p.bucketId, perCurrency);
  }
  return result;
}

export interface Composition {
  bucketId: string;
  balance: number;
  /** Share of the location's total in basis points (10,000 = 100%), when the total is positive. */
  shareBp: number | null;
}

/** What makes up one location, largest first: for the Count screen and the location screen. */
export function locationComposition(pairs: readonly PairBalance[], locationId: string): Composition[] {
  const rows = pairs.filter((p) => p.locationId === locationId && p.balance !== 0);
  const total = rows.reduce((sum, p) => sum + p.balance, 0);
  return rows
    .map((p) => ({
      bucketId: p.bucketId,
      balance: p.balance,
      shareBp: total > 0 && p.balance > 0 ? Math.round((p.balance * 10_000) / total) : null,
    }))
    .sort((a, b) => b.balance - a.balance);
}
