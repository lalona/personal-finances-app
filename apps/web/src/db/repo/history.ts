/**
 * History (History, EntryDetail): every entry as one readable line, its detail and its change
 * history, and Undo. Edits are a reversal plus a new entry that points at the one it replaces
 * (`replaces_entry_id`); both the reversal and the replaced entry are "corrections", hidden
 * unless asked for.
 */
import {
  advanceDueDate,
  buildReversal,
  type Cadence,
  type EntryKind,
  type IsoDate,
  newId,
  periodContaining,
} from '@sfa/core';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { db } from '@/db/client';
import { entry, entryLine, incomeSource, lineItem, loan, location, spendingCategory, subsection } from '@/db/schema';
import { type Query, RepoError, requireContext, transaction } from './context';
import { checkLineTargets, entryInserts, getEntry, loanClosedUpdate, movesAfterUndo, refuseUnplacing } from './entries';
import { loadPlacer } from './places';
import { countStatusUpdate } from './reconciliations';

export type HistoryGroup = 'spending' | 'income' | 'planning' | 'moves';

export interface HistoryLine {
  subsectionId: string | null;
  locationId: string | null;
  name: string;
  /** What the line is: a subsection ("What the money was for") or an account ("Where the money was"). */
  side: 'planned' | 'account';
  currency: string;
  amountCents: number;
  origAmountCents: number | null;
  origCurrency: string | null;
}

export interface HistoryItem {
  entryId: string;
  kind: EntryKind;
  occurredOn: IsoDate;
  createdAt: string;
  title: string;
  subtitle: string;
  /** The amount to show and its currency. */
  amountCents: number;
  currency: string;
  /** Money in (+), out (−), or moved inside the plan (no sign). */
  direction: 'in' | 'out' | 'none';
  group: HistoryGroup;
  /** "Spending", "Income", "Bill", "Move", "Count"... */
  tag: string;
  /** This entry replaced an earlier one (an edit). */
  edited: boolean;
  /** Reversed, or itself a reversal: hidden unless corrections are shown. */
  correction: boolean;
  reversedBy: string | null;
  replacesEntryId: string | null;
  spendingCategoryId: string | null;
  categoryName: string | null;
  note: string | null;
  lineItemId: string | null;
  incomeSourceId: string | null;
  parentEntryId: string | null;
  reconciliationId: string | null;
  loanId: string | null;
  lines: HistoryLine[];
}

const GROUPS: Record<EntryKind, HistoryGroup> = {
  income: 'income',
  allocation: 'planning',
  expense: 'spending',
  transfer: 'moves',
  conversion: 'moves',
  loan_draw: 'planning',
  loan_repayment: 'planning',
  adjustment: 'spending',
  opening_balance: 'planning',
  reversal: 'planning',
  placement: 'moves',
};

async function lookups(householdId: string) {
  const [subs, locs, sources, cats, loans, items] = await Promise.all([
    db.select().from(subsection).where(eq(subsection.householdId, householdId)).all(),
    db.select().from(location).where(eq(location.householdId, householdId)).all(),
    db.select().from(incomeSource).where(eq(incomeSource.householdId, householdId)).all(),
    db.select().from(spendingCategory).where(eq(spendingCategory.householdId, householdId)).all(),
    db.select().from(loan).where(eq(loan.householdId, householdId)).all(),
    db.select().from(lineItem).where(eq(lineItem.householdId, householdId)).all(),
  ]);
  return {
    sub: new Map(subs.map((s) => [s.id, s])),
    loc: new Map(locs.map((l) => [l.id, l])),
    source: new Map(sources.map((s) => [s.id, s])),
    // A removed (archived) category reads as Unlabeled; its spends keep their ID.
    cat: new Map(cats.filter((c) => !c.archivedAt).map((c) => [c.id, c])),
    loan: new Map(loans.map((l) => [l.id, l])),
    item: new Map(items.map((i) => [i.id, i])),
  };
}
type Lookups = Awaited<ReturnType<typeof lookups>>;

type EntryRow = typeof entry.$inferSelect;
type LineRow = Pick<
  typeof entryLine.$inferSelect,
  'entryId' | 'subsectionId' | 'locationId' | 'currency' | 'amountCents' | 'origAmountCents' | 'origCurrency'
>;

/** The friendly name of a subsection: the pools are "Spending money" and "Unassigned". */
function subName(l: Lookups, id: string | null): string {
  const s = id ? l.sub.get(id) : undefined;
  if (!s) return '';
  if (s.role === 'remainder') return 'Spending money';
  if (s.role === 'unassigned') return 'Unassigned';
  return s.name;
}

const sum = (lines: LineRow[]) => lines.reduce((s, x) => s + x.amountCents, 0);

/** Title, subtitle and amount for one entry, as the History list shows it. */
function summarize(
  e: EntryRow,
  lines: LineRow[],
  l: Lookups,
  byId: Map<string, { row: EntryRow; lines: LineRow[] }>,
): Pick<HistoryItem, 'title' | 'subtitle' | 'amountCents' | 'currency' | 'direction' | 'tag' | 'group'> {
  const locLines = lines.filter((x) => x.locationId);
  const subLines = lines.filter((x) => x.subsectionId);
  const locName = (x?: LineRow) => (x?.locationId ? (l.loc.get(x.locationId)?.name ?? '') : '');
  const first = lines[0];
  const base = { currency: first?.currency ?? '', group: GROUPS[e.kind] };
  switch (e.kind) {
    case 'income': {
      const into = locLines[0];
      const source = e.incomeSourceId ? l.source.get(e.incomeSourceId) : undefined;
      return {
        ...base,
        title: source?.name ?? e.note ?? 'Unexpected money',
        subtitle: source ? locName(into) : ['Unexpected', locName(into)].filter(Boolean).join(' · '),
        amountCents: into?.amountCents ?? 0,
        currency: into?.currency ?? base.currency,
        direction: 'in',
        tag: source ? 'Income' : 'Unassigned',
      };
    }
    case 'expense': {
      const paid = locLines[0];
      const from = subLines[0];
      const spend = l.sub.get(from?.subsectionId ?? '')?.role === 'remainder';
      const amount = -sum(locLines);
      if (spend) {
        return {
          ...base,
          title: (e.spendingCategoryId && l.cat.get(e.spendingCategoryId)?.name) || 'Unlabeled',
          subtitle: [e.note, locName(paid)].filter(Boolean).join(' · '),
          amountCents: amount,
          currency: paid?.currency ?? base.currency,
          direction: 'out',
          tag: 'Spending',
        };
      }
      const item = e.lineItemId ? l.item.get(e.lineItemId) : undefined;
      const orig = from?.origCurrency ? `${from.origCurrency} bill · ` : '';
      return {
        ...base,
        title: item?.name ?? subName(l, from?.subsectionId ?? null),
        subtitle: `${orig}${[item ? subName(l, from?.subsectionId ?? null) : null, locName(paid)].filter(Boolean).join(' · ')}`,
        amountCents: amount,
        currency: paid?.currency ?? base.currency,
        direction: 'out',
        tag: 'Bill',
      };
    }
    case 'transfer': {
      const out = locLines.find((x) => x.amountCents < 0);
      const into = locLines.find((x) => x.amountCents > 0);
      return {
        ...base,
        title: `${locName(out)} → ${locName(into)}`,
        subtitle: 'Transfer',
        amountCents: into?.amountCents ?? 0,
        currency: into?.currency ?? base.currency,
        direction: 'none',
        tag: 'Move',
      };
    }
    case 'conversion': {
      const out = locLines.find((x) => x.amountCents < 0);
      const into = locLines.find((x) => x.amountCents > 0);
      return {
        ...base,
        title: `${locName(out)} → ${locName(into)}`,
        subtitle: `Changed currency · ${out?.currency ?? ''} to ${into?.currency ?? ''}`,
        amountCents: -(out?.amountCents ?? 0),
        currency: out?.currency ?? base.currency,
        direction: 'none',
        tag: 'Move',
      };
    }
    case 'allocation': {
      const from = subLines.filter((x) => x.amountCents < 0);
      const to = subLines.filter((x) => x.amountCents > 0);
      const parent = e.parentEntryId ? byId.get(e.parentEntryId)?.row : undefined;
      const source = parent?.incomeSourceId ? l.source.get(parent.incomeSourceId) : undefined;
      // A subsection's money can be split across accounts: name each subsection once.
      const toNames = [...new Set(to.map((x) => x.subsectionId))].map((id) => subName(l, id));
      const toCount = toNames.length;
      return {
        ...base,
        title: source
          ? `Allocated ${source.name.toLowerCase()}`
          : `${subName(l, from[0]?.subsectionId ?? null)} → ${toNames.length === 1 ? toNames[0] : `${toNames.length} subsections`}`,
        subtitle: source
          ? `${toCount} subsection${toCount === 1 ? '' : 's'}`
          : (e.note ?? (toNames.length > 1 ? toNames.join(', ') : 'Moved planned money')),
        amountCents: sum(to),
        currency: to[0]?.currency ?? base.currency,
        direction: 'none',
        tag: 'Planning',
      };
    }
    case 'placement': {
      const moved = subLines.filter((x) => x.amountCents > 0);
      return {
        ...base,
        title: e.note ?? 'Where money is',
        subtitle: 'Nothing moved; only whose money is where',
        amountCents: sum(moved),
        currency: moved[0]?.currency ?? base.currency,
        direction: 'none',
        tag: 'Move',
      };
    }
    case 'adjustment': {
      const at = locLines[0];
      const missing = (at?.amountCents ?? 0) < 0;
      // M14: a correction is an adjustment against the Corrections pool.
      if (subLines.some((x) => l.sub.get(x.subsectionId ?? '')?.role === 'correction')) {
        return {
          ...base,
          title: 'Correction',
          subtitle: [e.note && e.note !== 'Correction' ? e.note : null, locName(at)].filter(Boolean).join(' · '),
          amountCents: Math.abs(at?.amountCents ?? 0),
          currency: at?.currency ?? base.currency,
          direction: missing ? 'out' : 'in',
          tag: 'Correction',
        };
      }
      return {
        ...base,
        title: missing ? 'Untracked' : 'Found when counting',
        subtitle: `Count · ${locName(at)}`,
        amountCents: Math.abs(at?.amountCents ?? 0),
        currency: at?.currency ?? base.currency,
        direction: missing ? 'out' : 'in',
        tag: 'Count',
      };
    }
    case 'loan_draw':
    case 'loan_repayment': {
      const name = e.loanId ? (l.loan.get(e.loanId)?.name ?? 'Self-loan') : 'Self-loan';
      const draw = e.kind === 'loan_draw';
      const lenders = new Set<string>();
      const row = e.loanId ? l.loan.get(e.loanId) : undefined;
      const borrowerLine = draw
        ? subLines.find((x) => x.subsectionId === row?.borrowerSubsectionId)
        : subLines.find((x) => x.amountCents < 0);
      for (const x of subLines) if (x !== borrowerLine) lenders.add(subName(l, x.subsectionId));
      return {
        ...base,
        title: draw ? `Borrowed for ${name}` : `Repaid ${name}`,
        subtitle: draw ? `From ${[...lenders].join(' + ')}` : `To ${[...lenders].join(' + ')}`,
        amountCents: Math.abs(borrowerLine?.amountCents ?? 0),
        currency: borrowerLine?.currency ?? base.currency,
        direction: 'none',
        tag: 'Self-loan',
      };
    }
    case 'opening_balance': {
      const at = locLines[0];
      const into = subLines.find((x) => x.amountCents > 0 && l.sub.get(x.subsectionId ?? '')?.role !== 'unassigned');
      return {
        ...base,
        title: 'Starting balance',
        subtitle: at ? locName(at) : subName(l, into?.subsectionId ?? null),
        amountCents: at ? at.amountCents : (into?.amountCents ?? 0),
        currency: (at ?? into)?.currency ?? base.currency,
        direction: 'none',
        tag: 'Setup',
      };
    }
    case 'reversal': {
      const original = e.reversesEntryId ? byId.get(e.reversesEntryId) : undefined;
      const inner = original ? summarize(original.row, original.lines, l, byId) : null;
      return {
        ...base,
        title: `Undid: ${inner?.title ?? 'an entry'}`,
        subtitle: inner?.subtitle ?? '',
        amountCents: inner?.amountCents ?? 0,
        currency: inner?.currency ?? base.currency,
        direction: 'none',
        tag: 'Undo',
        group: inner?.group ?? 'planning',
      };
    }
  }
}

async function loadEntries(householdId: string, ids?: string[]) {
  const rows = await db
    .select()
    .from(entry)
    .where(ids ? and(eq(entry.householdId, householdId), inArray(entry.id, ids)) : eq(entry.householdId, householdId))
    .orderBy(asc(entry.id))
    .all();
  const lines = await db
    .select({
      entryId: entryLine.entryId,
      subsectionId: entryLine.subsectionId,
      locationId: entryLine.locationId,
      currency: entryLine.currency,
      amountCents: entryLine.amountCents,
      origAmountCents: entryLine.origAmountCents,
      origCurrency: entryLine.origCurrency,
    })
    .from(entryLine)
    .where(eq(entryLine.householdId, householdId))
    .orderBy(asc(entryLine.id))
    .all();
  const byId = new Map<string, { row: EntryRow; lines: LineRow[] }>(rows.map((r) => [r.id, { row: r, lines: [] }]));
  for (const line of lines) byId.get(line.entryId)?.lines.push(line);
  return byId;
}

function toItems(byId: Map<string, { row: EntryRow; lines: LineRow[] }>, l: Lookups): HistoryItem[] {
  const reversedBy = new Map<string, string>();
  for (const { row } of byId.values()) if (row.reversesEntryId) reversedBy.set(row.reversesEntryId, row.id);
  return [...byId.values()].map(({ row, lines }) => {
    const d = summarize(row, lines, l, byId);
    return {
      ...d,
      entryId: row.id,
      kind: row.kind,
      occurredOn: row.occurredOn,
      createdAt: row.createdAt,
      edited: row.replacesEntryId !== null,
      correction: row.kind === 'reversal' || reversedBy.has(row.id),
      reversedBy: reversedBy.get(row.id) ?? null,
      replacesEntryId: row.replacesEntryId,
      spendingCategoryId: row.spendingCategoryId,
      categoryName: row.spendingCategoryId ? (l.cat.get(row.spendingCategoryId)?.name ?? null) : null,
      note: row.note,
      lineItemId: row.lineItemId,
      incomeSourceId: row.incomeSourceId,
      parentEntryId: row.parentEntryId,
      reconciliationId: row.reconciliationId,
      loanId: row.loanId,
      lines: lines.map((x) => ({
        subsectionId: x.subsectionId,
        locationId: x.locationId,
        name: x.subsectionId ? subName(l, x.subsectionId) : (l.loc.get(x.locationId ?? '')?.name ?? ''),
        side: x.subsectionId ? ('planned' as const) : ('account' as const),
        currency: x.currency,
        amountCents: x.amountCents,
        origAmountCents: x.origAmountCents,
        origCurrency: x.origCurrency,
      })),
    };
  });
}

/**
 * Every entry, newest first (by date, then by when it was written). Corrections (reversals and
 * the entries they cancel) are left out unless `showCorrections`.
 */
export async function getHistory(filter: { showCorrections?: boolean } = {}): Promise<HistoryItem[]> {
  const ctx = await requireContext();
  const [byId, l] = await Promise.all([loadEntries(ctx.householdId), lookups(ctx.householdId)]);
  return toItems(byId, l)
    .filter((i) => filter.showCorrections || !i.correction)
    .sort((a, b) => b.occurredOn.localeCompare(a.occurredOn) || b.entryId.localeCompare(a.entryId));
}

export interface EntryDetail extends HistoryItem {
  /** Earlier versions of this entry, newest first (each was reversed when it was edited). */
  versions: HistoryItem[];
  /** Entries undone with this one (an income's allocation and repayments). */
  children: HistoryItem[];
  /** The spending period a spend counts in, when it is one. */
  spendingPeriod: { start: IsoDate; end: IsoDate } | null;
  /** Edit opens the original form: spends, bills, transfers and unexpected income. */
  editable: boolean;
  /** Undo is possible: not a reversal, not already undone. */
  undoable: boolean;
}

/** One entry with its earlier versions, children and spending period. */
export async function getEntryDetail(id: string): Promise<EntryDetail | null> {
  const ctx = await requireContext();
  const [byId, l] = await Promise.all([loadEntries(ctx.householdId), lookups(ctx.householdId)]);
  const items = toItems(byId, l);
  const item = items.find((i) => i.entryId === id);
  if (!item) return null;
  const versions: HistoryItem[] = [];
  let previous = item.replacesEntryId;
  while (previous) {
    const v = items.find((i) => i.entryId === previous);
    if (!v) break;
    versions.push(v);
    previous = v.replacesEntryId;
  }
  const children = items.filter((i) => i.parentEntryId === id && !i.reversedBy);
  let spendingPeriod: EntryDetail['spendingPeriod'] = null;
  if (item.tag === 'Spending' || item.tag === 'Count') {
    const source = [...l.source.values()].find(
      (s) => s.currency === item.currency && s.isSpendingPeriodSource && !s.archivedAt,
    );
    if (source) {
      const p = periodContaining(source.cadence, source.anchorDate, item.occurredOn);
      spendingPeriod = { start: p.start, end: p.end };
    }
  }
  const undoable = item.kind !== 'reversal' && !item.reversedBy;
  const editable =
    undoable &&
    (item.kind === 'expense' || item.kind === 'transfer' || (item.kind === 'income' && !item.incomeSourceId));
  return { ...item, versions, children, spendingPeriod, editable, undoable };
}

export interface UndoResult {
  /** The reversals written, children first. */
  entryIds: string[];
  /** Side effects that were left alone because something changed them since ("…; not restored"). */
  notes: string[];
}

/**
 * Undo: reverses the entry and, in the same transaction, what hangs off it (an income's
 * allocation and loan repayments, a bill's cover from spending money), including what hangs off
 * the versions it replaced. A bill payment's side effects go back too: the due date it moved on
 * and an estimate it raised, when they still hold the value this payment set.
 */
export async function undoEntry(id: string): Promise<UndoResult> {
  const ctx = await requireContext();
  const target = await getEntry(id);
  if (!target || target.householdId !== ctx.householdId) throw new RepoError('Unknown entry');
  if (target.kind === 'reversal') throw new RepoError('An undo cannot be undone; enter it again instead');
  refuseUnplacing(target);
  const reversed = await db.select().from(entry).where(eq(entry.reversesEntryId, id)).get();
  if (reversed) throw new RepoError('This entry was already changed or undone');
  // An edit keeps the first version's children (a cover stays linked to the bill as first paid).
  const versions = [id];
  for (let previous = target.replacesEntryId; previous; ) {
    versions.push(previous);
    const row = await db
      .select({ replacesEntryId: entry.replacesEntryId })
      .from(entry)
      .where(eq(entry.id, previous))
      .get();
    previous = row?.replacesEntryId ?? null;
  }
  const children = await db
    .select()
    .from(entry)
    .where(inArray(entry.parentEntryId, versions))
    .orderBy(asc(entry.id))
    .all();
  const toUndo = [target];
  for (const child of children) {
    const done = await db.select({ id: entry.id }).from(entry).where(eq(entry.reversesEntryId, child.id)).get();
    const full = done ? undefined : await getEntry(child.id);
    if (full) toUndo.push(full);
  }
  // Children first, so the income is the last to go.
  const queries: Query[] = [];
  const ids: string[] = [];
  const loans = new Set<string>();
  const placer = await loadPlacer(ctx);
  for (const original of toUndo.reverse()) {
    const draft = placer.place(buildReversal(original));
    await checkLineTargets(ctx, draft);
    const reversalId = newId();
    ids.push(reversalId);
    queries.push(...entryInserts(ctx, draft, reversalId));
    if (original.loanId) loans.add(original.loanId);
  }
  for (const loanId of loans) queries.push(loanClosedUpdate(loanId));
  queries.push(...(await movesAfterUndo(toUndo.map((e) => e.id))));
  const notes: string[] = [];
  if (target.kind === 'expense') queries.push(...(await restoreBillSideEffects(target, notes)));
  // Reopens the gap of this adjustment's account only; the count's own status follows.
  if (target.kind === 'adjustment' && target.reconciliationId) queries.push(countStatusUpdate(target.reconciliationId));
  await transaction(queries);
  return { entryIds: ids, notes };
}

/** Puts back what a bill payment changed on its line item or recurring subsection. */
async function restoreBillSideEffects(
  payment: NonNullable<Awaited<ReturnType<typeof getEntry>>>,
  notes: string[],
): Promise<Query[]> {
  const { previousDueDate, previousEstimateCents, raisedEstimateCents } = payment;
  if (previousDueDate === null && previousEstimateCents === null) return [];
  const restoreDue = (current: string | null, cadence: Cadence | null) => {
    if (previousDueDate === null || cadence === null) return false;
    if (current === advanceDueDate(previousDueDate, cadence)) return true;
    notes.push('The next due date was changed since; not restored');
    return false;
  };
  const restoreEstimate = (current: number | null) => {
    if (previousEstimateCents === null) return false;
    if (current === raisedEstimateCents) return true;
    notes.push('The estimate was changed since; not restored');
    return false;
  };
  if (payment.lineItemId) {
    const item = await db.select().from(lineItem).where(eq(lineItem.id, payment.lineItemId)).get();
    if (!item) return [];
    const set: Partial<typeof lineItem.$inferInsert> = {};
    if (restoreDue(item.nextDueDate, item.cadence)) set.nextDueDate = previousDueDate;
    if (restoreEstimate(item.estimateCents)) set.estimateCents = previousEstimateCents as number;
    return Object.keys(set).length > 0 ? [db.update(lineItem).set(set).where(eq(lineItem.id, item.id))] : [];
  }
  const subsectionId = payment.lines.find((l) => l.subsectionId)?.subsectionId;
  if (!subsectionId) return [];
  const sub = await db.select().from(subsection).where(eq(subsection.id, subsectionId)).get();
  if (!sub) return [];
  const set: Partial<typeof subsection.$inferInsert> = {};
  if (restoreDue(sub.nextDueDate, sub.cadence)) set.nextDueDate = previousDueDate;
  if (restoreEstimate(sub.amountCents)) set.amountCents = previousEstimateCents;
  return Object.keys(set).length > 0 ? [db.update(subsection).set(set).where(eq(subsection.id, sub.id))] : [];
}
