/**
 * The plan, as the Income, Subsections and setup screens show it: for each income source, the
 * subsections it funds in priority order with their planned contribution per period, balance
 * and behind/ahead flag. The math is in `@sfa/core` (plan.ts); this gathers its inputs.
 */
import {
  addDays,
  dayNumber,
  type IsoDate,
  incomeDue,
  lineItemContribution,
  type Period,
  type PlanContext,
  PlanError,
  type PlanningRate,
  type PlanSubsection,
  plannedContribution,
  type Schedule,
  type TargetStatus,
  targetStatus,
  today,
} from '@sfa/core';
import { and, asc, desc, eq, isNotNull, isNull } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import { db } from '@/db/client';
import {
  entry,
  entryLine,
  household,
  incomeSkip,
  incomeSource,
  lineItem,
  subsection,
  vSubsectionBalance,
} from '@/db/schema';
import { requireContext } from './context';
import type { IncomeSourceRow } from './income-sources';
import type { LineItemRow } from './line-items';
import { getPlanningRates } from './settings';
import type { SubsectionRow } from './subsections';

export interface SubsectionPlan {
  subsection: SubsectionRow;
  balanceCents: number;
  /** Planned contribution per period of the funding income (per week when funded by hand). */
  contributionCents: number;
  status: TargetStatus | null;
  /** Why the plan could not be worked out (e.g. a missing planning rate). */
  error: string | null;
  lineItems: (LineItemRow & { contributionCents: number })[];
}

export interface IncomePlan {
  source: IncomeSourceRow;
  /** The planning period the next allocation belongs to; contributions count from its start. */
  nextPeriod: Period;
  /** Some period's income hasn't been logged (or skipped) yet. */
  due: boolean;
  /** The periods waiting for their income, oldest first (core `incomeDue`). */
  duePeriods: Period[];
  lastIncome: { occurredOn: IsoDate; planningDate: IsoDate | null; amountCents: number } | null;
  subsections: SubsectionPlan[];
  plannedCents: number;
  /** The least expected minus what is planned: what each allocation leaves as spending money. */
  leftForSpendingCents: number;
}

export interface PlanOverview {
  weeksPerMonth: '4' | '4.3';
  weekStartsOn: number;
  homeCurrency: string;
  /** The planning rates in force, for previews. */
  rates: PlanningRate[];
  incomes: IncomePlan[];
  /** Subsections funded by hand, planned per week. */
  byHand: SubsectionPlan[];
  /** Each currency's spending money and Unassigned balances. */
  /** Subsection money is tracked per account (see `household.placed_at`). */
  placed: boolean;
  pools: {
    currency: string;
    remainderId: string;
    remainderCents: number;
    unassignedId: string;
    unassignedCents: number;
  }[];
}

/** The first day of the week containing `date`; `weekStartsOn` 1 = Monday … 7 = Sunday. */
export function weekStart(date: IsoDate, weekStartsOn: number): IsoDate {
  const isoDow = ((((dayNumber(date) + 3) % 7) + 7) % 7) + 1; // 1970-01-01 was a Thursday
  return addDays(date, -((isoDow - weekStartsOn + 7) % 7));
}

const reversal = alias(entry, 'reversal');

export async function getPlanOverview(on: IsoDate = today()): Promise<PlanOverview> {
  const ctx = await requireContext();
  const home = await db.select().from(household).where(eq(household.id, ctx.householdId)).get();
  const weeksPerMonth = home?.weeksPerMonth ?? '4';
  const weekStartsOn = home?.weekStartsOn ?? 1;

  const [sources, subs, items, balances, rates, incomes, skips] = await Promise.all([
    db
      .select()
      .from(incomeSource)
      .where(and(eq(incomeSource.householdId, ctx.householdId), isNull(incomeSource.archivedAt)))
      .orderBy(asc(incomeSource.id))
      .all(),
    db
      .select()
      .from(subsection)
      .where(and(eq(subsection.householdId, ctx.householdId), isNull(subsection.archivedAt)))
      .orderBy(asc(subsection.priority), asc(subsection.id))
      .all(),
    db
      .select()
      .from(lineItem)
      .where(and(eq(lineItem.householdId, ctx.householdId), isNull(lineItem.archivedAt)))
      .orderBy(asc(lineItem.nextDueDate), asc(lineItem.id))
      .all(),
    db.select().from(vSubsectionBalance).where(eq(vSubsectionBalance.householdId, ctx.householdId)).all(),
    getPlanningRates(on),
    // Logged income (not reversed).
    db
      .select({
        id: entry.id,
        sourceId: entry.incomeSourceId,
        occurredOn: entry.occurredOn,
        planningDate: entry.planningDate,
        amountCents: entryLine.amountCents,
      })
      .from(entry)
      .innerJoin(entryLine, and(eq(entryLine.entryId, entry.id), isNotNull(entryLine.locationId)))
      .leftJoin(reversal, eq(reversal.reversesEntryId, entry.id))
      .where(
        and(
          eq(entry.householdId, ctx.householdId),
          eq(entry.kind, 'income'),
          isNotNull(entry.incomeSourceId),
          isNull(reversal.id),
        ),
      )
      .orderBy(desc(entry.id))
      .all(),
    db
      .select()
      .from(incomeSkip)
      .where(and(eq(incomeSkip.householdId, ctx.householdId), isNull(incomeSkip.archivedAt)))
      .all(),
  ]);

  const balanceOf = new Map(balances.map((b) => [b.subsectionId, b.balanceCents]));

  function planFor(sub: SubsectionRow, planCtx: PlanContext): SubsectionPlan {
    const subItems = items.filter((i) => i.subsectionId === sub.id);
    const balanceCents = balanceOf.get(sub.id) ?? 0;
    const input: PlanSubsection = { ...sub, lineItems: subItems };
    try {
      const contributionCents = plannedContribution(input, balanceCents, planCtx);
      return {
        subsection: sub,
        balanceCents,
        contributionCents,
        status: sub.behavior === 'pass_through' ? null : targetStatus(input, balanceCents, contributionCents, planCtx),
        error: null,
        lineItems: subItems.map((i) => ({ ...i, contributionCents: lineItemContribution(i, sub.currency, planCtx) })),
      };
    } catch (error) {
      if (!(error instanceof PlanError)) throw error;
      return {
        subsection: sub,
        balanceCents,
        contributionCents: 0,
        status: null,
        error: error.message,
        lineItems: subItems.map((i) => ({ ...i, contributionCents: 0 })),
      };
    }
  }

  const planned = subs.filter((s) => s.role === 'obligatory' || s.role === 'goal');

  const incomePlans: IncomePlan[] = sources.map((source) => {
    const schedule: Schedule = { cadence: source.cadence, anchorDate: source.anchorDate };
    const logged = incomes.filter((i) => i.sourceId === source.id);
    // Logging an income allocates it (one step), so a logged period is done; so is a skipped one.
    const { due: duePeriods, next: nextPeriod } = incomeDue({
      cadence: source.cadence,
      anchorDate: source.anchorDate,
      on,
      loggedPlanningDates: logged.flatMap((i) => (i.planningDate ? [i.planningDate] : [])),
      skippedPeriodStarts: skips.filter((k) => k.incomeSourceId === source.id).map((k) => k.periodStart),
    });
    const planCtx: PlanContext = { schedule, weeksPerMonth, from: nextPeriod.start, rates };
    const funded = planned.filter((s) => s.fundedByIncomeSourceId === source.id).map((s) => planFor(s, planCtx));
    const plannedCents = funded.reduce((sum, s) => sum + s.contributionCents, 0);
    const last = logged[0];
    return {
      source,
      nextPeriod,
      due: duePeriods.length > 0,
      duePeriods,
      lastIncome: last
        ? { occurredOn: last.occurredOn, planningDate: last.planningDate, amountCents: last.amountCents }
        : null,
      subsections: funded,
      plannedCents,
      leftForSpendingCents: source.minExpectedCents - plannedCents,
    };
  });

  const thisWeek = weekStart(on, weekStartsOn);
  const byHandCtx: PlanContext = {
    schedule: { cadence: 'weekly', anchorDate: thisWeek },
    weeksPerMonth,
    from: thisWeek,
    rates,
  };
  const byHand = planned.filter((s) => s.fundedByIncomeSourceId === null).map((s) => planFor(s, byHandCtx));

  const currencies = [...new Set(subs.filter((s) => s.role === 'remainder').map((s) => s.currency))].sort();
  const pools = currencies.flatMap((currency) => {
    const remainder = subs.find((s) => s.currency === currency && s.role === 'remainder');
    const unassigned = subs.find((s) => s.currency === currency && s.role === 'unassigned');
    if (!remainder || !unassigned) return [];
    return [
      {
        currency,
        remainderId: remainder.id,
        remainderCents: balanceOf.get(remainder.id) ?? 0,
        unassignedId: unassigned.id,
        unassignedCents: balanceOf.get(unassigned.id) ?? 0,
      },
    ];
  });
  // Home currency first.
  pools.sort((a, b) => Number(b.currency === ctx.homeCurrency) - Number(a.currency === ctx.homeCurrency));

  return {
    weeksPerMonth,
    weekStartsOn,
    homeCurrency: ctx.homeCurrency,
    placed: ctx.placed,
    rates,
    incomes: incomePlans,
    byHand,
    pools,
  };
}
