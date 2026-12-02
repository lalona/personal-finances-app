/**
 * Repay a self-loan (LoanRepay): how much, where it comes from, and who gets it back. With
 * several lenders the split is pre-filled by share lent (or biggest first) and can be changed.
 * From another currency the money converts on the way, and what arrives reduces the loan.
 */
import { type IsoDate, parseMoney, type SplitMode, today } from '@sfa/core';
import { Check } from 'lucide-react';
import { useId, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { Field, MoneyInput, NativeSelect, SaveError, Segmented } from '@/components/form';
import { BottomBar, FormHeader, LoadError, Loading, Page } from '@/components/screen';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { type AccountSummary, type LoanDetail, type PlanOverview, repayLoan } from '@/db/repo';
import { centsToInput, formatAmount, formatDate } from '@/lib/format';
import { splitToLenders } from '@/lib/loans';
import { useAccounts, useLoanDetails, usePlan, useSave } from '@/lib/queries';
import { moneyPlaces } from '@/lib/rates';
import { cn } from '@/lib/utils';

type Mode = SplitMode | 'own';

export function RepayLoanPage() {
  const { id = '' } = useParams();
  const plan = usePlan();
  const loans = useLoanDetails();
  const accounts = useAccounts();
  const error = plan.error ?? loans.error ?? accounts.error;
  if (error) return <LoadError error={error} />;
  if (!plan.data || !loans.data || !accounts.data) return <Loading />;
  const loan = loans.data.find((l) => l.loanId === id && !l.closedAt);
  if (!loan) return <LoadError error={new Error('This self-loan is paid off or does not exist')} />;
  return <RepayForm loan={loan} plan={plan.data} accounts={accounts.data} />;
}

function RepayForm({ loan: l, plan, accounts }: { loan: LoanDetail; plan: PlanOverview; accounts: AccountSummary[] }) {
  const navigate = useNavigate();
  const id = useId();
  const home = plan.homeCurrency;
  const show = (cents: number, currency: string) =>
    `${currency !== home ? `${currency} ` : ''}${formatAmount(cents, currency, home)}`;
  const lenderIds = new Set(l.lenders.map((x) => x.subsectionId));
  // Where the repayment can come from: anything but the lenders, the borrower first.
  const payers = plan.pools
    .map((p) => p.currency)
    .flatMap((c) => moneyPlaces(plan, c).map((p) => ({ ...p, currency: c })))
    .filter((p) => !lenderIds.has(p.id))
    .sort((a, b) => Number(b.id === l.borrower.id) - Number(a.id === l.borrower.id));
  const borrowerPlace = payers.find((p) => p.id === l.borrower.id);
  const defaultPayer =
    borrowerPlace && borrowerPlace.balanceCents > 0
      ? borrowerPlace
      : (payers.find((p) => p.kind === 'unassigned' && p.currency === l.lenderCurrency) ??
        payers.find((p) => p.kind === 'unassigned') ??
        payers[0]);
  const [payerId, setPayerId] = useState(defaultPayer?.id ?? '');
  const payer = payers.find((p) => p.id === payerId);
  const payerCurrency = payer?.currency ?? l.lenderCurrency;
  const cross = payerCurrency !== l.lenderCurrency;

  const [amount, setAmount] = useState(
    l.repayAmountCents && l.borrower.currency === payerCurrency && !cross
      ? centsToInput(Math.min(l.repayAmountCents, l.balanceCents), payerCurrency)
      : '',
  );
  const [arrived, setArrived] = useState('');
  const [mode, setMode] = useState<Mode>('share');
  const [own, setOwn] = useState<Record<string, string>>({});
  const [fromAccount, setFromAccount] = useState('');
  const [toAccount, setToAccount] = useState('');
  const [occurredOn, setOccurredOn] = useState<IsoDate>(today());
  const [touched, setTouched] = useState(false);
  const save = useSave(repayLoan, { onSaved: () => navigate('/loans') });

  const paidCents = parseMoney(amount, payerCurrency);
  const arrivedCents = cross ? parseMoney(arrived, l.lenderCurrency) : paidCents;
  const toSplit = arrivedCents !== null && arrivedCents > 0 ? arrivedCents : 0;
  const open = l.lenders.filter((x) => x.balanceCents > 0);
  const proposed = splitToLenders(toSplit, open, mode === 'own' ? 'share' : mode);
  const parts = open.map((x, i) =>
    mode === 'own'
      ? { subsectionId: x.subsectionId, amountCents: parseMoney(own[x.subsectionId] ?? '', l.lenderCurrency) }
      : { subsectionId: x.subsectionId, amountCents: proposed[i]?.amountCents ?? 0 },
  );
  const splitTotal = parts.reduce((s, p) => s + (p.amountCents ?? 0), 0);
  const splitInvalid = parts.some((p) => p.amountCents === null || p.amountCents < 0);
  const overLender = open.some((x, i) => (parts[i]?.amountCents ?? 0) > x.balanceCents);
  const splitMatches = !splitInvalid && splitTotal === toSplit && toSplit > 0;

  const fromAccounts = accounts.filter((a) => a.currency === payerCurrency && a.kind !== 'credit_card');
  const toAccounts = accounts.filter((a) => a.currency === l.lenderCurrency && a.kind !== 'credit_card');
  const fromLoc = fromAccounts.find((a) => a.id === fromAccount) ?? fromAccounts[0];
  const toLoc = toAccounts.find((a) => a.id === toAccount) ?? toAccounts[0];

  const errors = {
    amount:
      touched && (paidCents === null || paidCents <= 0)
        ? 'Enter an amount, like 100.00'
        : !cross && paidCents !== null && paidCents > l.balanceCents
          ? `Only ${show(l.balanceCents, l.lenderCurrency)} is owed`
          : undefined,
    arrived:
      touched && cross && (arrivedCents === null || arrivedCents <= 0)
        ? `Enter what arrived in ${l.lenderCurrency}`
        : cross && arrivedCents !== null && arrivedCents > l.balanceCents
          ? `Only ${show(l.balanceCents, l.lenderCurrency)} is owed`
          : undefined,
    split:
      toSplit > 0 && (splitInvalid || splitTotal !== toSplit)
        ? `The split must add up to ${show(toSplit, l.lenderCurrency)}`
        : overLender
          ? 'A lender cannot get back more than it is owed'
          : undefined,
    accounts:
      cross && (!fromLoc || !toLoc) ? `Add a ${!fromLoc ? payerCurrency : l.lenderCurrency} account first` : undefined,
  };
  const after = l.balanceCents - (splitMatches ? splitTotal : 0);

  const switchMode = (next: Mode) => {
    if (next === 'own') {
      setOwn(
        Object.fromEntries(
          open.map((x, i) => [x.subsectionId, centsToInput(proposed[i]?.amountCents ?? 0, l.lenderCurrency)]),
        ),
      );
    }
    setMode(next);
  };

  const submit = () => {
    setTouched(true);
    if (!payer || paidCents === null || paidCents <= 0 || errors.amount || errors.arrived || errors.accounts) return;
    if (!splitMatches || overLender) return;
    save.mutate({
      loanId: l.loanId,
      amountCents: paidCents,
      lenders: parts.filter((p) => (p.amountCents ?? 0) > 0) as { subsectionId: string; amountCents: number }[],
      occurredOn,
      payerSubsectionId: payer.id,
      conversion: cross && fromLoc && toLoc ? { fromLocationId: fromLoc.id, toLocationId: toLoc.id } : null,
    });
  };

  const draw = l.history.find((h) => h.kind === 'loan_draw');
  return (
    <>
      <Page>
        <FormHeader title={`Repay ${l.name}`} cancelTo="/loans" />
        <section className="flex items-start justify-between gap-3 rounded-2xl border bg-card p-5">
          <div>
            <p className="text-sm text-muted-foreground">Still owed</p>
            <p className="font-display text-3xl font-semibold tabular-nums">{show(l.balanceCents, l.lenderCurrency)}</p>
          </div>
          <p className="text-right text-sm text-muted-foreground">
            Borrowed {show(l.principalCents, l.lenderCurrency)}
            <br />
            by {l.borrower.name}
            {draw ? ` · ${formatDate(draw.occurredOn)}` : ''}
          </p>
        </section>

        <div className="grid grid-cols-[1fr_11rem] gap-3">
          <Field label={`Repay (${payerCurrency})`} htmlFor={`${id}-amount`} error={errors.amount}>
            <MoneyInput
              id={`${id}-amount`}
              className="h-14 text-2xl font-semibold"
              value={amount}
              aria-invalid={!!errors.amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </Field>
          <Field label="Take from" htmlFor={`${id}-payer`}>
            <NativeSelect
              id={`${id}-payer`}
              className="h-14"
              value={payerId}
              onChange={(e) => setPayerId(e.target.value)}
            >
              {payers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} · {show(p.balanceCents, p.currency)}
                </option>
              ))}
            </NativeSelect>
          </Field>
        </div>

        {cross && (
          <div className="flex flex-col gap-3 rounded-2xl border bg-card p-5">
            <p className="text-base text-muted-foreground">
              The loan is owed in {l.lenderCurrency}, so this converts. What arrives is what comes off the loan.
            </p>
            <div className="grid grid-cols-2 gap-3">
              <Field label={`Leaves (${payerCurrency})`} htmlFor={`${id}-leaves`}>
                <NativeSelect
                  id={`${id}-leaves`}
                  value={fromLoc?.id ?? ''}
                  onChange={(e) => setFromAccount(e.target.value)}
                >
                  {fromAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field label={`Arrives in (${l.lenderCurrency})`} htmlFor={`${id}-arrives`}>
                <NativeSelect
                  id={`${id}-arrives`}
                  value={toLoc?.id ?? ''}
                  onChange={(e) => setToAccount(e.target.value)}
                >
                  {toAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            </div>
            <Field label={`Arrived (${l.lenderCurrency})`} htmlFor={`${id}-arrived`} error={errors.arrived}>
              <MoneyInput
                id={`${id}-arrived`}
                className="h-14 text-2xl font-semibold"
                value={arrived}
                aria-invalid={!!errors.arrived}
                onChange={(e) => setArrived(e.target.value)}
              />
            </Field>
            {errors.accounts && (
              <p role="alert" className="text-sm text-destructive">
                {errors.accounts}
              </p>
            )}
          </div>
        )}

        {open.length > 1 && (
          <section aria-labelledby={`${id}-who`} className="flex flex-col gap-3">
            <h2 id={`${id}-who`} className="text-base font-semibold">
              Who gets it back?
            </h2>
            <Segmented
              label="How to split it"
              value={mode}
              onChange={switchMode}
              options={[
                { value: 'share', label: 'By share lent' },
                { value: 'biggest', label: 'Biggest first' },
                { value: 'own', label: 'My own split' },
              ]}
            />
            <ul className="divide-y rounded-2xl border bg-card">
              {open.map((x, i) => {
                const pct = l.principalCents > 0 ? Math.round((x.principalCents / l.principalCents) * 100) : 0;
                return (
                  <li key={x.subsectionId} className="flex items-center justify-between gap-3 px-5 py-4">
                    <label htmlFor={`${id}-split-${x.subsectionId}`} className="flex flex-col">
                      <span className="text-lg font-semibold">{x.name}</span>
                      <span className="text-sm text-muted-foreground">
                        Lent {show(x.principalCents, l.lenderCurrency)} · {pct}% · owed{' '}
                        {show(x.balanceCents, l.lenderCurrency)}
                      </span>
                    </label>
                    <MoneyInput
                      id={`${id}-split-${x.subsectionId}`}
                      className="w-28 text-right text-lg font-semibold"
                      value={
                        mode === 'own'
                          ? (own[x.subsectionId] ?? '')
                          : centsToInput(parts[i]?.amountCents ?? 0, l.lenderCurrency)
                      }
                      onChange={(e) => {
                        if (mode !== 'own') switchMode('own');
                        setOwn((prev) => ({
                          ...Object.fromEntries(
                            open.map((y, k) => [
                              y.subsectionId,
                              prev[y.subsectionId] ?? centsToInput(proposed[k]?.amountCents ?? 0, l.lenderCurrency),
                            ]),
                          ),
                          [x.subsectionId]: e.target.value,
                        }));
                      }}
                    />
                  </li>
                );
              })}
              <li
                className={cn(
                  'flex justify-between px-5 py-3 text-base',
                  splitMatches ? 'text-primary' : 'text-muted-foreground',
                )}
              >
                <span>Split</span>
                <span className="flex items-center gap-1 font-semibold tabular-nums">
                  {show(splitTotal, l.lenderCurrency)} of {show(toSplit, l.lenderCurrency)}
                  {splitMatches && <Check className="size-4" aria-label="adds up" />}
                </span>
              </li>
            </ul>
            <p className="text-sm text-muted-foreground">
              Pre-filled by how much each one lent. Change any amount; the total has to match.
            </p>
            {errors.split && (
              <p role="alert" className="text-sm text-destructive">
                {errors.split}
              </p>
            )}
          </section>
        )}

        {splitMatches && (
          <section className="flex flex-col gap-1 rounded-2xl bg-primary-soft p-4" aria-live="polite">
            <p className="flex justify-between text-base">
              <span>Still owed after this</span>
              <strong className="tabular-nums">{show(after, l.lenderCurrency)}</strong>
            </p>
            {open.length > 1 && (
              <p className="text-sm text-muted-foreground">
                {open
                  .map((x, i) => `${x.name} ${show(x.balanceCents - (parts[i]?.amountCents ?? 0), l.lenderCurrency)}`)
                  .join(' · ')}
              </p>
            )}
          </section>
        )}

        <Field label="Date" htmlFor={`${id}-date`}>
          <Input
            id={`${id}-date`}
            type="date"
            value={occurredOn}
            onChange={(e) => setOccurredOn(e.target.value || today())}
          />
        </Field>
        <SaveError error={save.error} />
      </Page>
      <BottomBar>
        <Button className="w-full" onClick={submit} disabled={save.isPending || !payer}>
          Repay{paidCents !== null && paidCents > 0 ? ` ${show(paidCents, payerCurrency)}` : ''}
        </Button>
      </BottomBar>
    </>
  );
}
