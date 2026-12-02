/**
 * New self-loan (NewLoan): what needs the money, who lends it (one or several subsections, in
 * one currency), and how it is paid back. Across currencies the money also moves between
 * accounts, and the rate is saved with the loan.
 */
import { formatRate, type IsoDate, impliedRate, parseMoney, today } from '@sfa/core';
import { useId, useState } from 'react';
import { useNavigate } from 'react-router';
import { Field, MoneyInput, NativeSelect, SaveError, Segmented } from '@/components/form';
import { BottomBar, FormHeader, LoadError, Loading, Page, SectionTitle } from '@/components/screen';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { type AccountSummary, createLoan, type IncomeSourceRow, type PlanOverview } from '@/db/repo';
import { centsToInput, formatAmount, perCadence, periodNoun } from '@/lib/format';
import { useAccounts, useIncomeSources, usePlan, useSave } from '@/lib/queries';
import { moneyPlaces } from '@/lib/rates';
import { cn } from '@/lib/utils';

export function NewLoanPage() {
  const plan = usePlan();
  const accounts = useAccounts();
  const sources = useIncomeSources();
  const error = plan.error ?? accounts.error ?? sources.error;
  if (error) return <LoadError error={error} />;
  if (!plan.data || !accounts.data || !sources.data) return <Loading />;
  return <NewLoanForm plan={plan.data} accounts={accounts.data} sources={sources.data} />;
}

function NewLoanForm({
  plan,
  accounts,
  sources,
}: {
  plan: PlanOverview;
  accounts: AccountSummary[];
  sources: IncomeSourceRow[];
}) {
  const navigate = useNavigate();
  const id = useId();
  const home = plan.homeCurrency;
  const currencies = plan.pools.map((p) => p.currency);
  const borrowers = currencies.flatMap((c) =>
    moneyPlaces(plan, c)
      .filter((p) => p.kind !== 'unassigned')
      .map((p) => ({ ...p, currency: c })),
  );
  const subsections = [...plan.incomes.flatMap((i) => i.subsections), ...plan.byHand].map((p) => p.subsection);

  const [borrowerId, setBorrowerId] = useState(
    borrowers.find((b) => b.kind === 'subsection')?.id ?? borrowers[0]?.id ?? '',
  );
  const borrower = borrowers.find((b) => b.id === borrowerId);
  const borrowerCurrency = borrower?.currency ?? home;
  const [needed, setNeeded] = useState('');
  const [name, setName] = useState('');
  const [lenderCurrency, setLenderCurrency] = useState(borrowerCurrency);
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [fromAccount, setFromAccount] = useState('');
  const [toAccount, setToAccount] = useState('');
  const [repay, setRepay] = useState('');
  const [start, setStart] = useState<IsoDate>(today());
  const [touched, setTouched] = useState(false);
  const save = useSave(createLoan, { onSaved: () => navigate('/loans') });

  const neededCents = parseMoney(needed, borrowerCurrency);
  const cross = lenderCurrency !== borrowerCurrency;
  const lenders = moneyPlaces(plan, lenderCurrency).filter((p) => p.id !== borrowerId && p.kind !== 'remainder');
  const chosen = lenders
    .filter((l) => picked[l.id] !== undefined)
    .map((l) => ({ ...l, cents: parseMoney(picked[l.id] ?? '', lenderCurrency) }));
  const lentCents = chosen.reduce((s, l) => s + (l.cents ?? 0), 0);
  const lenderInvalid = chosen.some((l) => l.cents === null || l.cents <= 0);
  const covered = !cross && neededCents !== null && lentCents === neededCents;

  const sub = subsections.find((s) => s.id === borrowerId);
  const funding = sub?.fundedByIncomeSourceId
    ? sources.find((s) => s.id === sub.fundedByIncomeSourceId)
    : borrower?.kind === 'remainder'
      ? sources.find((s) => s.currency === borrowerCurrency && s.isSpendingPeriodSource)
      : undefined;
  const cadence = funding?.cadence ?? 'weekly';
  const noun = periodNoun(cadence);
  const repayCents = repay.trim() === '' ? null : parseMoney(repay, borrowerCurrency);
  const periods = !cross && repayCents && repayCents > 0 && neededCents ? Math.ceil(neededCents / repayCents) : null;

  const fromAccounts = accounts.filter((a) => a.currency === lenderCurrency && a.kind !== 'credit_card');
  const toAccounts = accounts.filter((a) => a.currency === borrowerCurrency && a.kind !== 'credit_card');
  const fromLoc = fromAccounts.find((a) => a.id === fromAccount) ?? fromAccounts[0];
  const toLoc = toAccounts.find((a) => a.id === toAccount) ?? toAccounts[0];
  const rate =
    cross && neededCents && neededCents > 0 && lentCents > 0
      ? impliedRate(neededCents, borrowerCurrency, lentCents, lenderCurrency)
      : null;

  const show = (cents: number, currency: string) =>
    `${currency !== home ? `${currency} ` : ''}${formatAmount(cents, currency, home)}`;
  const errors = {
    needed: touched && (neededCents === null || neededCents <= 0) ? 'Enter how much is needed, like 600.00' : undefined,
    lenders:
      touched && chosen.length === 0
        ? 'Choose who lends it'
        : touched && lenderInvalid
          ? 'Enter how much each one lends'
          : touched && !cross && neededCents !== null && lentCents !== neededCents
            ? `The lenders must cover ${show(neededCents, borrowerCurrency)}`
            : undefined,
    accounts:
      touched && cross && (!fromLoc || !toLoc)
        ? `Add a ${!fromLoc ? lenderCurrency : borrowerCurrency} account first`
        : undefined,
    repay:
      touched && repay.trim() !== '' && (repayCents === null || repayCents <= 0)
        ? 'Enter an amount, like 50.00'
        : undefined,
  };

  const toggle = (lenderId: string, on: boolean, balance: number) => {
    const next = { ...picked };
    if (!on) delete next[lenderId];
    else {
      const still = !cross && neededCents !== null ? Math.max(0, neededCents - lentCents) : 0;
      next[lenderId] = still > 0 ? centsToInput(Math.min(still, Math.max(0, balance)) || still, lenderCurrency) : '';
    }
    setPicked(next);
  };

  const submit = () => {
    setTouched(true);
    if (!borrower || neededCents === null || neededCents <= 0 || chosen.length === 0 || lenderInvalid) return;
    if (!cross && lentCents !== neededCents) return;
    if (cross && (!fromLoc || !toLoc)) return;
    if (errors.repay || (repay.trim() !== '' && !repayCents)) return;
    save.mutate({
      name: name.trim() || borrower.name,
      borrowerSubsectionId: borrower.id,
      lenders: chosen.map((l) => ({ subsectionId: l.id, principalCents: l.cents as number })),
      occurredOn: today(),
      conversion:
        cross && fromLoc && toLoc
          ? { fromLocationId: fromLoc.id, toLocationId: toLoc.id, receivedCents: neededCents }
          : null,
      repayAmountCents: repayCents,
      repayCadence: repayCents ? cadence : null,
      repayStartDate: repayCents ? start : null,
    });
  };

  return (
    <>
      <Page>
        <FormHeader title="New self-loan" cancelTo="/loans" />
        <section aria-labelledby={`${id}-need`} className="flex flex-col gap-4">
          <SectionTitle id={`${id}-need`}>1 · What needs the money</SectionTitle>
          <Field label="Borrowing for" htmlFor={`${id}-borrower`}>
            <NativeSelect
              id={`${id}-borrower`}
              value={borrowerId}
              onChange={(e) => {
                setBorrowerId(e.target.value);
                const c = borrowers.find((b) => b.id === e.target.value)?.currency ?? home;
                setLenderCurrency(c);
                setPicked({});
              }}
            >
              {borrowers.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} · {b.currency}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label={`Amount needed (${borrowerCurrency})`} htmlFor={`${id}-needed`} error={errors.needed}>
            <MoneyInput
              id={`${id}-needed`}
              className="h-16 text-3xl font-semibold"
              value={needed}
              aria-invalid={!!errors.needed}
              onChange={(e) => setNeeded(e.target.value)}
            />
          </Field>
          <Field label="Name · optional" htmlFor={`${id}-name`}>
            <Input
              id={`${id}-name`}
              placeholder={borrower?.name ?? 'e.g. Car repair'}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
        </section>

        <section aria-labelledby={`${id}-from`} className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <SectionTitle id={`${id}-from`}>2 · Lend it from</SectionTitle>
            {currencies.length > 1 && (
              <div className="w-36">
                <Segmented
                  label="Lender currency"
                  value={lenderCurrency}
                  onChange={(c) => {
                    setLenderCurrency(c);
                    setPicked({});
                  }}
                  options={currencies.map((c) => ({ value: c, label: c }))}
                />
              </div>
            )}
          </div>
          <ul className="divide-y rounded-2xl border bg-card">
            {lenders.map((l) => {
              const on = picked[l.id] !== undefined;
              return (
                <li key={l.id} className="flex items-center gap-3 px-5 py-4">
                  <label htmlFor={`${id}-lend-${l.id}`} className="flex flex-1 cursor-pointer items-center gap-3">
                    <Checkbox
                      id={`${id}-lend-${l.id}`}
                      checked={on}
                      onCheckedChange={(c) => toggle(l.id, c === true, l.balanceCents)}
                    />
                    <span className="flex flex-col">
                      <span className="text-lg font-semibold">{l.name}</span>
                      <span className="text-sm text-muted-foreground">Has {show(l.balanceCents, lenderCurrency)}</span>
                    </span>
                  </label>
                  {on ? (
                    <MoneyInput
                      aria-label={`${l.name} lends`}
                      className="w-32 text-right text-lg font-semibold"
                      value={picked[l.id] ?? ''}
                      onChange={(e) => setPicked({ ...picked, [l.id]: e.target.value })}
                    />
                  ) : (
                    <span className="w-32 pr-4 text-right text-muted-foreground" aria-hidden>
                      —
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          {cross ? (
            <p className="text-base">
              Lent <strong>{show(lentCents, lenderCurrency)}</strong>
              {rate ? ` · 1 ${borrowerCurrency} = ${formatRate(rate, 2)} ${lenderCurrency}` : ''}
            </p>
          ) : (
            <p
              className={cn(
                'flex justify-between text-base font-semibold',
                covered ? 'text-primary' : 'text-muted-foreground',
              )}
            >
              <span>{covered ? 'Covered' : 'Covered so far'}</span>
              <span className="tabular-nums">
                {show(lentCents, lenderCurrency)} of {show(neededCents ?? 0, borrowerCurrency)}
              </span>
            </p>
          )}
          {errors.lenders && (
            <p role="alert" className="text-sm text-destructive">
              {errors.lenders}
            </p>
          )}
          {cross && (
            <div className="flex flex-col gap-3 rounded-2xl border bg-card p-5">
              <p className="text-base text-muted-foreground">
                It changes currency: what the lenders give leaves a {lenderCurrency} account, and the{' '}
                {show(neededCents ?? 0, borrowerCurrency)} arrives in a {borrowerCurrency} one.
              </p>
              <div className="grid grid-cols-2 gap-3">
                <Field label={`Leaves (${lenderCurrency})`} htmlFor={`${id}-leaves`}>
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
                <Field label={`Arrives in (${borrowerCurrency})`} htmlFor={`${id}-arrives`}>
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
              {errors.accounts && (
                <p role="alert" className="text-sm text-destructive">
                  {errors.accounts}
                </p>
              )}
            </div>
          )}
        </section>

        <section aria-labelledby={`${id}-back`} className="flex flex-col gap-3">
          <SectionTitle id={`${id}-back`}>3 · Pay it back</SectionTitle>
          <div className="grid grid-cols-2 gap-3">
            <Field label={`Each ${noun} · optional`} htmlFor={`${id}-repay`} error={errors.repay}>
              <MoneyInput
                id={`${id}-repay`}
                placeholder={centsToInput(0, borrowerCurrency)}
                value={repay}
                aria-invalid={!!errors.repay}
                onChange={(e) => setRepay(e.target.value)}
              />
            </Field>
            <Field label="Starting" htmlFor={`${id}-start`}>
              <Input
                id={`${id}-start`}
                type="date"
                value={start}
                onChange={(e) => setStart(e.target.value || today())}
              />
            </Field>
          </div>
          <p className="rounded-2xl bg-primary-soft p-4 text-base">
            {repayCents && repayCents > 0
              ? `${periods ? `Repaid in ${periods} ${noun}${periods === 1 ? '' : 's'}, ` : ''}${show(repayCents, borrowerCurrency)} ${perCadence(cadence)}${
                  funding
                    ? `, as an extra line in each ${funding.name.toLowerCase()}'s allocation`
                    : ', set aside by hand'
                }.${chosen.length > 1 ? ' Each repayment lets you choose how it splits between the lenders.' : ''}`
              : 'No plan: repay when you can, from Self-loans.'}
          </p>
        </section>
        <SaveError error={save.error} />
      </Page>
      <BottomBar>
        <Button className="w-full" onClick={submit} disabled={save.isPending}>
          Borrow{neededCents && neededCents > 0 ? ` ${show(neededCents, borrowerCurrency)}` : ''}
        </Button>
      </BottomBar>
    </>
  );
}
