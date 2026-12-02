/**
 * Self-loans (Loans): money one subsection lent another. Balances stay in the lender's currency;
 * a plan says how much is set aside each period and roughly when it is paid off.
 */
import { type Cadence, formatRate, impliedRate, parseMoney, payoffPeriods, today } from '@sfa/core';
import { Plus } from 'lucide-react';
import { useId, useState } from 'react';
import { Link } from 'react-router';
import { Field, MoneyInput, NativeSelect } from '@/components/form';
import { FormDialog } from '@/components/form-dialog';
import { BackHeader, BottomBar, Card, LoadError, Loading, Page, SectionTitle } from '@/components/screen';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { type LoanDetail, type PlanningRateRow, updateLoanPlan } from '@/db/repo';
import { CADENCE_OPTIONS, centsToInput, formatAmount, formatDate, perCadence, periodNoun } from '@/lib/format';
import { useHousehold, useLoanDetails, usePlanningRates, useSave } from '@/lib/queries';
import { planningRate } from '@/lib/rates';
import { cn } from '@/lib/utils';

export function LoansPage() {
  const household = useHousehold();
  const loans = useLoanDetails();
  const rates = usePlanningRates();
  const [editing, setEditing] = useState<LoanDetail | null>(null);
  const error = household.error ?? loans.error ?? rates.error;
  if (error) return <LoadError error={error} />;
  if (!household.data || !loans.data || !rates.data) return <Loading />;
  const home = household.data.homeCurrency;
  const open = loans.data.filter((l) => !l.closedAt);
  const paidOff = loans.data.filter((l) => l.closedAt);

  return (
    <>
      <Page>
        <BackHeader
          to="/"
          title="Self-loans"
          description="Money one subsection lent another. Balances stay in the lender's currency."
        />
        <section aria-labelledby="open-loans" className="flex flex-col gap-3">
          <SectionTitle id="open-loans">Open</SectionTitle>
          {open.length === 0 && (
            <p className="text-base text-muted-foreground">
              Nothing borrowed. When a bill needs more than its subsection holds, borrow from your savings here.
            </p>
          )}
          {open.map((l) => (
            <LoanCard key={l.loanId} loan={l} home={home} rates={rates.data} onChangePlan={() => setEditing(l)} />
          ))}
        </section>
        {paidOff.length > 0 && (
          <section aria-labelledby="paid-off" className="flex flex-col gap-3">
            <SectionTitle id="paid-off">Paid off</SectionTitle>
            {paidOff.map((l) => (
              <Card key={l.loanId} className="flex items-center justify-between gap-3">
                <span className="flex flex-col">
                  <span className="text-lg font-semibold">{l.name}</span>
                  <span className="text-sm text-muted-foreground">
                    {route(l)} · closed {formatDate((l.closedAt as string).slice(0, 10))}
                  </span>
                </span>
                <span className="text-lg font-semibold text-muted-foreground tabular-nums">
                  {money(l.principalCents, l.lenderCurrency, home)}
                </span>
              </Card>
            ))}
          </section>
        )}
      </Page>
      <BottomBar>
        <Link to="/loans/new" className={cn(buttonVariants(), 'flex-1')}>
          <Plus className="size-5" aria-hidden /> New self-loan
        </Link>
      </BottomBar>
      {editing && <PlanDialog loan={editing} onClose={() => setEditing(null)} />}
    </>
  );
}

/** "MXN 4,570.00" for other currencies, "$750.00" for the home one. */
const money = (cents: number, currency: string, home: string) =>
  `${currency !== home ? `${currency} ` : ''}${formatAmount(cents, currency, home)}`;

const route = (l: LoanDetail) =>
  `${l.lenders.map((x) => x.name).join(' + ')} → ${l.borrower.name}${l.borrower.currency !== l.lenderCurrency ? ` (${l.borrower.currency})` : ''}`;

function LoanCard({
  loan: l,
  home,
  rates,
  onChangePlan,
}: {
  loan: LoanDetail;
  home: string;
  rates: PlanningRateRow[];
  onChangePlan: () => void;
}) {
  const id = useId();
  const cross = l.borrower.currency !== l.lenderCurrency;
  const repaid = l.principalCents - l.balanceCents;
  const periods = payoffPeriods(l.balanceCents, l.lenderCurrency, l.repayAmountCents, l.borrower.currency, rates);
  const noun = periodNoun(l.repayCadence ?? 'weekly');
  const plan = cross ? planningRate(rates, l.borrower.currency, l.lenderCurrency) : null;
  const borrowerMoney = (cents: number) => money(cents, l.borrower.currency, home);
  return (
    <section aria-labelledby={`${id}-name`} className="flex flex-col gap-4 rounded-2xl border bg-card p-5">
      <div>
        <h3 id={`${id}-name`} className="text-xl font-semibold">
          {l.name}
        </h3>
        <p className="text-base text-muted-foreground">{route(l)}</p>
      </div>
      <div className="flex items-end justify-between gap-3">
        <div>
          <p className="text-sm text-muted-foreground">Still owed</p>
          <p className="font-display text-3xl font-semibold tabular-nums">
            {money(l.balanceCents, l.lenderCurrency, home)}
          </p>
        </div>
        <p className="text-base text-muted-foreground">of {formatAmount(l.principalCents, l.lenderCurrency, home)}</p>
      </div>
      <div className="h-2.5 overflow-hidden rounded-full bg-secondary" aria-hidden>
        <div
          className="h-full rounded-full bg-primary"
          style={{ width: `${l.principalCents > 0 ? (repaid / l.principalCents) * 100 : 0}%` }}
        />
      </div>
      {l.repayAmountCents ? (
        <dl className="grid grid-cols-2 gap-3">
          <div className="rounded-xl bg-secondary p-4">
            <dt className="text-sm text-muted-foreground">Repaying</dt>
            <dd className="text-lg font-semibold">
              {borrowerMoney(l.repayAmountCents)} {perCadence(l.repayCadence ?? 'weekly')}
            </dd>
            <dd className="text-sm text-muted-foreground">
              {l.fundedBy ? `from ${l.fundedBy.name.toLowerCase()}` : 'set aside by hand'}
            </dd>
          </div>
          <div className="rounded-xl bg-secondary p-4">
            <dt className="text-sm text-muted-foreground">Paid off in</dt>
            <dd className="text-lg font-semibold">
              {periods === null ? '—' : `~${periods} ${noun}${periods === 1 ? '' : 's'}`}
            </dd>
            {plan && (
              <dd className="text-sm text-muted-foreground">
                at {formatRate(plan, 2)} {l.lenderCurrency} / {l.borrower.currency}
              </dd>
            )}
          </div>
        </dl>
      ) : (
        <p className="text-base text-muted-foreground">
          {l.lenders.length} lender{l.lenders.length === 1 ? '' : 's'} · no {noun}ly plan · repay when you can
        </p>
      )}
      {l.history.length > 0 && (
        <div className="flex flex-col">
          <h4 className="border-b pb-2 text-sm font-semibold text-muted-foreground">History</h4>
          <ul className="divide-y">
            {l.history.map((h) => {
              const otherShown = h.otherCurrency !== l.lenderCurrency && h.otherCents > 0;
              const rate = otherShown
                ? impliedRate(h.otherCents, h.otherCurrency, h.lenderCents, l.lenderCurrency)
                : null;
              return (
                <li key={h.entryId} className="flex items-center justify-between gap-3 py-3">
                  <span className="flex flex-col">
                    <span className="text-base font-semibold">{h.kind === 'loan_draw' ? 'Borrowed' : 'Repayment'}</span>
                    <span className="text-sm text-muted-foreground">
                      {formatDate(h.occurredOn)}
                      {otherShown && rate
                        ? ` · ${h.kind === 'loan_draw' ? 'received ' : ''}${money(h.otherCents, h.otherCurrency, home)} at ${formatRate(rate, 2)}`
                        : h.kind === 'loan_repayment' && h.otherName
                          ? ` · from ${h.otherName}`
                          : ''}
                    </span>
                  </span>
                  <span
                    className={cn(
                      'text-base font-semibold tabular-nums',
                      h.kind === 'loan_repayment' && 'text-primary',
                    )}
                  >
                    {h.kind === 'loan_repayment' ? '−' : ''}
                    {money(h.lenderCents, l.lenderCurrency, home)}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <div className="grid grid-cols-2 gap-3">
        <Link
          to={`/loans/${l.loanId}/repay`}
          className={buttonVariants({ variant: 'outline' })}
          aria-label={`Repay ${l.name} now`}
        >
          Repay now
        </Link>
        <Button variant="outline" onClick={onChangePlan} aria-label={`Change the plan for ${l.name}`}>
          Change plan
        </Button>
      </div>
    </section>
  );
}

function PlanDialog({ loan: l, onClose }: { loan: LoanDetail; onClose: () => void }) {
  const id = useId();
  const currency = l.borrower.currency;
  const [amount, setAmount] = useState(centsToInput(l.repayAmountCents, currency));
  const [cadence, setCadence] = useState<Cadence>(l.repayCadence ?? 'weekly');
  const [start, setStart] = useState(l.repayStartDate ?? today());
  const [touched, setTouched] = useState(false);
  const save = useSave((plan: Parameters<typeof updateLoanPlan>[1]) => updateLoanPlan(l.loanId, plan), {
    onSaved: onClose,
  });
  const cents = amount.trim() === '' ? null : parseMoney(amount, currency);
  const invalid = amount.trim() !== '' && (cents === null || cents <= 0);
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Plan for ${l.name}`}
      formId={`${id}-form`}
      submitLabel="Save plan"
      pending={save.isPending}
      error={save.error}
    >
      <form
        id={`${id}-form`}
        noValidate
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          setTouched(true);
          if (invalid) return;
          save.mutate({
            repayAmountCents: cents,
            repayCadence: cents ? cadence : null,
            repayStartDate: cents ? start : null,
          });
        }}
      >
        <div className="grid grid-cols-2 gap-3">
          <Field
            label={`Set aside (${currency})`}
            htmlFor={`${id}-amount`}
            hint="Empty: repay when you can"
            error={touched && invalid ? 'Enter an amount, like 50.00' : undefined}
          >
            <MoneyInput
              id={`${id}-amount`}
              value={amount}
              placeholder={centsToInput(0, currency)}
              onChange={(e) => setAmount(e.target.value)}
            />
          </Field>
          <Field label="Every" htmlFor={`${id}-cadence`}>
            <NativeSelect id={`${id}-cadence`} value={cadence} onChange={(e) => setCadence(e.target.value as Cadence)}>
              {CADENCE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </NativeSelect>
          </Field>
        </div>
        <Field label="Starting" htmlFor={`${id}-start`}>
          <Input id={`${id}-start`} type="date" value={start} onChange={(e) => setStart(e.target.value || today())} />
        </Field>
        <p className="text-sm text-muted-foreground">
          {l.fundedBy
            ? `Proposed as an extra line each time ${l.fundedBy.name.toLowerCase()} is allocated.`
            : `${l.borrower.name} is funded by hand, so repay with Repay now.`}
        </p>
      </form>
    </FormDialog>
  );
}
