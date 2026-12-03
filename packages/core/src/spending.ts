/**
 * Spending period numbers (plan/weekly-spending.md). A currency's spending money is its
 * remainder subsection. A spending period starts when the spending-period income source's
 * income for that period is allocated, and ends when the next period's is.
 *
 * Which period an entry belongs to follows ledger order (entry IDs are UUIDv7, so they sort
 * by when they were written), not dates: a spend logged after this week's allocation counts
 * this week, and an untracked gap counts in the period when the count happened.
 *
 * Corrections are the exception: a reversal or a replacement (an edit) is placed right after
 * the entry it corrects, by ordering on `(anchorId, entryId)` (see `ledgerAnchor`). Editing or
 * undoing a spend from an earlier week then changes that week, not the current one.
 */
import type { EntryKind } from './ledger';

/** One line on the remainder subsection, with what the summary needs to know about its entry. */
export interface RemainderLine {
  entryId: string;
  /**
   * Where the entry sits in ledger order: its own ID, or for a reversal or a replacement the
   * anchor of the entry it corrects. Defaults to `entryId`.
   */
  anchorId?: string;
  kind: EntryKind;
  amountCents: number;
  /** The entry has been reversed, or is itself a reversal. Such lines are left out of the totals. */
  cancelled: boolean;
  spendingCategoryId: string | null;
}

/** The entries that mark where a spending period starts and ends. */
export interface SpendingPeriodMarks {
  /** The period's income from the spending-period source. */
  incomeEntryId: string;
  /** The allocation of that income. The period starts right after it. */
  allocationEntryId: string;
  /** The next period's income and allocation, if they exist. The period ends right before them. */
  nextIncomeEntryId?: string | null;
  nextAllocationEntryId?: string | null;
}

export interface SpendingPeriodSummary {
  /** Spending money just before the allocation, not counting this period's income. Negative = overspent last period. */
  carriedCents: number;
  /** What this period's income left as spending money after its allocation. */
  fromIncomeCents: number;
  /** carried + from income: the remainder balance right after the allocation. */
  availableCents: number;
  /** Allocations into spending money since then (from Unassigned, or covering an overspend). */
  addedCents: number;
  /** Allocations out of spending money since then (a leftover moved to a goal). Positive number. */
  movedOutCents: number;
  /** Spends logged in the period. Positive number. */
  spentCents: number;
  /** Reconciliation gaps (adjustments) in the period. Positive = money missing. */
  untrackedCents: number;
  /** The remainder balance at the end of the period (now, for the current one). Negative = over. */
  leftCents: number;
  /** Spends per category in the period; `null` = Unlabeled. Positive numbers. */
  byCategory: { spendingCategoryId: string | null; spentCents: number }[];
}

/** An entry's link to the entry it corrects, for `ledgerAnchor`. */
export interface EntryLink {
  id: string;
  reversesEntryId?: string | null;
  replacesEntryId?: string | null;
}

/**
 * The anchor of each entry: itself, except a reversal (the anchor of the entry it reverses)
 * and a replacement (the anchor of the entry it replaces). Links to entries not given stop at
 * the last one known.
 */
export function ledgerAnchor(entries: readonly EntryLink[]): Map<string, string> {
  const byId = new Map(entries.map((e) => [e.id, e]));
  const anchors = new Map<string, string>();
  const find = (id: string, seen: Set<string>): string => {
    const known = anchors.get(id);
    if (known) return known;
    const e = byId.get(id);
    const target = e?.reversesEntryId ?? e?.replacesEntryId ?? null;
    const anchor = target && byId.has(target) && !seen.has(target) ? find(target, seen.add(id)) : id;
    anchors.set(id, anchor);
    return anchor;
  };
  for (const e of entries) find(e.id, new Set());
  return anchors;
}

/** Ledger position: by anchor, then by entry ID. Negative when `a` comes first. */
export function compareLedgerPosition(
  a: { entryId: string; anchorId?: string },
  b: { entryId: string; anchorId?: string },
): number {
  const aa = a.anchorId ?? a.entryId;
  const ba = b.anchorId ?? b.entryId;
  if (aa !== ba) return aa < ba ? -1 : 1;
  return a.entryId === b.entryId ? 0 : a.entryId < b.entryId ? -1 : 1;
}

/**
 * Works out a spending period's numbers from the remainder's lines, in any order: they are
 * sorted by ledger position (`compareLedgerPosition`). The marks are never corrections, so
 * each sits at its own ID.
 */
export function summarizeSpendingPeriod(
  lines: readonly RemainderLine[],
  marks: SpendingPeriodMarks,
): SpendingPeriodSummary {
  const { incomeEntryId, allocationEntryId } = marks;
  const nextIncome = marks.nextIncomeEntryId ?? null;
  const end = marks.nextAllocationEntryId ?? null;

  let carried = 0;
  let fromIncome = 0;
  let added = 0;
  let movedOut = 0;
  let spent = 0;
  let untracked = 0;
  let left = 0;
  const categories = new Map<string | null, number>();

  const at = (entryId: string) => ({ entryId });
  const sorted = [...lines].sort(compareLedgerPosition);
  for (const line of sorted) {
    if (end !== null && compareLedgerPosition(line, at(end)) >= 0) break;
    if (line.entryId === nextIncome) continue;
    if (line.entryId === incomeEntryId || line.entryId === allocationEntryId) {
      fromIncome += line.amountCents;
      left += line.amountCents;
      continue;
    }
    left += line.amountCents;
    if (compareLedgerPosition(line, at(allocationEntryId)) < 0) {
      carried += line.amountCents;
      continue;
    }
    if (line.cancelled) continue;
    if (line.kind === 'expense') {
      spent -= line.amountCents;
      const key = line.spendingCategoryId;
      categories.set(key, (categories.get(key) ?? 0) - line.amountCents);
    } else if (line.kind === 'adjustment') {
      untracked -= line.amountCents;
    } else if (line.kind === 'allocation') {
      if (line.amountCents > 0) added += line.amountCents;
      else movedOut -= line.amountCents;
    }
  }

  return {
    carriedCents: carried,
    fromIncomeCents: fromIncome,
    availableCents: carried + fromIncome,
    addedCents: added,
    movedOutCents: movedOut,
    spentCents: spent,
    untrackedCents: untracked,
    leftCents: left,
    byCategory: [...categories].map(([spendingCategoryId, spentCents]) => ({ spendingCategoryId, spentCents })),
  };
}
