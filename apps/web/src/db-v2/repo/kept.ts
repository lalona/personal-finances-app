/**
 * Buckets kept in each of your locations (M28). A movement on one of your locations keeps its bucket
 * there by itself (trigger `movement_keeps_buckets`); these functions read the lists and let a person
 * change them. Unassigned is kept everywhere without a row. Outside locations offer every bucket.
 */
import { and, eq, isNull } from 'drizzle-orm';
import { db } from '@/db-v2/client';
import { location, locationBucket } from '@/db-v2/schema';
import { getPairBalances } from './balances';
import { type Query, RepoError, requireContext, transaction } from './context';
import { systemBucketId } from './setup';

/**
 * For each of your locations, the buckets a form offers there: the ones kept there, Unassigned, and any
 * bucket that still holds money there.
 */
export async function getKeptBuckets(): Promise<Map<string, Set<string>>> {
  const ctx = await requireContext();
  const [locations, rows, pairs, unassigned] = await Promise.all([
    db
      .select({ id: location.id })
      .from(location)
      .where(and(eq(location.householdId, ctx.householdId), eq(location.owner, 'mine')))
      .all(),
    db
      .select()
      .from(locationBucket)
      .where(and(eq(locationBucket.householdId, ctx.householdId), isNull(locationBucket.archivedAt)))
      .all(),
    getPairBalances(),
    systemBucketId(ctx, 'unassigned'),
  ]);
  const kept = new Map<string, Set<string>>(locations.map((l) => [l.id, new Set([unassigned])]));
  for (const r of rows) kept.get(r.locationId)?.add(r.bucketId);
  for (const p of pairs) if (p.balance !== 0) kept.get(p.locationId)?.add(p.bucketId);
  return kept;
}

/** The buckets kept in a location by choice or use (not counting Unassigned or money alone). */
export async function getLocationBucketIds(locationId: string): Promise<string[]> {
  const ctx = await requireContext();
  const rows = await db
    .select({ bucketId: locationBucket.bucketId })
    .from(locationBucket)
    .where(
      and(
        eq(locationBucket.householdId, ctx.householdId),
        eq(locationBucket.locationId, locationId),
        isNull(locationBucket.archivedAt),
      ),
    )
    .all();
  return rows.map((r) => r.bucketId);
}

/** The locations a bucket is kept in. */
export async function getBucketLocationIds(bucketId: string): Promise<string[]> {
  const ctx = await requireContext();
  const rows = await db
    .select({ locationId: locationBucket.locationId })
    .from(locationBucket)
    .where(
      and(
        eq(locationBucket.householdId, ctx.householdId),
        eq(locationBucket.bucketId, bucketId),
        isNull(locationBucket.archivedAt),
      ),
    )
    .all();
  return rows.map((r) => r.locationId);
}

/**
 * Sets which (location, bucket) pairs are kept, for one location or one bucket: adds the new ones (or
 * keeps them again) and stops the rest. A bucket can't stop being kept where it still holds money, and
 * Unassigned is always kept.
 */
async function setPairs(
  which: { locationId: string } | { bucketId: string },
  wanted: { locationId: string; bucketId: string }[],
): Promise<void> {
  const ctx = await requireContext();
  const unassigned = await systemBucketId(ctx, 'unassigned');
  const mine = new Map(
    (
      await db
        .select({ id: location.id, name: location.name, owner: location.owner })
        .from(location)
        .where(eq(location.householdId, ctx.householdId))
        .all()
    ).map((l) => [l.id, l]),
  );
  for (const p of wanted) {
    if (mine.get(p.locationId)?.owner !== 'mine') throw new RepoError('Buckets are kept only in your own locations');
  }
  const current = await db
    .select()
    .from(locationBucket)
    .where(
      and(
        eq(locationBucket.householdId, ctx.householdId),
        'locationId' in which
          ? eq(locationBucket.locationId, which.locationId)
          : eq(locationBucket.bucketId, which.bucketId),
        isNull(locationBucket.archivedAt),
      ),
    )
    .all();
  const key = (p: { locationId: string; bucketId: string }) => `${p.locationId}|${p.bucketId}`;
  const want = new Set(wanted.map(key));
  const stopping = current.filter((r) => !want.has(key(r)) && r.bucketId !== unassigned);
  if (stopping.length > 0) {
    const money = new Map((await getPairBalances()).map((p) => [key(p), p.balance]));
    const busy = stopping.find((r) => (money.get(key(r)) ?? 0) !== 0);
    if (busy) {
      throw new RepoError(
        `It still holds money in ${mine.get(busy.locationId)?.name ?? 'that location'}. Move the money first.`,
      );
    }
  }
  const now = new Date().toISOString();
  const queries: Query[] = [
    ...stopping.map((r) =>
      db
        .update(locationBucket)
        .set({ archivedAt: now })
        .where(and(eq(locationBucket.locationId, r.locationId), eq(locationBucket.bucketId, r.bucketId))),
    ),
    ...wanted
      .filter((p) => p.bucketId !== unassigned)
      .map((p) =>
        db
          .insert(locationBucket)
          .values({ householdId: ctx.householdId, locationId: p.locationId, bucketId: p.bucketId })
          .onConflictDoUpdate({
            target: [locationBucket.locationId, locationBucket.bucketId],
            set: { archivedAt: null },
          }),
      ),
  ];
  await transaction(queries);
}

/** The buckets kept in one of your locations. */
export async function setLocationBuckets(locationId: string, bucketIds: string[]): Promise<void> {
  await setPairs(
    { locationId },
    bucketIds.map((bucketId) => ({ locationId, bucketId })),
  );
}

/** The locations a bucket is kept in. */
export async function setBucketLocations(bucketId: string, locationIds: string[]): Promise<void> {
  await setPairs(
    { bucketId },
    locationIds.map((locationId) => ({ locationId, bucketId })),
  );
}
