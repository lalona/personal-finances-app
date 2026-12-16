import { newId, today } from '@sfa/core';
import { type LocationKind, type WeeksPerMonthTenths, weekContaining } from '@sfa/core-v2';
import { and, eq } from 'drizzle-orm';
import { db } from '@/db-v2/client';
import { bucket, household, location, locationBucket } from '@/db-v2/schema';
import { assertName, type HouseholdContext, type Query, RepoError, requireContext, transaction } from './context';

export interface HouseholdInput {
  name: string;
  homeCurrency?: string;
  weeksPerMonthTenths?: WeeksPerMonthTenths;
  /** 0 = Sunday … 6 = Saturday. */
  weekStartsOn?: number;
}

/** Creates the v2 household and its built-in Unassigned bucket. Runs once per device. */
export async function createHousehold(input: HouseholdInput): Promise<string> {
  return (await householdQueries(input)).id;
}

async function householdQueries(input: HouseholdInput, extra: (id: string) => Query[] = () => []) {
  const existing = await db.select({ id: household.id }).from(household).limit(1).get();
  if (existing) throw new RepoError('This device already has a v2 household');
  const id = newId();
  await transaction([
    db.insert(household).values({
      id,
      name: assertName(input.name, 'The household'),
      weeksPerMonthTenths: input.weeksPerMonthTenths ?? 43,
      weekStartsOn: input.weekStartsOn ?? 5,
      homeCurrency: input.homeCurrency ?? 'USD',
    }),
    db.insert(bucket).values({ id: newId(), householdId: id, name: 'Unassigned', systemRole: 'unassigned' }),
    ...extra(id),
  ]);
  return { id };
}

export interface SetUpInput extends HouseholdInput {
  homeCurrency: string;
  /** The first location of your own, such as a checking account. */
  firstLocation: { name: string; kind: Exclude<LocationKind, 'outside'> };
  /** What you plan to spend each week, in cents; leave out for no plan. */
  weeklySpending?: number | null;
}

/**
 * First run: the household, Unassigned, a Weekly spending bucket (shown on Home), the built-in Spent
 * location (where everything you spend goes) and your first location, in one transaction. Returns the ids Home and the next screens need.
 */
export async function setUp(
  input: SetUpInput,
): Promise<{ householdId: string; spendingBucketId: string; locationId: string }> {
  const currency = input.homeCurrency.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency))
    throw new RepoError(`"${input.homeCurrency}" isn't a currency code like USD or MXN`);
  if (input.weeklySpending !== undefined && input.weeklySpending !== null && input.weeklySpending <= 0) {
    throw new RepoError('Weekly spending must be more than zero');
  }
  const spendingBucketId = newId();
  const locationId = newId();
  const weekStartsOn = input.weekStartsOn ?? 5;
  const { id } = await householdQueries({ ...input, homeCurrency: currency, weekStartsOn }, (householdId) => [
    db.insert(bucket).values({
      id: spendingBucketId,
      householdId,
      name: 'Weekly spending',
      ...(input.weeklySpending
        ? {
            targetType: 'repeats' as const,
            targetCurrency: currency,
            targetAmount: input.weeklySpending,
            repeatEvery: 'week' as const,
            repeatInterval: 1,
            nextDue: weekContaining(today(), weekStartsOn).end,
          }
        : {}),
    }),
    db.update(household).set({ spendingBucketId }).where(eq(household.id, householdId)),
    db.insert(location).values({
      id: newId(),
      householdId,
      name: 'Spent',
      kind: 'outside',
      owner: 'outside',
      currency,
      systemRole: 'spent',
    }),
    db.insert(location).values({
      id: locationId,
      householdId,
      name: assertName(input.firstLocation.name, 'The location'),
      kind: input.firstLocation.kind,
      owner: 'mine',
      currency,
    }),
    // Weekly spending is kept in the first account, so Add movement offers it there from the start.
    db.insert(locationBucket).values({ householdId, locationId, bucketId: spendingBucketId }),
  ]);
  return { householdId: id, spendingBucketId, locationId };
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
  homeCurrency?: string;
  spendingBucketId?: string | null;
}): Promise<void> {
  const ctx = await requireContext();
  const name = changes.name === undefined ? undefined : assertName(changes.name, 'The household');
  if (changes.weekStartsOn !== undefined && !(changes.weekStartsOn >= 0 && changes.weekStartsOn <= 6)) {
    throw new RepoError('The week starts on a day from 0 (Sunday) to 6 (Saturday)');
  }
  if (changes.homeCurrency !== undefined && !/^[A-Z]{3}$/.test(changes.homeCurrency)) {
    throw new RepoError(`"${changes.homeCurrency}" isn't a currency code like USD or MXN`);
  }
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

/**
 * The built-in Spent location for a currency: everything you spend goes there, and Home counts what
 * reaches it as spent. Created the first time a currency needs one.
 */
export async function spentLocationId(ctx: HouseholdContext, currency: string): Promise<string> {
  const row = await db
    .select({ id: location.id })
    .from(location)
    .where(
      and(eq(location.householdId, ctx.householdId), eq(location.systemRole, 'spent'), eq(location.currency, currency)),
    )
    .get();
  if (row) return row.id;
  const id = newId();
  const h = await getHousehold();
  await db.insert(location).values({
    id,
    householdId: ctx.householdId,
    name: currency === h?.homeCurrency ? 'Spent' : `Spent ${currency}`,
    kind: 'outside',
    owner: 'outside',
    currency,
    systemRole: 'spent',
  });
  return id;
}
