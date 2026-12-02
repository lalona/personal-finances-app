/**
 * Plan math: how much each subsection should get per planning period of the income that
 * funds it, and whether it is behind or ahead of its next target.
 * See "Computed values" in plan/data-model.md and "Cadence math" in the domain spec.
 *
 * - Weekly, bi-weekly and monthly amounts convert at a fixed number of weeks per period
 *   (a month is 4 or 4.3 weeks, the household setting).
 * - Yearly amounts and dated goals divide by the periods left until the date they are due.
 * - Every contribution is rounded up to the cent, per bill, so the plan never falls short.
 *
 * Exact arithmetic throughout: amounts are kept as fractions of cents until the final round-up.
 */
import { type Cadence, type IsoDate, periodIndex, periodStart } from './date';
import { type CurrencyCode, minorDigits } from './money';

export type WeeksPerMonth = '4' | '4.3';

export class PlanError extends Error {
  override name = 'PlanError';
}

// ---------------------------------------------------------------------------
// Exact fractions of cents

interface Fraction {
  num: bigint;
  den: bigint;
}

const frac = (num: bigint | number, den: bigint | number = 1n): Fraction => ({ num: BigInt(num), den: BigInt(den) });
const mul = (a: Fraction, b: Fraction): Fraction => ({ num: a.num * b.num, den: a.den * b.den });

/** Rounds up to a whole cent (toward +∞). */
function ceil(f: Fraction): number {
  const { num, den } = f.den < 0n ? { num: -f.num, den: -f.den } : f;
  const q = num / den;
  return Number(num % den > 0n ? q + 1n : q);
}

// ---------------------------------------------------------------------------
// Periods

/** Length of one period of each cadence in tenths of a week, so 4.3 stays exact. */
function tenthsOfWeek(cadence: Cadence, weeksPerMonth: WeeksPerMonth): bigint {
  const month = weeksPerMonth === '4.3' ? 43n : 40n;
  switch (cadence) {
    case 'weekly':
      return 10n;
    case 'biweekly':
      return 20n;
    case 'monthly':
      return month;
    case 'yearly':
      return 12n * month;
  }
}

/** Planning periods in a year, used for a yearly amount that has no due date. */
const PERIODS_PER_YEAR: Record<Cadence, number> = { weekly: 52, biweekly: 26, monthly: 12, yearly: 1 };

/** The schedule of the income that funds a subsection: its planning periods. */
export interface Schedule {
  cadence: Cadence;
  anchorDate: IsoDate;
}

/**
 * How many planning periods start on or after `from` and on or before `until`: the
 * allocations still to come before money is due. Zero when `until` is before `from`.
 */
export function periodsLeft(schedule: Schedule, from: IsoDate, until: IsoDate): number {
  if (until < from) return 0;
  const { cadence, anchorDate } = schedule;
  const first = periodIndex(cadence, anchorDate, from);
  const startsOnFrom = periodStart(cadence, anchorDate, first) === from;
  const firstCounted = startsOnFrom ? first : first + 1;
  return Math.max(0, periodIndex(cadence, anchorDate, until) - firstCounted + 1);
}

// ---------------------------------------------------------------------------
// Planning rates

/** A planning rate: units of `to` per one `from`, × 10⁸. */
export interface PlanningRate {
  fromCurrency: CurrencyCode;
  toCurrency: CurrencyCode;
  rateE8: number;
}

/** Converts at the planning rate for the pair, in either direction. */
function convertAtPlanningRate(
  amount: Fraction,
  from: CurrencyCode,
  to: CurrencyCode,
  rates: readonly PlanningRate[],
): Fraction {
  if (from === to) return amount;
  const shift = minorDigits(to) - minorDigits(from);
  const scale = shift >= 0 ? frac(10n ** BigInt(shift)) : frac(1n, 10n ** BigInt(-shift));
  const direct = rates.find((r) => r.fromCurrency === from && r.toCurrency === to);
  if (direct) return mul(mul(amount, frac(direct.rateE8, 100_000_000n)), scale);
  const inverse = rates.find((r) => r.fromCurrency === to && r.toCurrency === from);
  if (inverse) return mul(mul(amount, frac(100_000_000n, inverse.rateE8)), scale);
  throw new PlanError(`Set a planning rate between ${from} and ${to} first`);
}

/**
 * A bill's estimate in the paying subsection's currency, for estimate vs. actual: the share it
 * pays, converted at the planning rate when the bill is charged in another currency, rounded up.
 */
export function estimateInCurrency(
  estimateCents: number,
  paymentCurrency: CurrencyCode,
  currency: CurrencyCode,
  rates: readonly PlanningRate[],
  shareBp = 10000,
): number {
  return ceil(
    convertAtPlanningRate(frac(BigInt(estimateCents) * BigInt(shareBp), 10000n), paymentCurrency, currency, rates),
  );
}

// ---------------------------------------------------------------------------
// What a subsection plans for

export interface PlanLineItem {
  /** In `paymentCurrency`. */
  estimateCents: number;
  paymentCurrency: CurrencyCode;
  cadence: Cadence;
  nextDueDate: IsoDate | null;
  /** Basis points of the bill this subsection pays; 10000 = all of it. */
  shareBp: number;
}

export interface PlanSubsection {
  currency: CurrencyCode;
  planKind: 'recurring' | 'dated' | 'line_items' | 'none';
  /** `recurring`: amount per cadence, in `paymentCurrency`. */
  amountCents: number | null;
  cadence: Cadence | null;
  /** `recurring`: when the next payment is due. */
  nextDueDate: IsoDate | null;
  /** `dated`: the goal, in the subsection's currency. */
  targetCents: number | null;
  targetDate: IsoDate | null;
  /** `dated`: contributions are counted from this date when it is later. */
  startDate: IsoDate | null;
  paymentCurrency: CurrencyCode;
  /** Active (not archived) line items, for `line_items`. */
  lineItems: readonly PlanLineItem[];
}

export interface PlanContext {
  /** The funding income's schedule. A subsection funded by hand plans weekly from `from`. */
  schedule: Schedule;
  weeksPerMonth: WeeksPerMonth;
  /** The planning date contributions are counted from: the start of the next allocation's period. */
  from: IsoDate;
  /** The latest planning rate per currency pair. */
  rates: readonly PlanningRate[];
}

/** One amount of a bill or plan, in the subsection's currency (exact). */
function inSubsectionCurrency(
  amountCents: number,
  paymentCurrency: CurrencyCode,
  currency: CurrencyCode,
  ctx: PlanContext,
  shareBp = 10000,
): Fraction {
  return convertAtPlanningRate(mul(frac(amountCents), frac(shareBp, 10000n)), paymentCurrency, currency, ctx.rates);
}

/**
 * What one amount with a cadence needs per planning period. Yearly amounts divide what is
 * still needed by the periods left until they are due (or by the periods in a year when no
 * due date is known); the rest convert at a fixed number of weeks.
 */
function perPeriod(
  amount: Fraction,
  cadence: Cadence,
  nextDueDate: IsoDate | null,
  ctx: PlanContext,
  alreadySaved: Fraction = frac(0),
): number {
  if (cadence === 'yearly') {
    const missing = {
      num: amount.num * alreadySaved.den - alreadySaved.num * amount.den,
      den: amount.den * alreadySaved.den,
    };
    if (missing.num <= 0n) return 0;
    const periods = nextDueDate
      ? Math.max(1, periodsLeft(ctx.schedule, ctx.from, nextDueDate))
      : PERIODS_PER_YEAR[ctx.schedule.cadence];
    return ceil(mul(missing, frac(1n, periods)));
  }
  const ratio = frac(tenthsOfWeek(ctx.schedule.cadence, ctx.weeksPerMonth), tenthsOfWeek(cadence, ctx.weeksPerMonth));
  return ceil(mul(amount, ratio));
}

/** One bill's share of the plan, per planning period, rounded up to the cent. */
export function lineItemContribution(item: PlanLineItem, currency: CurrencyCode, ctx: PlanContext): number {
  const amount = inSubsectionCurrency(item.estimateCents, item.paymentCurrency, currency, ctx, item.shareBp);
  return perPeriod(amount, item.cadence, item.nextDueDate, ctx);
}

/**
 * The planned contribution per planning period:
 * - recurring: the amount converted to the income's cadence (yearly: what is still missing
 *   divided by the periods left until it is due);
 * - dated: (target − balance) ÷ periods left, counted from the later of `from` and the start date;
 * - line items: the sum of each bill's share, each rounded up;
 * - none: nothing.
 */
export function plannedContribution(sub: PlanSubsection, balanceCents: number, ctx: PlanContext): number {
  switch (sub.planKind) {
    case 'none':
      return 0;
    case 'recurring': {
      if (sub.amountCents === null || sub.cadence === null) return 0;
      const amount = inSubsectionCurrency(sub.amountCents, sub.paymentCurrency, sub.currency, ctx);
      return perPeriod(amount, sub.cadence, sub.nextDueDate, ctx, frac(Math.max(0, balanceCents)));
    }
    case 'dated': {
      if (sub.targetCents === null || sub.targetDate === null) return 0;
      const missing = sub.targetCents - balanceCents;
      if (missing <= 0) return 0;
      const from = sub.startDate && sub.startDate > ctx.from ? sub.startDate : ctx.from;
      const periods = Math.max(1, periodsLeft(ctx.schedule, from, sub.targetDate));
      return ceil(frac(missing, periods));
    }
    case 'line_items':
      return sub.lineItems.reduce((sum, item) => sum + lineItemContribution(item, sub.currency, ctx), 0);
  }
}

// ---------------------------------------------------------------------------
// Behind or ahead

export interface NextTarget {
  amountCents: number;
  dueDate: IsoDate;
}

/**
 * What the subsection has to hold next, and by when: a dated goal's target; a recurring
 * plan's next payment; the bill(s) due soonest. Null when nothing has a date.
 */
export function nextTarget(sub: PlanSubsection, ctx: PlanContext): NextTarget | null {
  switch (sub.planKind) {
    case 'dated':
      return sub.targetCents !== null && sub.targetDate !== null
        ? { amountCents: sub.targetCents, dueDate: sub.targetDate }
        : null;
    case 'recurring':
      return sub.amountCents !== null && sub.nextDueDate !== null
        ? {
            amountCents: ceil(inSubsectionCurrency(sub.amountCents, sub.paymentCurrency, sub.currency, ctx)),
            dueDate: sub.nextDueDate,
          }
        : null;
    case 'line_items': {
      const dated = sub.lineItems.filter((i): i is PlanLineItem & { nextDueDate: IsoDate } => i.nextDueDate !== null);
      if (dated.length === 0) return null;
      const dueDate = dated.map((i) => i.nextDueDate).sort()[0] as IsoDate;
      const amountCents = dated
        .filter((i) => i.nextDueDate === dueDate)
        .reduce(
          (sum, i) =>
            sum + ceil(inSubsectionCurrency(i.estimateCents, i.paymentCurrency, sub.currency, ctx, i.shareBp)),
          0,
        );
      return { amountCents, dueDate };
    }
    case 'none':
      return null;
  }
}

export type TargetStatus =
  | { kind: 'behind'; amountCents: number; target: NextTarget }
  | { kind: 'ahead'; amountCents: number; target: NextTarget }
  | { kind: 'on_track'; amountCents: 0; target: NextTarget };

/**
 * Behind: balance + contribution × periods left < next target; the amount is the shortfall.
 * Ahead (a flag only, nothing is capped): the surplus, balance + contribution × periods left −
 * next target, when it is more than the round-up of the contributions (at most a cent each).
 * Null when the subsection has no dated target.
 */
export function targetStatus(
  sub: PlanSubsection,
  balanceCents: number,
  contributionCents: number,
  ctx: PlanContext,
): TargetStatus | null {
  const target = nextTarget(sub, ctx);
  if (!target) return null;
  const periods = periodsLeft(ctx.schedule, ctx.from, target.dueDate);
  const surplus = balanceCents + contributionCents * periods - target.amountCents;
  if (surplus < 0) return { kind: 'behind', amountCents: -surplus, target };
  if (surplus > periods) return { kind: 'ahead', amountCents: surplus, target };
  return { kind: 'on_track', amountCents: 0, target };
}
