/**
 * Expenses against a subsection (bills), and editing spends. A bill's estimate vs. actual is
 * worked out in the subsection's currency; a bill charged in another currency keeps the
 * original amount and the implied rate on its lines.
 */
import {
  advanceDueDate,
  buildAllocation,
  buildExpense,
  buildIncome,
  buildPlacement,
  buildSpend,
  buildTransfer,
  type Cadence,
  type EntryDraft,
  estimateInCurrency,
  type IsoDate,
  newId,
  type OriginalAmount,
  planShortfall,
  type ShortfallPlan,
  type TransferPart,
  today,
} from '@sfa/core';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { db } from '@/db/client';
import { entry, lineItem, location, subsection, vSubsectionBalance } from '@/db/schema';
import { type HouseholdContext, type Query, RepoError, requireContext } from './context';
import { type DraftToWrite, type EntryExtra, getEntry, replaceEntry, reverseEntry, writeEntries } from './entries';
import { defaultTransferParts } from './moves';
import { loadShares } from './places';
import { ensureCurrencyPools } from './pools';
import { getPlanningRates } from './settings';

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

/**
 * What Log expense pays when opened from a subsection's screen (`pay=` on Expense): its bill due
 * soonest, else its first bill, else the subsection itself. Null when Expense can't pay it
 * (spending money, Unassigned, Corrections). `payables` is `getPayables()`, soonest due first.
 */
export function payKeyForSubsection(payables: readonly Payable[], subsectionId: string): string | null {
  return payables.find((p) => p.subsectionId === subsectionId)?.key ?? null;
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
  /**
   * The subsection has too little in the paying account: take the rest from its money in other
   * accounts (the swap in `getShortfall`), in the same transaction.
   */
  takeFromOtherAccounts?: boolean;
}

export interface Shortfall {
  plan: ShortfallPlan;
  subsectionName: string;
  locationName: string;
  /** Account and subsection names by ID, for the sheet. */
  names: Record<string, string>;
}

/**
 * Paying `amountCents` for a subsection (spending money for a spend) from an account where it
 * has too little: what the swap would be, or null when there is nothing to swap (it has enough
 * there, the account is a card, it has no money elsewhere, or money isn't placed yet). Throws
 * when the account itself doesn't hold enough.
 */
export async function getShortfall(input: {
  subsectionId: string;
  locationId: string;
  amountCents: number;
}): Promise<Shortfall | null> {
  const ctx = await requireContext();
  if (!ctx.placed || input.amountCents <= 0) return null;
  const [sub, loc] = await Promise.all([
    db.select().from(subsection).where(eq(subsection.id, input.subsectionId)).get(),
    db.select().from(location).where(eq(location.id, input.locationId)).get(),
  ]);
  if (!sub || !loc || loc.kind === 'credit_card' || loc.currency !== sub.currency) return null;
  const plan = await shortfallPlan(ctx, sub.id, sub.currency, loc.id, input.amountCents);
  if (!plan) return null;
  const [subs, locs] = await Promise.all([
    db
      .select({ id: subsection.id, name: subsection.name })
      .from(subsection)
      .where(eq(subsection.householdId, ctx.householdId))
      .all(),
    db
      .select({ id: location.id, name: location.name })
      .from(location)
      .where(eq(location.householdId, ctx.householdId))
      .all(),
  ]);
  const names = Object.fromEntries([...subs, ...locs].map((r) => [r.id, r.name]));
  return { plan, subsectionName: sub.name, locationName: loc.name, names };
}

async function shortfallPlan(
  ctx: HouseholdContext,
  subsectionId: string,
  currency: string,
  locationId: string,
  amountCents: number,
): Promise<ShortfallPlan | null> {
  const pools = await ensureCurrencyPools(currency, ctx.householdId);
  try {
    return planShortfall({
      subsectionId,
      currency,
      locationId,
      amountCents,
      shares: await loadShares(ctx.householdId),
      remainderId: pools.remainderId,
    });
  } catch (error) {
    throw new RepoError((error as Error).message);
  }
}

/** The swap that goes with an expense when the user takes the rest from other accounts. */
async function swapFor(
  ctx: HouseholdContext,
  input: { subsectionId: string; currency: string; locationId: string; amountCents: number; occurredOn: IsoDate },
  expenseId: string,
): Promise<DraftToWrite | null> {
  if (!ctx.placed) return null;
  const loc = await db.select().from(location).where(eq(location.id, input.locationId)).get();
  if (!loc || loc.kind === 'credit_card') return null;
  const plan = await shortfallPlan(ctx, input.subsectionId, input.currency, input.locationId, input.amountCents);
  if (!plan) return null;
  const draft = buildPlacement({ occurredOn: input.occurredOn, lines: plan.lines, note: 'Taken from other accounts' });
  return { draft: { ...draft, parentEntryId: expenseId }, moves: plan.moves };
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

  const expenseId = newId();
  const expense = buildExpense({
    occurredOn: input.occurredOn,
    currency: sub.currency,
    from: [{ subsectionId: sub.id, amountCents: input.amountCents }],
    paidWith: [{ locationId: loc.id, amountCents: input.amountCents }],
    lineItemId: item?.id ?? null,
    original: input.original ?? null,
    note: input.note ?? null,
  });
  // The cover is the expense's child, so undoing the bill undoes it too. Written after the
  // expense (foreign keys); both are in the same transaction and the same spending period.
  const cover = input.coverFromSpendingCents ?? 0;
  const coverDraft: EntryDraft | null =
    cover > 0
      ? buildAllocation({
          occurredOn: input.occurredOn,
          currency: sub.currency,
          fromSubsectionId: (await ensureCurrencyPools(sub.currency, ctx.householdId)).remainderId,
          to: [{ subsectionId: sub.id, amountCents: cover }],
          parentEntryId: expenseId,
          note: `Covers ${item?.name ?? sub.name}`,
        })
      : null;
  const swap = input.takeFromOtherAccounts
    ? await swapFor(
        ctx,
        {
          subsectionId: sub.id,
          currency: sub.currency,
          locationId: loc.id,
          amountCents: input.amountCents,
          occurredOn: input.occurredOn,
        },
        expenseId,
      )
    : null;

  // The bill's due date moves on and its estimate may be raised; the entry keeps the values
  // from before, so undo can put them back.
  const updates: Query[] = [];
  const sideEffects: EntryExtra = {};
  const newEstimate = input.newEstimateCents ?? null;
  const raise = newEstimate !== null && newEstimate > 0;
  if (item) {
    const set: Partial<typeof lineItem.$inferInsert> = {};
    if (item.nextDueDate) {
      set.nextDueDate = advanceDueDate(item.nextDueDate, item.cadence);
      sideEffects.previousDueDate = item.nextDueDate;
    }
    if (raise) {
      set.estimateCents = newEstimate;
      sideEffects.previousEstimateCents = item.estimateCents;
      sideEffects.raisedEstimateCents = newEstimate;
    }
    if (Object.keys(set).length > 0) updates.push(db.update(lineItem).set(set).where(eq(lineItem.id, item.id)));
  } else if (sub.planKind === 'recurring') {
    const set: Partial<typeof subsection.$inferInsert> = {};
    if (sub.nextDueDate && sub.cadence) {
      set.nextDueDate = advanceDueDate(sub.nextDueDate, sub.cadence);
      sideEffects.previousDueDate = sub.nextDueDate;
    }
    if (raise && sub.amountCents !== null) {
      set.amountCents = newEstimate;
      sideEffects.previousEstimateCents = sub.amountCents;
      sideEffects.raisedEstimateCents = newEstimate;
    }
    if (Object.keys(set).length > 0) updates.push(db.update(subsection).set(set).where(eq(subsection.id, sub.id)));
  }
  // The estimate in force when paid, so the monthly review can compare even after it is raised.
  let estimateCents: number | null = null;
  if (item) {
    const rates = await getPlanningRates(input.occurredOn);
    try {
      estimateCents = estimateInCurrency(item.estimateCents, item.paymentCurrency, sub.currency, rates, item.shareBp);
    } catch {
      estimateCents = null;
    }
  } else if (sub.planKind === 'recurring' && sub.amountCents !== null) {
    const rates = await getPlanningRates(input.occurredOn);
    try {
      estimateCents = estimateInCurrency(sub.amountCents, sub.paymentCurrency, sub.currency, rates);
    } catch {
      estimateCents = null;
    }
  }
  await writeEntries(
    [
      { draft: expense, id: expenseId, extra: { estimateCents, ...sideEffects } },
      ...(swap ? [swap] : []),
      // The cover comes out of spending money's share in the paying account.
      ...(coverDraft ? [{ draft: coverDraft, prefer: loc.id }] : []),
    ],
    updates,
  );
  return expenseId;
}

/** Logs a spend from spending money, paid from a location. */
export async function logSpend(input: {
  locationId: string;
  amountCents: number;
  occurredOn: IsoDate;
  spendingCategoryId?: string | null;
  note?: string | null;
  original?: OriginalAmount | null;
  /** Spending money has too little in this account: take the rest from its money in other accounts. */
  takeFromOtherAccounts?: boolean;
}): Promise<string> {
  const ctx = await requireContext();
  const loc = await db.select().from(location).where(eq(location.id, input.locationId)).get();
  if (!loc || loc.householdId !== ctx.householdId) throw new RepoError(`Unknown location ${input.locationId}`);
  const pools = await ensureCurrencyPools(loc.currency, ctx.householdId);
  const { takeFromOtherAccounts, ...spend } = input;
  const id = newId();
  const swap = takeFromOtherAccounts
    ? await swapFor(
        ctx,
        {
          subsectionId: pools.remainderId,
          currency: loc.currency,
          locationId: loc.id,
          amountCents: input.amountCents,
          occurredOn: input.occurredOn,
        },
        id,
      )
    : null;
  await writeEntries([{ draft: buildSpend({ ...spend, pools }), id }, ...(swap ? [swap] : [])]);
  return id;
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

/** The entry being edited: still in force and of the expected kind. */
async function editable(id: string, kinds: readonly string[]) {
  const ctx = await requireContext();
  const row = await getEntry(id);
  if (!row || row.householdId !== ctx.householdId || !kinds.includes(row.kind)) throw new RepoError('Unknown entry');
  const reversed = await db.select({ id: entry.id }).from(entry).where(eq(entry.reversesEntryId, id)).get();
  if (reversed) throw new RepoError('This entry was already changed or undone');
  return row;
}

/**
 * Edits a bill payment: same bill, new amount, account, date or note. Its side effects (the due
 * date moved on, a raised estimate, a cover from spending money) stay as they are; the estimate
 * it was compared with is kept.
 */
export async function editExpense(
  id: string,
  input: {
    locationId: string;
    amountCents: number;
    original?: OriginalAmount | null;
    occurredOn: IsoDate;
    note?: string | null;
  },
): Promise<string> {
  const row = await editable(id, ['expense']);
  const sub = row.lines.find((l) => l.subsectionId);
  if (!sub?.subsectionId) throw new RepoError('Unknown entry');
  const loc = await db.select().from(location).where(eq(location.id, input.locationId)).get();
  if (!loc || loc.currency !== sub.currency) throw new RepoError(`Pay it from a ${sub.currency} account`);
  return replaceEntry(
    id,
    buildExpense({
      occurredOn: input.occurredOn,
      currency: sub.currency,
      from: [{ subsectionId: sub.subsectionId, amountCents: input.amountCents }],
      paidWith: [{ locationId: loc.id, amountCents: input.amountCents }],
      lineItemId: row.lineItemId,
      original: input.original ?? null,
      note: input.note ?? null,
    }),
    // The edit keeps the payment's side effects: the new entry carries them, so undoing it
    // still puts them back (its cover stays linked to the first version; see undoEntry).
    {
      estimateCents: row.estimateCents,
      previousDueDate: row.previousDueDate,
      previousEstimateCents: row.previousEstimateCents,
      raisedEstimateCents: row.raisedEstimateCents,
    },
  );
}

/** Edits a transfer between two accounts of one currency. */
export async function editTransfer(
  id: string,
  input: {
    fromLocationId: string;
    toLocationId: string;
    amountCents: number;
    occurredOn: IsoDate;
    parts?: TransferPart[] | null;
    note?: string | null;
  },
): Promise<string> {
  await editable(id, ['transfer']);
  const original = await getEntry(id);
  const [from, to] = await Promise.all([
    db.select().from(location).where(eq(location.id, input.fromLocationId)).get(),
    db.select().from(location).where(eq(location.id, input.toLocationId)).get(),
  ]);
  if (!from || !to || from.currency !== to.currency) throw new RepoError('Both accounts must be in the same currency');
  return replaceEntry(
    id,
    buildTransfer({
      occurredOn: input.occurredOn,
      currency: from.currency,
      fromLocationId: from.id,
      toLocationId: to.id,
      amountCents: input.amountCents,
      parts: await editedParts(original, input),
      note: input.note ?? null,
    }),
  );
}

/** Whose money an edited transfer moves: as given, as before when nothing that matters changed, else the pre-fill. */
async function editedParts(
  original: Awaited<ReturnType<typeof getEntry>>,
  input: { fromLocationId: string; toLocationId: string; amountCents: number; parts?: TransferPart[] | null },
): Promise<TransferPart[]> {
  if (input.parts && input.parts.length > 0) return input.parts;
  const before = (original?.lines ?? []).filter(
    (l) => l.subsectionId && l.amountCents > 0 && l.heldLocationId === input.toLocationId,
  );
  const fromBefore = original?.lines.find((l) => l.locationId && l.amountCents < 0)?.locationId;
  const total = before.reduce((s, l) => s + l.amountCents, 0);
  if (before.length > 0 && fromBefore === input.fromLocationId && total === input.amountCents) {
    return before.map((l) => ({ subsectionId: l.subsectionId as string, amountCents: l.amountCents }));
  }
  return defaultTransferParts(input);
}

/** Edits unexpected money (income without a source); it still lands in Unassigned. */
export async function editUnexpectedIncome(
  id: string,
  input: { locationId: string; amountCents: number; occurredOn: IsoDate; note?: string | null },
): Promise<string> {
  const row = await editable(id, ['income']);
  if (row.incomeSourceId) throw new RepoError('A paycheck is changed by undoing it and logging it again');
  const loc = await db.select().from(location).where(eq(location.id, input.locationId)).get();
  if (!loc) throw new RepoError('Choose where it landed');
  const pools = await ensureCurrencyPools(loc.currency);
  return replaceEntry(
    id,
    buildIncome({
      occurredOn: input.occurredOn,
      pools,
      locationId: loc.id,
      amountCents: input.amountCents,
      incomeSourceId: null,
      planningDate: null,
      note: input.note ?? null,
    }),
  );
}
