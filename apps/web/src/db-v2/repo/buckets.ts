import { newId } from '@sfa/core';
import type { BucketKind, BucketPlan, Every, Target } from '@sfa/core-v2';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { db } from '@/db-v2/client';
import { bucket, bucketPlanItem } from '@/db-v2/schema';
import {
  assertDate,
  assertName,
  type HouseholdContext,
  type Query,
  RepoError,
  requireContext,
  transaction,
} from './context';

export interface BucketInput {
  name: string;
  kind: BucketKind;
  target: Target;
  /** The currency the target is in. Required unless the target is `none`. */
  targetCurrency?: string | null;
}

function targetColumns(input: BucketInput) {
  const t = input.target;
  if (t.type !== 'none' && !input.targetCurrency) throw new RepoError('A bucket target needs a currency');
  const base = {
    kind: input.kind,
    targetType: t.type,
    targetCurrency: t.type === 'none' ? null : (input.targetCurrency ?? null),
    targetAmount: null as number | null,
    targetDate: null as string | null,
    repeatEvery: null as Every | null,
    repeatInterval: null as number | null,
    nextDue: null as string | null,
  };
  switch (t.type) {
    case 'none':
    case 'items':
      return base;
    case 'by_date':
      assertDate(t.date, 'The target date');
      return { ...base, targetAmount: t.amount, targetDate: t.date };
    case 'repeats':
      assertDate(t.nextDue, 'The next due date');
      return { ...base, targetAmount: t.amount, repeatEvery: t.every, repeatInterval: t.interval, nextDue: t.nextDue };
  }
}

function itemInserts(ctx: HouseholdContext, bucketId: string, target: Target): Query[] {
  if (target.type !== 'items') return [];
  return target.items.map((item, i) => {
    assertDate(item.nextDue, `${item.name}'s next due date`);
    return db.insert(bucketPlanItem).values({
      id: newId(),
      householdId: ctx.householdId,
      bucketId,
      name: assertName(item.name, 'A plan item'),
      amount: item.amount,
      every: item.every,
      interval: item.interval,
      nextDue: item.nextDue,
      sortOrder: i,
    });
  });
}

export async function createBucket(input: BucketInput): Promise<string> {
  const ctx = await requireContext();
  const id = newId();
  await transaction([
    db.insert(bucket).values({
      id,
      householdId: ctx.householdId,
      name: assertName(input.name, 'The bucket'),
      ...targetColumns(input),
    }),
    ...itemInserts(ctx, id, input.target),
  ]);
  return id;
}

/** Changes a bucket's name and plan. Plan items are replaced as a whole: the old ones are archived. */
export async function updateBucket(id: string, input: BucketInput): Promise<void> {
  const ctx = await requireContext();
  const row = await db.select().from(bucket).where(eq(bucket.id, id)).get();
  if (!row || row.householdId !== ctx.householdId) throw new RepoError('Unknown bucket');
  if (row.systemRole && input.target.type !== 'none') throw new RepoError(`${row.name} is built in and has no plan`);
  const now = new Date().toISOString();
  await transaction([
    db
      .update(bucket)
      .set({ name: assertName(input.name, 'The bucket'), ...targetColumns(input) })
      .where(eq(bucket.id, id)),
    db
      .update(bucketPlanItem)
      .set({ archivedAt: now })
      .where(and(eq(bucketPlanItem.bucketId, id), isNull(bucketPlanItem.archivedAt))),
    ...itemInserts(ctx, id, input.target),
  ]);
}

export async function listBuckets(options: { includeArchived?: boolean } = {}) {
  const ctx = await requireContext();
  return db
    .select()
    .from(bucket)
    .where(
      and(eq(bucket.householdId, ctx.householdId), options.includeArchived ? undefined : isNull(bucket.archivedAt)),
    )
    .orderBy(asc(bucket.sortOrder), asc(bucket.name))
    .all();
}

/** The plans of the given buckets as `@sfa/core-v2` sees them, with their currency. */
export async function loadBucketPlans(
  bucketIds: readonly string[],
): Promise<Map<string, { plan: BucketPlan; currency: string | null }>> {
  if (bucketIds.length === 0) return new Map();
  const rows = await db
    .select()
    .from(bucket)
    .where(inArray(bucket.id, [...bucketIds]))
    .all();
  const items = await db
    .select()
    .from(bucketPlanItem)
    .where(and(inArray(bucketPlanItem.bucketId, [...bucketIds]), isNull(bucketPlanItem.archivedAt)))
    .orderBy(asc(bucketPlanItem.sortOrder))
    .all();
  const result = new Map<string, { plan: BucketPlan; currency: string | null }>();
  for (const r of rows) {
    let target: Target;
    switch (r.targetType) {
      case 'by_date':
        target = { type: 'by_date', amount: r.targetAmount ?? 0, date: r.targetDate ?? '' };
        break;
      case 'repeats':
        target = {
          type: 'repeats',
          amount: r.targetAmount ?? 0,
          every: r.repeatEvery ?? 'month',
          interval: r.repeatInterval ?? 1,
          nextDue: r.nextDue ?? '',
        };
        break;
      case 'items':
        target = {
          type: 'items',
          items: items
            .filter((i) => i.bucketId === r.id)
            .map((i) => ({ name: i.name, amount: i.amount, every: i.every, interval: i.interval, nextDue: i.nextDue })),
        };
        break;
      default:
        target = { type: 'none' };
    }
    result.set(r.id, { plan: { kind: r.kind, target }, currency: r.targetCurrency });
  }
  return result;
}

/** Archives a bucket once it holds nothing anywhere. Built-in buckets are never archived. */
export async function archiveBucket(id: string): Promise<void> {
  const ctx = await requireContext();
  const row = await db.select().from(bucket).where(eq(bucket.id, id)).get();
  if (!row || row.householdId !== ctx.householdId) throw new RepoError('Unknown bucket');
  if (row.systemRole) throw new RepoError(`${row.name} is built in and can't be archived`);
  const holding = await db.get(sql`
    SELECT location_id FROM (
      SELECT to_location_id AS location_id, amount_in AS amount FROM movement WHERE to_bucket_id = ${id}
      UNION ALL
      SELECT from_location_id, -amount_out FROM movement WHERE from_bucket_id = ${id}
    ) p JOIN location l ON l.id = p.location_id
    WHERE l.owner = 'mine'
    GROUP BY location_id HAVING SUM(amount) <> 0 LIMIT 1`);
  if (holding) throw new RepoError(`${row.name} still holds money; move it out before archiving`);
  await db.update(bucket).set({ archivedAt: new Date().toISOString() }).where(eq(bucket.id, id));
}
