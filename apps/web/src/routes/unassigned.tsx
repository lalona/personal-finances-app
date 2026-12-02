/**
 * Unassigned (Unassigned): money waiting for a decision (unexpected inflows, opening balances).
 * Split it between this period's spending money, a subsection and self-loans; each part is an
 * allocation (or a loan repayment), written together.
 */
import { parseMoney } from '@sfa/core';
import { useId, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { MoneyInput, NativeSelect, SaveError } from '@/components/form';
import { BottomBar, Card, FormHeader, LoadError, Loading, Page } from '@/components/screen';
import { Button } from '@/components/ui/button';
import { assignUnassigned, type LoanBalance, type PlanOverview } from '@/db/repo';
import { formatAmount, formatDate, periodNoun } from '@/lib/format';
import { splitToLenders } from '@/lib/loans';
import { useIncomeSources, useLatestInflow, useLoans, usePlan, useSave, useSpending } from '@/lib/queries';
import { cn } from '@/lib/utils';

export function UnassignedPage() {
  const [params] = useSearchParams();
  const plan = usePlan();
  const loans = useLoans();
  const sources = useIncomeSources();
  const home = plan.data?.homeCurrency ?? 'USD';
  const pool =
    plan.data?.pools.find((p) => p.currency === params.get('currency')) ??
    plan.data?.pools.find((p) => p.unassignedCents > 0) ??
    plan.data?.pools[0];
  const currency = pool?.currency ?? home;
  const spending = useSpending(currency);
  const inflow = useLatestInflow(currency);
  const error = plan.error ?? loans.error ?? sources.error ?? spending.error ?? inflow.error;
  if (error) return <LoadError error={error} />;
  if (
    !plan.data ||
    !loans.data ||
    !sources.data ||
    inflow.isPending ||
    (spending.isPending && spending.fetchStatus !== 'idle')
  )
    return <Loading />;
  if (!pool) return <Loading />;
  const source = sources.data.find((s) => s.currency === currency && s.isSpendingPeriodSource);
  const current = spending.data?.current;
  return (
    <AssignForm
      key={currency}
      plan={plan.data}
      currency={currency}
      waitingCents={pool.unassignedCents}
      loans={loans.data.filter((l) => !l.closedAt && l.lenderCurrency === currency && l.balanceCents > 0)}
      inflow={inflow.data ?? null}
      noun={periodNoun(source?.cadence ?? 'weekly')}
      leftCents={current?.started ? (current.summary?.leftCents ?? null) : null}
    />
  );
}

function AssignForm({
  plan,
  currency,
  waitingCents,
  loans,
  inflow,
  noun,
  leftCents,
}: {
  plan: PlanOverview;
  currency: string;
  waitingCents: number;
  loans: LoanBalance[];
  inflow: { note: string | null; occurredOn: string; locationName: string } | null;
  noun: string;
  leftCents: number | null;
}) {
  const navigate = useNavigate();
  const id = useId();
  const home = plan.homeCurrency;
  const show = (cents: number) => formatAmount(cents, currency, home);
  const subs = [...plan.incomes.flatMap((i) => i.subsections), ...plan.byHand]
    .filter((p) => p.subsection.currency === currency)
    .map((p) => p.subsection);
  const [toSpending, setToSpending] = useState('');
  const [topUp, setTopUp] = useState('');
  const [subId, setSubId] = useState(subs[0]?.id ?? '');
  const [repay, setRepay] = useState<Record<string, string>>({});
  const save = useSave(assignUnassigned, { onSaved: () => navigate('/') });

  const parse = (text: string) => (text.trim() === '' ? 0 : parseMoney(text, currency));
  const spendingCents = parse(toSpending);
  const topUpCents = parse(topUp);
  const repayCents = loans.map((l) => parse(repay[l.loanId] ?? ''));
  const parts = [spendingCents, topUpCents, ...repayCents];
  const invalid = parts.some((c) => c === null || c < 0);
  const loanTooMuch = loans.some((l, i) => (repayCents[i] ?? 0) > l.balanceCents);
  const assigned = invalid ? 0 : parts.reduce<number>((s, c) => s + (c ?? 0), 0);
  const left = waitingCents - assigned;

  const submit = () => {
    if (invalid || loanTooMuch || assigned <= 0 || left < 0) return;
    save.mutate({
      currency,
      toSpendingCents: spendingCents ?? 0,
      topUps: topUpCents && subId ? [{ subsectionId: subId, amountCents: topUpCents }] : [],
      repayments: loans.flatMap((l, i) => {
        const cents = repayCents[i] ?? 0;
        return cents > 0 ? [{ loanId: l.loanId, lenders: splitToLenders(cents, l.lenders) }] : [];
      }),
    });
  };

  const fieldClass = 'h-12 w-32 text-right text-lg font-semibold';
  return (
    <>
      <Page>
        <FormHeader title="Unassigned" cancelTo="/" />
        <Card className="flex flex-col gap-1">
          <p className="text-sm font-semibold text-muted-foreground">{currency} waiting for a decision</p>
          <p className="font-display text-4xl font-semibold tabular-nums">{show(waitingCents)}</p>
          {inflow && (
            <p className="text-base text-muted-foreground">
              {[inflow.note, formatDate(inflow.occurredOn), `landed in ${inflow.locationName}`]
                .filter(Boolean)
                .join(' · ')}
            </p>
          )}
        </Card>
        {waitingCents <= 0 ? (
          <p className="text-base text-muted-foreground">
            Nothing is waiting in {currency}. Unexpected money lands here.
          </p>
        ) : (
          <>
            <p className="text-base text-muted-foreground">
              Nothing moves until you choose. Split it however you like.
            </p>
            <ul className="divide-y rounded-2xl border bg-card">
              <li className="flex items-center justify-between gap-3 px-5 py-4">
                <label htmlFor={`${id}-spending`} className="flex flex-col">
                  <span className="text-lg font-semibold">Add to this {noun}'s spending</span>
                  {leftCents !== null && (
                    <span className="text-sm text-muted-foreground">
                      {show(leftCents)} left this {noun}
                    </span>
                  )}
                </label>
                <MoneyInput
                  id={`${id}-spending`}
                  className={fieldClass}
                  placeholder="0.00"
                  value={toSpending}
                  onChange={(e) => setToSpending(e.target.value)}
                />
              </li>
              {subs.length > 0 && (
                <li className="flex flex-col gap-3 px-5 py-4">
                  <div className="flex items-center justify-between gap-3">
                    <label htmlFor={`${id}-topup`} className="flex flex-col">
                      <span className="text-lg font-semibold">Top up a subsection</span>
                      <span className="text-sm text-muted-foreground">Shows as surplus there</span>
                    </label>
                    <MoneyInput
                      id={`${id}-topup`}
                      className={fieldClass}
                      placeholder="0.00"
                      value={topUp}
                      onChange={(e) => setTopUp(e.target.value)}
                    />
                  </div>
                  <NativeSelect
                    aria-label="Subsection to top up"
                    value={subId}
                    onChange={(e) => setSubId(e.target.value)}
                  >
                    {subs.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </NativeSelect>
                </li>
              )}
              {loans.map((l) => (
                <li key={l.loanId} className="flex items-center justify-between gap-3 px-5 py-4">
                  <label htmlFor={`${id}-loan-${l.loanId}`} className="flex flex-col">
                    <span className="text-lg font-semibold">Repay a self-loan</span>
                    <span className="text-sm text-muted-foreground">
                      {l.name} owes {formatAmount(l.balanceCents, l.lenderCurrency, home)}
                      {l.lenderCurrency !== home ? ` ${l.lenderCurrency}` : ''}
                    </span>
                  </label>
                  <MoneyInput
                    id={`${id}-loan-${l.loanId}`}
                    className={fieldClass}
                    placeholder="0.00"
                    value={repay[l.loanId] ?? ''}
                    onChange={(e) => setRepay({ ...repay, [l.loanId]: e.target.value })}
                  />
                </li>
              ))}
            </ul>
            <p className="flex justify-between gap-3 text-base" aria-live="polite">
              <span className="text-muted-foreground">
                Assigned <strong className="text-foreground">{show(assigned)}</strong> of {show(waitingCents)}
              </span>
              <strong className={cn(left < 0 ? 'text-destructive' : 'text-primary')}>
                {left < 0 ? `${show(-left)} too much` : `${show(left)} left`}
              </strong>
            </p>
            {invalid && (
              <p role="alert" className="text-sm text-destructive">
                Enter amounts like 70.00
              </p>
            )}
            {loanTooMuch && (
              <p role="alert" className="text-sm text-destructive">
                That is more than the loan owes
              </p>
            )}
          </>
        )}
        <SaveError error={save.error} />
      </Page>
      {waitingCents > 0 && (
        <BottomBar>
          <Button
            className="w-full"
            onClick={submit}
            disabled={save.isPending || invalid || loanTooMuch || assigned <= 0 || left < 0}
          >
            Assign {show(assigned)}
          </Button>
        </BottomBar>
      )}
    </>
  );
}
