/**
 * "No paycheck this period": records that a planning period has no income, so it stops being
 * due. Undo it from the income source's page.
 */
import { type IsoDate, periodContaining } from '@sfa/core';
import { useNavigate } from 'react-router';
import { SaveError } from '@/components/form';
import type { IncomeSourceRow } from '@/db/repo';
import { skipIncomePeriod } from '@/db/repo';
import { formatDate, periodNoun } from '@/lib/format';
import { useSave } from '@/lib/queries';

export function SkipPeriodButton({ source, date }: { source: IncomeSourceRow; date: IsoDate }) {
  const navigate = useNavigate();
  const period = periodContaining(source.cadence, source.anchorDate, date);
  const skip = useSave(() => skipIncomePeriod(source.id, period.start), { onSaved: () => navigate('/') });
  const noun = periodNoun(source.cadence);
  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        onClick={() => skip.mutate(undefined)}
        disabled={skip.isPending}
        className="inline-flex min-h-11 items-center self-start font-semibold text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50"
      >
        No paycheck this {noun}
      </button>
      <p className="text-sm text-muted-foreground">
        Marks the {noun} of {formatDate(period.start)} as having no {source.name.toLowerCase()}, so it stops being due.
      </p>
      <SaveError error={skip.error} />
    </div>
  );
}
