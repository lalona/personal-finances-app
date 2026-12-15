import { addDays, addMonths, dayNumber, type IsoDate } from '@sfa/core';

/**
 * A bucket's plan says what it's for and when the money is needed. From it the app works out how much
 * to put in each week. All amounts are cents in the plan's currency.
 */
export type BucketKind = 'bill' | 'goal' | 'none';

export type Every = 'week' | 'month' | 'year';

export interface Repeating {
  amount: number;
  every: Every;
  /** How many weeks, months or years between payments: 6 + month = every 6 months. */
  interval: number;
  nextDue: IsoDate;
}

export type Target =
  | { type: 'none' }
  | { type: 'by_date'; amount: number; date: IsoDate }
  | ({ type: 'repeats' } & Repeating)
  | { type: 'items'; items: readonly (Repeating & { name: string })[] };

export interface BucketPlan {
  kind: BucketKind;
  target: Target;
}

/** Weeks per month, in tenths: 43 = 4.3, 40 = 4. A household setting, as in v1. */
export type WeeksPerMonthTenths = 40 | 43;

/** Whole weeks from `today` until `date`, at least 1 (a date this week still needs this week's money). */
export function weeksUntil(today: IsoDate, date: IsoDate): number {
  const days = dayNumber(date) - dayNumber(today);
  return Math.max(1, Math.ceil(days / 7));
}

/** Weeks in one cycle of a repeating payment, in tenths. */
function cycleWeeksTenths(every: Every, interval: number, weeksPerMonth: WeeksPerMonthTenths): number {
  switch (every) {
    case 'week':
      return 10 * interval;
    case 'month':
      return weeksPerMonth * interval;
    case 'year':
      return 520 * interval;
  }
}

/** The steady weekly amount that covers a repeating payment, rounded up so the plan never falls short. */
export function steadyWeekly(item: Repeating, weeksPerMonth: WeeksPerMonthTenths): number {
  return Math.ceil((item.amount * 10) / cycleWeeksTenths(item.every, item.interval, weeksPerMonth));
}

/**
 * How much to put in the bucket this week.
 * - By date or repeating: what's still missing for the next due date, divided by the weeks left.
 * - Items: the sum of each item's steady weekly amount (the balance is shared by all items).
 * Rounded up; never negative.
 */
export function weeklyNeed(
  plan: BucketPlan,
  balance: number,
  today: IsoDate,
  weeksPerMonth: WeeksPerMonthTenths,
): number {
  const t = plan.target;
  switch (t.type) {
    case 'none':
      return 0;
    case 'by_date': {
      const missing = Math.max(0, t.amount - balance);
      return Math.ceil(missing / weeksUntil(today, t.date));
    }
    case 'repeats': {
      const missing = Math.max(0, t.amount - balance);
      return Math.ceil(missing / weeksUntil(today, currentDue(t, today)));
    }
    case 'items':
      return t.items.reduce((sum, item) => sum + steadyWeekly(item, weeksPerMonth), 0);
  }
}

/** The due date after `date` for a repeating payment: what "Once a periodic bill is paid, it starts over" moves to. */
export function nextDueAfter(item: Repeating): IsoDate {
  switch (item.every) {
    case 'week':
      return addDays(item.nextDue, 7 * item.interval);
    case 'month':
      return addMonths(item.nextDue, item.interval);
    case 'year':
      return addMonths(item.nextDue, 12 * item.interval);
  }
}

/**
 * The due date that is next from `today`: the stored next due date, moved forward a cycle at a time while
 * it is in the past. The stored date is configuration and never changes by itself; the app works this out.
 */
export function currentDue(item: Repeating, today: IsoDate): IsoDate {
  const start = item.nextDue;
  const day = Number(start.slice(8, 10));
  // Count cycles from the stored date (not one after another) so a 31st stays the 31st after February.
  const at = (n: number): IsoDate => {
    switch (item.every) {
      case 'week':
        return addDays(start, 7 * item.interval * n);
      case 'month':
        return addMonths(start, item.interval * n, day);
      case 'year':
        return addMonths(start, 12 * item.interval * n, day);
    }
  };
  let n = 0;
  while (dayNumber(at(n)) < dayNumber(today)) n++;
  return at(n);
}
