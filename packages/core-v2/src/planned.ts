import { addDays, addMonths, type IsoDate } from '@sfa/core';
import type { Movement, Pair } from './model';
import { liveMovements } from './movement';

/**
 * A planned movement is a reminder of a movement you intend to make. It never moves money: when it is due
 * you record the real movement, with the real amounts, and that movement points back at the plan.
 */
export interface PlannedMovement {
  id: string;
  from: Pair;
  to: Pair;
  /** What you expect to move, in the from location's currency. */
  expectedAmount: number;
  firstOn: IsoDate;
  repeat: 'once' | 'week' | 'month' | 'year';
  /** Weeks, months or years between occurrences. */
  interval: number;
  /** Stop after this many occurrences (null: no limit). */
  count?: number | null;
  /** Part of a loan: occurrences stop once the loan is repaid. */
  loanId?: string | null;
  /** `cover` puts money back into the place it left (see `coverOccurrence`); `plan` is any other. */
  kind?: 'plan' | 'cover';
  archivedAt?: string | null;
}

/** Skip an occurrence, or move it to another date or amount. Kept per (plan, original date). */
export interface PlannedException {
  plannedId: string;
  dueOn: IsoDate;
  action: 'skip' | 'change';
  newOn?: IsoDate | null;
  newAmount?: number | null;
}

export interface Occurrence {
  plannedId: string;
  /** The date the rule gives; identifies the occurrence even when it was moved. */
  dueOn: IsoDate;
  /** The date it shows on: the moved date, if any. */
  showOn: IsoDate;
  expectedAmount: number;
  status: 'due' | 'done' | 'skipped';
}

/** The n-th date of a plan (0 = firstOn). Monthly dates keep the first day and clamp to short months. */
export function occurrenceDate(plan: PlannedMovement, n: number): IsoDate {
  switch (plan.repeat) {
    case 'once':
      return plan.firstOn;
    case 'week':
      return addDays(plan.firstOn, 7 * plan.interval * n);
    case 'month':
      return addMonths(plan.firstOn, plan.interval * n);
    case 'year':
      return addMonths(plan.firstOn, 12 * plan.interval * n);
  }
}

/**
 * The occurrences of a plan up to `until`, each with its status. An occurrence is done when a live
 * movement records it (undoing that movement makes it due again). A plan tied to a loan stops once the
 * loan has nothing left to repay, given as `loanRemaining`. Its reminders expect no more than what's left
 * when they're in the loan's currency (`inLoanCurrency`, the default); in another currency they keep
 * their planned amount, since what's left can't be compared.
 */
export function occurrences(
  plan: PlannedMovement,
  until: IsoDate,
  exceptions: readonly PlannedException[],
  movements: readonly Movement[],
  loanRemaining?: number,
  inLoanCurrency = true,
): Occurrence[] {
  const done = new Set(
    liveMovements(movements)
      .filter((m) => m.plannedId === plan.id && m.plannedOn)
      .map((m) => m.plannedOn as string),
  );
  const byDate = new Map(exceptions.filter((e) => e.plannedId === plan.id).map((e) => [e.dueOn, e]));
  const result: Occurrence[] = [];
  const max = plan.repeat === 'once' ? 1 : (plan.count ?? Number.POSITIVE_INFINITY);
  for (let n = 0; n < max; n++) {
    const dueOn = occurrenceDate(plan, n);
    if (dueOn > until) break;
    const exception = byDate.get(dueOn);
    const status = done.has(dueOn) ? 'done' : exception?.action === 'skip' ? 'skipped' : 'due';
    result.push({
      plannedId: plan.id,
      dueOn,
      showOn: exception?.action === 'change' && exception.newOn ? exception.newOn : dueOn,
      expectedAmount: exception?.action === 'change' && exception.newAmount ? exception.newAmount : plan.expectedAmount,
      status,
    });
  }
  if (loanRemaining === undefined) return result;
  // A loan's reminders expect no more than what's left, and stop once it's repaid.
  let left = loanRemaining;
  return result.map((o) => {
    if (o.status !== 'due') return o;
    if (left <= 0) return { ...o, status: 'skipped' as const };
    if (!inLoanCurrency) return o;
    const expected = Math.min(o.expectedAmount, left);
    left -= expected;
    return { ...o, expectedAmount: expected };
  });
}

/** What's still owed on a loan: what was taken minus what was repaid, counting only live movements. */
export function loanRemaining(loanId: string, movements: readonly Movement[]): number {
  let left = 0;
  for (const m of liveMovements(movements)) {
    if (m.loanId !== loanId) continue;
    if (m.loanRole === 'taken') left += m.amountOut;
    if (m.loanRole === 'repayment') left -= m.amountIn;
  }
  return left;
}

/**
 * A cover: money that left a place (its `to` side) now, to be put back later from another source (its
 * `from` side), maybe in another currency. Not a loan: no bucket owes another.
 *
 * What's to cover is what the covered movements took out (live ones; undoing one takes it off) plus an
 * amount typed for a cover made without a movement, in the covered place's currency. What came back is
 * what arrived through movements that record the cover. It has one occurrence, due while anything is
 * left; recording part of it leaves the rest due.
 */
export interface CoverProgress {
  total: number;
  recovered: number;
  left: number;
}

export function coverProgress(
  plan: PlannedMovement,
  coveredIds: ReadonlySet<string>,
  typedAmount: number,
  movements: readonly Movement[],
): CoverProgress {
  let total = typedAmount;
  let recovered = 0;
  for (const m of liveMovements(movements)) {
    if (coveredIds.has(m.id)) total += m.amountOut;
    if (m.plannedId === plan.id) recovered += m.amountIn;
  }
  return { total, recovered, left: Math.max(0, total - recovered) };
}

/** A cover's one occurrence: due with what's left, done once nothing is, or skipped. */
export function coverOccurrence(
  plan: PlannedMovement,
  progress: CoverProgress,
  exceptions: readonly PlannedException[],
): Occurrence {
  const exception = exceptions.find((e) => e.plannedId === plan.id && e.dueOn === plan.firstOn);
  const status = progress.left <= 0 ? 'done' : exception?.action === 'skip' ? 'skipped' : 'due';
  return {
    plannedId: plan.id,
    dueOn: plan.firstOn,
    showOn: exception?.action === 'change' && exception.newOn ? exception.newOn : plan.firstOn,
    expectedAmount: progress.left,
    status,
  };
}
