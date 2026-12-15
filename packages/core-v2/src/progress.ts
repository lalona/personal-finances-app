import type { CurrencyCode, IsoDate } from '@sfa/core';
import type { Location, Movement } from './model';
import { type BucketPlan, type WeeksPerMonthTenths, weeklyNeed } from './plan';

/**
 * How a bucket is doing this week against its plan. See "Ahead or behind" in plan/v2/spec.md.
 *
 * - This week's amount is the weekly amount worked out from the balance at the start of the week, so it
 *   stays the same all week however much you add.
 * - What you put in this week counts every change to the bucket in your own locations, except paying out:
 *   money going to an outside location (Spent, a phone company), or the undo of money that came in from one.
 *   Paying a bill is what the bucket is for, so it never puts it behind.
 * - Behind: you put in less than this week's amount (taking money out counts as less). Ahead: more.
 * - A by-date or repeating target already reached at the start of the week compares the balance with the
 *   target instead: above it is ahead, below it is behind.
 */

export interface WeekChange {
  /** Every change this week, in cents. */
  change: number;
  /** The part that counts toward this week's amount (everything but paying out). */
  counted: number;
}

/** Whether a movement pays money out of your buckets (or undoes money that came in from outside). */
function paysOut(m: Movement, locations: ReadonlyMap<string, Location>): boolean {
  const toOutside = locations.get(m.to.locationId)?.owner === 'outside';
  const fromOutside = locations.get(m.from.locationId)?.owner === 'outside';
  return m.reversesId ? fromOutside && !toOutside : toOutside && !fromOutside;
}

/**
 * Each bucket's change per currency over the given movements (the week's), counting your own locations
 * only, as bucket balances do.
 */
export function bucketWeekChanges(
  movements: readonly Movement[],
  locations: ReadonlyMap<string, Location>,
): Map<string, Map<CurrencyCode, WeekChange>> {
  const result = new Map<string, Map<CurrencyCode, WeekChange>>();
  const add = (bucketId: string, locationId: string, cents: number, counts: boolean) => {
    const loc = locations.get(locationId);
    if (loc?.owner !== 'mine') return;
    let perCurrency = result.get(bucketId);
    if (!perCurrency) {
      perCurrency = new Map();
      result.set(bucketId, perCurrency);
    }
    const entry = perCurrency.get(loc.currency) ?? { change: 0, counted: 0 };
    entry.change += cents;
    if (counts) entry.counted += cents;
    perCurrency.set(loc.currency, entry);
  };
  for (const m of movements) {
    const counts = !paysOut(m, locations);
    add(m.from.bucketId, m.from.locationId, -m.amountOut, counts);
    add(m.to.bucketId, m.to.locationId, m.amountIn, counts);
  }
  return result;
}

export type PlanStatus =
  | { kind: 'behind'; amount: number }
  | { kind: 'ahead'; amount: number }
  | { kind: 'on_track'; amount: 0 };

export interface WeekProgress {
  /** This week's amount: cents to put in this week, fixed from the balance at the start of the week. */
  weekly: number;
  /** What counted toward it so far. */
  putIn: number;
  status: PlanStatus;
}

function status(diff: number): PlanStatus {
  if (diff < 0) return { kind: 'behind', amount: -diff };
  if (diff > 0) return { kind: 'ahead', amount: diff };
  return { kind: 'on_track', amount: 0 };
}

/** This week's amount and whether the bucket is ahead or behind. Null for a bucket without a target. */
export function weekProgress(
  plan: BucketPlan,
  balanceAtStart: number,
  change: WeekChange,
  weekStart: IsoDate,
  weeksPerMonth: WeeksPerMonthTenths,
): WeekProgress | null {
  const t = plan.target;
  if (t.type === 'none') return null;
  const weekly = weeklyNeed(plan, balanceAtStart, weekStart, weeksPerMonth);
  const putIn = change.counted;
  if ((t.type === 'by_date' || t.type === 'repeats') && balanceAtStart >= t.amount) {
    return { weekly, putIn, status: status(balanceAtStart + change.change - t.amount) };
  }
  return { weekly, putIn, status: status(putIn - weekly) };
}
