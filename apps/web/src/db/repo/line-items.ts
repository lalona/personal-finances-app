/**
 * Line items: the estimated bills inside a subsection. An archived line item stops its
 * reminders and its share of the plan; its past expenses keep their `line_item_id`.
 */
import { type Cadence, type IsoDate, isIsoDate, newId } from '@sfa/core';
import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import { db } from '@/db/client';
import { entry, entryLine, lineItem, subsection } from '@/db/schema';
import { RepoError, requireContext } from './context';

export type LineItemRow = typeof lineItem.$inferSelect;

export interface LineItemInput {
  subsectionId: string;
  name: string;
  /** In the payment currency. */
  estimateCents: number;
  cadence: Cadence;
  /** Defaults to the subsection's payment currency. */
  paymentCurrency?: string;
  nextDueDate?: IsoDate | null;
  /** Basis points of the bill this subsection pays; 10000 = all of it. */
  shareBp?: number;
}

async function checkInput(householdId: string, input: LineItemInput) {
  if (!input.name.trim()) throw new RepoError('Give the bill a name');
  if (!Number.isSafeInteger(input.estimateCents) || input.estimateCents <= 0) throw new RepoError('Enter the estimate');
  const shareBp = input.shareBp ?? 10000;
  if (!Number.isInteger(shareBp) || shareBp < 1 || shareBp > 10000)
    throw new RepoError('The share must be 0.01% to 100%');
  if (input.nextDueDate && !isIsoDate(input.nextDueDate)) throw new RepoError('Next due must be a date');
  if (input.cadence === 'yearly' && !input.nextDueDate) throw new RepoError('A yearly bill needs its next due date');
  const parent = await db.select().from(subsection).where(eq(subsection.id, input.subsectionId)).get();
  if (!parent || parent.householdId !== householdId || parent.archivedAt) throw new RepoError('Unknown subsection');
  if (parent.role === 'remainder' || parent.role === 'unassigned' || parent.role === 'correction') {
    throw new RepoError('Bills belong to a subsection, not to spending money or Unassigned');
  }
  return parent;
}

/** Adds a bill. Its subsection's plan becomes "from bills". */
export async function createLineItem(input: LineItemInput): Promise<string> {
  const ctx = await requireContext();
  const parent = await checkInput(ctx.householdId, input);
  const id = newId();
  await db.batch([
    db.insert(lineItem).values({
      id,
      householdId: ctx.householdId,
      subsectionId: input.subsectionId,
      name: input.name.trim(),
      estimateCents: input.estimateCents,
      cadence: input.cadence,
      paymentCurrency: input.paymentCurrency ?? parent.paymentCurrency,
      nextDueDate: input.nextDueDate ?? null,
      shareBp: input.shareBp ?? 10000,
    }),
    db.update(subsection).set({ planKind: 'line_items' }).where(eq(subsection.id, parent.id)),
  ]);
  return id;
}

export async function getLineItem(id: string): Promise<LineItemRow> {
  const ctx = await requireContext();
  const row = await db.select().from(lineItem).where(eq(lineItem.id, id)).get();
  if (!row || row.householdId !== ctx.householdId) throw new RepoError('This bill does not exist');
  return row;
}

export async function listLineItems(subsectionId: string) {
  return db
    .select()
    .from(lineItem)
    .where(and(eq(lineItem.subsectionId, subsectionId), isNull(lineItem.archivedAt)))
    .orderBy(asc(lineItem.nextDueDate), asc(lineItem.id))
    .all();
}

/** Saves changes to a bill, including moving it to another subsection ("Belongs to"). */
export async function updateLineItem(id: string, input: LineItemInput): Promise<void> {
  const ctx = await requireContext();
  const current = await getLineItem(id);
  if (current.archivedAt) throw new RepoError('An archived bill cannot be changed');
  const parent = await checkInput(ctx.householdId, input);
  await db.batch([
    db
      .update(lineItem)
      .set({
        subsectionId: input.subsectionId,
        name: input.name.trim(),
        estimateCents: input.estimateCents,
        cadence: input.cadence,
        paymentCurrency: input.paymentCurrency ?? current.paymentCurrency,
        nextDueDate: input.nextDueDate ?? null,
        shareBp: input.shareBp ?? current.shareBp,
      })
      .where(eq(lineItem.id, id)),
    db.update(subsection).set({ planKind: 'line_items' }).where(eq(subsection.id, parent.id)),
  ]);
}

/** Stops its reminders and its share of the plan. Past payments stay in history. */
export async function archiveLineItem(id: string): Promise<void> {
  const current = await getLineItem(id);
  if (current.archivedAt) throw new RepoError('This bill is already archived');
  await db.update(lineItem).set({ archivedAt: new Date().toISOString() }).where(eq(lineItem.id, id));
}

const reversal = alias(entry, 'reversal');

/** The bill's recent payments (expense entries for it), newest first, with what was paid. */
export async function getLineItemPayments(id: string, limit = 6) {
  const item = await getLineItem(id);
  const rows = await db
    .select({
      entryId: entry.id,
      occurredOn: entry.occurredOn,
      paidCents: sql<number>`-SUM(${entryLine.amountCents})`,
      origPaidCents: sql<number | null>`-SUM(${entryLine.origAmountCents})`,
      origCurrency: sql<string | null>`MAX(${entryLine.origCurrency})`,
    })
    .from(entry)
    .innerJoin(entryLine, eq(entryLine.entryId, entry.id))
    .leftJoin(reversal, eq(reversal.reversesEntryId, entry.id))
    .where(
      and(
        eq(entry.lineItemId, id),
        eq(entry.kind, 'expense'),
        isNull(reversal.id),
        sql`${entryLine.subsectionId} IS NOT NULL`,
      ),
    )
    .groupBy(entry.id)
    .orderBy(desc(entry.occurredOn), desc(entry.id))
    .limit(limit)
    .all();
  // Compare in the bill's own currency when it was charged in another one.
  return rows.map((r) => {
    const inPaymentCurrency = r.origCurrency === item.paymentCurrency ? (r.origPaidCents ?? r.paidCents) : r.paidCents;
    const expected = Math.ceil((item.estimateCents * item.shareBp) / 10000);
    return { ...r, inPaymentCurrency, varianceCents: inPaymentCurrency - expected };
  });
}
