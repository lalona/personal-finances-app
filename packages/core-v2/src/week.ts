import { addDays, dayNumber, type IsoDate, type Period } from '@sfa/core';

/**
 * The week that contains `date`, for a household whose weeks start on `weekStartsOn`
 * (0 = Sunday … 6 = Saturday). 1970-01-01, day 0, was a Thursday.
 */
export function weekContaining(date: IsoDate, weekStartsOn: number): Period {
  const weekday = (((dayNumber(date) + 4) % 7) + 7) % 7;
  const back = (weekday - weekStartsOn + 7) % 7;
  const start = addDays(date, -back);
  return { start, end: addDays(start, 6) };
}

/** Days left in the week, today included. */
export function daysLeftInWeek(today: IsoDate, weekStartsOn: number): number {
  return dayNumber(weekContaining(today, weekStartsOn).end) - dayNumber(today) + 1;
}
