/**
 * Account detail (AccountDetail): what an account holds, by subsection. Fix the split opens
 * "Where is your money?" for the account's currency.
 */
import { useQuery } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import { Link, useParams } from 'react-router';
import { BackHeader, Badge, BottomBar, List, LoadError, Loading, Note, Page, SectionTitle } from '@/components/screen';
import { buttonVariants } from '@/components/ui/button';
import { getShareRows } from '@/db/repo';
import { formatAmount, formatDate } from '@/lib/format';
import { useAccounts, useHousehold } from '@/lib/queries';
import { cn } from '@/lib/utils';

const KIND_LABELS = { bank: 'Bank', cash: 'Cash', credit_card: 'Credit card', other: 'Other' } as const;

export function AccountDetailPage() {
  const { id = '' } = useParams();
  const accounts = useAccounts();
  const household = useHousehold();
  const shares = useQuery({ queryKey: ['shares', 'all'], queryFn: () => getShareRows() });
  const error = accounts.error ?? shares.error ?? household.error;
  if (error) return <LoadError error={error} />;
  if (!accounts.data || !shares.data || !household.data) return <Loading />;
  const account = accounts.data.find((a) => a.id === id);
  if (!account) return <LoadError error={new Error('This account is archived or does not exist.')} />;
  const home = household.data.homeCurrency;
  const show = (cents: number) => formatAmount(cents, account.currency, home);
  const placed = household.data.placedAt !== null;
  const here = shares.data.filter((s) => s.locationId === id);
  const total = here.reduce((s, x) => s + x.cents, 0);
  const matches = total === account.balanceCents;
  const owedElsewhere = (subsectionId: string) =>
    shares.data.filter(
      (s) => s.subsectionId === subsectionId && s.cents < 0 && s.locationKind === 'credit_card' && s.locationId !== id,
    );
  const subtitle = [
    account.lastCount ? `Counted ${formatDate(account.lastCount.asOf)}` : null,
    account.landingFor.length > 0 ? 'paycheck lands here' : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <>
      <Page>
        <BackHeader
          to="/accounts"
          backLabel="Accounts"
          title={account.name}
          description={`${KIND_LABELS[account.kind]} · ${account.currency}`}
        />
        <div className="flex flex-col gap-1">
          <p className="font-display text-4xl font-semibold tabular-nums">{show(account.balanceCents)}</p>
          {subtitle && <p className="text-base text-muted-foreground">{subtitle}</p>}
        </div>
        {!placed ? (
          <Note tone="neutral">
            <Link to="/placement" className="font-semibold text-primary underline">
              Finish setting up where your money is
            </Link>{' '}
            to see which subsections' money is in this account.
          </Note>
        ) : (
          <>
            <section aria-labelledby="whats-in-it" className="flex flex-col gap-3">
              <SectionTitle id="whats-in-it">What's in it</SectionTitle>
              {here.length === 0 ? (
                <p className="text-base text-muted-foreground">Nothing is held here.</p>
              ) : (
                <List label="What's in it">
                  {here.map((s) => {
                    const owes = owedElsewhere(s.subsectionId);
                    // M10: Unassigned's money in an account is "Not sorted yet" below zero (subsections
                    // count more here than the account holds) and unclaimed money above zero.
                    const unassigned = s.role === 'unassigned';
                    const unsorted = unassigned && s.cents < 0 && account.kind !== 'credit_card';
                    const name = unsorted ? 'Not sorted yet' : s.subsectionName;
                    const detail =
                      s.cents < 0 && account.kind === 'credit_card'
                        ? 'Owed on the card'
                        : unsorted
                          ? `Subsections count ${show(-s.cents)} more here than it holds · Fix the split`
                          : unassigned
                            ? 'Not tied to a subsection yet'
                            : s.status === 'out_of_place'
                              ? `Should be in ${s.mainLocationName ?? 'its main account'}`
                              : [
                                  'Kept here',
                                  ...owes.map(
                                    (o) => `also owes ${formatAmount(-o.cents, o.currency, home)} on ${o.locationName}`,
                                  ),
                                ].join(' · ');
                    return (
                      <li key={s.subsectionId}>
                        <div className="flex items-center justify-between gap-3 px-5 py-4">
                          <span className="flex min-w-0 flex-col gap-0.5">
                            <span className="flex flex-wrap items-center gap-2 text-lg font-semibold">
                              {name}
                              {unsorted ? (
                                <Badge tone="warning">To sort</Badge>
                              ) : (
                                !unassigned &&
                                s.status === 'out_of_place' &&
                                !(s.cents < 0 && account.kind === 'credit_card') && (
                                  <Badge tone="warning">Out of place</Badge>
                                )
                              )}
                            </span>
                            <span className="text-sm text-muted-foreground">{detail}</span>
                          </span>
                          <span className="text-lg font-semibold tabular-nums">{show(s.cents)}</span>
                        </div>
                      </li>
                    );
                  })}
                </List>
              )}
              <div className="flex items-center justify-between gap-3 rounded-2xl border bg-card px-5 py-4">
                <span className="text-base">Adds up to the account balance</span>
                <span
                  className={cn(
                    'flex items-center gap-1 font-semibold tabular-nums',
                    matches ? 'text-primary' : 'text-warning',
                  )}
                >
                  {show(total)} {matches && <Check className="size-4" aria-label="matches" />}
                </span>
              </div>
            </section>
            <Note tone="neutral">
              <strong>Fix the split</strong> if a subsection's money is really somewhere else. It only changes whose
              money is where; nothing moves and the balance stays the same.
            </Note>
          </>
        )}
      </Page>
      <BottomBar>
        <Link to={`/move?from=${account.id}`} className={cn(buttonVariants(), 'flex-1')}>
          Move money
        </Link>
        {placed && (
          <Link to={`/placement?currency=${account.currency}`} className={buttonVariants({ variant: 'outline' })}>
            Fix the split
          </Link>
        )}
      </BottomBar>
    </>
  );
}
