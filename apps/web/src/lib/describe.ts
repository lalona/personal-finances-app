/** One-line descriptions of configuration rows, as the list screens show them. */
import type { IncomeSourceRow, SubsectionPlan, SubsectionRow } from '@/db/repo';
import { cadenceAdjective, everyCadence, formatAmount, formatDate } from './format';

/** "$1,600.00 monthly", "4 bills", "$3,000.00 by Jun 1", "Given each week". */
export function describeSubsectionPlan(sub: SubsectionRow, lineItemCount: number, home: string): string {
  if (sub.behavior === 'pass_through' && sub.planKind === 'recurring' && sub.cadence) {
    return `Given ${{ weekly: 'each week', biweekly: 'every 2 weeks', monthly: 'each month', yearly: 'each year' }[sub.cadence]}`;
  }
  switch (sub.planKind) {
    case 'recurring':
      if (sub.amountCents === null || !sub.cadence) return 'No plan yet';
      return `${formatAmount(sub.amountCents, sub.paymentCurrency, home)}${sub.paymentCurrency !== sub.currency && sub.paymentCurrency !== home ? ` ${sub.paymentCurrency}` : ''} ${cadenceAdjective(sub.cadence)}`;
    case 'dated':
      if (sub.targetCents === null || !sub.targetDate) return 'No plan yet';
      return `${formatAmount(sub.targetCents, sub.currency, home)} by ${formatDate(sub.targetDate)}`;
    case 'line_items':
      return lineItemCount === 1 ? '1 bill' : `${lineItemCount} bills`;
    default:
      return 'No plan yet';
  }
}

/** The small tag after a subsection's name. */
export function subsectionTag(sub: SubsectionRow): string | null {
  if (sub.behavior === 'pass_through') return 'pass-through';
  if (sub.role === 'obligatory') return 'bill';
  if (sub.role === 'goal') return 'goal';
  return null;
}

/** "Every week · plan on $1,200.00 · arrives irregularly". */
export function describeIncome(
  source: Pick<IncomeSourceRow, 'cadence' | 'currency'> & { arrival?: string; minExpectedCents?: number | null },
  home: string,
): string {
  const parts = [
    everyCadence(source.cadence).replace(/^e/, 'E'),
    `plan on ${formatAmount(source.minExpectedCents ?? 0, source.currency, home)}`,
  ];
  if (source.arrival === 'irregular') parts.push('arrives irregularly');
  return parts.join(' · ');
}

export function planOf(plans: SubsectionPlan[], id: string): SubsectionPlan | undefined {
  return plans.find((p) => p.subsection.id === id);
}
