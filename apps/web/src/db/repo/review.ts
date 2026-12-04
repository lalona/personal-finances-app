/**
 * The monthly review (Review): did the subsections get what was planned, how did bills compare
 * with their estimates, and how did each spending period end. A month's spending periods are
 * the ones that start in it.
 */
import { type IsoDate, monthRange, periodsStartingIn } from '@sfa/core';
import { and, eq, gte, lte } from 'drizzle-orm';
import { db } from '@/db/client';
import { entry, entryLine, lineItem, subsection } from '@/db/schema';
import { RepoError, requireContext, transaction } from './context';
import { listIncomeSources } from './income-sources';
import { getPlanOverview, weekStart } from './plan';
import { getSpendingItems, getSpendingPeriod } from './spending';

export type TargetKind = 'met' | 'ahead' | 'behind' | 'on_track';

export interface TargetRow {
  subsectionId: string;
  name: string;
  currency: string;
  kind: TargetKind;
  /** Ahead or behind by, positive. */
  amountCents: number;
  /** Put in during the month (allocations, repayments received, conversions in). */
  receivedCents: number;
  /** The plan for the month: the contribution times the funding periods that start in it. */
  plannedCents: number;
  /** Dated goals: their balance and goal, instead of received / planned. */
  goal: { balanceCents: number; targetCents: number; targetDate: IsoDate } | null;
}

export interface BillRow {
  subsectionId: string;
  name: string;
  currency: string;
  paidCents: number;
  /** Null when a payment had no estimate. */
  estimateCents: number | null;
  billCount: number;
  /** A fixed amount (recurring plan) rather than estimated bills. */
  fixed: boolean;
}

export interface RaiseSuggestion {
  key: string;
  name: string;
  currency: string;
  /** What was paid: the new estimate to show. */
  paidCents: number;
  lineItemId: string | null;
  subsectionId: string;
  /** The value saved: the whole bill (a line item's share undone). */
  estimateCents: number;
}

export interface SpendingRow {
  start: IsoDate;
  end: IsoDate;
  carriedCents: number;
  availableCents: number;
  spentCents: number;
  leftCents: number;
}

export interface CurrencySpending {
  currency: string;
  periods: SpendingRow[];
  /** From incomes and Unassigned over the month. */
  plannedCents: number;
  /** Logged and untracked. */
  spentCents: number;
  /** Left at the end minus carried in at the start: + under plan, − over. */
  underCents: number;
  carriedOutCents: number;
  categories: { name: string; cents: number }[];
  untrackedCents: number;
}

export interface MonthReview {
  month: string;
  start: IsoDate;
  end: IsoDate;
  targets: { label: string; currency: string; rows: TargetRow[] }[];
  met: number;
  total: number;
  bills: BillRow[];
  raises: RaiseSuggestion[];
  spending: CurrencySpending[];
  /** Anything happened in the month. */
  hasData: boolean;
}

const notCorrection = (rows: { id: string; kind: string }[], reversed: Set<string>) =>
  rows.filter((r) => r.kind !== 'reversal' && !reversed.has(r.id));

export async function getMonthReview(month: string): Promise<MonthReview> {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new RepoError('Unknown month');
  const ctx = await requireContext();
  const { start, end } = monthRange(month);
  const [plan, sources, entries, lines, items, subs] = await Promise.all([
    getPlanOverview(end),
    listIncomeSources(),
    db
      .select()
      .from(entry)
      .where(and(eq(entry.householdId, ctx.householdId), gte(entry.occurredOn, start), lte(entry.occurredOn, end)))
      .all(),
    db
      .select({
        entryId: entryLine.entryId,
        subsectionId: entryLine.subsectionId,
        locationId: entryLine.locationId,
        amountCents: entryLine.amountCents,
      })
      .from(entryLine)
      .innerJoin(entry, eq(entry.id, entryLine.entryId))
      .where(and(eq(entry.householdId, ctx.householdId), gte(entry.occurredOn, start), lte(entry.occurredOn, end)))
      .all(),
    db.select().from(lineItem).where(eq(lineItem.householdId, ctx.householdId)).all(),
    db.select().from(subsection).where(eq(subsection.householdId, ctx.householdId)).all(),
  ]);
  // Reversals can be dated in the month while cancelling anything; look them up by ID.
  const allReversals = await db
    .select({ reverses: entry.reversesEntryId })
    .from(entry)
    .where(and(eq(entry.householdId, ctx.householdId), eq(entry.kind, 'reversal')))
    .all();
  const reversed = new Set(allReversals.map((r) => r.reverses as string));
  const live = notCorrection(entries, reversed) as typeof entries;
  const liveIds = new Set(live.map((e) => e.id));
  const linesOf = (id: string) => lines.filter((l) => l.entryId === id);

  // Subsection targets ------------------------------------------------------
  const received = new Map<string, number>();
  for (const e of live) {
    if (e.kind !== 'allocation' && e.kind !== 'loan_repayment' && e.kind !== 'conversion') continue;
    for (const l of linesOf(e.id)) {
      if (l.subsectionId && l.amountCents > 0)
        received.set(l.subsectionId, (received.get(l.subsectionId) ?? 0) + l.amountCents);
    }
  }
  const byHandWeeks = periodsStartingIn('weekly', weekStart(start, plan.weekStartsOn), start, end).length;
  const groups: MonthReview['targets'] = [];
  const addGroup = (label: string, currency: string, plans: typeof plan.byHand, periods: number) => {
    const rows: TargetRow[] = [];
    for (const p of plans) {
      const sub = p.subsection;
      if (sub.planKind === 'none' || sub.role === 'remainder' || sub.role === 'unassigned') continue;
      const got = received.get(sub.id) ?? 0;
      if (sub.planKind === 'dated' && sub.targetCents !== null && sub.targetDate) {
        const status = p.status;
        rows.push({
          subsectionId: sub.id,
          name: sub.name,
          currency: sub.currency,
          kind: status?.kind ?? 'on_track',
          amountCents: status?.amountCents ?? 0,
          receivedCents: got,
          plannedCents: p.contributionCents * periods,
          goal: { balanceCents: p.balanceCents, targetCents: sub.targetCents, targetDate: sub.targetDate },
        });
        continue;
      }
      const planned = p.contributionCents * periods;
      if (planned <= 0) continue;
      rows.push({
        subsectionId: sub.id,
        name: sub.name,
        currency: sub.currency,
        kind: got > planned ? 'ahead' : got === planned ? 'met' : 'behind',
        amountCents: Math.abs(got - planned),
        receivedCents: got,
        plannedCents: planned,
        goal: null,
      });
    }
    if (rows.length > 0) groups.push({ label, currency, rows });
  };
  for (const income of plan.incomes) {
    const source = income.source;
    addGroup(
      `${source.name} · ${source.currency}`,
      source.currency,
      income.subsections,
      periodsStartingIn(source.cadence, source.anchorDate, start, end).length,
    );
  }
  addGroup('Funded by hand', plan.homeCurrency, plan.byHand, byHandWeeks);
  const allTargets = groups.flatMap((g) => g.rows);

  // Bills: estimate vs paid -------------------------------------------------
  const subOf = new Map(subs.map((s) => [s.id, s]));
  const billMap = new Map<string, BillRow & { items: Set<string>; lastPaid: Map<string, number> }>();
  for (const e of live.filter((x) => x.kind === 'expense').sort((a, b) => a.id.localeCompare(b.id))) {
    const from = linesOf(e.id).find((l) => l.subsectionId);
    const sub = subOf.get(from?.subsectionId ?? '');
    if (!sub || sub.role === 'remainder' || sub.role === 'unassigned' || sub.role === 'correction') continue;
    const paid = -(from?.amountCents ?? 0);
    const row = billMap.get(sub.id) ?? {
      subsectionId: sub.id,
      name: sub.name,
      currency: sub.currency,
      paidCents: 0,
      estimateCents: 0,
      billCount: 0,
      fixed: sub.planKind === 'recurring',
      items: new Set<string>(),
      lastPaid: new Map<string, number>(),
    };
    row.paidCents += paid;
    row.estimateCents =
      row.estimateCents === null || e.estimateCents === null ? null : row.estimateCents + e.estimateCents;
    row.items.add(e.lineItemId ?? sub.id);
    row.lastPaid.set(e.lineItemId ?? `sub:${sub.id}`, paid);
    billMap.set(sub.id, row);
  }
  const bills: BillRow[] = [...billMap.values()].map(({ items: billItems, lastPaid: _, ...row }) => ({
    ...row,
    billCount: billItems.size,
  }));

  // Raise suggestions: the last payment is above the estimate now in force (same currency only).
  const raises: RaiseSuggestion[] = [];
  for (const row of billMap.values()) {
    const sub = subOf.get(row.subsectionId);
    if (!sub) continue;
    for (const [key, paid] of row.lastPaid) {
      if (key.startsWith('sub:')) {
        if (sub.planKind !== 'recurring' || sub.paymentCurrency !== sub.currency || sub.amountCents === null) continue;
        if (paid > sub.amountCents) {
          raises.push({
            key,
            name: sub.name,
            currency: sub.currency,
            paidCents: paid,
            lineItemId: null,
            subsectionId: sub.id,
            estimateCents: paid,
          });
        }
        continue;
      }
      const item = items.find((i) => i.id === key);
      if (!item || item.archivedAt || item.paymentCurrency !== sub.currency) continue;
      const share = Math.ceil((item.estimateCents * item.shareBp) / 10000);
      if (paid > share) {
        raises.push({
          key: `item:${item.id}`,
          name: item.name,
          currency: sub.currency,
          paidCents: paid,
          lineItemId: item.id,
          subsectionId: sub.id,
          estimateCents: Math.ceil((paid * 10000) / item.shareBp),
        });
      }
    }
  }

  // Spending periods that start in the month ---------------------------------
  const spending: CurrencySpending[] = [];
  const spendingSources = sources
    .filter((s) => s.isSpendingPeriodSource)
    .sort((a, b) => Number(b.currency === plan.homeCurrency) - Number(a.currency === plan.homeCurrency));
  for (const source of spendingSources) {
    const rows: SpendingRow[] = [];
    const categories = new Map<string, number>();
    let untracked = 0;
    let planned = 0;
    for (const p of periodsStartingIn(source.cadence, source.anchorDate, start, end)) {
      const period = await getSpendingPeriod(source.currency, p.start);
      const s = period?.summary;
      if (!period?.started || !s) continue;
      rows.push({
        start: p.start,
        end: p.end,
        carriedCents: s.carriedCents,
        availableCents: s.availableCents + s.addedCents,
        spentCents: s.spentCents + s.untrackedCents,
        leftCents: s.leftCents,
      });
      planned += s.fromIncomeCents + s.addedCents;
      for (const item of await getSpendingItems(period)) {
        if (item.kind === 'adjustment') untracked += item.amountCents;
        else
          categories.set(
            item.categoryName ?? 'Unlabeled',
            (categories.get(item.categoryName ?? 'Unlabeled') ?? 0) + item.amountCents,
          );
      }
    }
    if (rows.length === 0) continue;
    const first = rows[0] as SpendingRow;
    const last = rows[rows.length - 1] as SpendingRow;
    spending.push({
      currency: source.currency,
      periods: rows,
      plannedCents: planned,
      spentCents: rows.reduce((sum, r) => sum + r.spentCents, 0),
      underCents: last.leftCents - first.carriedCents,
      carriedOutCents: last.leftCents,
      categories: [...categories].map(([name, cents]) => ({ name, cents })).sort((a, b) => b.cents - a.cents),
      untrackedCents: untracked,
    });
  }

  return {
    month,
    start,
    end,
    targets: groups,
    met: allTargets.filter((t) => t.kind !== 'behind').length,
    total: allTargets.length,
    bills,
    raises,
    spending,
    hasData: liveIds.size > 0,
  };
}

/** "Raise electricity estimate to $165.00": saves a new estimate on a bill or a recurring subsection. */
export async function raiseEstimate(input: {
  lineItemId: string | null;
  subsectionId: string;
  estimateCents: number;
}): Promise<void> {
  const ctx = await requireContext();
  if (!Number.isSafeInteger(input.estimateCents) || input.estimateCents <= 0) throw new RepoError('Enter an estimate');
  if (input.lineItemId) {
    const item = await db.select().from(lineItem).where(eq(lineItem.id, input.lineItemId)).get();
    if (!item || item.householdId !== ctx.householdId) throw new RepoError('Unknown bill');
    await transaction([
      db.update(lineItem).set({ estimateCents: input.estimateCents }).where(eq(lineItem.id, item.id)),
    ]);
    return;
  }
  const sub = await db.select().from(subsection).where(eq(subsection.id, input.subsectionId)).get();
  if (!sub || sub.householdId !== ctx.householdId || sub.planKind !== 'recurring')
    throw new RepoError('Unknown subsection');
  await transaction([db.update(subsection).set({ amountCents: input.estimateCents }).where(eq(subsection.id, sub.id))]);
}
