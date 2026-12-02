/**
 * A subsection's page: its balance against the plan, its setup and its activity. A subsection
 * planned from bills shows the bills instead of the target (SubsectionBills).
 */
import { useQuery } from '@tanstack/react-query';
import { Pencil, Plus } from 'lucide-react';
import { Link, useParams } from 'react-router';
import { BackHeader, Badge, BottomBar, Card, List, LoadError, Loading, Page, SectionTitle } from '@/components/screen';
import { buttonVariants } from '@/components/ui/button';
import { getSubsectionActivity, type PlanOverview, type SubsectionPlan } from '@/db/repo';
import { cadenceAdjective, formatAmount, formatDate, perCadence, periodNoun } from '@/lib/format';
import { usePlan } from '@/lib/queries';
import { cn } from '@/lib/utils';

const ACTIVITY_LABELS: Record<string, string> = {
  income: 'Income',
  allocation: 'Allocation',
  expense: 'Payment',
  transfer: 'Moved',
  conversion: 'Conversion',
  loan_draw: 'Borrowed',
  loan_repayment: 'Repaid',
  adjustment: 'Adjustment',
  opening_balance: 'Starting balance',
};

const STATUS_LABELS = { on_track: 'On track', behind: 'Behind', ahead: 'Ahead' } as const;

/** Where a subsection sits in the plan: its plan row, the income funding it and its priority. */
export function findPlan(plan: PlanOverview, id: string) {
  for (const income of plan.incomes) {
    const index = income.subsections.findIndex((s) => s.subsection.id === id);
    if (index >= 0) return { sub: income.subsections[index] as SubsectionPlan, income, position: index + 1 };
  }
  const sub = plan.byHand.find((s) => s.subsection.id === id);
  return sub ? { sub, income: null, position: null } : null;
}

export function SubsectionPage({ bills = false }: { bills?: boolean }) {
  const { id = '' } = useParams();
  const plan = usePlan();
  const activity = useQuery({ queryKey: ['subsection-activity', id], queryFn: () => getSubsectionActivity(id) });
  const error = plan.error ?? activity.error;
  if (error) return <LoadError error={error} />;
  if (!plan.data || !activity.data) return <Loading />;
  const found = findPlan(plan.data, id);
  if (!found) return <LoadError error={new Error('This subsection is archived or does not exist.')} />;

  const { sub, income, position } = found;
  const s = sub.subsection;
  const home = plan.data.homeCurrency;
  const show = (cents: number, currency = s.currency) => formatAmount(cents, currency, home);
  const cadence = income?.source.cadence ?? 'weekly';
  const per = perCadence(cadence);
  const showBills = bills || s.planKind === 'line_items';
  const status = sub.status;
  const target = status?.target;

  const subtitle =
    s.planKind === 'dated' && s.targetCents !== null && s.targetDate
      ? `of ${show(s.targetCents)} by ${formatDate(s.targetDate, true)}`
      : s.planKind === 'line_items'
        ? `set aside for ${sub.lineItems.length} bill${sub.lineItems.length === 1 ? '' : 's'}`
        : s.planKind === 'recurring' && s.amountCents !== null && s.cadence
          ? `for ${show(s.amountCents, s.paymentCurrency)} ${cadenceAdjective(s.cadence)}`
          : 'saved';
  const progress =
    s.planKind === 'dated' && s.targetCents
      ? Math.min(100, Math.max(0, (sub.balanceCents / s.targetCents) * 100))
      : null;
  const kind = `${s.role === 'goal' ? 'Goal' : 'Bill'} · ${
    s.behavior === 'pass_through' ? 'paid out every time' : s.role === 'goal' ? 'keeps any surplus' : 'builds up'
  }`;

  return (
    <>
      <Page>
        <BackHeader
          to="/subsections"
          title={s.name}
          action={
            <Link
              to={`/subsections/${s.id}/edit`}
              aria-label={`Edit ${s.name}`}
              className="grid size-11 place-items-center rounded-lg hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <Pencil className="size-5" aria-hidden />
            </Link>
          }
        />
        <Card className="flex flex-col gap-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="font-display text-4xl font-semibold tabular-nums">{show(sub.balanceCents)}</p>
              <p className="text-base text-muted-foreground">{subtitle}</p>
            </div>
            {status && (
              <Badge tone={status.kind === 'behind' ? 'warning' : 'neutral'}>{STATUS_LABELS[status.kind]}</Badge>
            )}
          </div>
          {progress !== null && (
            <div className="h-2 overflow-hidden rounded-full bg-secondary" aria-hidden>
              <div className="h-full rounded-full bg-primary" style={{ width: `${progress}%` }} />
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-secondary/60 p-4">
              <p className="text-sm text-muted-foreground">Planned</p>
              <p className="text-lg font-semibold tabular-nums">
                {sub.error ? 'Needs a rate' : `${show(sub.contributionCents)} ${per}`}
              </p>
            </div>
            {s.planKind === 'dated' && s.targetCents !== null ? (
              <div className="rounded-xl bg-secondary/60 p-4">
                <p className="text-sm text-muted-foreground">Still needed</p>
                <p className="text-lg font-semibold tabular-nums">
                  {show(Math.max(0, s.targetCents - sub.balanceCents))}
                </p>
              </div>
            ) : target ? (
              <div className="rounded-xl bg-secondary/60 p-4">
                <p className="text-sm text-muted-foreground">{showBills ? 'Next bill' : 'Next due'}</p>
                <p className="text-lg font-semibold tabular-nums">
                  {show(target.amountCents)} · {formatDate(target.dueDate)}
                </p>
              </div>
            ) : null}
          </div>
          {sub.error && <p className="text-base text-warning">{sub.error}</p>}
          {status?.kind === 'behind' && (
            <p className="text-base text-warning">
              {show(status.amountCents)} short of {show(status.target.amountCents)} by{' '}
              {formatDate(status.target.dueDate)} at this pace. Add money to catch up.
            </p>
          )}
          {status?.kind === 'ahead' && (
            <p className="text-base text-muted-foreground">
              {show(status.amountCents)} ahead of what {formatDate(status.target.dueDate)} needs.
            </p>
          )}
          {s.planKind === 'dated' && s.targetCents !== null && s.targetDate && status?.kind !== 'behind' && (
            <p className="text-base text-muted-foreground">
              At this pace you reach {show(s.targetCents)} on {formatDate(s.targetDate)}. Put in more any{' '}
              {periodNoun(cadence)} and the plan drops; skip one and it rises.
            </p>
          )}
          {showBills && (
            <p className="text-base text-muted-foreground">
              The plan is the sum of the bills below, each turned into an amount per {periodNoun(cadence)}.
            </p>
          )}
        </Card>

        {showBills && (
          <section aria-labelledby="bills" className="flex flex-col gap-3">
            <SectionTitle id="bills" right={`Estimate · per ${periodNoun(cadence)}`}>
              Bills
            </SectionTitle>
            <List label="Bills">
              {sub.lineItems.map((item) => (
                <li key={item.id}>
                  <Link
                    to={`/subsections/${s.id}/bills/${item.id}`}
                    className="flex items-center gap-4 px-5 py-4 hover:bg-secondary/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="text-lg font-semibold">{item.name}</span>
                      <span className="text-sm text-muted-foreground">
                        {show(item.estimateCents, item.paymentCurrency)}
                        {item.paymentCurrency !== s.currency && item.paymentCurrency !== home
                          ? ` ${item.paymentCurrency}`
                          : ''}{' '}
                        {cadenceAdjective(item.cadence)}
                        {item.shareBp < 10000 ? ` · ${item.shareBp / 100}% of it` : ''}
                        {item.nextDueDate ? ` · due ${formatDate(item.nextDueDate)}` : ''}
                      </span>
                    </span>
                    <span className="text-right text-lg font-semibold tabular-nums">
                      {show(item.contributionCents)}
                      <span className="block text-sm font-normal text-muted-foreground">{per}</span>
                    </span>
                  </Link>
                </li>
              ))}
              <li>
                <Link
                  to={`/subsections/${s.id}/bills/new`}
                  className="flex min-h-14 items-center gap-3 px-5 text-base font-semibold text-primary hover:bg-secondary/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <Plus className="size-5" aria-hidden /> Add bill
                </Link>
              </li>
            </List>
          </section>
        )}

        <section aria-labelledby="setup" className="flex flex-col gap-3">
          <SectionTitle id="setup">Setup</SectionTitle>
          <dl className="divide-y rounded-2xl border bg-card">
            <Row label="Kind" value={kind} />
            <Row label="Funded by" value={income ? `${income.source.name} · priority ${position}` : 'By hand'} />
            <Row label="Currency" value={s.currency} />
            {s.startDate && <Row label="Started" value={formatDate(s.startDate, true)} />}
          </dl>
        </section>

        {!showBills && (
          <section aria-labelledby="activity" className="flex flex-col gap-3">
            <SectionTitle id="activity">Activity</SectionTitle>
            {activity.data.length === 0 ? (
              <p className="text-base text-muted-foreground">No money in or out yet.</p>
            ) : (
              <List label="Activity">
                {activity.data.map((a) => (
                  <li
                    key={`${a.entryId}-${a.amountCents}`}
                    className="flex items-center justify-between gap-3 px-5 py-4"
                  >
                    <span className="flex flex-col">
                      <span className="text-base font-semibold">{ACTIVITY_LABELS[a.kind] ?? a.kind}</span>
                      <span className="text-sm text-muted-foreground">
                        {formatDate(a.occurredOn)}
                        {a.incomeSourceName ? ` · ${a.incomeSourceName.toLowerCase()}` : ''}
                        {a.note ? ` · ${a.note}` : ''}
                      </span>
                    </span>
                    <span className={cn('text-lg font-semibold tabular-nums', a.amountCents > 0 && 'text-primary')}>
                      {formatAmount(a.amountCents, s.currency, home, true)}
                    </span>
                  </li>
                ))}
              </List>
            )}
          </section>
        )}
      </Page>
      {showBills && (
        <BottomBar>
          <Link to={`/subsections/${s.id}/bills/new`} className={cn(buttonVariants({ variant: 'outline' }), 'flex-1')}>
            Add bill
          </Link>
        </BottomBar>
      )}
    </>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4 px-5 py-4">
      <dt className="text-base text-muted-foreground">{label}</dt>
      <dd className="text-right text-base font-semibold">{value}</dd>
    </div>
  );
}
