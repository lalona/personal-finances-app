import { newId } from '@sfa/core';
import type { Location, LocationKind } from '@sfa/core-v2';
import { and, asc, eq, isNull, or, sql } from 'drizzle-orm';
import { db } from '@/db-v2/client';
import { location, movement } from '@/db-v2/schema';
import { assertName, RepoError, requireContext } from './context';

export interface LocationInput {
  name: string;
  /** `outside` makes it an outside location (Work, a store); every other kind is yours. */
  kind: LocationKind;
  currency: string;
}

function assertCurrency(code: string): string {
  const currency = code.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new RepoError(`"${code}" isn't a currency code like USD or MXN`);
  return currency;
}

export async function createLocation(input: LocationInput): Promise<string> {
  const ctx = await requireContext();
  const id = newId();
  await db.insert(location).values({
    id,
    householdId: ctx.householdId,
    name: assertName(input.name, 'The location'),
    kind: input.kind,
    owner: input.kind === 'outside' ? 'outside' : 'mine',
    currency: assertCurrency(input.currency),
  });
  return id;
}

export async function listLocations(options: { includeArchived?: boolean } = {}) {
  const ctx = await requireContext();
  return db
    .select()
    .from(location)
    .where(
      and(eq(location.householdId, ctx.householdId), options.includeArchived ? undefined : isNull(location.archivedAt)),
    )
    .orderBy(asc(location.sortOrder), asc(location.name))
    .all();
}

/** Locations as `@sfa/core-v2` sees them, by id. */
export async function loadLocationMap(options: { includeArchived?: boolean } = {}): Promise<Map<string, Location>> {
  const rows = await listLocations(options);
  return new Map(
    rows.map((r) => [
      r.id,
      { id: r.id, name: r.name, currency: r.currency, owner: r.owner, kind: r.kind, archivedAt: r.archivedAt },
    ]),
  );
}

async function isUsed(locationId: string): Promise<boolean> {
  const row = await db
    .select({ id: movement.id })
    .from(movement)
    .where(or(eq(movement.fromLocationId, locationId), eq(movement.toLocationId, locationId)))
    .limit(1)
    .get();
  return row !== undefined;
}

/** Renames a location, or changes its kind or currency while no movement uses it yet. */
export async function updateLocation(id: string, changes: Partial<LocationInput>): Promise<void> {
  const ctx = await requireContext();
  const current = await db.select().from(location).where(eq(location.id, id)).get();
  if (current?.systemRole && (changes.kind !== undefined || changes.currency !== undefined)) {
    throw new RepoError(`${current.name} is built in: its kind and currency can't change`);
  }
  const used = await isUsed(id);
  if (used && (changes.currency !== undefined || changes.kind !== undefined)) {
    const currency = changes.currency === undefined ? undefined : assertCurrency(changes.currency);
    if ((currency && currency !== current?.currency) || (changes.kind && changes.kind !== current?.kind)) {
      throw new RepoError('The currency and kind lock once a movement uses this location');
    }
  }
  await db
    .update(location)
    .set({
      ...(changes.name === undefined ? {} : { name: assertName(changes.name, 'The location') }),
      ...(changes.kind === undefined
        ? {}
        : { kind: changes.kind, owner: changes.kind === 'outside' ? 'outside' : 'mine' }),
      ...(changes.currency === undefined ? {} : { currency: assertCurrency(changes.currency) }),
    })
    .where(and(eq(location.id, id), eq(location.householdId, ctx.householdId)));
}

/** Archives a location once every bucket in it is at zero. Outside locations can always be archived. */
export async function archiveLocation(id: string): Promise<void> {
  const ctx = await requireContext();
  const row = await db.select().from(location).where(eq(location.id, id)).get();
  if (!row || row.householdId !== ctx.householdId) throw new RepoError('Unknown location');
  if (row.systemRole) throw new RepoError(`${row.name} is built in and can't be archived`);
  if (row.owner === 'mine') {
    const holding = await db.get(sql`
      SELECT bucket_id FROM (
        SELECT to_bucket_id AS bucket_id, amount_in AS amount FROM movement WHERE to_location_id = ${id}
        UNION ALL
        SELECT from_bucket_id, -amount_out FROM movement WHERE from_location_id = ${id}
      ) GROUP BY bucket_id HAVING SUM(amount) <> 0 LIMIT 1`);
    if (holding) throw new RepoError(`${row.name} still holds money; move it out before archiving`);
  }
  await db.update(location).set({ archivedAt: new Date().toISOString() }).where(eq(location.id, id));
}
