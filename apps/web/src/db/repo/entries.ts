/**
 * Writes ledger entries. Every entry is validated by `@sfa/core` and written with its lines in
 * one transaction. Entries are never updated or deleted: `reverseEntry` cancels one and
 * `replaceEntry` is how an edit is saved (a reversal plus a new entry).
 */
import {
  buildIncome,
  buildReversal,
  type EntryDraft,
  type IsoDate,
  type LineDraft,
  newId,
  periodContaining,
  type SuggestedMove,
  suggestedMoves,
  validateEntry,
} from '@sfa/core';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '@/db/client';
import { entry, entryLine, incomeSource, loan, location, pendingMove, subsection, vLoanBalance } from '@/db/schema';
import { type HouseholdContext, type Query, RepoError, requireContext, transaction } from './context';
import { loadPlacer, type Placer } from './places';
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
  if (ctx.placed && lines.some((l) => l.subsectionId !== null && l.heldLocationId == null)) {
    throw new RepoError(`${draft.kind}: every subsection line must say which account it is held in`);
  }
  const queries: Query[] = [
    db.insert(entry).values({ id, householdId: ctx.householdId, createdBy: ctx.memberId, ...header, ...extra }),
    db.insert(entryLine).values(
      lines.map((line) => ({
        id: newId(),
        householdId: ctx.householdId,
        entryId: id,
        ...line,
        heldLocationId: line.heldLocationId ?? null,
      })),
    ),
  ];
  return queries;
}

/** Inserts suggested moves (pending until Done or Skip) for an entry written in the same batch. */
export function pendingMoveInserts(
  ctx: HouseholdContext,
  sourceEntryId: string,
  moves: readonly SuggestedMove[],
): Query[] {
  return moves
    .filter((m) => m.amountCents > 0)
    .map((m) => db.insert(pendingMove).values({ id: newId(), householdId: ctx.householdId, sourceEntryId, ...m }));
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
  const locIds = [
    ...new Set(draft.lines.flatMap((l) => [l.locationId, l.heldLocationId ?? null].filter((x): x is string => !!x))),
  ];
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
    if (line.heldLocationId) {
      const held = targets.get(line.heldLocationId);
      if (!held || held.householdId !== ctx.householdId) throw new RepoError(`Unknown location ${line.heldLocationId}`);
      if (held.currency !== line.currency) {
        throw new RepoError(`${line.currency} money cannot be held in a ${held.currency} account`);
      }
      // Moving money out of an archived account (a placement when archiving it) is allowed.
      if (held.archivedAt !== null && draft.kind !== 'reversal' && draft.kind !== 'placement') {
        throw new RepoError(`The location ${line.heldLocationId} is archived`);
      }
    }
  }
}

/** One entry to write with `writeEntries`. */
export interface DraftToWrite {
  draft: EntryDraft;
  id?: string;
  extra?: EntryExtra;
  /** Where money taken out of a subsection comes from first, when the entry has no location lines. */
  prefer?: string | null;
  /** An allocation: suggest moving each subsection's new money to its main account. */
  suggestMoves?: boolean;
  /** Moves to suggest as they are (an expense swap). */
  moves?: readonly SuggestedMove[];
}

/**
 * Writes several entries (and any extra statements) in one transaction, in order: each is
 * placed (which account each subsection line is held in, after the ones before it), validated
 * and checked. Returns the entry IDs.
 */
export async function writeEntries(
  drafts: readonly DraftToWrite[],
  extra: readonly Query[] = [],
  placer?: Placer,
): Promise<string[]> {
  const ctx = await requireContext();
  const p = placer ?? (await loadPlacer(ctx));
  const ids: string[] = [];
  const queries: Query[] = [];
  const loans = new Set<string>();
  for (const item of drafts) {
    const id = item.id ?? newId();
    validateEntry(item.draft);
    const draft = p.place(item.draft, item.prefer);
    await checkLineTargets(ctx, draft);
    queries.push(...entryInserts(ctx, draft, id, item.extra));
    if (p.placed && item.suggestMoves) queries.push(...pendingMoveInserts(ctx, id, suggestedMoves(draft, p.keptIn)));
    if (p.placed && item.moves) queries.push(...pendingMoveInserts(ctx, id, item.moves));
    if (draft.loanId) loans.add(draft.loanId);
    ids.push(id);
  }
  await transaction([...queries, ...extra, ...[...loans].map(loanClosedUpdate)]);
  return ids;
}

/** Validates and writes one entry with its lines in one transaction. Returns the entry ID. */
export async function writeEntry(
  draft: EntryDraft,
  extra: readonly Query[] = [],
  options: Omit<DraftToWrite, 'draft'> = {},
): Promise<string> {
  const [id] = await writeEntries([{ ...options, draft }], extra);
  return id as string;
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
      heldLocationId: entryLine.heldLocationId,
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
  refuseUnplacing(original);
  const already = await db.select({ id: entry.id }).from(entry).where(eq(entry.reversesEntryId, id)).get();
  if (already) throw new RepoError('This entry has already been reversed');
  return { draft: buildReversal(original), loanId: original.loanId };
}

/** Cancels an entry with a `reversal` entry that flips every line. Returns the reversal's ID. */
export async function reverseEntry(id: string): Promise<string> {
  const { draft, loanId } = await reversalOf(id);
  const loans = loanId ? [loanClosedUpdate(loanId)] : [];
  const [reversalId] = await writeEntries([{ draft }], [...(await movesAfterUndo([id])), ...loans]);
  return reversalId as string;
}

/**
 * Saves an edit: reverses the entry and writes the corrected one, in one transaction.
 * Returns the new entry's ID.
 */
export async function replaceEntry(id: string, replacement: EntryDraft, extra: EntryExtra = {}): Promise<string> {
  const { draft: reversal, loanId } = await reversalOf(id);
  const loans = loanId ? [loanClosedUpdate(loanId)] : [];
  const [, newEntryId] = await writeEntries(
    [{ draft: reversal }, { draft: replacement, extra: { ...extra, replacesEntryId: id } }],
    [...(await movesAfterUndo([id])), ...loans],
  );
  return newEntryId as string;
}

/**
 * What undoing entries does to suggested moves: moves they created are skipped, and a move
 * marked Done by one of them (its transfer) is pending again.
 */
export async function movesAfterUndo(entryIds: readonly string[]): Promise<Query[]> {
  if (entryIds.length === 0) return [];
  return [
    db
      .update(pendingMove)
      .set({ status: 'skipped' })
      .where(and(inArray(pendingMove.sourceEntryId, [...entryIds]), eq(pendingMove.status, 'pending'))),
    db
      .update(pendingMove)
      .set({ status: 'pending', resolvedEntryId: null })
      .where(inArray(pendingMove.resolvedEntryId, [...entryIds])),
  ];
}

/** The one-time placement can't be undone: that would leave money not placed again. */
export function refuseUnplacing(original: { kind: string; lines: readonly LineDraft[] }): void {
  if (original.kind === 'placement' && original.lines.some((l) => l.heldLocationId == null)) {
    throw new RepoError("Placing your money the first time can't be undone. Use Fix the split instead.");
  }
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
