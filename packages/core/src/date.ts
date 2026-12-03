/**
 * Business dates are plain `YYYY-MM-DD` strings with no time zone. All arithmetic here
 * works on whole days in UTC, so a date never shifts.
 */

/** A `YYYY-MM-DD` date. */
export type IsoDate = string;

export type Cadence = 'weekly' | 'biweekly' | 'monthly' | 'yearly';

export const CADENCES: readonly Cadence[] = ['weekly', 'biweekly', 'monthly', 'yearly'];

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

export function isIsoDate(value: string): boolean {
  const match = DATE_RE.exec(value);
  if (!match) return false;
  const [, y, m, d] = match;
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  return date.getUTCFullYear() === Number(y) && date.getUTCMonth() === Number(m) - 1 && date.getUTCDate() === Number(d);
}

function parts(date: IsoDate): [number, number, number] {
  if (!isIsoDate(date)) throw new RangeError(`Not a YYYY-MM-DD date: ${date}`);
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return [y, m, d];
}

/** Days since 1970-01-01. */
export function dayNumber(date: IsoDate): number {
  const [y, m, d] = parts(date);
  return Date.UTC(y, m - 1, d) / MS_PER_DAY;
}

export function fromDayNumber(days: number): IsoDate {
  return new Date(days * MS_PER_DAY).toISOString().slice(0, 10);
}

export function addDays(date: IsoDate, days: number): IsoDate {
  return fromDayNumber(dayNumber(date) + days);
}

function daysInMonth(year: number, month1: number): number {
  return new Date(Date.UTC(year, month1, 0)).getUTCDate();
}

/**
 * Adds whole months, keeping `day` (default: the date's own day) and clamping it to the
 * end of shorter months: Jan 31 + 1 month = Feb 28 (or 29).
 */
export function addMonths(date: IsoDate, months: number, day?: number): IsoDate {
  const [y, m, d] = parts(date);
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month1 = (index % 12) + 1;
  const wanted = day ?? d;
  const clamped = Math.min(wanted, daysInMonth(year, month1));
  return `${String(year).padStart(4, '0')}-${String(month1).padStart(2, '0')}-${String(clamped).padStart(2, '0')}`;
}

export interface Period {
  /** First day, inclusive. */
  start: IsoDate;
  /** Last day, inclusive. */
  end: IsoDate;
}

/** The start of planning period number `n` (0 = the one containing the anchor; negative = earlier). */
export function periodStart(cadence: Cadence, anchor: IsoDate, n: number): IsoDate {
  switch (cadence) {
    case 'weekly':
      return addDays(anchor, 7 * n);
    case 'biweekly':
      return addDays(anchor, 14 * n);
    case 'monthly':
      return addMonths(anchor, n, parts(anchor)[2]);
    case 'yearly':
      return addMonths(anchor, 12 * n, parts(anchor)[2]);
  }
}

/** Which planning period (by number) contains `date`. */
export function periodIndex(cadence: Cadence, anchor: IsoDate, date: IsoDate): number {
  const diff = dayNumber(date) - dayNumber(anchor);
  if (cadence === 'weekly') return Math.floor(diff / 7);
  if (cadence === 'biweekly') return Math.floor(diff / 14);
  const [ay, am] = parts(anchor);
  const [dy, dm] = parts(date);
  const months = (dy - ay) * 12 + (dm - am);
  let n = cadence === 'monthly' ? months : Math.floor(months / 12);
  // The estimate can be one off because of the day of the month; step to the right period.
  while (dayNumber(periodStart(cadence, anchor, n)) > dayNumber(date)) n--;
  while (dayNumber(periodStart(cadence, anchor, n + 1)) <= dayNumber(date)) n++;
  return n;
}

/**
 * The planning period that contains `date`, for an income source with this cadence whose
 * first period starts on `anchor`.
 */
export function periodContaining(cadence: Cadence, anchor: IsoDate, date: IsoDate): Period {
  const n = periodIndex(cadence, anchor, date);
  return { start: periodStart(cadence, anchor, n), end: addDays(periodStart(cadence, anchor, n + 1), -1) };
}

export function isInPeriod(date: IsoDate, period: Period): boolean {
  return date >= period.start && date <= period.end;
}

/** Today's date on this device, in its local time zone. */
export function today(now: Date = new Date()): IsoDate {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** The periods of a cadence that start between `from` and `to` (both inclusive), in order. */
export function periodsStartingIn(cadence: Cadence, anchor: IsoDate, from: IsoDate, to: IsoDate): Period[] {
  const result: Period[] = [];
  let p = periodContaining(cadence, anchor, from);
  if (p.start < from) p = periodContaining(cadence, anchor, addDays(p.end, 1));
  while (p.start <= to) {
    result.push(p);
    p = periodContaining(cadence, anchor, addDays(p.end, 1));
  }
  return result;
}

/** The first and last day of a month given as YYYY-MM. */
export function monthRange(month: string): Period {
  const start = `${month}-01` as IsoDate;
  return { start, end: addDays(addMonths(start, 1), -1) };
}
