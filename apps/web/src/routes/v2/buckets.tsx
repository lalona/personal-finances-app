/** v2 Buckets: Unassigned first, then bills, goals and the rest with their balances. */
import { Link } from 'react-router';
import { List, LoadError, Loading, SectionTitle } from '@/components/screen';
import { cn } from '@/lib/utils';
import { useV2BucketBalances, useV2BucketProgress, useV2Buckets, useV2Household, useV2Loans } from '@/lib/v2-queries';
import { TabPage, v2Amount } from './layout';
import { NewLink } from './locations';
import { PlanStatus } from './progress';

/** "$640.00 · MXN 4,800.00": a bucket's balance in each currency, home first. */
function Balances({ perCurrency, home }: { perCurrency: Map<string, number> | undefined; home: string }) {
  const entries = [...(perCurrency ?? new Map<string, number>()).entries()]
    .filter(([, cents]) => cents !== 0)
    .sort(([a], [b]) => (a === home ? -1 : b === home ? 1 : a.localeCompare(b)));
  if (entries.length === 0) return <span className="text-base font-semibold">{v2Amount(0, home, home)}</span>;
  return (
    <span className="flex flex-col items-end">
      {entries.map(([currency, cents]) => (
        <span key={currency} className={cn('text-base font-semibold', cents < 0 && 'text-destructive')}>
          {v2Amount(cents, currency, home)}
        </span>
      ))}
    </span>
  );
}

const KIND_SECTIONS = [
  { kind: 'bill', title: 'Bills' },
  { kind: 'goal', title: 'Goals' },
  { kind: 'none', title: 'Other buckets' },
] as const;

export function V2BucketsPage() {
  const household = useV2Household();
  const buckets = useV2Buckets();
  const balances = useV2BucketBalances();
  const progress = useV2BucketProgress();
  const loans = useV2Loans();
  const error = household.error ?? buckets.error ?? balances.error ?? progress.error ?? loans.error;
  if (error) return <LoadError error={error} />;
  if (!household.data || !buckets.data || !balances.data || !progress.data || !loans.data) return <Loading />;
  const names = new Map(buckets.data.map((b) => [b.id, b.name]));
  const home = household.data.homeCurrency;
  const unassigned = buckets.data.find((b) => b.systemRole === 'unassigned');
  return (
    <TabPage>
      <header className="flex items-center justify-between">
        <h1 className="font-display text-2xl font-semibold">Buckets</h1>
        <NewLink to="/v2/buckets/new" />
      </header>
      {unassigned && (
        <Link
          to={`/v2/buckets/${unassigned.id}`}
          className="flex items-center gap-3 rounded-2xl bg-primary-soft px-4 py-3"
        >
          <div className="flex flex-1 flex-col">
            <span className="text-base font-semibold">Unassigned</span>
            <span className="text-sm text-muted-foreground">Ready to put in a bucket</span>
          </div>
          <Balances perCurrency={balances.data.get(unassigned.id)} home={home} />
        </Link>
      )}
      {KIND_SECTIONS.map(({ kind, title }) => {
        const rows = buckets.data.filter((b) => !b.systemRole && b.kind === kind);
        if (rows.length === 0) return null;
        return (
          <section key={kind} className="flex flex-col gap-2" aria-labelledby={`bucket-${kind}`}>
            <SectionTitle id={`bucket-${kind}`}>{title}</SectionTitle>
            <List label={title}>
              {rows.map((b) => {
                const p = progress.data.get(b.id);
                return (
                  <li key={b.id}>
                    <Link to={`/v2/buckets/${b.id}`} className="flex items-center gap-3 px-4 py-3">
                      <span className="flex flex-1 flex-col">
                        <span className="text-base font-medium">{b.name}</span>
                        <span className="text-sm text-muted-foreground">
                          {p ? `Save ${v2Amount(p.weekly, p.currency, home)} a week` : 'No plan'}
                        </span>
                      </span>
                      <span className="flex flex-col items-end">
                        <Balances perCurrency={balances.data.get(b.id)} home={home} />
                        {p && <PlanStatus progress={p} home={home} className="text-sm" />}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </List>
          </section>
        );
      })}
      <section className="flex flex-col gap-2" aria-labelledby="bucket-loans">
        <SectionTitle
          id="bucket-loans"
          right={
            <Link to="/v2/plan?kind=loan" className="font-semibold text-primary">
              New loan
            </Link>
          }
        >
          Loans
        </SectionTitle>
        {loans.data.length === 0 ? (
          <p className="text-base text-muted-foreground">
            Nothing lent. Borrow from one bucket for another and plan how it's paid back.
          </p>
        ) : (
          <List label="Loans">
            {loans.data.map((l) => (
              <li key={l.id}>
                <Link to={`/v2/loans/${l.id}`} className="flex items-center gap-3 px-4 py-3">
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-base font-medium">{l.name}</span>
                    <span className="truncate text-sm text-muted-foreground">
                      {l.taken
                        ? `${names.get(l.taken.from.bucketId) ?? '?'} → ${names.get(l.taken.to.bucketId) ?? '?'}`
                        : 'Loan'}
                    </span>
                  </span>
                  <span className="text-base font-semibold">{v2Amount(l.remaining, l.currency, home)}</span>
                </Link>
              </li>
            ))}
          </List>
        )}
      </section>
    </TabPage>
  );
}
