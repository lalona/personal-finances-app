/**
 * Saved movements (shortcuts, M33): when one set to show on Home on a schedule is showing. A shortcut
 * comes round on `firstOn` and every `interval` days, weeks, months or years after; it shows on Home
 * from that day for `showDays` days (and never past the next one), until it's used or put off with
 * "Not now".
 */
import { addDays, addMonths, dayNumber, type IsoDate } from '@sfa/core';

export const SHORTCUT_REPEATS = ['day', 'week', 'month', 'year'] as const;
export type ShortcutRepeat = (typeof SHORTCUT_REPEATS)[number];

export interface ShortcutSchedule {
  firstOn: IsoDate;
  repeat: ShortcutRepeat;
  interval: number;
  /** How many days it stays on Home, from its day. At least 1. */
  showDays: number;
}

/** The `n`th date the shortcut comes round (0 = `firstOn`). Month days are kept from `firstOn`. */
export function shortcutDate(s: ShortcutSchedule, n: number): IsoDate {
  switch (s.repeat) {
    case 'day':
      return addDays(s.firstOn, s.interval * n);
    case 'week':
      return addDays(s.firstOn, 7 * s.interval * n);
    case 'month':
      return addMonths(s.firstOn, s.interval * n);
    case 'year':
      return addMonths(s.firstOn, 12 * s.interval * n);
  }
}

/** The latest date it came round on or before `today`, and the next one; null before the first. */
export function shortcutDueOn(s: ShortcutSchedule, today: IsoDate): { dueOn: IsoDate; nextOn: IsoDate } | null {
  const elapsed = dayNumber(today) - dayNumber(s.firstOn);
  if (elapsed < 0) return null;
  const step = Math.max(1, s.interval);
  // A guess at n from the elapsed days, then corrected (months and years vary in length).
  const daysPer = { day: 1, week: 7, month: 28, year: 365 }[s.repeat] * step;
  let n = Math.floor(elapsed / daysPer);
  while (n > 0 && dayNumber(shortcutDate(s, n)) > dayNumber(today)) n--;
  while (dayNumber(shortcutDate(s, n + 1)) <= dayNumber(today)) n++;
  return { dueOn: shortcutDate(s, n), nextOn: shortcutDate(s, n + 1) };
}

/**
 * The date of the time it's showing on Home on `today`, or null when it isn't: before its day, after
 * `showDays` days or the next one, once a movement from it on or after that day exists (`usedOn`, the
 * dates of movements saved from it), or after "Not now" for that time (`notNowFor`).
 */
export function shortcutOnHome(
  s: ShortcutSchedule,
  today: IsoDate,
  usedOn: readonly IsoDate[],
  notNowFor: IsoDate | null,
): IsoDate | null {
  const due = shortcutDueOn(s, today);
  if (!due) return null;
  const end = Math.min(dayNumber(due.dueOn) + Math.max(1, s.showDays), dayNumber(due.nextOn));
  if (dayNumber(today) >= end) return null;
  if (notNowFor === due.dueOn) return null;
  const from = dayNumber(due.dueOn);
  if (usedOn.some((u) => dayNumber(u) >= from && dayNumber(u) < dayNumber(due.nextOn))) return null;
  return due.dueOn;
}
