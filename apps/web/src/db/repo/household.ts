import { newId } from '@sfa/core';
import { asc } from 'drizzle-orm';
import { db } from '@/db/client';
import { household, member, spendingCategory, type WEEKS_PER_MONTH } from '@/db/schema';
import { type HouseholdContext, RepoError, transaction } from './context';
import { type IncomeSourceInput, incomeSourceInserts } from './income-sources';
import { poolInserts } from './pools';

export const STARTER_CATEGORIES = ['Gas', 'Groceries', 'Other'] as const;

export interface NewHousehold {
  name: string;
  homeCurrency: string;
  /** The owner member's display name. Defaults to "Me". */
  ownerName?: string;
  weeksPerMonth?: (typeof WEEKS_PER_MONTH)[number];
  /** 1 = Monday … 7 = Sunday. */
  weekStartsOn?: number;
  /** Income sources from the first setup step, created in the same transaction. */
  incomeSources?: IncomeSourceInput[];
}

/** The household on this device, or undefined before the first-run setup. */
export async function getHousehold() {
  return db.select().from(household).orderBy(asc(household.id)).limit(1).get();
}

/**
 * First run: creates the household, its owner member, the starter spending categories and the
 * home currency's spending money and Unassigned pools, and any income sources, in one transaction.
 */
export async function createHousehold(input: NewHousehold): Promise<HouseholdContext> {
  if (await getHousehold()) throw new RepoError('This device already has a household');
  if (!/^[A-Z]{3}$/.test(input.homeCurrency)) {
    throw new RepoError(`Not an ISO 4217 currency code: ${input.homeCurrency}`);
  }
  if (!input.name.trim()) throw new RepoError('Give the household a name');
  const sources = input.incomeSources ?? [];
  const periodSetters = sources.filter((s) => s.isSpendingPeriodSource).map((s) => s.currency);
  if (new Set(periodSetters).size !== periodSetters.length) {
    throw new RepoError('Only one income source can set the spending week of each currency');
  }
  const householdId = newId();
  const memberId = newId();
  await transaction([
    db.insert(household).values({
      id: householdId,
      name: input.name.trim(),
      homeCurrency: input.homeCurrency,
      weeksPerMonth: input.weeksPerMonth ?? '4',
      weekStartsOn: input.weekStartsOn ?? 1,
      // A new household tracks where each subsection's money is from the start.
      placedAt: new Date().toISOString(),
    }),
    db.insert(member).values({ id: memberId, householdId, displayName: input.ownerName ?? 'Me', role: 'owner' }),
    db
      .insert(spendingCategory)
      .values(STARTER_CATEGORIES.map((name, i) => ({ id: newId(), householdId, name, sortOrder: i + 1 }))),
    ...poolInserts(householdId, input.homeCurrency),
    ...sources.flatMap((source) => incomeSourceInserts(householdId, source)),
  ]);
  return { householdId, memberId, homeCurrency: input.homeCurrency, placed: true };
}
