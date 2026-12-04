/**
 * Subsections: money planned for one purpose. See "Archiving and locked fields" in
 * plan/data-model.md for the rules enforced here:
 * - a subsection is archived only when its balance is zero; the money is first moved to
 *   another subsection or to spending money (an allocation), in the same transaction;
 * - its currency cannot change once it has any entry line;
 * - the spending money and Unassigned pools are never archived or edited.
 */
import {
  buildAllocation,
  buildReversal,
  buildSubsectionOpeningBalance,
  type Cadence,
  type EntryDraft,
  type EntryKind,
  type IsoDate,
  isIsoDate,
  newId,
  today,
} from '@sfa/core';
import { and, asc, desc, eq, inArray, isNull, max, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import { db } from '@/db/client';
import {
  type BEHAVIORS,
  entry,
  entryLine,
  incomeSource,
  loan,
  loanLender,
  location,
  type PLAN_KINDS,
  subsection,
  subsectionLocation,
  vSubsectionBalance,
} from '@/db/schema';
import { type Query, RepoError, requireContext, transaction } from './context';
import { checkLineTargets, entryInserts, getEntry } from './entries';
import { archiveSubsectionMemberships } from './groups';
import { loadPlacer, mainForNew, setKeptIn } from './places';
import { ensureCurrencyPools, getCurrencyPools } from './pools';

export type SubsectionRow = typeof subsection.$inferSelect;

export interface SubsectionInput {
  name: string;
  currency: string;
  role: 'obligatory' | 'goal';
  behavior?: (typeof BEHAVIORS)[number];
  fundedByIncomeSourceId?: string | null;
  planKind?: (typeof PLAN_KINDS)[number];
  /** `recurring`: amount per cadence, in the payment currency. */
  amountCents?: number | null;
  cadence?: Cadence | null;
  nextDueDate?: IsoDate | null;
  /** `dated`: the goal and its date. */
  targetCents?: number | null;
  targetDate?: IsoDate | null;
  startDate?: IsoDate | null;
  paymentCurrency?: string;
  /** "Kept in": where its money should end up. Defaults to where its income lands. */
  mainLocationId?: string | null;
  /** "Also keep money in": accounts where money is fine where it is. */
  otherLocationIds?: string[];
}

const isSystem = (row: SubsectionRow) =>
  row.role === 'remainder' || row.role === 'unassigned' || row.role === 'correction';

/** The plan fields that apply to the chosen plan kind; the others are cleared. */
function planFields(input: SubsectionInput) {
  const planKind = input.planKind ?? 'none';
  if (!input.name.trim()) throw new RepoError('Give the subsection a name');
  const date = (value: IsoDate | null | undefined, what: string) => {
    if (value == null || value === '') return null;
    if (!isIsoDate(value)) throw new RepoError(`${what} must be a date`);
    return value;
  };
  const fields = {
    planKind,
    amountCents: null as number | null,
    cadence: null as Cadence | null,
    nextDueDate: null as IsoDate | null,
    targetCents: null as number | null,
    targetDate: null as IsoDate | null,
    startDate: date(input.startDate, 'The start date'),
  };
  if (planKind === 'recurring') {
    if (!input.amountCents || input.amountCents <= 0 || !Number.isSafeInteger(input.amountCents)) {
      throw new RepoError('Enter the amount it needs each time');
    }
    if (!input.cadence) throw new RepoError('Choose how often it repeats');
    fields.amountCents = input.amountCents;
    fields.cadence = input.cadence;
    fields.nextDueDate = date(input.nextDueDate, 'Next due');
    if (input.cadence === 'yearly' && !fields.nextDueDate) throw new RepoError('A yearly plan needs its next due date');
  }
  if (planKind === 'dated') {
    if (!input.targetCents || input.targetCents <= 0 || !Number.isSafeInteger(input.targetCents)) {
      throw new RepoError('Enter the target amount');
    }
    fields.targetCents = input.targetCents;
    fields.targetDate = date(input.targetDate, 'The target date');
    if (!fields.targetDate) throw new RepoError('Choose the date it is needed by');
  }
  return fields;
}

async function checkFunding(householdId: string, sourceId: string | null | undefined, currency: string) {
  if (!sourceId) return;
  const source = await db.select().from(incomeSource).where(eq(incomeSource.id, sourceId)).get();
  if (!source || source.householdId !== householdId || source.archivedAt) throw new RepoError('Unknown income source');
  if (source.currency !== currency) {
    throw new RepoError(`${source.name} is in ${source.currency}; it cannot fund a ${currency} subsection`);
  }
}

async function lastPriority(sourceId: string): Promise<number> {
  const last = await db
    .select({ value: max(subsection.priority) })
    .from(subsection)
    .where(and(eq(subsection.fundedByIncomeSourceId, sourceId), isNull(subsection.archivedAt)))
    .get();
  return last?.value ?? 0;
}

/** Renumbers an income source's loop 1…n in its current order, leaving out `exceptId`. */
async function renumberQueries(sourceId: string, exceptId: string): Promise<Query[]> {
  const rows = await db
    .select({ id: subsection.id })
    .from(subsection)
    .where(and(eq(subsection.fundedByIncomeSourceId, sourceId), isNull(subsection.archivedAt)))
    .orderBy(asc(subsection.priority), asc(subsection.id))
    .all();
  return rows
    .filter((r) => r.id !== exceptId)
    .map((r, i) =>
      db
        .update(subsection)
        .set({ priority: i + 1 })
        .where(eq(subsection.id, r.id)),
    );
}

export async function createSubsection(
  input: SubsectionInput & {
    /** Money already set aside for it, moved from Unassigned as an `opening_balance` entry. */
    startingBalanceCents?: number;
    startedOn?: IsoDate;
  },
): Promise<string> {
  const ctx = await requireContext();
  const plan = planFields(input);
  const pools = await ensureCurrencyPools(input.currency, ctx.householdId);
  await checkFunding(ctx.householdId, input.fundedByIncomeSourceId, input.currency);
  const behavior = input.behavior ?? 'accumulating';
  const priority = input.fundedByIncomeSourceId ? (await lastPriority(input.fundedByIncomeSourceId)) + 1 : null;
  if (input.startingBalanceCents && behavior === 'pass_through') {
    throw new RepoError('A subsection that is paid out every time starts empty');
  }
  if (input.mainLocationId) {
    const loc = await db.select().from(location).where(eq(location.id, input.mainLocationId)).get();
    if (!loc || loc.householdId !== ctx.householdId || loc.archivedAt || loc.currency !== input.currency) {
      throw new RepoError(`Keep it in a ${input.currency} account`);
    }
  }
  const id = newId();
  // Its main account: chosen on the form, else the default (where its income lands).
  const main =
    input.mainLocationId ??
    (await mainForNew(ctx.householdId, {
      role: input.role,
      currency: input.currency,
      fundedByIncomeSourceId: input.fundedByIncomeSourceId,
    }));
  const placer = await loadPlacer(ctx);
  const starting = input.startingBalanceCents
    ? entryInserts(
        ctx,
        placer.place(
          buildSubsectionOpeningBalance({
            occurredOn: input.startedOn ?? today(),
            pools,
            subsectionId: id,
            amountCents: input.startingBalanceCents,
          }),
          main,
        ),
      )
    : [];
  const others = (input.otherLocationIds ?? []).filter((l) => l !== main);
  const keptIn = main
    ? [main, ...others].map((locationId, position) =>
        db.insert(subsectionLocation).values({
          id: newId(),
          householdId: ctx.householdId,
          subsectionId: id,
          locationId,
          isMain: position === 0,
          position,
        }),
      )
    : [];
  await transaction([
    db.insert(subsection).values({
      id,
      householdId: ctx.householdId,
      name: input.name.trim(),
      currency: input.currency,
      role: input.role,
      behavior,
      fundedByIncomeSourceId: input.fundedByIncomeSourceId ?? null,
      priority,
      paymentCurrency: input.paymentCurrency ?? input.currency,
      ...plan,
    }),
    ...keptIn,
    ...starting,
  ]);
  return id;
}

export async function listSubsections(filter: { currency?: string; includeArchived?: boolean } = {}) {
  const ctx = await requireContext();
  return db
    .select()
    .from(subsection)
    .where(
      and(
        eq(subsection.householdId, ctx.householdId),
        filter.includeArchived ? undefined : isNull(subsection.archivedAt),
        filter.currency ? eq(subsection.currency, filter.currency) : undefined,
      ),
    )
    .orderBy(asc(subsection.priority), asc(subsection.id))
    .all();
}

export async function getSubsection(id: string): Promise<SubsectionRow> {
  const ctx = await requireContext();
  const row = await db.select().from(subsection).where(eq(subsection.id, id)).get();
  if (!row || row.householdId !== ctx.householdId) throw new RepoError('This subsection does not exist');
  return row;
}

export async function getSubsectionBalance(id: string): Promise<number> {
  const row = await db
    .select({ balance: vSubsectionBalance.balanceCents })
    .from(vSubsectionBalance)
    .where(eq(vSubsectionBalance.subsectionId, id))
    .get();
  return row?.balance ?? 0;
}

/** The currency is fixed once money has moved in or out (any entry line). */
export async function isSubsectionCurrencyLocked(id: string): Promise<boolean> {
  const line = await db
    .select({ id: entryLine.id })
    .from(entryLine)
    .where(eq(entryLine.subsectionId, id))
    .limit(1)
    .get();
  return Boolean(line);
}

/**
 * Saves changes to a subsection. Changes to the plan apply from the next planning period.
 * Moving it to another income source puts it last in that loop.
 */
export async function updateSubsection(id: string, input: SubsectionInput): Promise<void> {
  const ctx = await requireContext();
  const current = await getSubsection(id);
  if (isSystem(current)) throw new RepoError('Spending money and Unassigned are managed by the app');
  if (current.archivedAt) throw new RepoError('An archived subsection cannot be changed');
  const plan = planFields(input);
  if (input.currency !== current.currency && (await isSubsectionCurrencyLocked(id))) {
    throw new RepoError('Currency is fixed once money has moved in');
  }
  await ensureCurrencyPools(input.currency, ctx.householdId);
  const fundedBy =
    input.fundedByIncomeSourceId === undefined ? current.fundedByIncomeSourceId : input.fundedByIncomeSourceId;
  await checkFunding(ctx.householdId, fundedBy, input.currency);

  const queries: Query[] = [];
  let priority = current.priority;
  if (fundedBy !== current.fundedByIncomeSourceId) {
    if (current.fundedByIncomeSourceId) queries.push(...(await renumberQueries(current.fundedByIncomeSourceId, id)));
    priority = fundedBy ? (await lastPriority(fundedBy)) + 1 : null;
  }
  queries.push(
    db
      .update(subsection)
      .set({
        name: input.name.trim(),
        currency: input.currency,
        role: input.role,
        behavior: input.behavior ?? current.behavior,
        fundedByIncomeSourceId: fundedBy,
        priority,
        paymentCurrency: input.paymentCurrency ?? input.currency,
        ...plan,
      })
      .where(eq(subsection.id, id)),
  );
  await transaction(queries);
  if (input.mainLocationId) {
    await setKeptIn(id, { mainLocationId: input.mainLocationId, otherLocationIds: input.otherLocationIds ?? [] });
  }
}

/** Sets the order an income source funds its subsections in: `orderedIds[0]` gets priority 1. */
export async function reorderSubsections(incomeSourceId: string, orderedIds: readonly string[]): Promise<void> {
  const rows = await db
    .select({ id: subsection.id })
    .from(subsection)
    .where(and(eq(subsection.fundedByIncomeSourceId, incomeSourceId), isNull(subsection.archivedAt)))
    .all();
  const expected = new Set(rows.map((r) => r.id));
  if (orderedIds.length !== expected.size || !orderedIds.every((id) => expected.has(id))) {
    throw new RepoError('The new order must list every subsection this income funds, once');
  }
  await transaction(
    orderedIds.map((id, i) =>
      db
        .update(subsection)
        .set({ priority: i + 1 })
        .where(eq(subsection.id, id)),
    ),
  );
}

/** Moves a subsection one place earlier (up) or later (down) in its income source's loop. */
export async function moveSubsectionPriority(id: string, direction: 'up' | 'down'): Promise<void> {
  const current = await getSubsection(id);
  if (!current.fundedByIncomeSourceId) throw new RepoError('Only subsections funded by an income have a priority');
  const order = (
    await db
      .select({ id: subsection.id })
      .from(subsection)
      .where(and(eq(subsection.fundedByIncomeSourceId, current.fundedByIncomeSourceId), isNull(subsection.archivedAt)))
      .orderBy(asc(subsection.priority), asc(subsection.id))
      .all()
  ).map((r) => r.id);
  const index = order.indexOf(id);
  const swapWith = direction === 'up' ? index - 1 : index + 1;
  if (swapWith < 0 || swapWith >= order.length) return;
  [order[index], order[swapWith]] = [order[swapWith] as string, order[index] as string];
  await reorderSubsections(current.fundedByIncomeSourceId, order);
}

/**
 * Archives a subsection. When it holds money (or is overdrawn), `moveTo` names the subsection
 * that takes the balance (often the currency's spending money); the allocation and the archive
 * are written together. Refused while an open self-loan depends on it.
 */
export async function archiveSubsection(
  id: string,
  options: { moveTo?: string; occurredOn?: IsoDate } = {},
): Promise<void> {
  const ctx = await requireContext();
  const current = await getSubsection(id);
  if (isSystem(current)) throw new RepoError('Spending money and Unassigned are never archived');
  if (current.archivedAt) throw new RepoError('This subsection is already archived');
  const openLoan = await db
    .select({ id: loan.id })
    .from(loan)
    .leftJoin(loanLender, eq(loanLender.loanId, loan.id))
    .where(and(isNull(loan.closedAt), or(eq(loan.borrowerSubsectionId, id), eq(loanLender.subsectionId, id))))
    .limit(1)
    .get();
  if (openLoan) throw new RepoError('An open self-loan uses this subsection; settle it first');

  const balance = await getSubsectionBalance(id);
  const queries: Query[] = [];
  if (balance !== 0) {
    if (!options.moveTo) throw new RepoError('Move its money to another subsection or to spending money first');
    const target = await getSubsection(options.moveTo);
    if (target.id === id || target.archivedAt || target.currency !== current.currency) {
      throw new RepoError(`Choose an active ${current.currency} subsection to take the money`);
    }
    const draft =
      balance > 0
        ? buildAllocation({
            occurredOn: options.occurredOn ?? today(),
            currency: current.currency,
            fromSubsectionId: id,
            to: [{ subsectionId: target.id, amountCents: balance }],
            note: `Archived ${current.name}`,
          })
        : buildAllocation({
            occurredOn: options.occurredOn ?? today(),
            currency: current.currency,
            fromSubsectionId: target.id,
            to: [{ subsectionId: id, amountCents: -balance }],
            note: `Archived ${current.name}`,
          });
    const placed = (await loadPlacer(ctx)).place(draft);
    await checkLineTargets(ctx, placed);
    queries.push(...entryInserts(ctx, placed));
  }
  if (current.fundedByIncomeSourceId) queries.push(...(await renumberQueries(current.fundedByIncomeSourceId, id)));
  queries.push(
    db.update(subsection).set({ archivedAt: new Date().toISOString(), priority: null }).where(eq(subsection.id, id)),
  );
  queries.push(archiveSubsectionMemberships(ctx.householdId, id));
  await transaction(queries);
}

// ---------------------------------------------------------------------------
// Starting balances

const reversal = alias(entry, 'reversal');

/**
 * The current starting balance of each subsection in a currency: its `opening_balance` entry
 * from Unassigned that has not been reversed. At most one per subsection.
 */
export async function getStartingBalances(currency: string): Promise<Map<string, { entryId: string; cents: number }>> {
  const ctx = await requireContext();
  const pools = await getCurrencyPools(currency, ctx.householdId);
  if (!pools) return new Map();
  const rows = await db
    .select({ entryId: entry.id, subsectionId: entryLine.subsectionId, cents: entryLine.amountCents })
    .from(entryLine)
    .innerJoin(entry, eq(entry.id, entryLine.entryId))
    .leftJoin(reversal, eq(reversal.reversesEntryId, entry.id))
    .where(
      and(
        eq(entry.householdId, ctx.householdId),
        eq(entry.kind, 'opening_balance'),
        eq(entryLine.currency, currency),
        isNull(reversal.id),
        sql`${entryLine.subsectionId} IS NOT NULL AND ${entryLine.subsectionId} <> ${pools.unassignedId}`,
      ),
    )
    .orderBy(desc(entry.id))
    .all();
  const result = new Map<string, { entryId: string; cents: number }>();
  for (const row of rows) {
    if (row.subsectionId && !result.has(row.subsectionId))
      result.set(row.subsectionId, { entryId: row.entryId, cents: row.cents });
  }
  return result;
}

/**
 * Sets what each subsection already holds, moved from Unassigned. A changed starting balance
 * is a reversal of the old one plus a new one; all of it is one transaction.
 */
export async function setStartingBalances(
  currency: string,
  values: Record<string, number>,
  occurredOn: IsoDate = today(),
): Promise<void> {
  const ctx = await requireContext();
  const pools = await ensureCurrencyPools(currency, ctx.householdId);
  const existing = await getStartingBalances(currency);
  const ids = Object.keys(values);
  const subs = ids.length ? await db.select().from(subsection).where(inArray(subsection.id, ids)).all() : [];
  const drafts: { draft: EntryDraft; subsectionId: string }[] = [];
  for (const [id, cents] of Object.entries(values)) {
    if (!Number.isSafeInteger(cents) || cents < 0) throw new RepoError('Starting balances must be zero or more');
    const sub = subs.find((s) => s.id === id);
    if (!sub || sub.householdId !== ctx.householdId || sub.currency !== currency || isSystem(sub)) {
      throw new RepoError(`Not a ${currency} subsection: ${id}`);
    }
    if (cents > 0 && sub.behavior === 'pass_through')
      throw new RepoError(`${sub.name} is paid out every time and starts empty`);
    const old = existing.get(id);
    if ((old?.cents ?? 0) === cents) continue;
    if (old) {
      const original = await getEntry(old.entryId);
      if (original) drafts.push({ draft: buildReversal(original), subsectionId: id });
    }
    if (cents > 0) {
      drafts.push({
        draft: buildSubsectionOpeningBalance({ occurredOn, pools, subsectionId: id, amountCents: cents }),
        subsectionId: id,
      });
    }
  }
  const queries: Query[] = [];
  const placer = await loadPlacer(ctx);
  for (const item of drafts) {
    // A starting balance comes out of Unassigned's money in the subsection's main account first.
    const draft = placer.place(item.draft, placer.keptIn(item.subsectionId).mainLocationId);
    await checkLineTargets(ctx, draft);
    queries.push(...entryInserts(ctx, draft));
  }
  await transaction(queries);
}

// ---------------------------------------------------------------------------
// Activity

const parent = alias(entry, 'parent');

/** Money in and out of a subsection, newest first. Reversed entries and reversals are left out. */
export interface SubsectionActivity {
  entryId: string;
  kind: EntryKind;
  occurredOn: string;
  note: string | null;
  /** The change to the subsection. Zero for a move between accounts (see `movedCents`). */
  amountCents: number;
  incomeSourceName: string | null;
  /** The account the money is in, when it's one account. */
  heldIn: string | null;
  /** A move of its money between accounts: how much, from where, to where. */
  moved: { cents: number; from: string; to: string } | null;
}

/** Money in and out of a subsection, newest first. Reversed entries and reversals are left out. */
export async function getSubsectionActivity(id: string, limit = 50): Promise<SubsectionActivity[]> {
  const sub = await getSubsection(id);
  const rows = await db
    .select({
      entryId: entry.id,
      kind: entry.kind,
      occurredOn: entry.occurredOn,
      note: entry.note,
      amountCents: entryLine.amountCents,
      heldLocationId: entryLine.heldLocationId,
      incomeSourceName: incomeSource.name,
    })
    .from(entryLine)
    .innerJoin(entry, eq(entry.id, entryLine.entryId))
    .leftJoin(reversal, eq(reversal.reversesEntryId, entry.id))
    .leftJoin(parent, eq(parent.id, entry.parentEntryId))
    .leftJoin(incomeSource, eq(incomeSource.id, parent.incomeSourceId))
    .where(and(eq(entryLine.subsectionId, id), isNull(reversal.id), sql`${entry.kind} <> 'reversal'`))
    .orderBy(desc(entry.occurredOn), desc(entry.id))
    .all();
  const locs = await db
    .select({ id: location.id, name: location.name })
    .from(location)
    .where(eq(location.householdId, sub.householdId))
    .all();
  const name = (lid: string | null) => (lid ? (locs.find((l) => l.id === lid)?.name ?? '') : '');
  const byEntry = new Map<string, typeof rows>();
  for (const row of rows) byEntry.set(row.entryId, [...(byEntry.get(row.entryId) ?? []), row]);
  const out: SubsectionActivity[] = [];
  for (const lines of byEntry.values()) {
    const first = lines[0] as (typeof rows)[number];
    const total = lines.reduce((s, l) => s + l.amountCents, 0);
    const held = [...new Set(lines.map((l) => l.heldLocationId))];
    const into = lines.filter((l) => l.amountCents > 0);
    const outOf = lines.filter((l) => l.amountCents < 0);
    out.push({
      entryId: first.entryId,
      kind: first.kind,
      occurredOn: first.occurredOn,
      note: first.note,
      amountCents: total,
      incomeSourceName: first.incomeSourceName,
      heldIn: held.length === 1 ? name(held[0] ?? null) || null : null,
      moved:
        total === 0 && into.length > 0 && outOf.length > 0
          ? {
              cents: into.reduce((s, l) => s + l.amountCents, 0),
              from: outOf.map((l) => name(l.heldLocationId)).join(', '),
              to: into.map((l) => name(l.heldLocationId)).join(', '),
            }
          : null,
    });
    if (out.length >= limit) break;
  }
  return out;
}
