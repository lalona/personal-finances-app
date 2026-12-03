/**
 * Suggested moves (plan/money-locations.md, "Allocating a paycheck"): after an allocation or an
 * expense swap, each subsection whose money sits outside its main account gets a move. Home and
 * Allocate show them until each is marked Done (a transfer) or Skip.
 */
import { buildTransfer, type IsoDate, newId, today } from '@sfa/core';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { db } from '@/db/client';
import { entry, incomeSource, location, pendingMove, subsection } from '@/db/schema';
import { RepoError, requireContext } from './context';
import { writeEntry } from './entries';

export interface PendingMoveRow {
  id: string;
  subsectionId: string;
  subsectionName: string;
  fromLocationId: string;
  fromName: string;
  toLocationId: string;
  toName: string;
  currency: string;
  amountCents: number;
  /** What created it: "weekly paycheck, Nov 30", or "Vet visit". */
  sourceLabel: string;
  sourceEntryId: string;
}

/** A group of moves between the same two accounts ("Move $154.65 to Savings"). */
export interface PendingMoveGroup {
  key: string;
  fromLocationId: string;
  fromName: string;
  toLocationId: string;
  toName: string;
  currency: string;
  totalCents: number;
  sourceLabel: string;
  moves: PendingMoveRow[];
}

const SHORT = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const shortDate = (iso: string) => SHORT.format(new Date(`${iso}T00:00:00Z`));

/** Pending moves, oldest first; only those whose source entry is in `entryIds` when given. */
export async function getPendingMoves(filter: { entryIds?: readonly string[] } = {}): Promise<PendingMoveRow[]> {
  const ctx = await requireContext();
  const rows = await db
    .select()
    .from(pendingMove)
    .where(
      and(
        eq(pendingMove.householdId, ctx.householdId),
        eq(pendingMove.status, 'pending'),
        filter.entryIds ? inArray(pendingMove.sourceEntryId, [...filter.entryIds]) : undefined,
      ),
    )
    .orderBy(asc(pendingMove.id))
    .all();
  if (rows.length === 0) return [];
  const [subs, locs, sources, entries] = await Promise.all([
    db.select().from(subsection).where(eq(subsection.householdId, ctx.householdId)).all(),
    db.select().from(location).where(eq(location.householdId, ctx.householdId)).all(),
    db.select().from(incomeSource).where(eq(incomeSource.householdId, ctx.householdId)).all(),
    db
      .select()
      .from(entry)
      .where(
        inArray(
          entry.id,
          rows.map((r) => r.sourceEntryId),
        ),
      )
      .all(),
  ]);
  const parents = await db
    .select()
    .from(entry)
    .where(
      inArray(
        entry.id,
        entries.map((e) => e.parentEntryId ?? e.id),
      ),
    )
    .all();
  const subName = (id: string) => {
    const s = subs.find((x) => x.id === id);
    if (!s) return '';
    return s.role === 'remainder' ? 'Spending money' : s.role === 'unassigned' ? 'Unassigned' : s.name;
  };
  const locName = (id: string) => locs.find((l) => l.id === id)?.name ?? '';
  const label = (sourceEntryId: string) => {
    const e = entries.find((x) => x.id === sourceEntryId);
    if (!e) return '';
    const parent = parents.find((p) => p.id === e.parentEntryId);
    const source = sources.find((s) => s.id === (parent?.incomeSourceId ?? e.incomeSourceId));
    if (source) return `${source.name.toLowerCase()}, ${shortDate(parent?.occurredOn ?? e.occurredOn)}`;
    return `${e.note ?? 'Moved'}, ${shortDate(e.occurredOn)}`;
  };
  return rows.map((r) => ({
    id: r.id,
    subsectionId: r.subsectionId,
    subsectionName: subName(r.subsectionId),
    fromLocationId: r.fromLocationId,
    fromName: locName(r.fromLocationId),
    toLocationId: r.toLocationId,
    toName: locName(r.toLocationId),
    currency: subs.find((s) => s.id === r.subsectionId)?.currency ?? '',
    amountCents: r.amountCents,
    sourceLabel: label(r.sourceEntryId),
    sourceEntryId: r.sourceEntryId,
  }));
}

/** Groups moves by from and to account, in the order they were first suggested. */
export function groupPendingMoves(moves: readonly PendingMoveRow[]): PendingMoveGroup[] {
  const groups: PendingMoveGroup[] = [];
  for (const m of moves) {
    const key = `${m.fromLocationId}>${m.toLocationId}`;
    let g = groups.find((x) => x.key === key);
    if (!g) {
      g = {
        key,
        fromLocationId: m.fromLocationId,
        fromName: m.fromName,
        toLocationId: m.toLocationId,
        toName: m.toName,
        currency: m.currency,
        totalCents: 0,
        sourceLabel: m.sourceLabel,
        moves: [],
      };
      groups.push(g);
    }
    g.moves.push(m);
    g.totalCents += m.amountCents;
  }
  return groups;
}

async function pending(id: string) {
  const ctx = await requireContext();
  const row = await db.select().from(pendingMove).where(eq(pendingMove.id, id)).get();
  if (!row || row.householdId !== ctx.householdId) throw new RepoError('Unknown move');
  if (row.status !== 'pending') throw new RepoError('This move was already marked done or skipped');
  return row;
}

/**
 * Done: the money was moved at the bank. Writes a transfer of the subsection's money from one
 * account to the other. A smaller amount leaves the rest pending as a new move.
 */
export async function markMoveDone(
  id: string,
  input: { amountCents?: number; occurredOn?: IsoDate } = {},
): Promise<string> {
  const ctx = await requireContext();
  const row = await pending(id);
  const amount = input.amountCents ?? row.amountCents;
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new RepoError('Enter how much you moved');
  if (amount > row.amountCents) throw new RepoError('That is more than this move');
  const from = await db.select().from(location).where(eq(location.id, row.fromLocationId)).get();
  if (!from) throw new RepoError('Unknown account');
  const transferId = newId();
  const updates = [
    db
      .update(pendingMove)
      .set({ status: 'done', amountCents: amount, resolvedEntryId: transferId })
      .where(eq(pendingMove.id, id)),
    ...(amount < row.amountCents
      ? [
          db.insert(pendingMove).values({
            id: newId(),
            householdId: ctx.householdId,
            sourceEntryId: row.sourceEntryId,
            subsectionId: row.subsectionId,
            fromLocationId: row.fromLocationId,
            toLocationId: row.toLocationId,
            amountCents: row.amountCents - amount,
          }),
        ]
      : []),
  ];
  await writeEntry(
    buildTransfer({
      occurredOn: input.occurredOn ?? today(),
      currency: from.currency,
      fromLocationId: row.fromLocationId,
      toLocationId: row.toLocationId,
      amountCents: amount,
      parts: [{ subsectionId: row.subsectionId, amountCents: amount }],
      note: 'Suggested move',
    }),
    updates,
    { id: transferId },
  );
  return transferId;
}

/** Skip: the money stays where it is (the subsection then shows it as out of place). */
export async function skipMove(id: string): Promise<void> {
  await pending(id);
  await db.update(pendingMove).set({ status: 'skipped' }).where(eq(pendingMove.id, id));
}
