/**
 * Which planning periods of an income source are due: every period after the latest income
 * logged for it (and not before its anchor) up to the current one, with no income and not
 * skipped ("No paycheck this period"), oldest first.
 */
import { addDays, type Cadence, type IsoDate, type Period, periodContaining, periodsStartingIn } from './date';

export interface IncomeDueInput {
  cadence: Cadence;
  anchorDate: IsoDate;
  /** Today. */
  on: IsoDate;
  /** Planning dates of the income logged for this source (not reversed). */
  loggedPlanningDates: readonly IsoDate[];
  /** Start dates of the periods marked "No paycheck this period". */
  skippedPeriodStarts: readonly IsoDate[];
}

export interface IncomeDue {
  /** Periods still waiting for their income, oldest first. Empty when nothing is due. */
  due: Period[];
  /** The period the next income counts for: the oldest due one, or the one after the last logged or current. */
  next: Period;
}

export function incomeDue(input: IncomeDueInput): IncomeDue {
  const { cadence, anchorDate, on } = input;
  const containing = (date: IsoDate) => periodContaining(cadence, anchorDate, date);
  const after = (p: Period) => containing(addDays(p.end, 1));
  if (on < anchorDate) return { due: [], next: containing(anchorDate) };

  const current = containing(on);
  const latest = input.loggedPlanningDates.reduce<IsoDate | null>(
    (max, d) => (max === null || d > max ? d : max),
    null,
  );
  const latestPeriod = latest === null ? null : containing(latest);
  const from = latestPeriod ? after(latestPeriod).start : anchorDate;
  const logged = new Set(input.loggedPlanningDates.map((d) => containing(d).start));
  const skipped = new Set(input.skippedPeriodStarts);
  const due =
    from > current.start
      ? []
      : periodsStartingIn(cadence, anchorDate, from, current.start).filter(
          (p) => !logged.has(p.start) && !skipped.has(p.start),
        );
  if (due[0]) return { due, next: due[0] };
  // Nothing due: the period after the later of the current one and the last one logged.
  return { due, next: after(latestPeriod && latestPeriod.start > current.start ? latestPeriod : current) };
}
