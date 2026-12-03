/**
 * Income sources. Archived, never deleted. Archiving one requires every subsection it funds
 * to get another income source of the same currency, or to be funded by hand (NULL).
 */
import { type Cadence, type IsoDate, isIsoDate, newId, periodContaining } from '@sfa/core';
import { and, asc, between, desc, eq, isNull, max, ne, sql } from 'drizzle-orm';
import { db } from '@/db/client';
import { type ARRIVALS, entry, incomeSkip, incomeSource, location, subsection } from '@/db/schema';
import { type Query, RepoError, requireContext, transaction } from './context';
import { ensureCurrencyPools, poolInserts } from './pools';

export type IncomeSourceRow = typeof incomeSource.$inferSelect;

export interface IncomeSourceInput {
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

function checkInput(input: IncomeSourceInput) {
  if (!input.name.trim()) throw new RepoError('Give the income source a name');
  if (!isIsoDate(input.anchorDate)) throw new RepoError('Pick the first planning date');
  if (
    input.minExpectedCents !== undefined &&
    (!Number.isSafeInteger(input.minExpectedCents) || input.minExpectedCents < 0)
  ) {
    throw new RepoError('The least you expect must be zero or more');
  }
}

/** The insert for a new income source and its currency's pools (for use inside a larger transaction). */
export function incomeSourceInserts(householdId: string, input: IncomeSourceInput, id: string = newId()): Query[] {
  checkInput(input);
  return [
    ...poolInserts(householdId, input.currency),
    db.insert(incomeSource).values({
      id,
      householdId,
      name: input.name.trim(),
      currency: input.currency,
      cadence: input.cadence,
      anchorDate: input.anchorDate,
      arrival: input.arrival ?? 'fixed',
      minExpectedCents: input.minExpectedCents ?? 0,
      isSpendingPeriodSource: input.isSpendingPeriodSource ?? false,
      defaultLocationId: input.defaultLocationId ?? null,
    }),
  ];
}

async function checkLocation(locationId: string | null | undefined, currency: string) {
  if (!locationId) return;
  const loc = await db.select().from(location).where(eq(location.id, locationId)).get();
  if (!loc || loc.currency !== currency || loc.archivedAt) {
    throw new RepoError(`Money from this source can only land in a ${currency} account`);
  }
}

/** Another active source already sets this currency's spending period. */
async function spendingPeriodTaken(householdId: string, currency: string, exceptId?: string) {
  const other = await db
    .select({ id: incomeSource.id, name: incomeSource.name })
    .from(incomeSource)
    .where(
      and(
        eq(incomeSource.householdId, householdId),
        eq(incomeSource.currency, currency),
        eq(incomeSource.isSpendingPeriodSource, true),
        isNull(incomeSource.archivedAt),
        exceptId ? ne(incomeSource.id, exceptId) : undefined,
      ),
    )
    .get();
  return other ?? null;
}

export async function createIncomeSource(input: IncomeSourceInput): Promise<string> {
  const ctx = await requireContext();
  checkInput(input);
  await ensureCurrencyPools(input.currency, ctx.householdId);
  await checkLocation(input.defaultLocationId, input.currency);
  if (input.isSpendingPeriodSource) {
    const taken = await spendingPeriodTaken(ctx.householdId, input.currency);
    if (taken) throw new RepoError(`${taken.name} already sets the ${input.currency} spending week`);
  }
  const id = newId();
  await transaction(incomeSourceInserts(ctx.householdId, input, id));
  return id;
}

export async function listIncomeSources(filter: { includeArchived?: boolean } = {}) {
  const ctx = await requireContext();
  return db
    .select()
    .from(incomeSource)
    .where(
      and(
        eq(incomeSource.householdId, ctx.householdId),
        filter.includeArchived ? undefined : isNull(incomeSource.archivedAt),
      ),
    )
    .orderBy(asc(incomeSource.id))
    .all();
}

export async function getIncomeSource(id: string): Promise<IncomeSourceRow> {
  const ctx = await requireContext();
  const row = await db.select().from(incomeSource).where(eq(incomeSource.id, id)).get();
  if (!row || row.householdId !== ctx.householdId) throw new RepoError('This income source does not exist');
  return row;
}

/**
 * Currency is locked once the source has logged income or funds a subsection: logged amounts
 * are in that currency, and its subsections must share it.
 */
export async function isIncomeCurrencyLocked(id: string): Promise<boolean> {
  const logged = await db.select({ id: entry.id }).from(entry).where(eq(entry.incomeSourceId, id)).limit(1).get();
  if (logged) return true;
  const funds = await db
    .select({ id: subsection.id })
    .from(subsection)
    .where(eq(subsection.fundedByIncomeSourceId, id))
    .limit(1)
    .get();
  return Boolean(funds);
}

/** Saves changes. They apply from the next planning period; logged income stays as it was. */
export async function updateIncomeSource(id: string, input: IncomeSourceInput): Promise<void> {
  const ctx = await requireContext();
  const current = await getIncomeSource(id);
  if (current.archivedAt) throw new RepoError('An archived income source cannot be changed');
  checkInput(input);
  if (input.currency !== current.currency && (await isIncomeCurrencyLocked(id))) {
    throw new RepoError('The currency is fixed once income has been logged or subsections depend on it');
  }
  await ensureCurrencyPools(input.currency, ctx.householdId);
  await checkLocation(input.defaultLocationId, input.currency);
  if (input.isSpendingPeriodSource) {
    const taken = await spendingPeriodTaken(ctx.householdId, input.currency, id);
    if (taken) throw new RepoError(`${taken.name} already sets the ${input.currency} spending week`);
  }
  await db
    .update(incomeSource)
    .set({
      name: input.name.trim(),
      currency: input.currency,
      cadence: input.cadence,
      anchorDate: input.anchorDate,
      arrival: input.arrival ?? current.arrival,
      minExpectedCents: input.minExpectedCents ?? current.minExpectedCents,
      isSpendingPeriodSource: input.isSpendingPeriodSource ?? current.isSpendingPeriodSource,
      defaultLocationId: input.defaultLocationId === undefined ? current.defaultLocationId : input.defaultLocationId,
    })
    .where(eq(incomeSource.id, id));
}

/** Where money from this source usually lands (pre-selected when logging). */
export async function setIncomeLandingLocation(id: string, locationId: string): Promise<void> {
  const current = await getIncomeSource(id);
  await checkLocation(locationId, current.currency);
  await db.update(incomeSource).set({ defaultLocationId: locationId }).where(eq(incomeSource.id, id));
}

/**
 * Stops an income: ends its reminders and allocation loop. Each subsection it funds is moved
 * to another active income source of the same currency (last in that loop), or to "funded by
 * hand" (null). Every funded subsection must be given a destination. One transaction.
 */
export async function archiveIncomeSource(id: string, reassign: Record<string, string | null>): Promise<void> {
  const ctx = await requireContext();
  const source = await getIncomeSource(id);
  if (source.archivedAt) throw new RepoError('This income source is already archived');
  const funded = await db
    .select()
    .from(subsection)
    .where(and(eq(subsection.fundedByIncomeSourceId, id), isNull(subsection.archivedAt)))
    .orderBy(asc(subsection.priority))
    .all();
  const queries: Query[] = [];
  const nextPriority = new Map<string, number>();
  for (const sub of funded) {
    if (!(sub.id in reassign)) throw new RepoError(`Choose what funds ${sub.name} from now on`);
    const target = reassign[sub.id] ?? null;
    if (target === null) {
      queries.push(
        db.update(subsection).set({ fundedByIncomeSourceId: null, priority: null }).where(eq(subsection.id, sub.id)),
      );
      continue;
    }
    if (target === id) throw new RepoError(`${sub.name} needs a different income source`);
    const other = await db.select().from(incomeSource).where(eq(incomeSource.id, target)).get();
    if (!other || other.householdId !== ctx.householdId || other.archivedAt || other.currency !== sub.currency) {
      throw new RepoError(`${sub.name} can only be funded by an active ${sub.currency} income source`);
    }
    if (!nextPriority.has(target)) {
      const last = await db
        .select({ value: max(subsection.priority) })
        .from(subsection)
        .where(and(eq(subsection.fundedByIncomeSourceId, target), isNull(subsection.archivedAt)))
        .get();
      nextPriority.set(target, (last?.value ?? 0) + 1);
    }
    const priority = nextPriority.get(target) as number;
    nextPriority.set(target, priority + 1);
    queries.push(
      db.update(subsection).set({ fundedByIncomeSourceId: target, priority }).where(eq(subsection.id, sub.id)),
    );
  }
  queries.push(db.update(incomeSource).set({ archivedAt: new Date().toISOString() }).where(eq(incomeSource.id, id)));
  await transaction(queries);
}

// ---------------------------------------------------------------------------
// "No paycheck this period"

/**
 * Marks a planning period as having no income, so it stops being due. `periodStart` must be
 * the start of one of the source's periods that has no income logged and isn't skipped yet.
 */
export async function skipIncomePeriod(incomeSourceId: string, periodStart: IsoDate): Promise<string> {
  const ctx = await requireContext();
  const source = await getIncomeSource(incomeSourceId);
  if (source.archivedAt) throw new RepoError('This income source is archived');
  const period = periodContaining(source.cadence, source.anchorDate, periodStart);
  if (period.start !== periodStart || periodStart < source.anchorDate) throw new RepoError('Not one of its periods');
  const logged = await db
    .select({ id: entry.id })
    .from(entry)
    .where(
      and(
        eq(entry.kind, 'income'),
        eq(entry.incomeSourceId, incomeSourceId),
        between(entry.planningDate, period.start, period.end),
        sql`NOT EXISTS (SELECT 1 FROM ${entry} AS r WHERE r.reverses_entry_id = ${entry.id})`,
      ),
    )
    .get();
  if (logged) throw new RepoError('This period already has its income');
  const existing = await db
    .select({ id: incomeSkip.id })
    .from(incomeSkip)
    .where(
      and(
        eq(incomeSkip.incomeSourceId, incomeSourceId),
        eq(incomeSkip.periodStart, periodStart),
        isNull(incomeSkip.archivedAt),
      ),
    )
    .get();
  if (existing) throw new RepoError('This period is already marked as no paycheck');
  const id = newId();
  await db.insert(incomeSkip).values({ id, householdId: ctx.householdId, incomeSourceId, periodStart });
  return id;
}

/** The periods marked "No paycheck", newest first. */
export async function listIncomeSkips(incomeSourceId: string) {
  return db
    .select()
    .from(incomeSkip)
    .where(and(eq(incomeSkip.incomeSourceId, incomeSourceId), isNull(incomeSkip.archivedAt)))
    .orderBy(desc(incomeSkip.periodStart))
    .all();
}

/** Undoes a "No paycheck": the period is due again. The row is archived, not deleted. */
export async function undoIncomeSkip(id: string): Promise<void> {
  const ctx = await requireContext();
  const row = await db.select().from(incomeSkip).where(eq(incomeSkip.id, id)).get();
  if (!row || row.householdId !== ctx.householdId || row.archivedAt) throw new RepoError('Unknown skipped period');
  await db.update(incomeSkip).set({ archivedAt: new Date().toISOString() }).where(eq(incomeSkip.id, id));
}
