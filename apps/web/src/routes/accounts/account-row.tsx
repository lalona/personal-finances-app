/** One account in a list: icon, name, what it is, balance, last count and, for a card, its cap. */
import { Banknote, CreditCard, Ellipsis, Landmark } from 'lucide-react';
import { Link } from 'react-router';
import { Badge } from '@/components/screen';
import type { AccountSummary } from '@/db/repo';
import { formatAmount, formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';

const ICONS = { bank: Landmark, cash: Banknote, credit_card: CreditCard, other: Ellipsis } as const;
const KIND_LABELS = { bank: 'Bank', cash: 'Wallet', credit_card: 'Card', other: 'Other' } as const;
const action =
  'inline-flex min-h-11 items-center font-semibold text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none';

export function AccountRow({
  account: a,
  homeCurrency,
  actions = true,
}: {
  account: AccountSummary;
  homeCurrency: string;
  /** Edit and Resolve links (left out during setup). */
  actions?: boolean;
}) {
  const Icon = ICONS[a.kind];
  const show = (cents: number) => formatAmount(cents, a.currency, homeCurrency);
  const details: string[] = [];
  if (a.card) {
    if (a.card.selfCapCents !== null) details.push(`Your cap ${show(a.card.selfCapCents)}`);
    if (a.card.payoffWeeks) details.push(`clear in ${a.card.payoffWeeks} week${a.card.payoffWeeks === 1 ? '' : 's'}`);
    if (a.card.prepayCents) details.push(`prepay ${show(a.card.prepayCents)} a week`);
  } else {
    details.push(KIND_LABELS[a.kind]);
  }
  for (const name of a.landingFor) details.push(`${name.toLowerCase()} lands here`);
  const count = a.lastCount;
  const capUsed = a.card?.capUsedPercent ?? null;
  const payPerWeek = a.card?.payPerWeekCents ?? null;

  return (
    <li className="flex flex-col gap-3 px-5 py-4">
      <div className="flex items-start gap-4">
        <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-secondary" aria-hidden>
          <Icon className="size-5" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-center gap-2 text-lg font-semibold">
            {a.name} {a.card && <Badge>card</Badge>} {a.currency !== homeCurrency && <Badge>{a.currency}</Badge>}
          </span>
          <span className="text-sm text-muted-foreground">{details.join(' · ')}</span>
        </div>
        <div className="flex flex-col items-end text-right">
          <span className="text-lg font-semibold tabular-nums">
            {a.card && a.card.owedCents > 0 ? show(-a.card.owedCents) : show(a.balanceCents)}
          </span>
          {a.card && a.card.owedCents > 0 ? (
            <span className="text-sm text-muted-foreground">owed</span>
          ) : count ? (
            <span className={cn('text-sm', count.status === 'gap_open' ? 'text-warning' : 'text-primary')}>
              {count.status === 'gap_open'
                ? `Gap of ${show(Math.abs(count.differenceCents))} open`
                : `Counted ${formatDate(count.asOf)}`}
            </span>
          ) : null}
        </div>
      </div>
      {actions && (
        <div className="flex gap-4">
          <Link to={`/accounts/${a.id}`} className={action}>
            What's in it<span className="sr-only"> {a.name}</span>
          </Link>
          <Link to={`/accounts/${a.id}/edit`} className={action}>
            Edit<span className="sr-only"> {a.name}</span>
          </Link>
          {count?.status === 'gap_open' && (
            <Link to={`/accounts/${a.id}/resolve`} className={action}>
              Resolve<span className="sr-only"> the gap in {a.name}</span>
            </Link>
          )}
        </div>
      )}
      {a.card && capUsed !== null && a.card.owedCents > 0 && (
        <div className="flex flex-col gap-2">
          <div className="h-2 overflow-hidden rounded-full bg-secondary" aria-hidden>
            <div className="h-full rounded-full bg-foreground/80" style={{ width: `${Math.min(capUsed, 100)}%` }} />
          </div>
          <div className="flex justify-between text-sm text-muted-foreground">
            <span>{capUsed}% of your cap used</span>
            {payPerWeek !== null && payPerWeek > 0 && <span>Pay {show(payPerWeek)} / wk to clear it</span>}
          </div>
        </div>
      )}
    </li>
  );
}
