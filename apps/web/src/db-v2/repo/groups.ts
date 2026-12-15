/**
 * Bucket groups: named sets of buckets inside one location, only to make screens easier to read. A
 * group never takes part in a movement and changes no balance.
 */
import { newId } from '@sfa/core';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { db } from '@/db-v2/client';
import { bucketGroup, bucketGroupMember, location } from '@/db-v2/schema';
import { assertName, type Query, RepoError, requireContext, transaction } from './context';

export async function createGroup(
  locationId: string,
  name: string,
  bucketIds: readonly string[] = [],
): Promise<string> {
  const ctx = await requireContext();
  const loc = await db.select().from(location).where(eq(location.id, locationId)).get();
  if (!loc || loc.householdId !== ctx.householdId) throw new RepoError('Unknown location');
  const id = newId();
  await transaction([
    db
      .insert(bucketGroup)
      .values({ id, householdId: ctx.householdId, locationId, name: assertName(name, 'The group') }),
    ...memberQueries(ctx.householdId, id, locationId, bucketIds),
  ]);
  return id;
}

/** The statements that make `bucketIds` the group's buckets, taking them out of any other group here. */
function memberQueries(
  householdId: string,
  groupId: string,
  locationId: string,
  bucketIds: readonly string[],
): Query[] {
  const queries: Query[] = [db.delete(bucketGroupMember).where(eq(bucketGroupMember.groupId, groupId))];
  if (bucketIds.length > 0) {
    queries.push(
      db
        .delete(bucketGroupMember)
        .where(and(eq(bucketGroupMember.locationId, locationId), inArray(bucketGroupMember.bucketId, [...bucketIds]))),
      db
        .insert(bucketGroupMember)
        .values(bucketIds.map((bucketId, i) => ({ householdId, groupId, locationId, bucketId, sortOrder: i }))),
    );
  }
  return queries;
}

/** Sets which buckets a group shows, in order. */
export async function setGroupBuckets(groupId: string, bucketIds: readonly string[]): Promise<void> {
  const ctx = await requireContext();
  const group = await db.select().from(bucketGroup).where(eq(bucketGroup.id, groupId)).get();
  if (!group || group.householdId !== ctx.householdId) throw new RepoError('Unknown group');
  await transaction(memberQueries(ctx.householdId, groupId, group.locationId, bucketIds));
}

export async function renameGroup(groupId: string, name: string): Promise<void> {
  await db
    .update(bucketGroup)
    .set({ name: assertName(name, 'The group') })
    .where(eq(bucketGroup.id, groupId));
}

/** Archives a group. Its buckets and their money stay as they were; they show ungrouped. */
export async function archiveGroup(groupId: string): Promise<void> {
  await transaction([
    db.update(bucketGroup).set({ archivedAt: new Date().toISOString() }).where(eq(bucketGroup.id, groupId)),
    db.delete(bucketGroupMember).where(eq(bucketGroupMember.groupId, groupId)),
  ]);
}

/** A location's groups, in order, each with its buckets in order. */
export async function listGroups(locationId: string): Promise<{ id: string; name: string; bucketIds: string[] }[]> {
  const groups = await db
    .select()
    .from(bucketGroup)
    .where(and(eq(bucketGroup.locationId, locationId), isNull(bucketGroup.archivedAt)))
    .orderBy(asc(bucketGroup.sortOrder), asc(bucketGroup.name))
    .all();
  const members = await db
    .select()
    .from(bucketGroupMember)
    .where(eq(bucketGroupMember.locationId, locationId))
    .orderBy(asc(bucketGroupMember.sortOrder))
    .all();
  return groups.map((g) => ({
    id: g.id,
    name: g.name,
    bucketIds: members.filter((m) => m.groupId === g.id).map((m) => m.bucketId),
  }));
}
