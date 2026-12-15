/**
 * Each planned bucket's weekly amount, and whether it is ahead or behind this week, worked out by
 * `@sfa/core-v2` (`weekProgress`). See "Ahead or behind" in plan/v2/spec.md.
 */
import { today as todayOn } from '@sfa/core';
import { bucketWeekChanges, type WeekProgress, weekContaining, weekProgress } from '@sfa/core-v2';
import { and, eq, gte } from 'drizzle-orm';
import { db } from '@/db-v2/client';
import { movement } from '@/db-v2/schema';
import { getBucketBalances } from './balances';
import { listBuckets, loadBucketPlans } from './buckets';
import { requireContext } from './context';
import { loadLocationMap } from './locations';
import { toCore } from './movements';
import { getHousehold } from './setup';

export interface BucketProgress extends WeekProgress {
  bucketId: string;
  /** The plan's currency: the only money that counts toward it for now. */
  currency: string;
}

/**
 * This week's amount and status for every bucket with a target, keyed by bucket. Only money in the plan's
 * currency counts for now; other currencies at the planning rate come with the rates screen.
 */
export async function getBucketProgress(today: string = todayOn()): Promise<Map<string, BucketProgress>> {
  const ctx = await requireContext();
  const household = await getHousehold();
  const week = weekContaining(today, household?.weekStartsOn ?? 5);
  const planned = (await listBuckets()).filter((b) => b.targetType !== 'none' && b.targetCurrency);
  const [plans, balances, locations, rows] = await Promise.all([
    loadBucketPlans(planned.map((b) => b.id)),
    getBucketBalances(),
    loadLocationMap({ includeArchived: true }),
    db
      .select()
      .from(movement)
      .where(and(eq(movement.householdId, ctx.householdId), gte(movement.occurredOn, week.start)))
      .all(),
  ]);
  const changes = bucketWeekChanges(rows.map(toCore), locations);
  const result = new Map<string, BucketProgress>();
  for (const b of planned) {
    const entry = plans.get(b.id);
    const currency = b.targetCurrency;
    if (!entry || !currency) continue;
    const change = changes.get(b.id)?.get(currency) ?? { change: 0, counted: 0 };
    const now = balances.get(b.id)?.get(currency) ?? 0;
    const progress = weekProgress(entry.plan, now - change.change, change, week.start, ctx.weeksPerMonthTenths);
    if (progress) result.set(b.id, { ...progress, bucketId: b.id, currency });
  }
  return result;
}

/** One bucket's progress, or null without a target. */
export async function getOneBucketProgress(id: string, today: string = todayOn()): Promise<BucketProgress | null> {
  return (await getBucketProgress(today)).get(id) ?? null;
}
