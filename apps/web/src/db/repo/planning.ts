/**
 * The planning structure: income sources, locations, subsections, line items, spending
 * categories and exchange rates. Milestone 1 only creates and lists them; editing,
 * archiving and the locked-field rules come with the setup screens (M2).
 */
import {
  buildAccountOpeningBalance,
  buildSubsectionOpeningBalance,
  type Cadence,
  type IsoDate,
  newId,
  today,
} from '@sfa/core';
import { and, asc, eq, isNull, max } from 'drizzle-orm';
import { db } from '@/db/client';
import {
  type ARRIVALS,
  type BEHAVIORS,
  exchangeRate,
  incomeSource,
  type LOCATION_KINDS,
  lineItem,
  location,
  type PLAN_KINDS,
  type RATE_KINDS,
  spendingCategory,
  subsection,
} from '@/db/schema';
import { RepoError, requireContext, transaction } from './context';
import { entryInserts } from './entries';
import { ensureCurrencyPools } from './pools';

// ---------------------------------------------------------------------------
// Locations

export interface NewLocation {
  name: string;
  currency: string;
  kind: (typeof LOCATION_KINDS)[number];
  selfCapCents?: number | null;
  payoffWeeks?: number | null;
  prepayCents?: number | null;
  /** What it already holds (or owes, negative) today. Written as an `opening_balance` entry. */
  openingBalanceCents?: number;
  openedOn?: IsoDate;
}

/** Adds a location. Money it already holds is written as an opening balance that waits in Unassigned. */
export async function createLocation(input: NewLocation): Promise<string> {
  const ctx = await requireContext();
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
      name: input.name,
      currency: input.currency,
      kind: input.kind,
      selfCapCents: input.selfCapCents ?? null,
      payoffWeeks: input.payoffWeeks ?? null,
      prepayCents: input.prepayCents ?? null,
    }),
    ...opening,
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

// ---------------------------------------------------------------------------
// Income sources

export interface NewIncomeSource {
  name: string;
  currency: string;
  cadence: Cadence;
  /** A date in the first planning period. */
  anchorDate: IsoDate;
  arrival?: (typeof ARRIVALS)[number];
  minExpectedCents?: number;
  isSpendingPeriodSource?: boolean;
  defaultLocationId?: string | null;
}

export async function createIncomeSource(input: NewIncomeSource): Promise<string> {
  const ctx = await requireContext();
  await ensureCurrencyPools(input.currency, ctx.householdId);
  if (input.defaultLocationId) {
    const loc = await db.select().from(location).where(eq(location.id, input.defaultLocationId)).get();
    if (!loc || loc.currency !== input.currency) {
      throw new RepoError(`The default location must be a ${input.currency} location`);
    }
  }
  const id = newId();
  await db.insert(incomeSource).values({
    id,
    householdId: ctx.householdId,
    name: input.name,
    currency: input.currency,
    cadence: input.cadence,
    anchorDate: input.anchorDate,
    arrival: input.arrival ?? 'fixed',
    minExpectedCents: input.minExpectedCents ?? 0,
    isSpendingPeriodSource: input.isSpendingPeriodSource ?? false,
    defaultLocationId: input.defaultLocationId ?? null,
  });
  return id;
}

export async function listIncomeSources() {
  const ctx = await requireContext();
  return db
    .select()
    .from(incomeSource)
    .where(and(eq(incomeSource.householdId, ctx.householdId), isNull(incomeSource.archivedAt)))
    .orderBy(asc(incomeSource.id))
    .all();
}

// ---------------------------------------------------------------------------
// Subsections

export interface NewSubsection {
  name: string;
  currency: string;
  role: 'obligatory' | 'goal';
  behavior?: (typeof BEHAVIORS)[number];
  fundedByIncomeSourceId?: string | null;
  /** Defaults to last in its income source's loop. */
  priority?: number | null;
  planKind?: (typeof PLAN_KINDS)[number];
  amountCents?: number | null;
  cadence?: Cadence | null;
  targetCents?: number | null;
  targetDate?: IsoDate | null;
  startDate?: IsoDate | null;
  paymentCurrency?: string;
  /** Money already set aside for it, moved from Unassigned as an `opening_balance` entry. */
  startingBalanceCents?: number;
  startedOn?: IsoDate;
}

export async function createSubsection(input: NewSubsection): Promise<string> {
  const ctx = await requireContext();
  const pools = await ensureCurrencyPools(input.currency, ctx.householdId);
  let priority = input.priority ?? null;
  if (input.fundedByIncomeSourceId) {
    const source = await db.select().from(incomeSource).where(eq(incomeSource.id, input.fundedByIncomeSourceId)).get();
    if (!source || source.householdId !== ctx.householdId) throw new RepoError('Unknown income source');
    if (source.currency !== input.currency) {
      throw new RepoError(`${source.name} is in ${source.currency}; it cannot fund a ${input.currency} subsection`);
    }
    if (priority === null) {
      const last = await db
        .select({ value: max(subsection.priority) })
        .from(subsection)
        .where(eq(subsection.fundedByIncomeSourceId, source.id))
        .get();
      priority = (last?.value ?? 0) + 1;
    }
  }
  const id = newId();
  const starting = input.startingBalanceCents
    ? entryInserts(
        ctx,
        buildSubsectionOpeningBalance({
          occurredOn: input.startedOn ?? today(),
          pools,
          subsectionId: id,
          amountCents: input.startingBalanceCents,
        }),
      )
    : [];
  await transaction([
    db.insert(subsection).values({
      id,
      householdId: ctx.householdId,
      name: input.name,
      currency: input.currency,
      role: input.role,
      behavior: input.behavior ?? 'accumulating',
      fundedByIncomeSourceId: input.fundedByIncomeSourceId ?? null,
      priority,
      planKind: input.planKind ?? 'none',
      amountCents: input.amountCents ?? null,
      cadence: input.cadence ?? null,
      targetCents: input.targetCents ?? null,
      targetDate: input.targetDate ?? null,
      startDate: input.startDate ?? null,
      paymentCurrency: input.paymentCurrency ?? input.currency,
    }),
    ...starting,
  ]);
  return id;
}

export async function listSubsections(filter: { currency?: string } = {}) {
  const ctx = await requireContext();
  return db
    .select()
    .from(subsection)
    .where(
      and(
        eq(subsection.householdId, ctx.householdId),
        isNull(subsection.archivedAt),
        filter.currency ? eq(subsection.currency, filter.currency) : undefined,
      ),
    )
    .orderBy(asc(subsection.priority), asc(subsection.id))
    .all();
}

// ---------------------------------------------------------------------------
// Line items, spending categories, exchange rates

export interface NewLineItem {
  subsectionId: string;
  name: string;
  estimateCents: number;
  cadence: Cadence;
  paymentCurrency?: string;
  nextDueDate?: IsoDate | null;
  /** Basis points of the bill; 10000 = 100%. */
  shareBp?: number;
}

export async function createLineItem(input: NewLineItem): Promise<string> {
  const ctx = await requireContext();
  const parent = await db.select().from(subsection).where(eq(subsection.id, input.subsectionId)).get();
  if (!parent || parent.householdId !== ctx.householdId) throw new RepoError('Unknown subsection');
  const id = newId();
  await db.insert(lineItem).values({
    id,
    householdId: ctx.householdId,
    subsectionId: input.subsectionId,
    name: input.name,
    estimateCents: input.estimateCents,
    cadence: input.cadence,
    paymentCurrency: input.paymentCurrency ?? parent.paymentCurrency,
    nextDueDate: input.nextDueDate ?? null,
    shareBp: input.shareBp ?? 10000,
  });
  return id;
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
  const id = newId();
  await db.insert(exchangeRate).values({ id, householdId: ctx.householdId, ...input });
  return id;
}
