import { and, asc, eq } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import { db } from '@/db/client';
import { household, member } from '@/db/schema';

/** Who is writing: the device's household and its owner member. */
export interface HouseholdContext {
  householdId: string;
  memberId: string;
  homeCurrency: string;
  /** Subsection lines say which account they are held in (see `household.placed_at`). */
  placed: boolean;
}

export class RepoError extends Error {
  override name = 'RepoError';
}

/** The household on this device and its owner. Throws when setup hasn't run yet. */
export async function requireContext(): Promise<HouseholdContext> {
  const row = await db
    .select({
      householdId: household.id,
      homeCurrency: household.homeCurrency,
      memberId: member.id,
      placedAt: household.placedAt,
    })
    .from(household)
    .innerJoin(member, and(eq(member.householdId, household.id), eq(member.role, 'owner')))
    .orderBy(asc(household.id), asc(member.id))
    .limit(1)
    .get();
  if (!row) throw new RepoError('There is no household yet. Complete the first-run setup first.');
  return {
    householdId: row.householdId,
    homeCurrency: row.homeCurrency,
    memberId: row.memberId,
    placed: row.placedAt !== null,
  };
}

export type Query = BatchItem<'sqlite'>;

/** Runs the queries in one transaction: all of them are written, or none. */
export async function transaction(queries: readonly Query[]): Promise<void> {
  const [first, ...rest] = queries;
  if (!first) return;
  await db.batch([first, ...rest]);
}
