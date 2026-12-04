/**
 * M12: groups of subsections inside one account (`location_group`, `location_group_member`),
 * only to see their total on the account's screen. Nothing here touches the ledger.
 */
import { type AccountGroup, newId, parseGroupName } from '@sfa/core';
import { and, eq, isNull, max, ne } from 'drizzle-orm';
import { db } from '@/db/client';
import { location, locationGroup, locationGroupMember, SYSTEM_ROLES, subsection } from '@/db/schema';
import { type Query, RepoError, requireContext, transaction } from './context';

export interface AccountGroups {
  /** Every active group of the account, also those with no money here right now. */
  groups: AccountGroup[];
  /** subsection id → group id. */
  memberOf: Map<string, string>;
}

export async function getAccountGroups(locationId: string): Promise<AccountGroups> {
  const ctx = await requireContext();
  const groups = await db
    .select({ id: locationGroup.id, name: locationGroup.name, position: locationGroup.position })
    .from(locationGroup)
    .where(
      and(
        eq(locationGroup.householdId, ctx.householdId),
        eq(locationGroup.locationId, locationId),
        isNull(locationGroup.archivedAt),
      ),
    )
    .orderBy(locationGroup.position, locationGroup.name)
    .all();
  const members = await db
    .select({ subsectionId: locationGroupMember.subsectionId, groupId: locationGroupMember.groupId })
    .from(locationGroupMember)
    .innerJoin(subsection, eq(subsection.id, locationGroupMember.subsectionId))
    .where(
      and(
        eq(locationGroupMember.householdId, ctx.householdId),
        eq(locationGroupMember.locationId, locationId),
        isNull(locationGroupMember.archivedAt),
        isNull(subsection.archivedAt),
      ),
    )
    .all();
  return { groups, memberOf: new Map(members.map((m) => [m.subsectionId, m.groupId])) };
}

async function activeGroup(householdId: string, groupId: string) {
  const g = await db
    .select()
    .from(locationGroup)
    .where(and(eq(locationGroup.id, groupId), eq(locationGroup.householdId, householdId)))
    .get();
  if (!g || g.archivedAt) throw new RepoError('This group was removed');
  return g;
}

async function assertUniqueName(householdId: string, locationId: string, name: string, except?: string) {
  const same = await db
    .select({ name: locationGroup.name })
    .from(locationGroup)
    .where(
      and(
        eq(locationGroup.householdId, householdId),
        eq(locationGroup.locationId, locationId),
        isNull(locationGroup.archivedAt),
        except ? ne(locationGroup.id, except) : undefined,
      ),
    )
    .all();
  if (same.some((g) => g.name.toLowerCase() === name.toLowerCase())) {
    throw new RepoError(`This account already has a group called ${name}`);
  }
}

const now = () => new Date().toISOString();

function archiveMembership(householdId: string, locationId: string, subsectionId: string): Query {
  return db
    .update(locationGroupMember)
    .set({ archivedAt: now() })
    .where(
      and(
        eq(locationGroupMember.householdId, householdId),
        eq(locationGroupMember.locationId, locationId),
        eq(locationGroupMember.subsectionId, subsectionId),
        isNull(locationGroupMember.archivedAt),
      ),
    );
}

/**
 * Puts a subsection in a group of an account: an existing group (`groupId`) or a new one
 * (`newName`; an existing group with that name is reused). Moves it out of its current group.
 * Returns the group's id.
 */
export async function addToGroup(input: {
  locationId: string;
  subsectionId: string;
  groupId?: string;
  newName?: string;
}): Promise<string> {
  const ctx = await requireContext();
  const loc = await db
    .select()
    .from(location)
    .where(and(eq(location.id, input.locationId), eq(location.householdId, ctx.householdId)))
    .get();
  if (!loc || loc.archivedAt) throw new RepoError('This account is archived or does not exist');
  const sub = await db
    .select()
    .from(subsection)
    .where(and(eq(subsection.id, input.subsectionId), eq(subsection.householdId, ctx.householdId)))
    .get();
  if (!sub || sub.archivedAt) throw new RepoError('This subsection is archived or does not exist');
  if ((SYSTEM_ROLES as readonly string[]).includes(sub.role)) {
    throw new RepoError('Spending money and Unassigned are never grouped');
  }
  if (sub.currency !== loc.currency) throw new RepoError(`Only ${loc.currency} subsections can be grouped here`);

  const queries: Query[] = [];
  let groupId: string;
  if (input.groupId) {
    const g = await activeGroup(ctx.householdId, input.groupId);
    if (g.locationId !== loc.id) throw new RepoError('This group belongs to another account');
    groupId = g.id;
  } else {
    const parsed = parseGroupName(input.newName ?? '');
    if (!parsed.ok) throw new RepoError(parsed.error);
    const existing = (await getAccountGroups(loc.id)).groups.find(
      (g) => g.name.toLowerCase() === parsed.name.toLowerCase(),
    );
    if (existing) groupId = existing.id;
    else {
      groupId = newId();
      const last = await db
        .select({ position: max(locationGroup.position) })
        .from(locationGroup)
        .where(and(eq(locationGroup.locationId, loc.id), isNull(locationGroup.archivedAt)))
        .get();
      queries.push(
        db.insert(locationGroup).values({
          id: groupId,
          householdId: ctx.householdId,
          locationId: loc.id,
          name: parsed.name,
          position: (last?.position ?? 0) + 1,
        }),
      );
    }
  }
  queries.push(archiveMembership(ctx.householdId, loc.id, sub.id));
  queries.push(
    db.insert(locationGroupMember).values({
      id: newId(),
      householdId: ctx.householdId,
      groupId,
      locationId: loc.id,
      subsectionId: sub.id,
    }),
  );
  await transaction(queries);
  return groupId;
}

/** Takes a subsection out of its group in an account. */
export async function removeFromGroup(input: { locationId: string; subsectionId: string }): Promise<void> {
  const ctx = await requireContext();
  await transaction([archiveMembership(ctx.householdId, input.locationId, input.subsectionId)]);
}

export async function renameGroup(groupId: string, name: string): Promise<void> {
  const ctx = await requireContext();
  const g = await activeGroup(ctx.householdId, groupId);
  const parsed = parseGroupName(name);
  if (!parsed.ok) throw new RepoError(parsed.error);
  await assertUniqueName(ctx.householdId, g.locationId, parsed.name, g.id);
  await db.update(locationGroup).set({ name: parsed.name }).where(eq(locationGroup.id, g.id));
}

/** Removes a group (archived); its subsections are listed on their own again. */
export async function removeGroup(groupId: string): Promise<void> {
  const ctx = await requireContext();
  const g = await activeGroup(ctx.householdId, groupId);
  const at = now();
  await transaction([
    db
      .update(locationGroupMember)
      .set({ archivedAt: at })
      .where(and(eq(locationGroupMember.groupId, g.id), isNull(locationGroupMember.archivedAt))),
    db.update(locationGroup).set({ archivedAt: at }).where(eq(locationGroup.id, g.id)),
  ]);
}

/** Archiving a subsection takes it out of its groups in every account. */
export function archiveSubsectionMemberships(householdId: string, subsectionId: string): Query {
  return db
    .update(locationGroupMember)
    .set({ archivedAt: now() })
    .where(
      and(
        eq(locationGroupMember.householdId, householdId),
        eq(locationGroupMember.subsectionId, subsectionId),
        isNull(locationGroupMember.archivedAt),
      ),
    );
}

/** Archiving an account archives its groups and their members. */
export function archiveLocationGroups(locationId: string, at: string): Query[] {
  return [
    db
      .update(locationGroupMember)
      .set({ archivedAt: at })
      .where(and(eq(locationGroupMember.locationId, locationId), isNull(locationGroupMember.archivedAt))),
    db
      .update(locationGroup)
      .set({ archivedAt: at })
      .where(and(eq(locationGroup.locationId, locationId), isNull(locationGroup.archivedAt))),
  ];
}
