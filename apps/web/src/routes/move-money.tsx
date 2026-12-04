/**
 * Move money (MoveMoney, MoveMoneyConvert). Between accounts: only where the money sits changes.
 * Change currency: the planned money moves too, and the actual rate is saved with the move.
 */
import { convert, formatRate, type IsoDate, impliedRate, parseMoney, type TransferPart, today } from '@sfa/core';
import { useQuery } from '@tanstack/react-query';
import { ArrowDown } from 'lucide-react';
import { useId, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Field, MoneyInput, NativeSelect, SaveError, Segmented } from '@/components/form';
import { BottomBar, FormHeader, LoadError, Loading, Page } from '@/components/screen';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  type AccountSummary,
  convertMoney,
  editTransfer,
  getEntry,
  type PlanningRateRow,
  type PlanOverview,
  transferMoney,
} from '@/db/repo';
import { centsToInput, formatAmount } from '@/lib/format';
import { useAccounts, usePlan, usePlanningRates, useSave } from '@/lib/queries';
import { moneyPlaces, planningRate } from '@/lib/rates';
import { cn } from '@/lib/utils';
import { CardPayment } from './card-payment';
import { WhoseMoney } from './whose-money';

type Mode = 'between' | 'convert';

export function MoveMoneyPage() {
  const plan = usePlan();
  const accounts = useAccounts();
  const rates = usePlanningRates();
  const [params] = useSearchParams();
  const editId = params.get('edit');
  const existing = useQuery({
    queryKey: ['entry', editId],
    queryFn: async () => (editId ? ((await getEntry(editId)) ?? null) : null),
  });
  const error = plan.error ?? accounts.error ?? rates.error ?? existing.error;
  if (error) return <LoadError error={error} />;
  if (!plan.data || !accounts.data || !rates.data || existing.isPending) return <Loading />;
  if (editId && existing.data?.kind !== 'transfer') return <LoadError error={new Error('Unknown transfer')} />;
  const e = existing.data;
  const out = e?.lines.find((l) => l.locationId && l.amountCents < 0);
  const into = e?.lines.find((l) => l.locationId && l.amountCents > 0);
  const editing =
    e && out?.locationId && into?.locationId
      ? {
          entryId: e.id,
          fromId: out.locationId,
          toId: into.locationId,
          amount: centsToInput(into.amountCents, into.currency),
          occurredOn: e.occurredOn,
          note: e.note,
        }
      : null;
  return <MoveForm plan={plan.data} accounts={accounts.data} rates={rates.data} editing={editing} />;
}

function MoveForm({
  plan,
  accounts,
  rates,
  editing,
}: {
  plan: PlanOverview;
  accounts: AccountSummary[];
  rates: PlanningRateRow[];
  /** A transfer being edited. */
  editing: {
    entryId: string;
    fromId: string;
    toId: string;
    amount: string;
    occurredOn: IsoDate;
    note: string | null;
  } | null;
}) {
  const navigate = useNavigate();
  const id = useId();
  const [params, setParams] = useSearchParams();
  const mode: Mode = !editing && params.get('mode') === 'convert' ? 'convert' : 'between';
  const home = plan.homeCurrency;
  const currencies = [...new Set(accounts.map((a) => a.currency))];

  const firstOf = (pred: (a: AccountSummary) => boolean) => accounts.find(pred)?.id ?? '';
  // Opened from a subsection ("Move to Savings") or an account ("Move money"): pre-filled.
  const asked = (key: string) => params.get(key) ?? '';
  const [fromId, setFromId] = useState(
    editing?.fromId ??
      (accounts.some((a) => a.id === asked('from')) ? asked('from') : firstOf((a) => a.kind !== 'credit_card')),
  );
  const from = accounts.find((a) => a.id === fromId);
  const targets = accounts.filter((a) =>
    mode === 'between' ? a.currency === from?.currency && a.id !== fromId : a.currency !== from?.currency,
  );
  const [toChoice, setToChoice] = useState(editing?.toId ?? asked('to'));
  const to = targets.find((a) => a.id === toChoice) ?? targets[0];
  const [amount, setAmount] = useState(
    editing?.amount ?? (asked('amount') && from ? centsToInput(Number(asked('amount')), from.currency) : ''),
  );
  const [parts, setParts] = useState<TransferPart[] | null>(null);
  // M11: a card payment's debt part paid with this week's spending money.
  const [debtWithSpending, setDebtWithSpending] = useState(false);
  // Paying a card: "What is it for?" (M9), or the full Whose money rows when asked.
  const [chooseWhose, setChooseWhose] = useState(false);
  const [received, setReceived] = useState('');
  const fromPlaces = from ? moneyPlaces(plan, from.currency) : [];
  const toPlaces = to ? moneyPlaces(plan, to.currency) : [];
  const [takeChoice, setTakeChoice] = useState('');
  const [putChoice, setPutChoice] = useState('');
  const take = fromPlaces.find((p) => p.id === takeChoice) ?? fromPlaces[0];
  const put = toPlaces.find((p) => p.id === putChoice) ?? toPlaces[0];
  const [occurredOn, setOccurredOn] = useState<IsoDate>(editing?.occurredOn ?? today());
  const [touched, setTouched] = useState(false);
  const transfer = useSave(
    (input: Parameters<typeof transferMoney>[0]) =>
      editing ? editTransfer(editing.entryId, { ...input, note: editing.note }) : transferMoney(input),
    { onSaved: (id) => navigate(editing ? `/history/${id}` : '/accounts', { replace: !!editing }) },
  );
  const conversion = useSave(convertMoney, { onSaved: () => navigate('/accounts') });
  const save = mode === 'between' ? transfer : conversion;

  const fromCurrency = from?.currency ?? home;
  const toCurrency = to?.currency ?? home;
  const showIn = (cents: number, currency: string) =>
    `${currency !== home ? `${currency} ` : ''}${formatAmount(cents, currency, home)}`;
  const amountCents = parseMoney(amount, fromCurrency);
  const receivedCents = parseMoney(received, toCurrency);
  const rate =
    mode === 'convert' && amountCents && receivedCents && amountCents > 0 && receivedCents > 0
      ? impliedRate(amountCents, fromCurrency, receivedCents, toCurrency)
      : null;
  const plan_ = mode === 'convert' && to ? planningRate(rates, fromCurrency, toCurrency) : null;
  const atPlan = plan_ && amountCents && amountCents > 0 ? convert(amountCents, fromCurrency, toCurrency, plan_) : null;
  const vsPlan = atPlan !== null && receivedCents !== null && receivedCents > 0 ? receivedCents - atPlan : null;

  const amountError =
    touched && (amountCents === null || amountCents <= 0) ? 'Enter an amount, like 100.00' : undefined;
  const receivedError =
    touched && mode === 'convert' && (receivedCents === null || receivedCents <= 0)
      ? `Enter what arrived in ${toCurrency}`
      : undefined;
  const whose = mode === 'between' && !editing && plan.placed && !!from && !!to && !!amountCents && amountCents > 0;
  const canSave = !!from && !!to && (mode === 'between' ? !whose || parts !== null : !!take && !!put);

  const submit = () => {
    setTouched(true);
    if (!from || !to || amountCents === null || amountCents <= 0) return;
    if (mode === 'between') {
      transfer.mutate({
        fromLocationId: from.id,
        toLocationId: to.id,
        amountCents,
        occurredOn,
        parts: whose ? parts : null,
        debtPaidWithSpending:
          whose && to.kind === 'credit_card' && !chooseWhose && !asked('subsection') ? debtWithSpending : false,
      });
      return;
    }
    if (!take || !put || receivedCents === null || receivedCents <= 0) return;
    conversion.mutate({
      fromLocationId: from.id,
      fromSubsectionId: take.id,
      amountCents,
      toLocationId: to.id,
      toSubsectionId: put.id,
      receivedCents,
      occurredOn,
    });
  };

  const accountOption = (a: AccountSummary) => (
    <option key={a.id} value={a.id}>
      {a.name} · {a.currency} · {formatAmount(a.balanceCents, a.currency, home)}
    </option>
  );

  return (
    <>
      <Page>
        <FormHeader
          title={editing ? 'Edit transfer' : 'Move money'}
          cancelTo={editing ? `/history/${editing.entryId}` : '/accounts'}
        />
        {!editing && (
          <Segmented
            label="How to move it"
            value={mode}
            onChange={(m) => {
              setParams(m === 'convert' ? { mode: 'convert' } : {}, { replace: true });
              setToChoice('');
              setReceived('');
            }}
            options={[
              { value: 'between', label: 'Between accounts' },
              { value: 'convert', label: 'Change currency', disabled: currencies.length < 2 },
            ]}
          />
        )}

        <section className="flex flex-col rounded-2xl border bg-card">
          <div className="flex flex-col gap-3 p-5">
            <Field label="From" htmlFor={`${id}-from`}>
              <NativeSelect
                id={`${id}-from`}
                value={fromId}
                onChange={(e) => {
                  setFromId(e.target.value);
                  setToChoice('');
                  setTakeChoice('');
                }}
              >
                {accounts.map(accountOption)}
              </NativeSelect>
            </Field>
            <Field label={`Amount (${fromCurrency})`} htmlFor={`${id}-amount`} error={amountError}>
              <MoneyInput
                id={`${id}-amount`}
                className="h-16 text-3xl font-semibold"
                value={amount}
                aria-invalid={!!amountError}
                onChange={(e) => setAmount(e.target.value)}
              />
            </Field>
          </div>
          <div className="relative border-t">
            <span
              className="absolute -top-5 left-1/2 grid size-10 -translate-x-1/2 place-items-center rounded-full border bg-card"
              aria-hidden
            >
              <ArrowDown className="size-4" />
            </span>
          </div>
          <div className="flex flex-col gap-3 p-5 pt-6">
            {targets.length === 0 ? (
              <p className="text-base text-muted-foreground">
                {mode === 'between'
                  ? `Add another ${fromCurrency} account to move money between them.`
                  : 'Add an account in another currency to convert money.'}
              </p>
            ) : (
              <Field label="To" htmlFor={`${id}-to`}>
                <NativeSelect
                  id={`${id}-to`}
                  value={to?.id ?? ''}
                  onChange={(e) => {
                    setToChoice(e.target.value);
                    setPutChoice('');
                    setChooseWhose(false);
                  }}
                >
                  {targets.map(accountOption)}
                </NativeSelect>
              </Field>
            )}
            {mode === 'convert' && to && (
              <>
                <Field label={`Arrived (${toCurrency})`} htmlFor={`${id}-received`} error={receivedError}>
                  <MoneyInput
                    id={`${id}-received`}
                    className="h-16 text-3xl font-semibold"
                    value={received}
                    aria-invalid={!!receivedError}
                    onChange={(e) => setReceived(e.target.value)}
                  />
                </Field>
                <p className="text-sm text-muted-foreground" aria-live="polite">
                  Actual rate{' '}
                  <strong className="text-foreground">
                    {rate ? `1 ${fromCurrency} = ${formatRate(rate, 2)} ${toCurrency}` : '—'}
                  </strong>
                  {plan_ ? ` · planning rate ${formatRate(plan_, 2)}` : ''}
                </p>
              </>
            )}
          </div>
        </section>

        {whose && from && to && amountCents && to.kind === 'credit_card' && !chooseWhose && !asked('subsection') ? (
          <CardPayment
            key={`${from.id}-${to.id}`}
            from={from}
            card={to}
            amountCents={amountCents}
            home={home}
            onChange={(p, withSpending) => {
              setParts(p);
              setDebtWithSpending(withSpending);
            }}
            onChooseWhose={() => {
              setParts(null);
              setDebtWithSpending(false);
              setChooseWhose(true);
            }}
          />
        ) : whose && from && to && amountCents ? (
          <WhoseMoney
            fromId={from.id}
            fromName={from.name}
            toId={to.id}
            toName={to.name}
            amountCents={amountCents}
            currency={fromCurrency}
            home={home}
            initialSubsectionId={asked('subsection') || null}
            onChange={setParts}
          />
        ) : mode === 'between' && !plan.placed && to?.kind === 'credit_card' ? (
          <p className="rounded-2xl bg-secondary p-4 text-base text-muted-foreground">
            Only where the money sits changes. To say how much of a card payment is this week's prepay and how much pays
            older card debt, first finish{' '}
            <Link to="/placement" className="font-semibold text-primary underline">
              Where is your money?
            </Link>
          </p>
        ) : mode === 'between' ? (
          <p className="rounded-2xl bg-secondary p-4 text-base text-muted-foreground">
            Only where the money sits changes. Your subsections and spending money stay exactly the same.
          </p>
        ) : (
          to && (
            <section aria-labelledby={`${id}-planned`} className="flex flex-col gap-3">
              <h2 id={`${id}-planned`} className="text-base font-semibold">
                The planned money moves too
              </h2>
              <Field label={`Take from (${fromCurrency})`} htmlFor={`${id}-take`}>
                <NativeSelect id={`${id}-take`} value={take?.id ?? ''} onChange={(e) => setTakeChoice(e.target.value)}>
                  {fromPlaces.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {formatAmount(p.balanceCents, fromCurrency, home)}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field label={`Put into (${toCurrency})`} htmlFor={`${id}-put`}>
                <NativeSelect id={`${id}-put`} value={put?.id ?? ''} onChange={(e) => setPutChoice(e.target.value)}>
                  {toPlaces.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {toCurrency}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              {vsPlan !== null && (
                <p
                  className={cn(
                    'rounded-2xl p-4 text-base',
                    vsPlan >= 0 ? 'bg-primary-soft' : 'bg-warning-soft text-warning',
                  )}
                >
                  {vsPlan === 0
                    ? 'Exactly your planning rate.'
                    : `${showIn(Math.abs(vsPlan), toCurrency)} ${vsPlan > 0 ? 'better' : 'worse'} than your planning rate.`}{' '}
                  The actual rate is saved with this move.
                </p>
              )}
            </section>
          )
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
        <Button className="w-full" onClick={submit} disabled={save.isPending || !canSave}>
          {editing ? 'Save' : mode === 'between' ? (to?.kind === 'credit_card' && whose ? 'Pay' : 'Move') : 'Convert'}
          {amountCents !== null && amountCents > 0 ? ` ${showIn(amountCents, fromCurrency)}` : ''}
          {mode === 'between' && whose && to?.kind === 'credit_card' ? ` to ${to.name}` : ''}
        </Button>
      </BottomBar>
    </>
  );
}
