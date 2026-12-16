/**
 * Loans: money taken from a bucket today and paid back later, all at once or in payments.
 * The taken movement is real; repayments are planned movements (reminders) tied by the loan. While a
 * loan is open, the money is gone from the lending bucket, which shows a note that it's owed back.
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { addDays, addMonths, parseMoney, today } from '@sfa/core';
import type { Movement } from '@sfa/core-v2';
import { type ReactNode, useEffect } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { Link, useNavigate, useParams } from 'react-router';
import { z } from 'zod';
import { Field, MoneyInput, NativeSelect, SaveError, Segmented } from '@/components/form';
import {
  BackHeader,
  BottomBar,
  Card,
  FormHeader,
  List,
  LoadError,
  Loading,
  Page,
  SectionTitle,
} from '@/components/screen';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { createLoan, type LoanSummary, repayLoan } from '@/db-v2/repo';
import { centsToInput } from '@/lib/format';
import { useSave } from '@/lib/queries';
import { useV2Buckets, useV2Household, useV2LoanDetail, useV2Locations } from '@/lib/v2-queries';
import { MovementForm } from './add-movement';
import { dayLabel } from './dates';
import { v2Amount } from './layout';
import { BucketSelect, LocationSelect, PlanCurrency } from './pickers';

const pairFields = {
  fromLocation: z.string().min(1, 'Choose where the money comes from'),
  fromBucket: z.string().min(1, 'Choose a bucket'),
  toLocation: z.string().min(1, 'Choose where the money goes'),
  toBucket: z.string().min(1, 'Choose a bucket'),
};

const schema = z.object({
  name: z.string(),
  amount: z.string(),
  amountIn: z.string(),
  takenOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'),
  ...pairFields,
  payFromLocation: z.string().min(1, 'Choose where it is paid back from'),
  payFromBucket: z.string().min(1, 'Choose a bucket'),
  payToLocation: z.string().min(1, 'Choose where it goes back to'),
  payToBucket: z.string().min(1, 'Choose a bucket'),
  plan: z.enum(['once', 'payments']),
  payOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'),
  each: z.string(),
  every: z.enum(['week', 'month']),
  /** The repayments' currency when paid back between two currencies; empty = the lender's if it can be. */
  payCurrency: z.string(),
  /** All at once in another currency than the lender's: about how much. */
  payAmount: z.string(),
});

type Values = z.infer<typeof schema>;

/** How many payments of `each` repay `total`, and the date of the last one. */
export function paymentSchedule(total: number, each: number, startsOn: string, every: 'week' | 'month') {
  const count = Math.max(1, Math.ceil(total / each));
  const last = every === 'week' ? addDays(startsOn, 7 * (count - 1)) : addMonths(startsOn, count - 1);
  return { count, last };
}

/** Plan a movement's Loan mode: what's taken today and how it's paid back. Saves, then opens the loan. */
export function LoanForm({ top }: { top: ReactNode }) {
  const navigate = useNavigate();
  const household = useV2Household();
  const locations = useV2Locations();
  const buckets = useV2Buckets();
  const save = useSave(createLoan);
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: '',
      amount: '',
      amountIn: '',
      takenOn: today(),
      fromLocation: '',
      fromBucket: '',
      toLocation: '',
      toBucket: '',
      payFromLocation: '',
      payFromBucket: '',
      payToLocation: '',
      payToBucket: '',
      plan: 'once',
      payOn: addDays(today(), 7),
      each: '',
      every: 'week',
      payCurrency: '',
      payAmount: '',
    },
  });
  // Paid back from where the money went, to where it came from, until those are changed by hand.
  const [fromLocation, fromBucket, toLocation, toBucket] = form.watch([
    'fromLocation',
    'fromBucket',
    'toLocation',
    'toBucket',
  ]);
  useEffect(() => {
    const follow = (field: keyof Values, value: string) => {
      if (!form.getFieldState(field).isDirty) form.setValue(field, value);
    };
    follow('payToLocation', fromLocation);
    follow('payToBucket', fromBucket);
    follow('payFromLocation', toLocation);
    follow('payFromBucket', toBucket);
  }, [form, fromLocation, fromBucket, toLocation, toBucket]);

  const error = household.error ?? locations.error ?? buckets.error;
  if (error) return <LoadError error={error} />;
  if (!household.data || !locations.data || !buckets.data) return <Loading />;
  const home = household.data.homeCurrency;
  const byId = new Map(locations.data.map((l) => [l.id, l]));
  const bucketName = new Map(buckets.data.map((b) => [b.id, b.name]));
  const v = form.watch();
  const currency = byId.get(v.fromLocation)?.currency ?? home;
  const arrivingCurrency = byId.get(v.toLocation)?.currency ?? currency;
  const exchange = arrivingCurrency !== currency;
  const errors = form.formState.errors;
  // Repayments can be planned in either currency of the way back (M29). In the lender's currency they're
  // counted against what's owed; in the other, each keeps its amount until the loan is repaid.
  const payFromCurrency = byId.get(v.payFromLocation)?.currency ?? currency;
  const payToCurrency = byId.get(v.payToLocation)?.currency ?? currency;
  const payCurrency =
    v.payCurrency === payFromCurrency || v.payCurrency === payToCurrency
      ? v.payCurrency
      : payToCurrency === currency || payFromCurrency === currency
        ? currency
        : payFromCurrency;
  const inLender = payCurrency === currency;
  const total = parseMoney(v.amount, currency);
  const each = parseMoney(v.each, payCurrency);
  const schedule =
    inLender && v.plan === 'payments' && total && each && each > 0 && /^\d{4}-\d{2}-\d{2}$/.test(v.payOn)
      ? paymentSchedule(total, each, v.payOn, v.every)
      : null;

  const submit = (values: Values) => {
    let ok = true;
    const fail = (field: keyof Values, message: string) => {
      form.setError(field, { message });
      ok = false;
    };
    const amount = parseMoney(values.amount, currency);
    if (amount === null || amount <= 0) fail('amount', 'Enter an amount, like 200.00');
    let amountIn: number | undefined;
    if (exchange) {
      const parsed = parseMoney(values.amountIn, arrivingCurrency);
      if (parsed === null || parsed <= 0) fail('amountIn', `Enter what arrived in ${arrivingCurrency}`);
      else amountIn = parsed;
    }
    let payment = amount ?? 0;
    if (values.plan === 'payments') {
      const parsed = parseMoney(values.each, payCurrency);
      if (parsed === null || parsed <= 0) fail('each', 'Enter each payment, like 50.00');
      else payment = inLender ? Math.min(parsed, amount ?? parsed) : parsed;
    } else if (!inLender) {
      const parsed = parseMoney(values.payAmount, payCurrency);
      if (parsed === null || parsed <= 0) fail('payAmount', `Enter about how much in ${payCurrency}`);
      else payment = parsed;
    }
    if (!ok || amount === null) return;
    const name = values.name.trim() || bucketName.get(values.fromBucket) || 'Loan';
    // In the lender's currency the number of payments follows from the total; in another, they repeat
    // until the loan is repaid.
    const count =
      values.plan === 'payments'
        ? inLender
          ? paymentSchedule(amount, payment, values.payOn, values.every).count
          : null
        : 1;
    save.mutate(
      {
        name,
        taken: {
          occurredOn: values.takenOn,
          from: { locationId: values.fromLocation, bucketId: values.fromBucket },
          to: { locationId: values.toLocation, bucketId: values.toBucket },
          amountOut: amount,
          ...(amountIn === undefined ? {} : { amountIn }),
        },
        repayment: {
          from: { locationId: values.payFromLocation, bucketId: values.payFromBucket },
          to: { locationId: values.payToLocation, bucketId: values.payToBucket },
          expectedAmount: values.plan === 'once' && inLender ? amount : payment,
          expectedCurrency: payCurrency,
          firstOn: values.payOn,
          repeat: values.plan === 'once' || count === 1 ? 'once' : values.every,
          countLimit: values.plan === 'once' || count === 1 ? null : count,
          note: `Pay back ${name}`,
        },
      },
      { onSuccess: ({ loanId }) => navigate(`/v2/loans/${loanId}`) },
    );
  };

  const pair = (prefix: 'from' | 'to' | 'payFrom' | 'payTo', legendWord: string) => {
    const loc = `${prefix}Location` as const;
    const bucket = `${prefix}Bucket` as const;
    const id = prefix.replace(/[A-Z]/, (c) => `-${c.toLowerCase()}`);
    return (
      <>
        <Field label={`${legendWord} location`} htmlFor={`${id}-location`} error={errors[loc]?.message}>
          <LocationSelect id={`${id}-location`} locations={locations.data} home={home} {...form.register(loc)} />
        </Field>
        <Field label={`${legendWord} bucket`} htmlFor={`${id}-bucket`} error={errors[bucket]?.message}>
          <BucketSelect id={`${id}-bucket`} buckets={buckets.data} locationId={v[loc]} {...form.register(bucket)} />
        </Field>
      </>
    );
  };

  return (
    <>
      <Page>
        <FormHeader title="Plan a movement" cancelTo="/v2" />
        {top}
        <form id="v2-loan" className="flex flex-col gap-5" onSubmit={form.handleSubmit(submit)}>
          <Field label="Name" htmlFor="loan-name" hint="Optional: the lending bucket's name is used otherwise.">
            <Input id="loan-name" placeholder="Mortgage savings" {...form.register('name')} />
          </Field>

          <fieldset className="flex flex-col gap-3 rounded-2xl border bg-card p-4">
            <legend className="px-1 text-sm font-semibold">Taken</legend>
            <Field label={`Amount · ${currency}`} htmlFor="loan-amount" error={errors.amount?.message}>
              <MoneyInput id="loan-amount" placeholder="0.00" {...form.register('amount')} />
            </Field>
            {pair('from', 'From')}
            {pair('to', 'To')}
            {exchange && (
              <Field
                label={`Amount arriving · ${arrivingCurrency}`}
                htmlFor="loan-amount-in"
                error={errors.amountIn?.message}
              >
                <MoneyInput id="loan-amount-in" placeholder="0.00" {...form.register('amountIn')} />
              </Field>
            )}
            <Field label="Taken on" htmlFor="taken-on" error={errors.takenOn?.message}>
              <Input id="taken-on" type="date" {...form.register('takenOn')} />
            </Field>
          </fieldset>

          <fieldset className="flex flex-col gap-3 rounded-2xl border bg-card p-4">
            <legend className="px-1 text-sm font-semibold">Paid back</legend>
            {pair('payFrom', 'From')}
            {pair('payTo', 'To')}
            <Controller
              control={form.control}
              name="plan"
              render={({ field }) => (
                <Segmented
                  label="How it's paid back"
                  value={field.value}
                  onChange={field.onChange}
                  options={[
                    { value: 'once', label: 'All at once' },
                    { value: 'payments', label: 'In payments' },
                  ]}
                />
              )}
            />
            <PlanCurrency
              from={payFromCurrency}
              to={payToCurrency}
              value={payCurrency}
              onChange={(c) => form.setValue('payCurrency', c)}
            />
            {v.plan === 'once' && !inLender && (
              <Field
                label={`About how much · ${payCurrency}`}
                htmlFor="pay-amount"
                hint="You type the exact amounts when you record it."
                error={errors.payAmount?.message}
              >
                <MoneyInput id="pay-amount" placeholder="0.00" {...form.register('payAmount')} />
              </Field>
            )}
            {v.plan === 'payments' && (
              <div className="grid grid-cols-2 gap-3">
                <Field label={`Each · ${payCurrency}`} htmlFor="each" error={errors.each?.message}>
                  <MoneyInput id="each" placeholder="50.00" {...form.register('each')} />
                </Field>
                <Field label="Every" htmlFor="pay-every">
                  <NativeSelect id="pay-every" {...form.register('every')}>
                    <option value="week">Week</option>
                    <option value="month">Month</option>
                  </NativeSelect>
                </Field>
              </div>
            )}
            <Field label={v.plan === 'payments' ? 'Starts' : 'On'} htmlFor="pay-on" error={errors.payOn?.message}>
              <Input id="pay-on" type="date" {...form.register('payOn')} />
            </Field>
            {schedule && (
              <p className="text-sm text-muted-foreground">
                {schedule.count} {schedule.count === 1 ? 'payment' : 'payments'}, the last on {dayLabel(schedule.last)}.
              </p>
            )}
            {v.plan === 'payments' && !inLender && (
              <p className="text-sm text-muted-foreground">
                Every {v.every} until it's repaid in {currency}.
              </p>
            )}
          </fieldset>
          <p className="text-sm text-muted-foreground">
            The money moves today. Repayments are reminders in Coming up; record each with the real amount.
          </p>
        </form>
        <SaveError error={save.error} />
      </Page>
      <BottomBar>
        <Button type="submit" form="v2-loan" className="flex-1" disabled={save.isPending}>
          Save loan
        </Button>
      </BottomBar>
    </>
  );
}

/** One loan: what's still owed, what was taken, repayments planned and made. */
export function V2LoanPage() {
  const { id = '' } = useParams();
  const loan = useV2LoanDetail(id);
  const household = useV2Household();
  const locations = useV2Locations();
  const buckets = useV2Buckets();
  const error = loan.error ?? household.error ?? locations.error ?? buckets.error;
  if (error) return <LoadError error={error} />;
  if (!loan.data || !household.data || !locations.data || !buckets.data) return <Loading />;
  const l = loan.data;
  const home = household.data.homeCurrency;
  const loc = new Map(locations.data.map((x) => [x.id, x]));
  const bucket = new Map(buckets.data.map((b) => [b.id, b.name]));
  const pairName = (p: Movement['from']) => `${loc.get(p.locationId)?.name ?? '?'} / ${bucket.get(p.bucketId) ?? '?'}`;
  const currency = l.currency || home;

  return (
    <Page className="pt-2">
      <BackHeader to="/v2/buckets" backLabel="Buckets" title={l.name} description="Loan" />
      <Card className="flex flex-col gap-2">
        <p className="text-sm text-muted-foreground">{l.remaining > 0 ? 'Still owed' : 'Paid back'}</p>
        <p className="text-4xl font-semibold tracking-tight">{v2Amount(l.remaining, currency, home)}</p>
        {l.taken && (
          <p className="text-base text-muted-foreground">
            {v2Amount(l.taken.amountOut, currency, home)} taken {dayLabel(l.taken.occurredOn)} from{' '}
            {pairName(l.taken.from)} to {pairName(l.taken.to)}
          </p>
        )}
      </Card>

      {l.remaining > 0 && (
        <Link
          to={`/v2/loans/${id}/pay`}
          className="flex h-13 items-center justify-center rounded-xl bg-primary text-base font-semibold text-primary-foreground hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          Record a payment
        </Link>
      )}

      {l.upcoming.length > 0 && (
        <section className="flex flex-col gap-2" aria-labelledby="loan-upcoming">
          <SectionTitle id="loan-upcoming">Planned</SectionTitle>
          <List label="Planned repayments">
            {l.upcoming.map((o) => (
              <li key={`${o.plannedId}|${o.dueOn}`}>
                <Link to={`/v2/coming/${o.plannedId}/${o.dueOn}`} className="flex items-center gap-3 px-4 py-3">
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="text-base">{dayLabel(o.showOn)}</span>
                    <span className="truncate text-sm text-muted-foreground">
                      From {loc.get(o.plan.fromLocationId)?.name} / {bucket.get(o.plan.fromBucketId)}
                    </span>
                  </span>
                  <span className="text-base font-semibold">
                    {v2Amount(o.expectedAmount, o.currency || currency, home)}
                  </span>
                </Link>
              </li>
            ))}
          </List>
        </section>
      )}

      <section className="flex flex-col gap-2" aria-labelledby="loan-repaid">
        <SectionTitle id="loan-repaid">Repaid</SectionTitle>
        {l.repayments.length === 0 ? (
          <p className="text-base text-muted-foreground">Nothing yet.</p>
        ) : (
          <List label="Repayments">
            {l.repayments.map((m) => (
              <li key={m.id}>
                <Link to={`/v2/movements/${m.id}`} className="flex items-center gap-3 px-4 py-3">
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="text-base">{dayLabel(m.occurredOn)}</span>
                    <span className="truncate text-sm text-muted-foreground">From {pairName(m.from)}</span>
                  </span>
                  <span className="text-base font-semibold">{v2Amount(m.amountIn, currency, home)}</span>
                </Link>
              </li>
            ))}
          </List>
        )}
      </section>
    </Page>
  );
}

/** A payment outside the plan: the movement form, filled in like the next planned one (or back where it came from). */
export function V2PayLoanPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const loan = useV2LoanDetail(id);
  const locations = useV2Locations();
  const save = useSave((input: Parameters<typeof repayLoan>[1]) => repayLoan(id, input));
  if (loan.error ?? locations.error) return <LoadError error={(loan.error ?? locations.error) as Error} />;
  if (!loan.data || !locations.data) return <Loading />;
  const l = loan.data;
  const next = l.next;
  const sides = next
    ? {
        fromLocation: next.plan.fromLocationId,
        fromBucket: next.plan.fromBucketId,
        toLocation: next.plan.toLocationId,
        toBucket: next.plan.toBucketId,
      }
    : l.taken
      ? {
          fromLocation: l.taken.to.locationId,
          fromBucket: l.taken.to.bucketId,
          toLocation: l.taken.from.locationId,
          toBucket: l.taken.from.bucketId,
        }
      : {};
  // What's owed is in the loan's currency: fill in the side in it (paying from another currency, the
  // amount arriving), and leave the other to type.
  const currencyOf = (locationId?: string) => locations.data.find((x) => x.id === locationId)?.currency;
  const owed = () =>
    currencyOf(sides.fromLocation) === l.currency || !sides.fromLocation
      ? { amountOut: centsToInput(l.remaining, l.currency) }
      : currencyOf(sides.toLocation) === l.currency
        ? { amountOut: '', amountIn: centsToInput(l.remaining, l.currency) }
        : {};
  return (
    <MovementForm
      title={`Pay back ${l.name}`}
      cancelTo={`/v2/loans/${id}`}
      submitLabel="Save payment"
      save={save}
      initial={{ ...owed(), ...sides }}
      onSubmit={(input) => save.mutate(input, { onSuccess: () => navigate(`/v2/loans/${id}`) })}
    />
  );
}

/**
 * A bucket's loans: money lent out of it ("$200.00 lent to Tithe"), or owed by it. Shown on the bucket
 * screen; each links to its loan.
 */
export function BucketLoans({
  bucketId,
  loans,
  bucketName,
  home,
}: {
  bucketId: string;
  loans: LoanSummary[];
  bucketName: Map<string, string>;
  home: string;
}) {
  const lent = loans.filter((l) => l.taken?.from.bucketId === bucketId);
  const owed = loans.filter((l) => l.taken?.to.bucketId === bucketId && l.taken?.from.bucketId !== bucketId);
  if (lent.length === 0 && owed.length === 0) return null;
  const line = (l: LoanSummary, text: string) => (
    <li key={l.id}>
      <Link to={`/v2/loans/${l.id}`} className="flex flex-col px-4 py-3">
        <span className="text-base font-medium">{text}</span>
        {l.next && (
          <span className="text-sm text-muted-foreground">
            Next payment {dayLabel(l.next.showOn)} ·{' '}
            {v2Amount(l.next.expectedAmount, l.next.currency || l.currency, home)}
          </span>
        )}
      </Link>
    </li>
  );
  return (
    <section className="flex flex-col gap-2" aria-labelledby="bucket-loans">
      <SectionTitle id="bucket-loans">Loans</SectionTitle>
      <List label="Loans">
        {lent.map((l) =>
          line(
            l,
            `${v2Amount(l.remaining, l.currency, home)} lent to ${l.taken ? (bucketName.get(l.taken.to.bucketId) ?? '?') : '?'}`,
          ),
        )}
        {owed.map((l) =>
          line(
            l,
            `Owes ${v2Amount(l.remaining, l.currency, home)} to ${l.taken ? (bucketName.get(l.taken.from.bucketId) ?? '?') : '?'}`,
          ),
        )}
      </List>
    </section>
  );
}
