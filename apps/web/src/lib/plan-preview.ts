/** Builds the context for previewing a plan on a form, the same way the plan overview does. */
import { type Cadence, type PlanContext, today } from '@sfa/core';
import { type IncomePlan, type PlanOverview, weekStart } from '@/db/repo';

export interface PreviewContext {
  ctx: PlanContext;
  /** The period a contribution is per: the funding income's cadence, or a week when funded by hand. */
  cadence: Cadence;
  income: IncomePlan | null;
}

export function previewContext(plan: PlanOverview, fundedBy: string | null | undefined): PreviewContext {
  const income = plan.incomes.find((i) => i.source.id === fundedBy) ?? null;
  if (income) {
    return {
      income,
      cadence: income.source.cadence,
      ctx: {
        schedule: { cadence: income.source.cadence, anchorDate: income.source.anchorDate },
        weeksPerMonth: plan.weeksPerMonth,
        from: income.nextPeriod.start,
        rates: plan.rates,
      },
    };
  }
  const thisWeek = weekStart(today(), plan.weekStartsOn);
  return {
    income: null,
    cadence: 'weekly',
    ctx: {
      schedule: { cadence: 'weekly', anchorDate: thisWeek },
      weeksPerMonth: plan.weeksPerMonth,
      from: thisWeek,
      rates: plan.rates,
    },
  };
}
