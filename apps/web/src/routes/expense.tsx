/**
 * Log expense (Expense, ExpenseForeign): pay a bill or a subsection. The amount is compared with
 * the estimate in the subsection's currency; a shortfall can be covered from spending money and
 * the estimate raised. A bill charged in another currency keeps both amounts and the rate.
 */
import {
  estimateInCurrency,
  formatRate,
  type IsoDate,
  impliedRate,
  parseMoney,
  type RateE8,
  rateE8,
  today,
} from '@sfa/core';
import { ChevronDown } from 'lucide-react';
import { useId, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Chips, Field, MoneyInput, NativeSelect, SaveError } from '@/components/form';
import { BackHeader, BottomBar, Card, LoadError, Loading, Page, SectionTitle } from '@/components/screen';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import type { AccountSummary, Payable, PlanningRateRow } from '@/db/repo';
import { logExpense } from '@/db/repo';
import { CURRENCIES, centsToInput, formatAmount, formatDate } from '@/lib/format';
import { useAccounts, usePayables, usePlan, usePlanningRates, useSave } from '@/lib/queries';
import { cn } from '@/lib/utils';

const OTHER = 'other';

export function ExpensePage() {
  const [params] = useSearchParams();
  const plan = usePlan();
  const payables = usePayables();
  const accounts = useAccounts();
  const rates = usePlanningRates();
  const error = plan.error ?? payables.error ?? accounts.error ?? rates.error;
  if (error) return <LoadError error={error} />;
  if (!plan.data || !payables.data || !accounts.data || !rates.data) return <Loading />;
  if (payables.data.length === 0) {
    return (
      <Page>
        <BackHeader to="/" title="Log expense" />
        <p className="text-base text-muted-foreground">
          Add a subsection for your bills first. Everyday spends go in Spending · Log a spend.
        </p>
      </Page>
    );
  }
  const asked = payables.data.find((p) => p.key === params.get('pay'));
  return (
    <ExpenseForm
      home={plan.data.homeCurrency}
      payables={payables.data}
      accounts={accounts.data}
      rates={rates.data}
      initialKey={asked?.key ?? payables.data[0]?.key ?? OTHER}
    />
  );
}

function ExpenseForm({
  home,
  payables,
  accounts,
  rates,
  initialKey,
}: {
  home: string;
  payables: Payable[];
  accounts: AccountSummary[];
  rates: PlanningRateRow[];
  initialKey: string;
}) {
  const navigate = useNavigate();
  const id = useId();
  const [key, setKey] = useState(initialKey);
  const [otherSub, setOtherSub] = useState(payables[0]?.subsectionId ?? '');
  const subs = [...new Map(payables.map((p) => [p.subsectionId, p])).values()];
  const payable =
    key === OTHER
      ? ({
          ...(subs.find((s) => s.subsectionId === otherSub) ?? (payables[0] as Payable)),
          lineItemId: null,
          estimateCents: null,
          cadence: null,
          nextDueDate: null,
          shareBp: 10000,
        } satisfies Payable)
      : (payables.find((p) => p.key === key) as Payable);
  const currency = payable.currency;
  const sameCurrency = accounts.filter((a) => a.currency === currency);

  const [amount, setAmount] = useState('');
  const [locationId, setLocationId] = useState<string | null>(
    sameCurrency.find((a) => a.kind !== 'credit_card')?.id ?? sameCurrency[0]?.id ?? null,
  );
  const [occurredOn, setOccurredOn] = useState<IsoDate>(today());
  const billedElsewhere = payable.paymentCurrency !== currency;
  const [foreignOpen, setForeignOpen] = useState(billedElsewhere);
  const [billCurrency, setBillCurrency] = useState(billedElsewhere ? payable.paymentCurrency : '');
  const [charged, setCharged] = useState('');
  const [cover, setCover] = useState(true);
  const [raise, setRaise] = useState(false);
  const [touched, setTouched] = useState(false);
  const save = useSave(logExpense, { onSaved: () => navigate('/') });

  const choose = (next: string | null) => {
    if (!next) return;
    setKey(next);
    const p = payables.find((x) => x.key === next);
    const foreign = !!p && p.paymentCurrency !== p.currency;
    setForeignOpen(foreign);
    setBillCurrency(foreign && p ? p.paymentCurrency : '');
    setAmount('');
    setCharged('');
    setRaise(false);
    setCover(true);
    if (p && !accounts.some((a) => a.id === locationId && a.currency === p.currency)) {
      const own = accounts.filter((a) => a.currency === p.currency);
      setLocationId(own.find((a) => a.kind !== 'credit_card')?.id ?? own[0]?.id ?? null);
    }
  };

  const show = (cents: number) => formatAmount(cents, currency, home);
  const foreign = foreignOpen && billCurrency !== '' && billCurrency !== currency;
  // The main field is the bill as charged: in the bill's currency when it is foreign.
  const billCents = parseMoney(amount, foreign ? billCurrency : currency);
  const chargedCents = foreign ? parseMoney(charged, currency) : billCents;
  const paidCents = chargedCents;
  const estimate =
    payable.estimateCents === null
      ? null
      : estimateInCurrency(payable.estimateCents, payable.paymentCurrency, currency, rates);
  const diff = estimate !== null && paidCents !== null && paidCents > 0 ? paidCents - estimate : null;
  const after = paidCents !== null ? payable.balanceCents - paidCents : null;
  const shortfall = after !== null && after < 0 ? -after : 0;
  const estimateInBill = payable.estimateCents;
  const newEstimate =
    billCents !== null && billCents > 0 && (foreign ? billCurrency === payable.paymentCurrency : !billedElsewhere)
      ? Math.ceil((billCents * 10000) / payable.shareBp)
      : null;
  const canRaise = newEstimate !== null && estimateInBill !== null && billCents !== null && billCents > estimateInBill;

  const rate: RateE8 | null =
    foreign && billCents && chargedCents && billCents > 0 && chargedCents > 0
      ? impliedRate(chargedCents, currency, billCents, billCurrency)
      : null;
  const planRate = foreign ? planningRate(rates, currency, billCurrency) : null;

  const amountError =
    touched && (billCents === null || billCents <= 0) ? 'Enter what you paid, like 170.00' : undefined;
  const chargedError =
    touched && foreign && (chargedCents === null || chargedCents <= 0)
      ? `Enter what was charged in ${currency}`
      : undefined;

  const submit = () => {
    setTouched(true);
    if (!locationId || billCents === null || billCents <= 0 || paidCents === null || paidCents <= 0) return;
    save.mutate({
      subsectionId: payable.subsectionId,
      lineItemId: payable.lineItemId,
      locationId,
      amountCents: paidCents,
      original: foreign ? { amountCents: billCents, currency: billCurrency } : null,
      occurredOn,
      coverFromSpendingCents: cover && shortfall > 0 && !payable.passThrough ? shortfall : 0,
      newEstimateCents: raise && canRaise ? newEstimate : null,
    });
  };

  const chipLabel = (p: Payable) =>
    p.nextDueDate ? `${p.name} · ${p.nextDueDate <= today() ? 'due ' : ''}${formatDate(p.nextDueDate)}` : p.name;
  const sourceLine = [
    payable.lineItemId || billedElsewhere
      ? `From ${payable.subsectionName}${billedElsewhere ? ` (${currency})` : ''}`
      : `From the ${payable.subsectionName} subsection`,
    billedElsewhere ? `billed in ${payable.paymentCurrency}` : null,
    estimate !== null ? `estimate ${show(estimate)}` : `${show(payable.balanceCents)} in it`,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <>
      <Page>
        <BackHeader to="/" title="Log expense" />
        <section aria-labelledby={`${id}-what`} className="flex flex-col gap-3">
          <SectionTitle id={`${id}-what`}>What did you pay?</SectionTitle>
          <div className="flex flex-wrap gap-2">
            {[
              ...payables.map((p) => ({ value: p.key, label: chipLabel(p) })),
              { value: OTHER, label: 'Something else…' },
            ].map((o) => (
              <button
                key={o.value}
                type="button"
                aria-pressed={o.value === key}
                onClick={() => choose(o.value)}
                className={cn(
                  'min-h-11 rounded-full border border-input bg-card px-5 text-base outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
                  o.value === OTHER && 'border-dashed text-muted-foreground',
                  o.value === key &&
                    'border-2 border-solid border-primary bg-primary-soft font-semibold text-foreground',
                )}
              >
                {o.label}
              </button>
            ))}
          </div>
        </section>

        <Card className="flex flex-col gap-4">
          <div>
            <h2 className="text-lg font-semibold">{payable.name}</h2>
            <p className="text-sm text-muted-foreground">{sourceLine}</p>
          </div>
          {key === OTHER && (
            <Field label="Pay from subsection" htmlFor={`${id}-sub`}>
              <NativeSelect id={`${id}-sub`} value={otherSub} onChange={(e) => setOtherSub(e.target.value)}>
                {subs.map((s) => (
                  <option key={s.subsectionId} value={s.subsectionId}>
                    {s.subsectionName} · {s.currency}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          )}
          <Field
            label={foreign ? `Bill amount (${billCurrency})` : 'Amount paid'}
            htmlFor={`${id}-amount`}
            error={amountError}
          >
            <MoneyInput
              id={`${id}-amount`}
              className="h-16 text-3xl font-semibold"
              placeholder={estimateInBill !== null && (foreign || !billedElsewhere) ? undefined : '0.00'}
              value={amount}
              aria-invalid={!!amountError}
              onChange={(e) => setAmount(e.target.value)}
            />
          </Field>
          {sameCurrency.length === 0 ? (
            <p className="text-base text-muted-foreground">
              {payable.subsectionName} pays in {currency}. Add a {currency} account first.
            </p>
          ) : (
            <Chips
              label="Paid from"
              value={locationId}
              onChange={(v) => v && setLocationId(v)}
              options={sameCurrency.map((a) => ({ value: a.id, label: a.name }))}
            />
          )}
          <Field label="Date" htmlFor={`${id}-date`}>
            <Input
              id={`${id}-date`}
              type="date"
              value={occurredOn}
              onChange={(e) => setOccurredOn(e.target.value || today())}
            />
          </Field>
          <div className="border-t pt-2">
            <button
              type="button"
              aria-expanded={foreignOpen}
              aria-controls={`${id}-foreign`}
              onClick={() => {
                setForeignOpen(!foreignOpen);
                if (!billCurrency) setBillCurrency(otherCurrency(currency, rates));
              }}
              className="flex min-h-11 w-full items-center justify-between rounded-lg text-base outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className={cn(foreignOpen && 'font-semibold')}>
                {foreignOpen ? 'Paid in another currency' : 'Paid in another currency?'}
              </span>
              <ChevronDown className={cn('size-5 transition-transform', foreignOpen && 'rotate-180')} aria-hidden />
            </button>
            {foreignOpen && (
              <div id={`${id}-foreign`} className="flex flex-col gap-4 pt-3">
                {!billedElsewhere && (
                  <Field label="Bill currency" htmlFor={`${id}-bill-currency`}>
                    <NativeSelect
                      id={`${id}-bill-currency`}
                      value={billCurrency}
                      onChange={(e) => setBillCurrency(e.target.value)}
                    >
                      {CURRENCIES.filter((c) => c !== currency).map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </NativeSelect>
                  </Field>
                )}
                <Field
                  label={`Charged to ${accounts.find((a) => a.id === locationId)?.name ?? 'the account'} (${currency})`}
                  htmlFor={`${id}-charged`}
                  error={chargedError}
                >
                  <MoneyInput
                    id={`${id}-charged`}
                    className="h-16 text-3xl font-semibold"
                    value={charged}
                    aria-invalid={!!chargedError}
                    onChange={(e) => setCharged(e.target.value)}
                  />
                </Field>
                <dl className="grid grid-cols-[auto_1fr] gap-x-4 rounded-xl bg-secondary p-4 text-base">
                  <dt className="text-muted-foreground">Rate on your statement</dt>
                  <dd>
                    <strong>{rate ? `1 ${currency} = ${formatRate(rate)} ${billCurrency}` : '—'}</strong>
                    {planRate ? ` · plan ${formatRate(planRate)}` : ''}
                  </dd>
                </dl>
                <p className="text-sm text-muted-foreground">
                  Enter both amounts from your statement. The rate is worked out and saved with this payment.
                </p>
              </div>
            )}
          </div>
        </Card>

        {diff !== null && diff > 0 && (
          <section aria-live="polite" className="flex flex-col gap-3 rounded-2xl bg-warning-soft p-5 text-warning">
            <p className="flex flex-wrap items-baseline justify-between gap-2">
              <strong className="text-lg text-foreground">{show(diff)} over the estimate</strong>
              <span className="tabular-nums">
                {show(estimate ?? 0)} → {show(paidCents ?? 0)}
              </span>
            </p>
            {after !== null && after < 0 && (
              <p>
                {payable.subsectionName} will be at <strong>{show(after)}</strong> after this payment.
              </p>
            )}
            {shortfall > 0 && !payable.passThrough && (
              <CheckRow id={`${id}-cover`} checked={cover} onChange={setCover}>
                Cover the {show(shortfall)} from spending money now
              </CheckRow>
            )}
            {canRaise && newEstimate !== null && (
              <CheckRow id={`${id}-raise`} checked={raise} onChange={setRaise}>
                Raise the estimate to{' '}
                {foreign ? `${billCurrency} ${centsToInput(billCents, billCurrency)}` : show(billCents ?? 0)}
                {payable.cadence === 'monthly' ? ' for next month' : ' for next time'}
              </CheckRow>
            )}
          </section>
        )}
        {diff !== null && diff < 0 && (
          <section aria-live="polite" className="flex flex-col gap-2 rounded-2xl bg-primary-soft p-5">
            <p className="flex flex-wrap items-baseline justify-between gap-2">
              <strong className="text-lg">{show(-diff)} under the estimate</strong>
              <span className="text-primary tabular-nums">
                {show(estimate ?? 0)} → {show(paidCents ?? 0)}
              </span>
            </p>
            <p>
              {foreign && billCents === estimateInBill && rate && planRate
                ? `The bill was exactly ${billCurrency} ${centsToInput(billCents, billCurrency)}. The difference comes from the rate: you planned at ${formatRate(planRate, 2)} and paid at ${formatRate(rate, 2)}, so ${show(-diff)} stays in ${payable.subsectionName}.`
                : `${show(-diff)} stays in ${payable.subsectionName}.`}
            </p>
          </section>
        )}
        {diff === null && after !== null && after < 0 && !payable.passThrough && (
          <section className="flex flex-col gap-3 rounded-2xl bg-warning-soft p-5 text-warning">
            <p>
              {payable.subsectionName} has {show(payable.balanceCents)}; it will be at <strong>{show(after)}</strong>{' '}
              after this payment.
            </p>
            <CheckRow id={`${id}-cover`} checked={cover} onChange={setCover}>
              Cover the {show(shortfall)} from spending money now
            </CheckRow>
          </section>
        )}
        <SaveError error={save.error} />
      </Page>
      <BottomBar>
        <Button className="w-full" onClick={submit} disabled={save.isPending || !locationId}>
          Log{paidCents !== null && paidCents > 0 ? ` ${show(paidCents)}` : ''}
        </Button>
      </BottomBar>
    </>
  );
}

function CheckRow({
  id,
  checked,
  onChange,
  children,
}: {
  id: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <label
      htmlFor={id}
      className="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl bg-card p-4 text-base text-foreground"
    >
      <Checkbox id={id} className="mt-0.5" checked={checked} onCheckedChange={(c) => onChange(c === true)} />
      <span>{children}</span>
    </label>
  );
}

/** The planning rate as "units of `to` per one `from`", whichever direction it was entered in. */
function planningRate(rates: PlanningRateRow[], from: string, to: string): RateE8 | null {
  const direct = rates.find((r) => r.fromCurrency === from && r.toCurrency === to);
  if (direct) return rateE8(direct.rateE8);
  const inverse = rates.find((r) => r.fromCurrency === to && r.toCurrency === from);
  return inverse ? rateE8(Math.round(1e16 / inverse.rateE8)) : null;
}

/** The likeliest other currency: one with a planning rate against this one, else the first listed. */
function otherCurrency(currency: string, rates: PlanningRateRow[]): string {
  const r = rates.find((x) => x.fromCurrency === currency || x.toCurrency === currency);
  if (r) return r.fromCurrency === currency ? r.toCurrency : r.fromCurrency;
  return CURRENCIES.find((c) => c !== currency) ?? 'USD';
}
