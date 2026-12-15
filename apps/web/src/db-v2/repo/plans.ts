/** Each bucket's weekly amount from its plan, worked out by `@sfa/core-v2`. */
import { today as todayOn } from '@sfa/core';
import { weeklyNeed } from '@sfa/core-v2';
import { getBucketBalances } from './balances';
import { listBuckets, loadBucketPlans } from './buckets';
import { requireContext } from './context';

export interface BucketWeekly {
  bucketId: string;
  /** Cents a week in the plan's currency; 0 without a target. */
  weekly: number;
  currency: string | null;
}

/**
 * The weekly amount for every planned bucket. Only money in the plan's currency counts toward it for
 * now; other currencies at the planning rate come with the rates screen.
 */
export async function getWeeklyAmounts(today: string = todayOn()): Promise<BucketWeekly[]> {
  const ctx = await requireContext();
  const buckets = await listBuckets();
  const planned = buckets.filter((b) => b.targetType !== 'none');
  const [plans, balances] = await Promise.all([loadBucketPlans(planned.map((b) => b.id)), getBucketBalances()]);
  return planned.map((b) => {
    const entry = plans.get(b.id);
    const currency = entry?.currency ?? null;
    const balance = currency ? (balances.get(b.id)?.get(currency) ?? 0) : 0;
    return {
      bucketId: b.id,
      weekly: entry ? weeklyNeed(entry.plan, balance, today, ctx.weeksPerMonthTenths) : 0,
      currency,
    };
  });
}
