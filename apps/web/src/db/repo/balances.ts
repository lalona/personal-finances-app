/** Balances, always computed from entry lines by the views in schema.ts. */
import { and, asc, eq } from 'drizzle-orm';
import { db } from '@/db/client';
import { location, subsection, vCurrencyTotal, vLocationBalance, vSubsectionBalance } from '@/db/schema';
import { requireContext } from './context';

export async function getSubsectionBalances(filter: { currency?: string } = {}) {
  const ctx = await requireContext();
  return db
    .select({
      subsectionId: vSubsectionBalance.subsectionId,
      name: subsection.name,
      role: subsection.role,
      currency: vSubsectionBalance.currency,
      balanceCents: vSubsectionBalance.balanceCents,
      archivedAt: subsection.archivedAt,
    })
    .from(vSubsectionBalance)
    .innerJoin(subsection, eq(subsection.id, vSubsectionBalance.subsectionId))
    .where(
      and(
        eq(vSubsectionBalance.householdId, ctx.householdId),
        filter.currency ? eq(vSubsectionBalance.currency, filter.currency) : undefined,
      ),
    )
    .orderBy(asc(subsection.priority), asc(subsection.id))
    .all();
}

export async function getLocationBalances(filter: { currency?: string } = {}) {
  const ctx = await requireContext();
  return db
    .select({
      locationId: vLocationBalance.locationId,
      name: location.name,
      kind: location.kind,
      currency: vLocationBalance.currency,
      balanceCents: vLocationBalance.balanceCents,
      archivedAt: location.archivedAt,
    })
    .from(vLocationBalance)
    .innerJoin(location, eq(location.id, vLocationBalance.locationId))
    .where(
      and(
        eq(vLocationBalance.householdId, ctx.householdId),
        filter.currency ? eq(vLocationBalance.currency, filter.currency) : undefined,
      ),
    )
    .orderBy(asc(location.id))
    .all();
}

/** One row per currency with money in it: the sum of its location balances. */
export async function getCurrencyTotals() {
  const ctx = await requireContext();
  return db
    .select({ currency: vCurrencyTotal.currency, totalCents: vCurrencyTotal.totalCents })
    .from(vCurrencyTotal)
    .where(eq(vCurrencyTotal.householdId, ctx.householdId))
    .orderBy(asc(vCurrencyTotal.currency))
    .all();
}
