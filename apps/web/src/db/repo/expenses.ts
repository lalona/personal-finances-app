/**
 * Expenses against a subsection (bills), and editing spends. A bill's estimate vs. actual is
 * worked out in the subsection's currency; a bill charged in another currency keeps the
 * original amount and the implied rate on its lines.
 */
import {
  advanceDueDate,
  buildAllocation,
  buildExpense,
  buildSpend,
  type Cadence,
  type EntryDraft,
  type IsoDate,
  type OriginalAmount,
  today,
} from '@sfa/core';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { db } from '@/db/client';
import { entry, lineItem, location, subsection, vSubsectionBalance } from '@/db/schema';
import { writeEntries } from './allocate';
import { type Query, RepoError, requireContext } from './context';
import { getEntry, replaceEntry, reverseEntry } from './entries';
import { ensureCurrencyPools } from './pools';

/** Something that can be paid: a bill (line item) or a subsection without bills. */
export interface Payable {
  key: string;
  subsectionId: string;
  subsectionName: string;
  lineItemId: string | null;
  name: string;
  /** The subsection's currency: what it pays in. */
  currency: string;
  /** The estimate in the currency it is charged in (the share this subsection pays), or null. */
  estimateCents: number | null;
  paymentCurrency: string;
  shareBp: number;
  cadence: Cadence | null;
  nextDueDate: IsoDate | null;
  balanceCents: number;
  passThrough: boolean;
}

/** Every bill and subsection that can be paid, the ones with a due date first (soonest first). */
export async function getPayables(): Promise<Payable[]> {
  const ctx = await requireContext();
  const [subs, items, balances] = await Promise.all([
    db
      .select()
      .from(subsection)
      .where(and(eq(subsection.householdId, ctx.householdId), isNull(subsection.archivedAt)))
      .orderBy(asc(subsection.priority), asc(subsection.id))
      .all(),
    db
      .select()
      .from(lineItem)
      .where(and(eq(lineItem.householdId, ctx.householdId), isNull(lineItem.archivedAt)))
      .orderBy(asc(lineItem.id))
      .all(),
    db.select().from(vSubsectionBalance).where(eq(vSubsectionBalance.householdId, ctx.householdId)).all(),
  ]);
  const balanceOf = new Map(balances.map((b) => [b.subsectionId, b.balanceCents]));
  const result: Payable[] = [];
  for (const s of subs) {
    if (s.role !== 'obligatory' && s.role !== 'goal') continue;
    const base = {
      subsectionId: s.id,
      subsectionName: s.name,
      currency: s.currency,
      balanceCents: balanceOf.get(s.id) ?? 0,
      passThrough: s.behavior === 'pass_through',
    };
    const own = items.filter((i) => i.subsectionId === s.id);
    if (s.planKind === 'line_items' && own.length > 0) {
      for (const i of own) {
        result.push({
          ...base,
          key: `item:${i.id}`,
          lineItemId: i.id,
          name: i.name,
          estimateCents: Math.ceil((i.estimateCents * i.shareBp) / 10000),
          paymentCurrency: i.paymentCurrency,
          shareBp: i.shareBp,
          cadence: i.cadence,
          nextDueDate: i.nextDueDate,
        });
      }
    } else {
      result.push({
        ...base,
        key: `sub:${s.id}`,
        lineItemId: null,
        name: s.name,
        estimateCents: s.planKind === 'recurring' ? s.amountCents : null,
        paymentCurrency: s.planKind === 'recurring' ? s.paymentCurrency : s.currency,
        shareBp: 10000,
        cadence: s.planKind === 'recurring' ? s.cadence : null,
        nextDueDate: s.planKind === 'recurring' ? s.nextDueDate : null,
      });
    }
  }
  const dated = result
    .filter((p) => p.nextDueDate)
    .sort((a, b) => (a.nextDueDate as string).localeCompare(b.nextDueDate as string));
  return [...dated, ...result.filter((p) => !p.nextDueDate)];
}

export interface LogExpenseInput {
  subsectionId: string;
  lineItemId?: string | null;
  locationId: string;
  /** What left the account, in the subsection's (and account's) currency. */
  amountCents: number;
  /** The bill in the currency it was charged in, when that differs. */
  original?: OriginalAmount | null;
  occurredOn: IsoDate;
  note?: string | null;
  /** Moved from spending money first, so the subsection doesn't go below zero. */
  coverFromSpendingCents?: number;
  /** A new estimate (in the bill's own currency, the whole bill), saved for next time. */
  newEstimateCents?: number | null;
}

/**
 * Pays a bill from its subsection: an `expense` entry, plus (in the same transaction) an
 * allocation from spending money when the user covers a shortfall, the bill's due date moved on
 * by its cadence, and a raised estimate when asked for.
 */
export async function logExpense(input: LogExpenseInput): Promise<string> {
  const ctx = await requireContext();
  const sub = await db.select().from(subsection).where(eq(subsection.id, input.subsectionId)).get();
  if (!sub || sub.householdId !== ctx.householdId || sub.archivedAt) throw new RepoError('Choose what you paid');
  const loc = await db.select().from(location).where(eq(location.id, input.locationId)).get();
  if (!loc || loc.householdId !== ctx.householdId) throw new RepoError('Choose where you paid from');
  if (loc.currency !== sub.currency) {
    throw new RepoError(`${sub.name} pays in ${sub.currency}; pay it from a ${sub.currency} account`);
  }
  const item = input.lineItemId
    ? await db.select().from(lineItem).where(eq(lineItem.id, input.lineItemId)).get()
    : undefined;
  if (input.lineItemId && (!item || item.subsectionId !== sub.id))
    throw new RepoError('That bill is not in this subsection');

  const drafts: EntryDraft[] = [];
  const cover = input.coverFromSpendingCents ?? 0;
  if (cover > 0) {
    const pools = await ensureCurrencyPools(sub.currency, ctx.householdId);
    drafts.push(
      buildAllocation({
        occurredOn: input.occurredOn,
        currency: sub.currency,
        fromSubsectionId: pools.remainderId,
        to: [{ subsectionId: sub.id, amountCents: cover }],
        note: `Covers ${item?.name ?? sub.name}`,
      }),
    );
  }
  drafts.push(
    buildExpense({
      occurredOn: input.occurredOn,
      currency: sub.currency,
      from: [{ subsectionId: sub.id, amountCents: input.amountCents }],
      paidWith: [{ locationId: loc.id, amountCents: input.amountCents }],
      lineItemId: item?.id ?? null,
      original: input.original ?? null,
      note: input.note ?? null,
    }),
  );

  const updates: Query[] = [];
  const newEstimate = input.newEstimateCents ?? null;
  if (item) {
    const set: Partial<typeof lineItem.$inferInsert> = {};
    if (item.nextDueDate) set.nextDueDate = advanceDueDate(item.nextDueDate, item.cadence);
    if (newEstimate !== null && newEstimate > 0) set.estimateCents = newEstimate;
    if (Object.keys(set).length > 0) updates.push(db.update(lineItem).set(set).where(eq(lineItem.id, item.id)));
  } else if (sub.planKind === 'recurring') {
    const set: Partial<typeof subsection.$inferInsert> = {};
    if (sub.nextDueDate && sub.cadence) set.nextDueDate = advanceDueDate(sub.nextDueDate, sub.cadence);
    if (newEstimate !== null && newEstimate > 0) set.amountCents = newEstimate;
    if (Object.keys(set).length > 0) updates.push(db.update(subsection).set(set).where(eq(subsection.id, sub.id)));
  }
  const ids = await writeEntries(
    drafts.map((draft) => ({ draft })),
    updates,
  );
  return ids[ids.length - 1] as string;
}

// ---------------------------------------------------------------------------
// Spends: editing looks like a normal edit; underneath it is a reversal plus a new entry.

export interface SpendInput {
  locationId: string;
  amountCents: number;
  occurredOn: IsoDate;
  spendingCategoryId?: string | null;
  note?: string | null;
}

async function spendEntry(id: string) {
  const ctx = await requireContext();
  const row = await getEntry(id);
  if (!row || row.householdId !== ctx.householdId || row.kind !== 'expense') throw new RepoError('Unknown spend');
  const reversed = await db.select({ id: entry.id }).from(entry).where(eq(entry.reversesEntryId, id)).get();
  if (reversed) throw new RepoError('This spend was already changed or deleted');
  return row;
}

export async function editSpend(id: string, input: SpendInput): Promise<string> {
  await spendEntry(id);
  const loc = await db.select().from(location).where(eq(location.id, input.locationId)).get();
  if (!loc) throw new RepoError('Choose what you paid with');
  const pools = await ensureCurrencyPools(loc.currency);
  return replaceEntry(id, buildSpend({ ...input, occurredOn: input.occurredOn ?? today(), pools }));
}

export async function deleteSpend(id: string): Promise<string> {
  await spendEntry(id);
  return reverseEntry(id);
}
