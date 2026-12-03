/**
 * Writes ledger entries. Every entry is validated by `@sfa/core` and written with its lines in
 * one transaction. Entries are never updated or deleted: `reverseEntry` cancels one and
 * `replaceEntry` is how an edit is saved (a reversal plus a new entry).
 */
import {
  buildIncome,
  buildReversal,
  buildSpend,
  type EntryDraft,
  type IsoDate,
  type LineDraft,
  newId,
  type OriginalAmount,
  periodContaining,
  validateEntry,
} from '@sfa/core';
import { asc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '@/db/client';
import { entry, entryLine, incomeSource, loan, location, subsection, vLoanBalance } from '@/db/schema';
import { type HouseholdContext, type Query, RepoError, requireContext, transaction } from './context';
import { ensureCurrencyPools } from './pools';

/** Header columns the app sets that are not part of a core draft. */
export interface EntryExtra {
  /** An edit: the entry this one corrects. */
  replacesEntryId?: string | null;
  /** A bill payment: the estimate when it was paid. */
  estimateCents?: number | null;
  /** A bill payment's side effects, put back by undo (see `undoEntry`). */
  previousDueDate?: string | null;
  previousEstimateCents?: number | null;
  raisedEstimateCents?: number | null;
}

/** The insert statements for one entry and its lines. */
export function entryInserts(
  ctx: HouseholdContext,
  draft: EntryDraft,
  id: string = newId(),
  extra: EntryExtra = {},
): Query[] {
  const { lines, ...header } = draft;
  const queries: Query[] = [
    db.insert(entry).values({ id, householdId: ctx.householdId, createdBy: ctx.memberId, ...header, ...extra }),
    db
      .insert(entryLine)
      .values(lines.map((line) => ({ id: newId(), householdId: ctx.householdId, entryId: id, ...line }))),
  ];
  return queries;
}

/** Sets or clears `loan.closed_at` from the loan's balance after the other statements in a batch. */
export function loanClosedUpdate(loanId: string): Query {
  const now = new Date().toISOString();
  return db
    .update(loan)
    .set({
      closedAt: sql`CASE WHEN (SELECT ${vLoanBalance.balanceCents} FROM ${vLoanBalance} WHERE ${vLoanBalance.loanId} = ${loanId}) <= 0 THEN COALESCE(${loan.closedAt}, ${now}) ELSE NULL END`,
    })
    .where(eq(loan.id, loanId));
}

/**
 * Checks what core cannot see: every subsection and location exists in this household, each
 * line's currency is its subsection's or location's currency, and nothing new is written to
 * an archived row (reversals may still cancel lines on one).
 */
export async function checkLineTargets(ctx: HouseholdContext, draft: EntryDraft): Promise<void> {
  const subIds = [...new Set(draft.lines.flatMap((l) => (l.subsectionId ? [l.subsectionId] : [])))];
  const locIds = [...new Set(draft.lines.flatMap((l) => (l.locationId ? [l.locationId] : [])))];
  const targets = new Map<string, { householdId: string; currency: string; archivedAt: string | null }>();
  if (subIds.length > 0) {
    const rows = await db
      .select({
        id: subsection.id,
        householdId: subsection.householdId,
        currency: subsection.currency,
        archivedAt: subsection.archivedAt,
      })
      .from(subsection)
      .where(inArray(subsection.id, subIds))
      .all();
    for (const row of rows) targets.set(row.id, row);
  }
  if (locIds.length > 0) {
    const rows = await db
      .select({
        id: location.id,
        householdId: location.householdId,
        currency: location.currency,
        archivedAt: location.archivedAt,
      })
      .from(location)
      .where(inArray(location.id, locIds))
      .all();
    for (const row of rows) targets.set(row.id, row);
  }
  for (const line of draft.lines) {
    const id = (line.subsectionId ?? line.locationId) as string;
    const what = line.subsectionId ? 'subsection' : 'location';
    const target = targets.get(id);
    if (!target || target.householdId !== ctx.householdId) throw new RepoError(`Unknown ${what} ${id}`);
    if (target.currency !== line.currency) {
      throw new RepoError(`A ${line.currency} line cannot go on a ${target.currency} ${what}`);
    }
    if (target.archivedAt !== null && draft.kind !== 'reversal') {
      throw new RepoError(`The ${what} ${id} is archived`);
    }
  }
}

/** Validates and writes one entry with its lines in one transaction. Returns the entry ID. */
export async function writeEntry(draft: EntryDraft, extra: readonly Query[] = []): Promise<string> {
  const ctx = await requireContext();
  validateEntry(draft);
  await checkLineTargets(ctx, draft);
  const id = newId();
  const loanUpdate = draft.loanId ? [loanClosedUpdate(draft.loanId)] : [];
  await transaction([...entryInserts(ctx, draft, id), ...extra, ...loanUpdate]);
  return id;
}

export type EntryRow = typeof entry.$inferSelect;
export type EntryWithLines = EntryRow & { lines: LineDraft[] };

export async function getEntry(id: string): Promise<EntryWithLines | undefined> {
  const header = await db.select().from(entry).where(eq(entry.id, id)).get();
  if (!header) return undefined;
  const lines = await db
    .select({
      subsectionId: entryLine.subsectionId,
      locationId: entryLine.locationId,
      currency: entryLine.currency,
      amountCents: entryLine.amountCents,
      origAmountCents: entryLine.origAmountCents,
      origCurrency: entryLine.origCurrency,
      rateE8: entryLine.rateE8,
    })
    .from(entryLine)
    .where(eq(entryLine.entryId, id))
    .orderBy(asc(entryLine.id))
    .all();
  return { ...header, lines };
}

async function reversalOf(id: string): Promise<{ draft: EntryDraft; loanId: string | null }> {
  const original = await getEntry(id);
  if (!original) throw new RepoError(`Unknown entry ${id}`);
  const already = await db.select({ id: entry.id }).from(entry).where(eq(entry.reversesEntryId, id)).get();
  if (already) throw new RepoError('This entry has already been reversed');
  return { draft: buildReversal(original), loanId: original.loanId };
}

/** Cancels an entry with a `reversal` entry that flips every line. Returns the reversal's ID. */
export async function reverseEntry(id: string): Promise<string> {
  const ctx = await requireContext();
  const { draft, loanId } = await reversalOf(id);
  await checkLineTargets(ctx, draft);
  const reversalId = newId();
  await transaction([...entryInserts(ctx, draft, reversalId), ...(loanId ? [loanClosedUpdate(loanId)] : [])]);
  return reversalId;
}

/**
 * Saves an edit: reverses the entry and writes the corrected one, in one transaction.
 * Returns the new entry's ID.
 */
export async function replaceEntry(id: string, replacement: EntryDraft, extra: EntryExtra = {}): Promise<string> {
  const ctx = await requireContext();
  const { draft: reversal, loanId } = await reversalOf(id);
  validateEntry(replacement);
  await checkLineTargets(ctx, reversal);
  await checkLineTargets(ctx, replacement);
  const newEntryId = newId();
  const loans = [...new Set([loanId, replacement.loanId].filter((l): l is string => l !== null))];
  await transaction([
    ...entryInserts(ctx, reversal),
    ...entryInserts(ctx, replacement, newEntryId, { ...extra, replacesEntryId: id }),
    ...loans.map(loanClosedUpdate),
  ]);
  return newEntryId;
}

async function locationCurrency(locationId: string): Promise<string> {
  const row = await db.select({ currency: location.currency }).from(location).where(eq(location.id, locationId)).get();
  if (!row) throw new RepoError(`Unknown location ${locationId}`);
  return row.currency;
}

/**
 * Logs money received into a location. With an income source it becomes spending money and
 * its planning date defaults to the start of the cadence period the received date falls in;
 * without one it is an unexpected inflow and waits in Unassigned.
 */
export async function logIncome(input: {
  locationId: string;
  amountCents: number;
  occurredOn: IsoDate;
  incomeSourceId?: string | null;
  planningDate?: IsoDate | null;
  note?: string | null;
}): Promise<string> {
  const currency = await locationCurrency(input.locationId);
  let planningDate = input.planningDate ?? null;
  if (input.incomeSourceId) {
    const source = await db.select().from(incomeSource).where(eq(incomeSource.id, input.incomeSourceId)).get();
    if (!source) throw new RepoError(`Unknown income source ${input.incomeSourceId}`);
    if (source.currency !== currency) {
      throw new RepoError(`${source.name} is in ${source.currency}; it cannot land in a ${currency} location`);
    }
    planningDate ??= periodContaining(source.cadence, source.anchorDate, input.occurredOn).start;
  }
  const pools = await ensureCurrencyPools(currency);
  return writeEntry(
    buildIncome({
      occurredOn: input.occurredOn,
      pools,
      locationId: input.locationId,
      amountCents: input.amountCents,
      incomeSourceId: input.incomeSourceId ?? null,
      planningDate,
      note: input.note ?? null,
    }),
  );
}

/** Logs a spend from spending money, paid from a location. */
export async function logSpend(input: {
  locationId: string;
  amountCents: number;
  occurredOn: IsoDate;
  spendingCategoryId?: string | null;
  note?: string | null;
  original?: OriginalAmount | null;
}): Promise<string> {
  const currency = await locationCurrency(input.locationId);
  const pools = await ensureCurrencyPools(currency);
  return writeEntry(buildSpend({ ...input, pools }));
}
