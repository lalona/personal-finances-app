/**
 * Every currency in use has two system subsections: `remainder` ("spending money") and
 * `unassigned`. They are created the first time a currency is used and never archived.
 * M14: a third, `correction` ("Corrections"), is created the first time a correction is saved.
 */
import { type CurrencyPools, newId } from '@sfa/core';
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '@/db/client';
import { subsection } from '@/db/schema';
import { type Query, RepoError, requireContext, transaction } from './context';

export const POOL_NAMES = { remainder: 'Spending money', unassigned: 'Unassigned', correction: 'Corrections' } as const;

/** Inserts for a currency's two pools; existing ones are left alone. */
export function poolInserts(householdId: string, currency: string): Query[] {
  return (['remainder', 'unassigned'] as const).map((role) =>
    db
      .insert(subsection)
      .values({
        id: newId(),
        householdId,
        name: POOL_NAMES[role],
        currency,
        role,
        behavior: 'accumulating',
        planKind: 'none',
        paymentCurrency: currency,
      })
      .onConflictDoNothing(),
  );
}

/** The currency's pools, or null when the currency hasn't been used yet. */
export async function getCurrencyPools(currency: string, householdId?: string): Promise<CurrencyPools | null> {
  const household = householdId ?? (await requireContext()).householdId;
  const rows = await db
    .select({ id: subsection.id, role: subsection.role })
    .from(subsection)
    .where(
      and(
        eq(subsection.householdId, household),
        eq(subsection.currency, currency),
        inArray(subsection.role, ['remainder', 'unassigned']),
      ),
    )
    .all();
  const remainderId = rows.find((r) => r.role === 'remainder')?.id;
  const unassignedId = rows.find((r) => r.role === 'unassigned')?.id;
  return remainderId && unassignedId ? { currency, remainderId, unassignedId } : null;
}

/** The currency's pools, creating them if this is the first time the currency is used. */
export async function ensureCurrencyPools(currency: string, householdId?: string): Promise<CurrencyPools> {
  if (!/^[A-Z]{3}$/.test(currency)) throw new RepoError(`Not an ISO 4217 currency code: ${currency}`);
  const household = householdId ?? (await requireContext()).householdId;
  const existing = await getCurrencyPools(currency, household);
  if (existing) return existing;
  await transaction(poolInserts(household, currency));
  const created = await getCurrencyPools(currency, household);
  if (!created) throw new RepoError(`Could not create the ${currency} pools`);
  return created;
}

/** M14: the currency's Corrections pool, or null when no correction was saved in it yet. */
export async function getCorrectionPoolId(currency: string, householdId?: string): Promise<string | null> {
  const household = householdId ?? (await requireContext()).householdId;
  const row = await db
    .select({ id: subsection.id })
    .from(subsection)
    .where(
      and(eq(subsection.householdId, household), eq(subsection.currency, currency), eq(subsection.role, 'correction')),
    )
    .get();
  return row?.id ?? null;
}

/**
 * M14: the currency's Corrections pool, created the first time it's needed. Corrections hold
 * differences the user hasn't explained yet; they can be negative.
 */
export async function ensureCorrectionPool(currency: string, householdId?: string): Promise<string> {
  const household = householdId ?? (await requireContext()).householdId;
  await ensureCurrencyPools(currency, household);
  const existing = await getCorrectionPoolId(currency, household);
  if (existing) return existing;
  await transaction([
    db
      .insert(subsection)
      .values({
        id: newId(),
        householdId: household,
        name: POOL_NAMES.correction,
        currency,
        role: 'correction',
        behavior: 'accumulating',
        planKind: 'none',
        paymentCurrency: currency,
      })
      .onConflictDoNothing(),
  ]);
  const created = await getCorrectionPoolId(currency, household);
  if (!created) throw new RepoError(`Could not create the ${currency} Corrections pool`);
  return created;
}
