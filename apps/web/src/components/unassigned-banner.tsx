/** "$120.00 unassigned · decide where it goes   Assign", shown until Unassigned is back to zero. */
import { CircleAlert } from 'lucide-react';
import { Link } from 'react-router';
import { formatAmount, formatDate } from '@/lib/format';
import { useLatestInflow } from '@/lib/queries';

export function UnassignedBanner({ currency, cents, home }: { currency: string; cents: number; home: string }) {
  const inflow = useLatestInflow(currency);
  if (cents <= 0) return null;
  const from = inflow.data?.note
    ? `${inflow.data.note.toLowerCase()}, ${formatDate(inflow.data.occurredOn)}`
    : 'decide where it goes';
  return (
    <div className="flex items-center gap-3 rounded-2xl bg-accent px-5 py-4 text-accent-foreground">
      <CircleAlert className="size-5 shrink-0" aria-hidden />
      <p className="flex-1 text-base text-foreground">
        <strong>
          {formatAmount(cents, currency, home)}
          {currency !== home ? ` ${currency}` : ''} unassigned
        </strong>{' '}
        · {from}
      </p>
      <Link
        to={`/unassigned?currency=${currency}`}
        className="flex min-h-11 items-center rounded-lg px-2 font-semibold hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        Assign
      </Link>
    </div>
  );
}
