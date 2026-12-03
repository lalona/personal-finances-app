/**
 * Spending period numbers for a currency (plan/weekly-spending.md). The period follows the
 * currency's spending-period income source; the math is `summarizeSpendingPeriod` in core.
 */
import {
  compareLedgerPosition,
  type IsoDate,
  ledgerAnchor,
  type Period,
  periodContaining,
  type SpendingPeriodSummary,
  summarizeSpendingPeriod,
} from '@sfa/core';
import { and, asc, between, desc, eq, exists, gt, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import { db } from '@/db/client';
import { entry, entryLine, incomeSource, location, spendingCategory } from '@/db/schema';
import { requireContext } from './context';
import { getCurrencyPools } from './pools';

const reversal = alias(entry, 'reversal');
const notReversed = sql`NOT EXISTS (SELECT 1 FROM ${entry} AS r WHERE r.reverses_entry_id = ${entry.id})`;

/**
 * Each entry's ledger anchor (core `ledgerAnchor`): a reversal or an edit sits right after the
 * entry it corrects, so a correction counts in the period of the entry it corrects.
 */
async function loadAnchors(householdId: string): Promise<Map<string, string>> {
  const links = await db
    .select({ id: entry.id, reversesEntryId: entry.reversesEntryId, replacesEntryId: entry.replacesEntryId })
    .from(entry)
    .where(eq(entry.householdId, householdId))
    .all();
  return ledgerAnchor(links);
}

/**
 * The income that starts a period and its allocation. With `{ after }`, the first income that
 * counts for a later period: a period with no paycheck (skipped or missed) doesn't end the one
 * before it, the next paycheck that arrives does.
 */
async function incomeAndAllocation(sourceId: string, period: Period, options: { after?: boolean } = {}) {
  const income = await db
    .select({ id: entry.id })
    .from(entry)
    .where(
      and(
        eq(entry.kind, 'income'),
        eq(entry.incomeSourceId, sourceId),
        options.after ? gt(entry.planningDate, period.end) : between(entry.planningDate, period.start, period.end),
        notReversed,
      ),
    )
    .orderBy(asc(entry.planningDate), asc(entry.id))
    .limit(1)
    .get();
  if (!income) return null;
  const allocation = await db
    .select({ id: entry.id })
    .from(entry)
    .where(and(eq(entry.kind, 'allocation'), eq(entry.parentEntryId, income.id), notReversed))
    .orderBy(asc(entry.id))
    .limit(1)
    .get();
  // Income is logged and allocated in one step; with nothing to allocate, the income itself
  // starts the period.
  return { incomeEntryId: income.id, allocationEntryId: allocation?.id ?? income.id };
}

export interface SpendingPeriod {
  currency: string;
  incomeSourceId: string;
  period: Period;
  /** False until this period's income is allocated ("Not started"). */
  started: boolean;
  /** The numbers, once started. */
  summary: SpendingPeriodSummary | null;
  /** Ledger bounds: the entry that started the period, and the one that ended it (null = still running). */
  startEntryId: string | null;
  endEntryId: string | null;
}

/**
 * The spending period containing `date` for a currency, or null when the currency has no
 * spending-period income source. For the previous period, pass the day before `period.start`.
 */
export async function getSpendingPeriod(currency: string, date: IsoDate): Promise<SpendingPeriod | null> {
  const ctx = await requireContext();
  const source = await db
    .select()
    .from(incomeSource)
    .where(
      and(
        eq(incomeSource.householdId, ctx.householdId),
        eq(incomeSource.currency, currency),
        eq(incomeSource.isSpendingPeriodSource, true),
        isNull(incomeSource.archivedAt),
      ),
    )
    .get();
  const pools = await getCurrencyPools(currency, ctx.householdId);
  if (!source || !pools) return null;

  const period = periodContaining(source.cadence, source.anchorDate, date);
  const base = { currency, incomeSourceId: source.id, period };
  const marks = await incomeAndAllocation(source.id, period);
  if (!marks?.allocationEntryId)
    return { ...base, started: false, summary: null, startEntryId: null, endEntryId: null };

  const next = await incomeAndAllocation(source.id, period, { after: true });

  const lines = await db
    .select({
      entryId: entry.id,
      kind: entry.kind,
      amountCents: entryLine.amountCents,
      spendingCategoryId: entry.spendingCategoryId,
      cancelled: sql<number>`${or(
        eq(entry.kind, 'reversal'),
        exists(db.select({ one: sql`1` }).from(reversal).where(eq(reversal.reversesEntryId, entry.id))),
      )}`,
    })
    .from(entryLine)
    .innerJoin(entry, eq(entry.id, entryLine.entryId))
    .where(eq(entryLine.subsectionId, pools.remainderId))
    .orderBy(asc(entry.id), asc(entryLine.id))
    .all();
  const anchors = await loadAnchors(ctx.householdId);

  const summary = summarizeSpendingPeriod(
    lines.map((l) => ({ ...l, anchorId: anchors.get(l.entryId) ?? l.entryId, cancelled: Boolean(l.cancelled) })),
    {
      incomeEntryId: marks.incomeEntryId,
      allocationEntryId: marks.allocationEntryId,
      nextIncomeEntryId: next?.allocationEntryId ? next.incomeEntryId : null,
      nextAllocationEntryId: next?.allocationEntryId ?? null,
    },
  );
  return {
    ...base,
    started: true,
    summary,
    startEntryId: marks.incomeEntryId,
    endEntryId: next?.allocationEntryId ? next.incomeEntryId : null,
  };
}

export interface SpendingItem {
  entryId: string;
  kind: 'expense' | 'adjustment';
  occurredOn: IsoDate;
  /** Positive = money spent (or missing, for an untracked gap). */
  amountCents: number;
  categoryId: string | null;
  categoryName: string | null;
  note: string | null;
  locationId: string | null;
  locationName: string | null;
}

/** The spends and untracked gaps of a started period, newest first. Changed or deleted ones are left out. */
export async function getSpendingItems(period: SpendingPeriod): Promise<SpendingItem[]> {
  const ctx = await requireContext();
  const pools = await getCurrencyPools(period.currency, ctx.householdId);
  if (!pools || !period.startEntryId) return [];
  const locLine = alias(entryLine, 'loc_line');
  const rows = await db
    .select({
      entryId: entry.id,
      kind: entry.kind,
      occurredOn: entry.occurredOn,
      amountCents: entryLine.amountCents,
      // A removed (archived) category doesn't join, so its spends read as Unlabeled.
      categoryId: spendingCategory.id,
      categoryName: spendingCategory.name,
      note: entry.note,
      locationId: location.id,
      locationName: location.name,
    })
    .from(entryLine)
    .innerJoin(entry, eq(entry.id, entryLine.entryId))
    .leftJoin(locLine, and(eq(locLine.entryId, entry.id), isNotNull(locLine.locationId)))
    .leftJoin(location, eq(location.id, locLine.locationId))
    .leftJoin(
      spendingCategory,
      and(eq(spendingCategory.id, entry.spendingCategoryId), isNull(spendingCategory.archivedAt)),
    )
    .where(
      and(eq(entryLine.subsectionId, pools.remainderId), inArray(entry.kind, ['expense', 'adjustment']), notReversed),
    )
    .orderBy(desc(entry.occurredOn), desc(entry.id))
    .all();
  // In the period by ledger position, so an edited spend stays in the week it was first logged.
  const anchors = await loadAnchors(ctx.householdId);
  const start = { entryId: period.startEntryId };
  const end = period.endEntryId ? { entryId: period.endEntryId } : null;
  return rows
    .filter((r) => {
      const at = { entryId: r.entryId, anchorId: anchors.get(r.entryId) };
      return compareLedgerPosition(at, start) > 0 && (end === null || compareLedgerPosition(at, end) < 0);
    })
    .map((r) => ({ ...r, kind: r.kind as SpendingItem['kind'], amountCents: -r.amountCents }));
}
