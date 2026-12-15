import type { WeeksPerMonthTenths } from '@sfa/core-v2';
import { asc } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import { db } from '@/db-v2/client';
import { household } from '@/db-v2/schema';

/** The v2 household on this device. */
export interface HouseholdContext {
  householdId: string;
  weeksPerMonthTenths: WeeksPerMonthTenths;
}

export class RepoError extends Error {
  override name = 'RepoError';
}

/** The household on this device. Throws when v2 setup hasn't run yet. */
export async function requireContext(): Promise<HouseholdContext> {
  const row = await db.select().from(household).orderBy(asc(household.id)).limit(1).get();
  if (!row) throw new RepoError('There is no v2 household yet. Run the v2 setup first.');
  return { householdId: row.id, weeksPerMonthTenths: row.weeksPerMonthTenths as WeeksPerMonthTenths };
}

export type Query = BatchItem<'sqlite'>;

/** Runs the queries in one transaction: all of them are written, or none. */
export async function transaction(queries: readonly Query[]): Promise<void> {
  const [first, ...rest] = queries;
  if (!first) return;
  await db.batch([first, ...rest]);
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function assertDate(value: string, what: string): void {
  if (!ISO_DATE.test(value)) throw new RepoError(`${what} must be a date (YYYY-MM-DD), got "${value}"`);
}

export function assertName(value: string, what: string): string {
  const name = value.trim();
  if (!name) throw new RepoError(`${what} needs a name`);
  return name;
}
