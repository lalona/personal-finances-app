/** What the location and bucket screens show, read in one call each. */
import { today as todayOn } from '@sfa/core';
import { and, asc, desc, eq, isNull } from 'drizzle-orm';
import { db } from '@/db-v2/client';
import { bucket, bucketPlanItem, location, locationCount } from '@/db-v2/schema';
import { getPairBalances } from './balances';
import { RepoError, requireContext } from './context';
import { listGroups } from './groups';
import { type BucketProgress, getOneBucketProgress } from './plans';

export async function getLocation(id: string) {
  const ctx = await requireContext();
  const row = await db.select().from(location).where(eq(location.id, id)).get();
  if (!row || row.householdId !== ctx.householdId) throw new RepoError('Unknown location');
  return row;
}

export interface LocationDetail {
  location: Awaited<ReturnType<typeof getLocation>>;
  total: number;
  /** Groups in order, each with its buckets (largest first) and total. */
  groups: {
    id: string;
    name: string;
    total: number;
    buckets: { bucketId: string; balance: number; shareBp: number | null }[];
  }[];
  /** Buckets in no group, largest first. */
  ungrouped: { bucketId: string; balance: number; shareBp: number | null }[];
  /** Whether a movement uses it (kind and currency are then locked). */
  used: boolean;
  /** The date of its last count, if any. */
  lastCountedOn: string | null;
}

/** A location's balance and what makes it up, by group, then bucket. Buckets at zero are left out. */
export async function getLocationDetail(id: string): Promise<LocationDetail> {
  const loc = await getLocation(id);
  const [pairs, groups, lastCount] = await Promise.all([
    getPairBalances(),
    listGroups(id),
    db
      .select({ countedOn: locationCount.countedOn })
      .from(locationCount)
      .where(eq(locationCount.locationId, id))
      .orderBy(desc(locationCount.countedOn), desc(locationCount.id))
      .limit(1)
      .get(),
  ]);
  const rows = pairs.filter((p) => p.locationId === id);
  const held = rows.filter((p) => p.balance !== 0);
  const total = held.reduce((sum, p) => sum + p.balance, 0);
  const share = (balance: number) => (total > 0 && balance > 0 ? Math.round((balance * 10_000) / total) : null);
  const byBucket = new Map(held.map((p) => [p.bucketId, p.balance]));
  const grouped = new Set<string>();
  const groupRows = groups.map((g) => {
    const buckets = g.bucketIds
      .map((bucketId) => {
        grouped.add(bucketId);
        const balance = byBucket.get(bucketId) ?? 0;
        return { bucketId, balance, shareBp: share(balance) };
      })
      .sort((a, b) => b.balance - a.balance);
    return { id: g.id, name: g.name, total: buckets.reduce((sum, b) => sum + b.balance, 0), buckets };
  });
  const ungrouped = held
    .filter((p) => !grouped.has(p.bucketId))
    .map((p) => ({ bucketId: p.bucketId, balance: p.balance, shareBp: share(p.balance) }))
    .sort((a, b) => b.balance - a.balance);
  return {
    location: loc,
    total,
    groups: groupRows,
    ungrouped,
    used: rows.length > 0,
    lastCountedOn: lastCount?.countedOn ?? null,
  };
}

export interface BucketDetail {
  bucket: typeof bucket.$inferSelect;
  items: (typeof bucketPlanItem.$inferSelect)[];
  /** Where its money is: each of your own locations holding some, largest first. */
  places: { locationId: string; currency: string; balance: number }[];
  /** Total per currency, your own locations only. */
  totals: Map<string, number>;
  /** This week's amount and whether it is ahead or behind; null without a target. */
  progress: BucketProgress | null;
}

export async function getBucketDetail(id: string, today: string = todayOn()): Promise<BucketDetail> {
  const ctx = await requireContext();
  const row = await db.select().from(bucket).where(eq(bucket.id, id)).get();
  if (!row || row.householdId !== ctx.householdId) throw new RepoError('Unknown bucket');
  const [items, pairs, locations, progress] = await Promise.all([
    db
      .select()
      .from(bucketPlanItem)
      .where(and(eq(bucketPlanItem.bucketId, id), isNull(bucketPlanItem.archivedAt)))
      .orderBy(asc(bucketPlanItem.sortOrder))
      .all(),
    getPairBalances(),
    db
      .select({ id: location.id, owner: location.owner })
      .from(location)
      .where(eq(location.householdId, ctx.householdId))
      .all(),
    getOneBucketProgress(id, today),
  ]);
  const mine = new Set(locations.filter((l) => l.owner === 'mine').map((l) => l.id));
  const places = pairs
    .filter((p) => p.bucketId === id && mine.has(p.locationId) && p.balance !== 0)
    .map((p) => ({ locationId: p.locationId, currency: p.currency, balance: p.balance }))
    .sort((a, b) => b.balance - a.balance);
  const totals = new Map<string, number>();
  for (const p of places) totals.set(p.currency, (totals.get(p.currency) ?? 0) + p.balance);
  return { bucket: row, items, places, totals, progress };
}
