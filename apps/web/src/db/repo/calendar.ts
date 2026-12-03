/** Paydays and bills for the calendar (.ics) export: each one's next date and how it repeats. */
import { type Cadence, type IsoDate, periodContaining, periodIndex, periodStart, today } from '@sfa/core';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { db } from '@/db/client';
import { incomeSource, lineItem, subsection } from '@/db/schema';
import { requireContext } from './context';

export interface DueDate {
  id: string;
  kind: 'payday' | 'bill';
  name: string;
  date: IsoDate;
  repeat: Cadence;
  /** What the bill is expected to cost, or the least a paycheck brings; null when unknown. */
  amountCents: number | null;
  currency: string;
}

/** The first payday on or after `on`. */
function nextPayday(cadence: Cadence, anchor: IsoDate, on: IsoDate): IsoDate {
  const current = periodContaining(cadence, anchor, on);
  return current.start >= on ? current.start : periodStart(cadence, anchor, periodIndex(cadence, anchor, on) + 1);
}

export async function getDueDates(on: IsoDate = today()): Promise<DueDate[]> {
  const ctx = await requireContext();
  const [sources, items, subs] = await Promise.all([
    db
      .select()
      .from(incomeSource)
      .where(and(eq(incomeSource.householdId, ctx.householdId), isNull(incomeSource.archivedAt)))
      .all(),
    db
      .select({ item: lineItem, subsectionArchived: subsection.archivedAt })
      .from(lineItem)
      .innerJoin(subsection, eq(subsection.id, lineItem.subsectionId))
      .where(
        and(eq(lineItem.householdId, ctx.householdId), isNull(lineItem.archivedAt), isNotNull(lineItem.nextDueDate)),
      )
      .all(),
    db
      .select()
      .from(subsection)
      .where(
        and(
          eq(subsection.householdId, ctx.householdId),
          isNull(subsection.archivedAt),
          eq(subsection.planKind, 'recurring'),
          isNotNull(subsection.nextDueDate),
        ),
      )
      .all(),
  ]);
  const dates: DueDate[] = [
    ...sources.map((s) => ({
      id: s.id,
      kind: 'payday' as const,
      name: s.name,
      date: nextPayday(s.cadence, s.anchorDate, on),
      repeat: s.cadence,
      amountCents: s.minExpectedCents > 0 ? s.minExpectedCents : null,
      currency: s.currency,
    })),
    ...items
      .filter((r) => !r.subsectionArchived)
      .map(({ item }) => ({
        id: item.id,
        kind: 'bill' as const,
        name: item.name,
        date: item.nextDueDate as IsoDate,
        repeat: item.cadence,
        amountCents: item.estimateCents,
        currency: item.paymentCurrency,
      })),
    ...subs
      .filter((s) => s.cadence && s.role === 'obligatory')
      .map((s) => ({
        id: s.id,
        kind: 'bill' as const,
        name: s.name,
        date: s.nextDueDate as IsoDate,
        repeat: s.cadence as Cadence,
        amountCents: s.amountCents,
        currency: s.paymentCurrency,
      })),
  ];
  return dates.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
}
