/** Planning rates and where planned money sits, as the money-moving screens need them. */
import { type RateE8, rateE8 } from '@sfa/core';
import type { PlanningRateRow, PlanOverview } from '@/db/repo';

/** The planning rate as "units of `to` per one `from`", whichever direction it was entered in. */
export function planningRate(rates: readonly PlanningRateRow[], from: string, to: string): RateE8 | null {
  const direct = rates.find((r) => r.fromCurrency === from && r.toCurrency === to);
  if (direct) return rateE8(direct.rateE8);
  const inverse = rates.find((r) => r.fromCurrency === to && r.toCurrency === from);
  return inverse ? rateE8(Math.round(1e16 / inverse.rateE8)) : null;
}

export interface MoneyPlace {
  id: string;
  name: string;
  balanceCents: number;
  kind: 'unassigned' | 'remainder' | 'subsection';
}

/** A currency's planned money: Unassigned, spending money, then its subsections in plan order. */
export function moneyPlaces(plan: PlanOverview, currency: string): MoneyPlace[] {
  const pool = plan.pools.find((p) => p.currency === currency);
  const subs = [...plan.incomes.flatMap((i) => i.subsections), ...plan.byHand].filter(
    (p) => p.subsection.currency === currency,
  );
  return [
    ...(pool
      ? [
          {
            id: pool.unassignedId,
            name: 'Unassigned',
            balanceCents: pool.unassignedCents,
            kind: 'unassigned' as const,
          },
          {
            id: pool.remainderId,
            name: 'Spending money',
            balanceCents: pool.remainderCents,
            kind: 'remainder' as const,
          },
        ]
      : []),
    ...subs.map((p) => ({
      id: p.subsection.id,
      name: p.subsection.name,
      balanceCents: p.balanceCents,
      kind: 'subsection' as const,
    })),
  ];
}
