import { newId } from '@sfa/core';
import { asc } from 'drizzle-orm';
import { db } from '@/db/client';
import { household, member, spendingCategory, type WEEKS_PER_MONTH } from '@/db/schema';
import { type HouseholdContext, RepoError, transaction } from './context';
import { poolInserts } from './pools';

export const STARTER_CATEGORIES = ['Gas', 'Groceries', 'Other'] as const;

export interface NewHousehold {
  name: string;
  homeCurrency: string;
  ownerName: string;
  weeksPerMonth?: (typeof WEEKS_PER_MONTH)[number];
  /** 1 = Monday … 7 = Sunday. */
  weekStartsOn?: number;
}

/** The household on this device, or undefined before the first-run setup. */
export async function getHousehold() {
  return db.select().from(household).orderBy(asc(household.id)).limit(1).get();
}

/**
 * First run: creates the household, its owner member, the starter spending categories and the
 * home currency's spending money and Unassigned pools, in one transaction.
 */
export async function createHousehold(input: NewHousehold): Promise<HouseholdContext> {
  if (await getHousehold()) throw new RepoError('This device already has a household');
  if (!/^[A-Z]{3}$/.test(input.homeCurrency))
    throw new RepoError(`Not an ISO 4217 currency code: ${input.homeCurrency}`);
  const householdId = newId();
  const memberId = newId();
  await transaction([
    db.insert(household).values({
      id: householdId,
      name: input.name,
      homeCurrency: input.homeCurrency,
      weeksPerMonth: input.weeksPerMonth ?? '4',
      weekStartsOn: input.weekStartsOn ?? 1,
    }),
    db.insert(member).values({ id: memberId, householdId, displayName: input.ownerName, role: 'owner' }),
    db
      .insert(spendingCategory)
      .values(STARTER_CATEGORIES.map((name, i) => ({ id: newId(), householdId, name, sortOrder: i + 1 }))),
    ...poolInserts(householdId, input.homeCurrency),
  ]);
  return { householdId, memberId, homeCurrency: input.homeCurrency };
}
