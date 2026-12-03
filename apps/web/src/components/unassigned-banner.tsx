/**
 * "$120.00 unassigned · decide where it goes   Assign", shown until Unassigned is back to zero.
 * Below zero (starting balances above what the accounts hold), it says so and links to the
 * starting balances and to counting.
 */
import { CircleAlert } from 'lucide-react';
import { Link } from 'react-router';
import { formatAmount, formatDate } from '@/lib/format';
import { useLatestInflow } from '@/lib/queries';

export function UnassignedBanner({ currency, cents, home }: { currency: string; cents: number; home: string }) {
  const inflow = useLatestInflow(currency);
  if (cents === 0) return null;
  const amount = `${formatAmount(Math.abs(cents), currency, home)}${currency !== home ? ` ${currency}` : ''}`;
  const link =
    'flex min-h-11 items-center rounded-lg px-2 font-semibold hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none';
  if (cents < 0) {
    return (
      <div className="flex flex-col gap-2 rounded-2xl bg-warning-soft px-5 py-4">
        <p className="flex items-start gap-3 text-base">
          <CircleAlert className="mt-0.5 size-5 shrink-0 text-warning" aria-hidden />
          <span>
            <strong>You've assigned {amount} more than your accounts hold.</strong> Lower a starting balance, or count
            your accounts to find the missing money.
          </span>
        </p>
        <div className="flex flex-wrap gap-2 pl-6">
          <Link to={`/setup/balances?currency=${currency}`} className={link}>
            Starting balances
          </Link>
          <Link to="/reconcile" className={link}>
            Count accounts
          </Link>
        </div>
      </div>
    );
  }
  const from = inflow.data?.note
    ? `${inflow.data.note.toLowerCase()}, ${formatDate(inflow.data.occurredOn)}`
    : 'decide where it goes';
  return (
    <div className="flex items-center gap-3 rounded-2xl bg-accent px-5 py-4 text-accent-foreground">
      <CircleAlert className="size-5 shrink-0" aria-hidden />
      <p className="flex-1 text-base text-foreground">
        <strong>{amount} unassigned</strong> · {from}
      </p>
      <Link to={`/unassigned?currency=${currency}`} className={link}>
        Assign
      </Link>
    </div>
  );
}
