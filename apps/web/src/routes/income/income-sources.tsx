/** Income: every source with its plan, what it funds and when it was last logged. */
import { Link } from 'react-router';
import { BackHeader, Badge, BottomBar, LoadError, Loading, Page, SectionTitle } from '@/components/screen';
import { buttonVariants } from '@/components/ui/button';
import type { IncomePlan } from '@/db/repo';
import { everyCadence, formatAmount, formatDate } from '@/lib/format';
import { useLocations, usePlan } from '@/lib/queries';
import { cn } from '@/lib/utils';

export function IncomeSourcesPage() {
  const plan = usePlan();
  const locations = useLocations();
  const error = plan.error ?? locations.error;
  if (error) return <LoadError error={error} />;
  if (!plan.data || !locations.data) return <Loading />;
  const home = plan.data.homeCurrency;
  const landing = (id: string | null) => locations.data.find((l) => l.id === id)?.name;

  return (
    <>
      <Page>
        <BackHeader
          to="/"
          title="Income"
          description="Each source runs its own allocation loop on its own schedule, planned on the least you expect."
        />
        <section aria-labelledby="sources" className="flex flex-col gap-3">
          <SectionTitle id="sources">Sources</SectionTitle>
          {plan.data.incomes.length === 0 && (
            <p className="text-base text-muted-foreground">No income sources yet. Add the money you plan on.</p>
          )}
          {plan.data.incomes.map((income) => (
            <IncomeCard
              key={income.source.id}
              income={income}
              home={home}
              landsIn={landing(income.source.defaultLocationId)}
            />
          ))}
        </section>
        <Link
          to="/income/unexpected"
          className="flex flex-col gap-1 rounded-2xl border border-dashed bg-card p-5 hover:bg-secondary/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <span className="text-lg font-semibold">Log unexpected money</span>
          <span className="text-sm text-muted-foreground">
            A refund, a gift, a bonus. It waits in Unassigned until you decide where it goes.
          </span>
        </Link>
      </Page>
      <BottomBar>
        <Link to="/income/new" className={cn(buttonVariants(), 'flex-1')}>
          + Add income source
        </Link>
      </BottomBar>
    </>
  );
}

function IncomeCard({ income, home, landsIn }: { income: IncomePlan; home: string; landsIn: string | undefined }) {
  const { source } = income;
  const show = (cents: number) => formatAmount(cents, source.currency, home);
  const details = [source.currency, everyCadence(source.cadence)];
  if (landsIn) details.push(`lands in ${landsIn}`);
  if (source.arrival === 'irregular') details.push('arrives irregularly');
  const fill = source.minExpectedCents > 0 ? Math.min(100, (income.plannedCents / source.minExpectedCents) * 100) : 0;
  const last = income.lastIncome;
  const early = last?.planningDate && last.planningDate > last.occurredOn;

  return (
    <Link
      to={`/income/${source.id}`}
      className="flex flex-col gap-4 rounded-2xl border bg-card p-5 hover:bg-secondary/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <h3 className="text-lg font-semibold">{source.name}</h3>
          <p className="text-sm text-muted-foreground">{details.join(' · ')}</p>
        </div>
        {income.due ? <Badge tone="warning">Due now</Badge> : <Badge>{formatDate(income.nextPeriod.start)}</Badge>}
      </div>
      <dl className="grid grid-cols-3 gap-3">
        <div>
          <dt className="text-sm text-muted-foreground">Plan on</dt>
          <dd className="text-lg font-semibold tabular-nums">{show(source.minExpectedCents)}</dd>
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">Planned out</dt>
          <dd className="text-lg font-semibold tabular-nums">{show(income.plannedCents)}</dd>
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">Funds</dt>
          <dd className="text-lg font-semibold">
            {income.subsections.length} subsection{income.subsections.length === 1 ? '' : 's'}
          </dd>
        </div>
      </dl>
      <div className="h-2 overflow-hidden rounded-full bg-secondary" aria-hidden>
        <div className="h-full rounded-full bg-primary" style={{ width: `${fill}%` }} />
      </div>
      <p className="text-sm text-muted-foreground">
        {!last
          ? 'Not logged yet'
          : early && last.planningDate
            ? `Received early on ${formatDate(last.occurredOn)} · counts for ${formatDate(last.planningDate)}`
            : `Last logged ${formatDate(last.occurredOn)} · ${show(last.amountCents)}`}
      </p>
    </Link>
  );
}
