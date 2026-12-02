/** Locations ("accounts" in the UI): where money physically sits, one currency each. */
import { buildAccountOpeningBalance, cardStatus, type IsoDate, newId, today } from '@sfa/core';
import { and, asc, desc, eq, isNull } from 'drizzle-orm';
import { db } from '@/db/client';
import {
  incomeSource,
  type LOCATION_KINDS,
  location,
  reconciliation,
  reconciliationBalance,
  vLocationBalance,
} from '@/db/schema';
import { RepoError, requireContext, transaction } from './context';
import { entryInserts } from './entries';
import { ensureCurrencyPools } from './pools';

export type LocationRow = typeof location.$inferSelect;

export interface NewLocation {
  name: string;
  currency: string;
  kind: (typeof LOCATION_KINDS)[number];
  selfCapCents?: number | null;
  payoffWeeks?: number | null;
  prepayCents?: number | null;
  /** What it holds today (or owes, negative). Written as an `opening_balance` entry into Unassigned. */
  openingBalanceCents?: number;
  openedOn?: IsoDate;
}

/** Adds an account. Money it already holds is written as an opening balance that waits in Unassigned. */
export async function createLocation(input: NewLocation): Promise<string> {
  const ctx = await requireContext();
  if (!input.name.trim()) throw new RepoError('Give the account a name');
  const isCard = input.kind === 'credit_card';
  if (isCard && input.payoffWeeks != null && (input.payoffWeeks < 1 || input.payoffWeeks > 4)) {
    throw new RepoError('Pay it off within 1 to 4 weeks');
  }
  const pools = await ensureCurrencyPools(input.currency, ctx.householdId);
  const id = newId();
  const opening = input.openingBalanceCents
    ? entryInserts(
        ctx,
        buildAccountOpeningBalance({
          occurredOn: input.openedOn ?? today(),
          pools,
          locationId: id,
          amountCents: input.openingBalanceCents,
        }),
      )
    : [];
  await transaction([
    db.insert(location).values({
      id,
      householdId: ctx.householdId,
      name: input.name.trim(),
      currency: input.currency,
      kind: input.kind,
      selfCapCents: isCard ? (input.selfCapCents ?? null) : null,
      payoffWeeks: isCard ? (input.payoffWeeks ?? null) : null,
      prepayCents: isCard ? (input.prepayCents ?? null) : null,
    }),
    ...opening,
    // Income in this currency that has nowhere to land yet lands here (never on a card).
    ...(isCard
      ? []
      : [
          db
            .update(incomeSource)
            .set({ defaultLocationId: id })
            .where(
              and(
                eq(incomeSource.householdId, ctx.householdId),
                eq(incomeSource.currency, input.currency),
                isNull(incomeSource.defaultLocationId),
                isNull(incomeSource.archivedAt),
              ),
            ),
        ]),
  ]);
  return id;
}

export async function listLocations() {
  const ctx = await requireContext();
  return db
    .select()
    .from(location)
    .where(and(eq(location.householdId, ctx.householdId), isNull(location.archivedAt)))
    .orderBy(asc(location.id))
    .all();
}

export interface AccountSummary {
  id: string;
  name: string;
  currency: string;
  kind: LocationRow['kind'];
  balanceCents: number;
  /** Income sources that usually land here. */
  landingFor: string[];
  /** The most recent count of this account, if any. */
  lastCount: { asOf: IsoDate; differenceCents: number; status: 'matched' | 'gap_open' | 'gap_adjusted' } | null;
  card:
    | (ReturnType<typeof cardStatus> & {
        selfCapCents: number | null;
        payoffWeeks: number | null;
        prepayCents: number | null;
      })
    | null;
}

/** Every active account with its balance, last count and card status, grouped by the caller. */
export async function getAccounts(): Promise<AccountSummary[]> {
  const ctx = await requireContext();
  const rows = await db
    .select({ location, balanceCents: vLocationBalance.balanceCents })
    .from(location)
    .innerJoin(vLocationBalance, eq(vLocationBalance.locationId, location.id))
    .where(and(eq(location.householdId, ctx.householdId), isNull(location.archivedAt)))
    .orderBy(asc(location.id))
    .all();
  const sources = await db
    .select({ name: incomeSource.name, locationId: incomeSource.defaultLocationId })
    .from(incomeSource)
    .where(and(eq(incomeSource.householdId, ctx.householdId), isNull(incomeSource.archivedAt)))
    .all();
  const counts = await db
    .select({
      locationId: reconciliationBalance.locationId,
      asOf: reconciliation.asOf,
      differenceCents: reconciliationBalance.differenceCents,
      status: reconciliation.status,
    })
    .from(reconciliationBalance)
    .innerJoin(reconciliation, eq(reconciliation.id, reconciliationBalance.reconciliationId))
    .where(eq(reconciliation.householdId, ctx.householdId))
    .orderBy(desc(reconciliation.asOf), desc(reconciliation.id))
    .all();
  return rows.map(({ location: loc, balanceCents }) => {
    const count = counts.find((c) => c.locationId === loc.id);
    return {
      id: loc.id,
      name: loc.name,
      currency: loc.currency,
      kind: loc.kind,
      balanceCents,
      landingFor: sources.filter((s) => s.locationId === loc.id).map((s) => s.name),
      lastCount: count ? { asOf: count.asOf, differenceCents: count.differenceCents, status: count.status } : null,
      card:
        loc.kind === 'credit_card'
          ? {
              ...cardStatus(balanceCents, loc.selfCapCents, loc.payoffWeeks),
              selfCapCents: loc.selfCapCents,
              payoffWeeks: loc.payoffWeeks,
              prepayCents: loc.prepayCents,
            }
          : null,
    };
  });
}
