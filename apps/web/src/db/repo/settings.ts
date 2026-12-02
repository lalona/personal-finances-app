/** Household settings, spending categories and exchange rates. */
import { type IsoDate, isIsoDate, newId, type PlanningRate, today } from '@sfa/core';
import { and, asc, desc, eq, isNull, lte, max } from 'drizzle-orm';
import { db } from '@/db/client';
import { entry, exchangeRate, household, type RATE_KINDS, spendingCategory, type WEEKS_PER_MONTH } from '@/db/schema';
import { RepoError, requireContext } from './context';
import { ensureCurrencyPools } from './pools';

export async function updateHousehold(input: {
  name: string;
  homeCurrency: string;
  weeksPerMonth: (typeof WEEKS_PER_MONTH)[number];
  weekStartsOn: number;
}): Promise<void> {
  const ctx = await requireContext();
  if (!input.name.trim()) throw new RepoError('Give the household a name');
  if (input.homeCurrency !== ctx.homeCurrency) {
    const any = await db
      .select({ id: entry.id })
      .from(entry)
      .where(eq(entry.householdId, ctx.householdId))
      .limit(1)
      .get();
    if (any) throw new RepoError('The home currency is fixed once money has been entered');
    await ensureCurrencyPools(input.homeCurrency, ctx.householdId);
  }
  await db
    .update(household)
    .set({
      name: input.name.trim(),
      homeCurrency: input.homeCurrency,
      weeksPerMonth: input.weeksPerMonth,
      weekStartsOn: input.weekStartsOn,
    })
    .where(eq(household.id, ctx.householdId));
}

export async function createSpendingCategory(name: string): Promise<string> {
  const ctx = await requireContext();
  const last = await db
    .select({ value: max(spendingCategory.sortOrder) })
    .from(spendingCategory)
    .where(eq(spendingCategory.householdId, ctx.householdId))
    .get();
  const id = newId();
  await db
    .insert(spendingCategory)
    .values({ id, householdId: ctx.householdId, name, sortOrder: (last?.value ?? 0) + 1 });
  return id;
}

export async function listSpendingCategories() {
  const ctx = await requireContext();
  return db
    .select()
    .from(spendingCategory)
    .where(and(eq(spendingCategory.householdId, ctx.householdId), isNull(spendingCategory.archivedAt)))
    .orderBy(asc(spendingCategory.sortOrder))
    .all();
}

export async function addExchangeRate(input: {
  fromCurrency: string;
  toCurrency: string;
  rateE8: number;
  kind: (typeof RATE_KINDS)[number];
  effectiveDate: IsoDate;
}): Promise<string> {
  const ctx = await requireContext();
  if (!isIsoDate(input.effectiveDate)) throw new RepoError('Choose the date the rate applies from');
  if (!Number.isSafeInteger(input.rateE8) || input.rateE8 <= 0) throw new RepoError('Enter a rate above zero');
  if (input.fromCurrency === input.toCurrency) throw new RepoError('Choose two different currencies');
  const id = newId();
  await db.insert(exchangeRate).values({ id, householdId: ctx.householdId, ...input });
  return id;
}

export type PlanningRateRow = PlanningRate & { effectiveDate: IsoDate };

/**
 * The planning rate in force on a date for each currency pair: the latest one on or before it.
 * One planning rate per pair at a time (design call 6), whichever direction it was entered in.
 */
export async function getPlanningRates(on: IsoDate = today()): Promise<PlanningRateRow[]> {
  const ctx = await requireContext();
  const rows = await db
    .select()
    .from(exchangeRate)
    .where(
      and(
        eq(exchangeRate.householdId, ctx.householdId),
        eq(exchangeRate.kind, 'planning'),
        isNull(exchangeRate.archivedAt),
        lte(exchangeRate.effectiveDate, on),
      ),
    )
    .orderBy(desc(exchangeRate.effectiveDate), desc(exchangeRate.id))
    .all();
  const seen = new Set<string>();
  const latest: PlanningRateRow[] = [];
  for (const r of rows) {
    const pair = [r.fromCurrency, r.toCurrency].sort().join('/');
    if (seen.has(pair)) continue;
    seen.add(pair);
    latest.push({
      fromCurrency: r.fromCurrency,
      toCurrency: r.toCurrency,
      rateE8: r.rateE8,
      effectiveDate: r.effectiveDate,
    });
  }
  return latest;
}
