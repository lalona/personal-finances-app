import { newId } from '@sfa/core';
import type { WeeksPerMonthTenths } from '@sfa/core-v2';
import { and, eq } from 'drizzle-orm';
import { db } from '@/db-v2/client';
import { bucket, household } from '@/db-v2/schema';
import { assertName, type HouseholdContext, RepoError, requireContext, transaction } from './context';

export interface HouseholdInput {
  name: string;
  weeksPerMonthTenths?: WeeksPerMonthTenths;
  /** 0 = Sunday … 6 = Saturday. */
  weekStartsOn?: number;
}

/** Creates the v2 household and its built-in Unassigned bucket. Runs once per device. */
export async function createHousehold(input: HouseholdInput): Promise<string> {
  const existing = await db.select({ id: household.id }).from(household).limit(1).get();
  if (existing) throw new RepoError('This device already has a v2 household');
  const id = newId();
  await transaction([
    db.insert(household).values({
      id,
      name: assertName(input.name, 'The household'),
      weeksPerMonthTenths: input.weeksPerMonthTenths ?? 43,
      weekStartsOn: input.weekStartsOn ?? 5,
    }),
    db.insert(bucket).values({ id: newId(), householdId: id, name: 'Unassigned', systemRole: 'unassigned' }),
  ]);
  return id;
}

export async function getHousehold() {
  return (await db.select().from(household).limit(1).get()) ?? null;
}

export type Theme = 'dark' | 'light' | 'system';

export async function updateHousehold(changes: {
  name?: string;
  weeksPerMonthTenths?: WeeksPerMonthTenths;
  weekStartsOn?: number;
  theme?: Theme;
}): Promise<void> {
  const ctx = await requireContext();
  const name = changes.name === undefined ? undefined : assertName(changes.name, 'The household');
  await db
    .update(household)
    .set({ ...changes, ...(name === undefined ? {} : { name }) })
    .where(eq(household.id, ctx.householdId));
}

/** The id of a built-in bucket, creating Corrections the first time it's needed. */
export async function systemBucketId(ctx: HouseholdContext, role: 'unassigned' | 'correction'): Promise<string> {
  const row = await db
    .select({ id: bucket.id })
    .from(bucket)
    .where(and(eq(bucket.householdId, ctx.householdId), eq(bucket.systemRole, role)))
    .get();
  if (row) return row.id;
  if (role === 'unassigned') throw new RepoError('The Unassigned bucket is missing');
  const id = newId();
  await db.insert(bucket).values({ id, householdId: ctx.householdId, name: 'Corrections', systemRole: 'correction' });
  return id;
}
