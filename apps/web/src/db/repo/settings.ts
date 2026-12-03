/** Household settings, spending categories and exchange rates. */
import { type IsoDate, isIsoDate, newId, type PlanningRate, today } from '@sfa/core';
import { and, asc, desc, eq, isNull, lte, max, ne } from 'drizzle-orm';
import { db } from '@/db/client';
import {
  entry,
  exchangeRate,
  household,
  member,
  type RATE_KINDS,
  spendingCategory,
  type WEEKS_PER_MONTH,
} from '@/db/schema';
import { RepoError, requireContext, transaction } from './context';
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

/** Whether any money has been entered; the home currency is locked from then on. */
export async function hasEntries(): Promise<boolean> {
  const ctx = await requireContext();
  const any = await db
    .select({ id: entry.id })
    .from(entry)
    .where(eq(entry.householdId, ctx.householdId))
    .limit(1)
    .get();
  return any !== undefined;
}

/** Records the account the owner signed in with for sync (`member.sync_account_id`), or clears it. */
export async function setSyncAccountId(email: string | null): Promise<void> {
  const owner = await db.select({ id: member.id }).from(member).where(eq(member.role, 'owner')).limit(1).get();
  if (!owner) return; // Not set up yet: a first sync brings the household (and its member) down.
  await db.update(member).set({ syncAccountId: email }).where(eq(member.id, owner.id));
}

async function assertUniqueCategory(householdId: string, name: string, except?: string) {
  const same = await db
    .select({ id: spendingCategory.id, name: spendingCategory.name })
    .from(spendingCategory)
    .where(
      and(
        eq(spendingCategory.householdId, householdId),
        isNull(spendingCategory.archivedAt),
        except ? ne(spendingCategory.id, except) : undefined,
      ),
    )
    .all();
  if (same.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
    throw new RepoError(`There is already a category called ${name}`);
  }
}

/** Renames a category. Past spends follow, since they point to the category, not its name. */
export async function renameSpendingCategory(id: string, name: string): Promise<void> {
  const ctx = await requireContext();
  const trimmed = name.trim();
  if (!trimmed) throw new RepoError('Give the category a name');
  await assertUniqueCategory(ctx.householdId, trimmed, id);
  await db
    .update(spendingCategory)
    .set({ name: trimmed })
    .where(and(eq(spendingCategory.id, id), eq(spendingCategory.householdId, ctx.householdId)));
}

/** Removes a category (archives it). Its spends read as Unlabeled from then on. */
export async function removeSpendingCategory(id: string): Promise<void> {
  const ctx = await requireContext();
  await db
    .update(spendingCategory)
    .set({ archivedAt: new Date().toISOString() })
    .where(and(eq(spendingCategory.id, id), eq(spendingCategory.householdId, ctx.householdId)));
}

/** Moves a category one place up or down in the list (and in the chips on Log a spend). */
export async function moveSpendingCategory(id: string, direction: -1 | 1): Promise<void> {
  const list = await listSpendingCategories();
  const from = list.findIndex((c) => c.id === id);
  const to = from + direction;
  const a = list[from];
  const b = list[to];
  if (!a || !b) return;
  await transaction([
    db.update(spendingCategory).set({ sortOrder: b.sortOrder }).where(eq(spendingCategory.id, a.id)),
    db.update(spendingCategory).set({ sortOrder: a.sortOrder }).where(eq(spendingCategory.id, b.id)),
  ]);
}

export async function createSpendingCategory(name: string): Promise<string> {
  const ctx = await requireContext();
  name = name.trim();
  if (!name) throw new RepoError('Give the category a name');
  await assertUniqueCategory(ctx.householdId, name);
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
