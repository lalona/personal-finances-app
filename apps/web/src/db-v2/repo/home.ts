/** Home's weekly spending card: what's left in the spending bucket and what went out this week. */
import { today as todayOn } from '@sfa/core';
import { daysLeftInWeek, weekContaining } from '@sfa/core-v2';
import { sql } from 'drizzle-orm';
import { db } from '@/db-v2/client';
import { getBucketBalances } from './balances';
import { loadBucketPlans } from './buckets';
import { getHousehold } from './setup';

export interface SpendingCard {
  bucketId: string;
  currency: string;
  /** The bucket's balance in your own locations, in the home currency. */
  left: number;
  /**
   * Spending this week: money that went from the bucket to outside locations, less the ones undone.
   * Money coming in from outside (a paycheck, a refund) adds to what's left, not to what's spent.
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
  const [balances, plans, rows] = await Promise.all([
    getBucketBalances(),
    loadBucketPlans([bucketId]),
    // Raw rows come back as arrays: [spent].
    db.all<[number | null]>(sql`
      SELECT SUM(CASE WHEN f.owner = 'mine' AND t.owner = 'outside' AND m.from_bucket_id = ${bucketId} THEN m.amount_out
                      WHEN f.owner = 'outside' AND t.owner = 'mine' AND m.to_bucket_id = ${bucketId} AND m.reverses_id IS NOT NULL
                      THEN -m.amount_in
                      ELSE 0 END)
      FROM movement m
      JOIN location f ON f.id = m.from_location_id
      JOIN location t ON t.id = m.to_location_id
      WHERE m.household_id = ${h.id} AND m.occurred_on BETWEEN ${week.start} AND ${week.end}
        AND (f.currency = ${currency} AND t.currency = ${currency})`),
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
