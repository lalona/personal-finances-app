/**
 * Planned movements: Plan a movement (a bill or a transfer, once or repeating), editing a plan, and one
 * occurrence from Coming up with record, move to another date, skip, and stop the plan.
 * A plan is only a reminder: nothing moves until an occurrence is recorded, with the real amount.
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { dayNumber, parseMoney, today } from '@sfa/core';
import { type ReactNode, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { z } from 'zod';
import { Field, MoneyInput, SaveError, Segmented } from '@/components/form';
import { BackHeader, BottomBar, Card, FormHeader, LoadError, Loading, Page } from '@/components/screen';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  archivePlanned,
  changeOccurrence,
  createPlanned,
  type PlannedInput,
  recordOccurrence,
  skipOccurrence,
  updatePlanned,
} from '@/db-v2/repo';
import { centsToInput, formatDate } from '@/lib/format';
import { useSave } from '@/lib/queries';
import { useV2Buckets, useV2Household, useV2Locations, useV2Occurrence, useV2Planned } from '@/lib/v2-queries';
import { MovementForm } from './add-movement';
import { CoverForm, coverTitle } from './cover';
import { dayLabel } from './dates';
import { v2Amount } from './layout';
import { LoanForm } from './loan';
import { BucketSelect, LocationSelect, PlanCurrency } from './pickers';
import { RepeatFields, repeatErrors, repeatInput, repeatShape } from './repeat-fields';

/** "Every month", "Every 2 weeks", "Once". */
export function repeatLabel(repeat: PlannedInput['repeat'], interval: number): string {
  if (repeat === 'once') return 'Once';
  return interval === 1 ? `Every ${repeat}` : `Every ${interval} ${repeat}s`;
}

const schema = z.object({
  amount: z.string(),
  fromLocation: z.string().min(1, 'Choose where the money comes from'),
  fromBucket: z.string().min(1, 'Choose a bucket'),
  toLocation: z.string().min(1, 'Choose where the money goes'),
  toBucket: z.string().min(1, 'Choose a bucket'),
  firstOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'),
  ...repeatShape,
  note: z.string(),
  /** The amount's currency when the two locations differ; empty = the from location's. */
  currency: z.string(),
});

/** Plan a movement's fields, as text; also what the pop-up after Add movement fills in. */
export type PlanFormValues = z.infer<typeof schema>;
type Values = PlanFormValues;

function PlanForm({
  title,
  cancelTo,
  submitLabel,
  initial,
  save,
  onSubmit,
  extra,
  top,
}: {
  title: string;
  cancelTo: string;
  submitLabel: string;
  initial?: Partial<Values>;
  save: { error: Error | null; isPending: boolean };
  onSubmit: (input: PlannedInput) => void;
  extra?: ReactNode;
  /** Shown under the title: Plan a movement's switch between a bill or transfer and a loan. */
  top?: ReactNode;
}) {
  const household = useV2Household();
  const locations = useV2Locations();
  const buckets = useV2Buckets();
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      amount: '',
      fromLocation: '',
      fromBucket: '',
      toLocation: '',
      toBucket: '',
      firstOn: today(),
      repeat: 'month',
      interval: '1',
      ends: 'never',
      count: '',
      note: '',
      currency: '',
      ...initial,
    },
  });
  const error = household.error ?? locations.error ?? buckets.error;
  if (error) return <LoadError error={error} />;
  if (!household.data || !locations.data || !buckets.data) return <Loading />;
  const home = household.data.homeCurrency;
  const byId = new Map(locations.data.map((l) => [l.id, l]));
  const [fromId, toId, chosen] = form.watch(['fromLocation', 'toLocation', 'currency']);
  const fromCurrency = byId.get(fromId)?.currency ?? home;
  const toCurrency = byId.get(toId)?.currency ?? fromCurrency;
  const currency = chosen === toCurrency ? toCurrency : fromCurrency;
  const errors = form.formState.errors;

  const submit = (v: Values) => {
    const amount = parseMoney(v.amount, currency);
    const problems = {
      ...repeatErrors(v),
      ...(amount === null || amount <= 0 ? { amount: 'Enter an amount, like 60.00' } : {}),
    };
    for (const [field, message] of Object.entries(problems)) form.setError(field as keyof Values, { message });
    if (Object.keys(problems).length > 0 || amount === null) return;
    onSubmit({
      from: { locationId: v.fromLocation, bucketId: v.fromBucket },
      to: { locationId: v.toLocation, bucketId: v.toBucket },
      expectedAmount: amount,
      expectedCurrency: currency,
      firstOn: v.firstOn,
      ...repeatInput(v),
      note: v.note,
    });
  };

  return (
    <>
      <Page>
        <FormHeader title={title} cancelTo={cancelTo} />
        {top}
        <form id="v2-plan" className="flex flex-col gap-5" onSubmit={form.handleSubmit(submit)}>
          <Field
            label="Name"
            htmlFor="note"
            hint="Shown in Coming up, like Phone or Rent. Optional: the bucket's name is used otherwise."
          >
            <Input id="note" placeholder="Phone" {...form.register('note')} />
          </Field>
          <Field
            label={`About how much · ${currency}`}
            htmlFor="amount"
            hint="You correct it when you record it."
            error={errors.amount?.message}
          >
            <MoneyInput id="amount" placeholder="0.00" {...form.register('amount')} />
          </Field>
          <PlanCurrency
            from={fromCurrency}
            to={toCurrency}
            value={currency}
            onChange={(c) => form.setValue('currency', c)}
          />

          <fieldset className="flex flex-col gap-3 rounded-2xl border bg-card p-4">
            <legend className="px-1 text-sm font-semibold">From</legend>
            <Field label="Location" htmlFor="from-location" error={errors.fromLocation?.message}>
              <LocationSelect
                id="from-location"
                locations={locations.data}
                home={home}
                {...form.register('fromLocation')}
              />
            </Field>
            <Field label="Bucket" htmlFor="from-bucket" error={errors.fromBucket?.message}>
              <BucketSelect
                id="from-bucket"
                buckets={buckets.data}
                locationId={fromId}
                {...form.register('fromBucket')}
              />
            </Field>
          </fieldset>

          <fieldset className="flex flex-col gap-3 rounded-2xl border bg-card p-4">
            <legend className="px-1 text-sm font-semibold">To</legend>
            <Field label="Location" htmlFor="to-location" error={errors.toLocation?.message}>
              <LocationSelect
                id="to-location"
                locations={locations.data}
                home={home}
                {...form.register('toLocation')}
              />
            </Field>
            <Field label="Bucket" htmlFor="to-bucket" error={errors.toBucket?.message}>
              <BucketSelect id="to-bucket" buckets={buckets.data} locationId={toId} {...form.register('toBucket')} />
            </Field>
          </fieldset>

          <fieldset className="flex flex-col gap-3 rounded-2xl border bg-card p-4">
            <legend className="px-1 text-sm font-semibold">When</legend>
            <Field label="First" htmlFor="first-on" error={errors.firstOn?.message}>
              <Input id="first-on" type="date" {...form.register('firstOn')} />
            </Field>
            <RepeatFields form={form} />
          </fieldset>
          <p className="text-sm text-muted-foreground">
            Only a reminder: nothing moves until you record it from Coming up, with the real amount.
          </p>
        </form>
        <SaveError error={save.error} />
        {extra}
      </Page>
      <BottomBar>
        <Button type="submit" form="v2-plan" className="flex-1" disabled={save.isPending}>
          {submitLabel}
        </Button>
      </BottomBar>
    </>
  );
}

/**
 * Plan a movement: a bill or transfer (`PlanForm`), a loan (`LoanForm`, `?kind=loan`) or a cover
 * (`CoverForm`, `?kind=cover`).
 */
export function V2PlanPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  // Filled in by the pop-up after Add movement saves.
  const initial = (useLocation().state as { initial?: Partial<PlanFormValues> } | null)?.initial;
  const save = useSave(createPlanned);
  const kind = params.get('kind') === 'loan' ? 'loan' : params.get('kind') === 'cover' ? 'cover' : 'plan';
  const top = (
    <Segmented
      label="What kind"
      value={kind}
      onChange={(k) => setParams(k === 'plan' ? {} : { kind: k }, { replace: true })}
      options={[
        { value: 'plan', label: 'Bill or transfer' },
        { value: 'loan', label: 'Loan' },
        { value: 'cover', label: 'Cover later' },
      ]}
    />
  );
  if (kind === 'loan') return <LoanForm top={top} />;
  if (kind === 'cover') return <CoverForm top={top} />;
  return (
    <PlanForm
      title="Plan a movement"
      cancelTo="/v2"
      submitLabel="Save plan"
      save={save}
      top={top}
      initial={initial}
      onSubmit={(input) => save.mutate(input, { onSuccess: () => navigate('/v2') })}
    />
  );
}

export function V2EditPlanPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const plan = useV2Planned(id);
  const locations = useV2Locations();
  const save = useSave((input: PlannedInput) => updatePlanned(id, input));
  const stop = useSave(() => archivePlanned(id));
  const error = plan.error ?? locations.error;
  if (error) return <LoadError error={error} />;
  if (!plan.data || !locations.data) return <Loading />;
  const p = plan.data;
  const currency = p.expectedCurrency ?? locations.data.find((l) => l.id === p.fromLocationId)?.currency ?? 'USD';
  return (
    <PlanForm
      title="Edit plan"
      cancelTo="/v2"
      submitLabel="Save plan"
      save={{ error: save.error ?? stop.error, isPending: save.isPending || stop.isPending }}
      initial={{
        amount: centsToInput(p.expectedAmount, currency),
        fromLocation: p.fromLocationId,
        fromBucket: p.fromBucketId,
        toLocation: p.toLocationId,
        toBucket: p.toBucketId,
        firstOn: p.firstOn,
        repeat: p.repeat,
        interval: String(p.interval),
        ends: p.countLimit ? 'after' : 'never',
        count: p.countLimit ? String(p.countLimit) : '',
        note: p.note ?? '',
        currency: p.expectedCurrency ?? '',
      }}
      onSubmit={(input) => save.mutate(input, { onSuccess: () => navigate('/v2') })}
      extra={
        <Button
          type="button"
          variant="outline"
          className="w-full text-destructive"
          disabled={stop.isPending}
          onClick={() => stop.mutate(undefined, { onSuccess: () => navigate('/v2') })}
        >
          Stop this plan
        </Button>
      }
    />
  );
}

/** One occurrence from Coming up: what's expected, and record, move or skip it. */
export function V2OccurrencePage() {
  const { id = '', dueOn = '' } = useParams();
  const navigate = useNavigate();
  const occurrence = useV2Occurrence(id, dueOn);
  const household = useV2Household();
  const locations = useV2Locations();
  const buckets = useV2Buckets();
  const [newOn, setNewOn] = useState('');
  const skip = useSave(() => skipOccurrence(id, dueOn));
  const move = useSave((on: string) => changeOccurrence(id, dueOn, { newOn: on }));
  const stop = useSave(() => archivePlanned(id));
  const error = occurrence.error ?? household.error ?? locations.error ?? buckets.error;
  if (error) return <LoadError error={error} />;
  if (occurrence.isPending || !household.data || !locations.data || !buckets.data) return <Loading />;
  if (!occurrence.data) {
    return (
      <Page className="pt-2">
        <BackHeader to="/v2" backLabel="Home" title="Not found" />
        <p className="text-base text-muted-foreground">This reminder isn't planned any more.</p>
      </Page>
    );
  }
  const o = occurrence.data;
  const home = household.data.homeCurrency;
  const loc = new Map(locations.data.map((l) => [l.id, l]));
  const bucket = new Map(buckets.data.map((b) => [b.id, b.name]));
  const currency = o.currency || (loc.get(o.plan.fromLocationId)?.currency ?? home);
  const cover = o.cover;
  const title = cover
    ? coverTitle(
        o,
        (x) => loc.get(x)?.name ?? '?',
        (x) => bucket.get(x) ?? '?',
      )
    : (o.plan.note ?? bucket.get(o.plan.toBucketId) ?? 'Planned movement');
  const overdue = dayNumber(o.showOn) < dayNumber(today());

  return (
    <Page className="pt-2">
      <BackHeader
        to="/v2"
        backLabel="Home"
        title={title}
        description={
          cover
            ? o.plan.repeat === 'once'
              ? 'Cover'
              : `Cover · ${repeatLabel(o.plan.repeat, o.plan.interval).toLowerCase()}`
            : repeatLabel(o.plan.repeat, o.plan.interval)
        }
      />
      <Card className="flex flex-col gap-3">
        {cover && <p className="text-sm text-muted-foreground">Left to cover</p>}
        <p className="text-4xl font-semibold tracking-tight">{v2Amount(o.expectedAmount, currency, home)}</p>
        {cover && (
          <p className="text-base text-muted-foreground">
            {v2Amount(cover.recovered, currency, home)} of {v2Amount(cover.total, currency, home)} put back
            {cover.periodStart && `, for what left ${formatDate(cover.periodStart)} to ${formatDate(o.dueOn)}`}
          </p>
        )}
        <p className={overdue ? 'text-base font-semibold text-warning' : 'text-base text-muted-foreground'}>
          {overdue ? 'Was due ' : 'Due '}
          {dayLabel(o.showOn)}
          {o.showOn !== o.dueOn && ` (moved from ${formatDate(o.dueOn)})`}
        </p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-base">
          <dt className="text-muted-foreground">{cover ? 'Comes from' : 'From'}</dt>
          <dd>
            {loc.get(o.plan.fromLocationId)?.name} / {bucket.get(o.plan.fromBucketId)}
          </dd>
          <dt className="text-muted-foreground">{cover ? 'Goes back to' : 'To'}</dt>
          <dd>
            {loc.get(o.plan.toLocationId)?.name} / {bucket.get(o.plan.toBucketId)}
          </dd>
        </dl>
        {cover && cover.movementIds.length > 0 && (
          <p className="text-base">
            Covers{' '}
            {cover.movementIds.map((m, i) => (
              <span key={m}>
                {i > 0 && ', '}
                <Link
                  to={`/v2/movements/${m}`}
                  className="font-semibold text-primary underline-offset-4 hover:underline"
                >
                  movement {i + 1}
                </Link>
              </span>
            ))}
          </p>
        )}
      </Card>

      {o.status === 'due' ? (
        <>
          <Link
            to={`/v2/coming/${id}/${dueOn}/record`}
            className="flex h-13 items-center justify-center rounded-xl bg-primary text-base font-semibold text-primary-foreground hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            Record it
          </Link>
          <form
            className="flex items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (newOn) move.mutate(newOn, { onSuccess: () => navigate('/v2') });
            }}
          >
            <Field label="Move to" htmlFor="new-on" className="flex-1">
              <Input id="new-on" type="date" value={newOn} onChange={(e) => setNewOn(e.target.value)} />
            </Field>
            <Button type="submit" variant="outline" disabled={!newOn || move.isPending}>
              Move
            </Button>
          </form>
          <Button
            type="button"
            variant="outline"
            disabled={skip.isPending}
            onClick={() => skip.mutate(undefined, { onSuccess: () => navigate('/v2') })}
          >
            {cover ? "Don't cover it" : 'Skip this time'}
          </Button>
        </>
      ) : (
        <p className="text-base text-muted-foreground">
          {o.status === 'done'
            ? cover
              ? 'Covered.'
              : 'Already recorded.'
            : cover
              ? 'Not covering it.'
              : 'Skipped this time.'}
        </p>
      )}
      <SaveError error={skip.error ?? move.error ?? stop.error} />
      {cover ? (
        <Button
          type="button"
          variant="ghost"
          className="text-destructive"
          disabled={stop.isPending}
          onClick={() => stop.mutate(undefined, { onSuccess: () => navigate('/v2') })}
        >
          {o.plan.repeat === 'once' ? 'Remove this cover' : 'Stop this cover'}
        </Button>
      ) : (
        <Link
          to={`/v2/plans/${id}/edit`}
          className="flex min-h-11 items-center justify-center font-semibold text-primary"
        >
          Edit plan
        </Link>
      )}
    </Page>
  );
}

/** Record an occurrence: the movement form, filled in from the plan; the amount can be corrected. */
export function V2RecordOccurrencePage() {
  const { id = '', dueOn = '' } = useParams();
  const navigate = useNavigate();
  const occurrence = useV2Occurrence(id, dueOn);
  const locations = useV2Locations();
  const save = useSave((input: Parameters<typeof recordOccurrence>[2]) => recordOccurrence(id, dueOn, input));
  const error = occurrence.error ?? locations.error;
  if (error) return <LoadError error={error} />;
  if (occurrence.isPending || !locations.data) return <Loading />;
  const o = occurrence.data;
  if (!o) return <LoadError error={new Error('This reminder isn’t planned any more.')} />;
  const fromCurrency = locations.data.find((l) => l.id === o.plan.fromLocationId)?.currency ?? 'USD';
  const toCurrency = locations.data.find((l) => l.id === o.plan.toLocationId)?.currency ?? fromCurrency;
  // Record on the day it shows, unless that's still ahead: then today.
  const on = dayNumber(o.showOn) > dayNumber(today()) ? today() : o.showOn;
  // The side in the plan's currency is filled in; across currencies, the other is typed on the day.
  const arriving = fromCurrency !== toCurrency && o.currency === toCurrency;
  return (
    <MovementForm
      title={o.plan.kind === 'cover' ? `Cover ${o.plan.note ?? 'it'}` : `Record ${o.plan.note ?? 'movement'}`}
      cancelTo={`/v2/coming/${id}/${dueOn}`}
      submitLabel="Save movement"
      save={save}
      initial={{
        ...(arriving
          ? { amountOut: '', amountIn: centsToInput(o.expectedAmount, toCurrency) }
          : { amountOut: centsToInput(o.expectedAmount, fromCurrency) }),
        fromLocation: o.plan.fromLocationId,
        fromBucket: o.plan.fromBucketId,
        toLocation: o.plan.toLocationId,
        toBucket: o.plan.toBucketId,
        occurredOn: on,
        note: o.plan.note ?? '',
      }}
      onSubmit={(input) => save.mutate(input, { onSuccess: () => navigate('/v2') })}
    />
  );
}
