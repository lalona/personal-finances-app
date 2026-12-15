/** Home's weekly spending card: what's left in the spending bucket and what went out this week. */
import { today as todayOn } from '@sfa/core';
import { daysLeftInWeek, weekContaining } from '@sfa/core-v2';
import { sql } from 'drizzle-orm';
import { db } from '@/db-v2/client';
import { getBucketBalances } from './balances';
import { loadBucketPlans } from './buckets';
import { requireContext } from './context';
import { getHousehold, spentLocationId } from './setup';

export interface SpendingCard {
  bucketId: string;
  currency: string;
  /** The bucket's balance in your own locations, in the home currency. */
  left: number;
  /**
   * Spending this week: money that went from the bucket to the built-in Spent location, less the ones
   * undone. Money going anywhere else (a transfer, a loan, another outside location) isn't spending.
   */
  spent: number;
  /** The weekly amount, when the bucket's plan repeats every week. */
  weekly: number | null;
  week: { start: string; end: string };
  daysLeft: number;
}

/** Null until a spending bucket is chosen. */
export async function getSpendingCard(today: string = todayOn()): Promise<SpendingCard | null> {
  const h = await getHousehold();
  if (!h?.spendingBucketId) return null;
  const bucketId = h.spendingBucketId;
  const currency = h.homeCurrency;
  const week = weekContaining(today, h.weekStartsOn);
  const spent = await spentLocationId(await requireContext(), currency);
  const [balances, plans, rows] = await Promise.all([
    getBucketBalances(),
    loadBucketPlans([bucketId]),
    // Raw rows come back as arrays: [spent].
    db.all<[number | null]>(sql`
      SELECT SUM(CASE WHEN m.to_location_id = ${spent} AND m.from_bucket_id = ${bucketId} AND m.reverses_id IS NULL
                        THEN m.amount_out
                      WHEN m.from_location_id = ${spent} AND m.to_bucket_id = ${bucketId} AND m.reverses_id IS NOT NULL
                        THEN -m.amount_in
                      ELSE 0 END)
      FROM movement m
      WHERE m.household_id = ${h.id} AND m.occurred_on BETWEEN ${week.start} AND ${week.end}`),
  ]);
  const plan = plans.get(bucketId)?.plan.target;
  return {
    bucketId,
    currency,
    left: balances.get(bucketId)?.get(currency) ?? 0,
    spent: Number(rows[0]?.[0] ?? 0),
    weekly: plan?.type === 'repeats' && plan.every === 'week' && plan.interval === 1 ? plan.amount : null,
    week,
    daysLeft: daysLeftInWeek(today, h.weekStartsOn),
  };
}
