/**
 * Balances are never stored. One grouped query adds up every movement into a balance per
 * location/bucket pair; everything else (locations, buckets, a location's composition) is summed from
 * those rows by `@sfa/core-v2`.
 */
import type { CurrencyCode } from '@sfa/core';
import {
  bucketBalances,
  type Composition,
  type Location,
  locationBalances,
  locationComposition,
  type PairBalance,
} from '@sfa/core-v2';
import { sql } from 'drizzle-orm';
import { db } from '@/db-v2/client';
import { requireContext } from './context';
import { loadLocationMap } from './locations';

/** Every location/bucket pair with a balance (including zero), in its location's currency. */
export async function getPairBalances(): Promise<PairBalance[]> {
  const ctx = await requireContext();
  // Raw queries through the proxy driver return each row as an array of values, in SELECT order.
  const rows = await db.all<[string, string, string, number]>(sql`
    SELECT p.location_id, p.bucket_id, l.currency, SUM(p.amount) AS balance
    FROM (
      SELECT to_location_id AS location_id, to_bucket_id AS bucket_id, amount_in AS amount
        FROM movement WHERE household_id = ${ctx.householdId}
      UNION ALL
      SELECT from_location_id, from_bucket_id, -amount_out
        FROM movement WHERE household_id = ${ctx.householdId}
    ) p
    JOIN location l ON l.id = p.location_id
    GROUP BY p.location_id, p.bucket_id, l.currency`);
  return rows.map(([locationId, bucketId, currency, balance]) => ({
    locationId,
    bucketId,
    currency,
    balance: Number(balance),
  }));
}

/** Each location's balance, in its own currency. Locations with no movements are left out. */
export async function getLocationBalances(): Promise<Map<string, number>> {
  return locationBalances(await getPairBalances());
}

/** Each bucket's balance per currency, counting only your own locations. */
export async function getBucketBalances(): Promise<Map<string, Map<CurrencyCode, number>>> {
  const [pairs, locations] = await Promise.all([getPairBalances(), loadLocationMap({ includeArchived: true })]);
  return bucketBalances(pairs, locations);
}

/** What one location holds, bucket by bucket, largest first, with its total. */
export async function getLocationComposition(
  locationId: string,
): Promise<{ location: Location | undefined; total: number; buckets: Composition[] }> {
  const [pairs, locations] = await Promise.all([getPairBalances(), loadLocationMap({ includeArchived: true })]);
  const buckets = locationComposition(pairs, locationId);
  return { location: locations.get(locationId), total: buckets.reduce((sum, b) => sum + b.balance, 0), buckets };
}
