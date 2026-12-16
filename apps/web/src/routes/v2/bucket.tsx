/** v2 Bucket: its balance, plan and weekly amount, and where its money is; plus the bucket form. */
import { zodResolver } from '@hookform/resolvers/zod';
import { parseMoney, today } from '@sfa/core';
import { currentDue } from '@sfa/core-v2';
import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Controller, useFieldArray, useForm } from 'react-hook-form';
import { Link, useNavigate, useParams } from 'react-router';
import { z } from 'zod';
import { Field, MoneyInput, NativeSelect, SaveError, Segmented } from '@/components/form';
import {
  AddButton,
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
import {
  archiveBucket,
  type BucketDetail,
  type BucketInput,
  createBucket,
  setBucketLocations,
  updateBucket,
} from '@/db-v2/repo';
import { CURRENCIES, centsToInput, formatDate } from '@/lib/format';
import { useSave } from '@/lib/queries';
import { cn } from '@/lib/utils';
import {
  useV2BucketDetail,
  useV2BucketLocationIds,
  useV2Buckets,
  useV2Household,
  useV2Loans,
  useV2Locations,
} from '@/lib/v2-queries';
import { Checklist } from './kept';
import { v2Amount } from './layout';
import { BucketLoans } from './loan';
import { PlanStatus } from './progress';

const EVERY_LABEL = { week: 'week', month: 'month', year: 'year' } as const;

function every(interval: number, unit: 'week' | 'month' | 'year'): string {
  return interval === 1 ? `every ${EVERY_LABEL[unit]}` : `every ${interval} ${EVERY_LABEL[unit]}s`;
}

/** The next due date from today: a stored date that has passed moves forward by whole cycles. */
function nextOf(unit: 'week' | 'month' | 'year', interval: number, nextDue: string): string {
  return nextDue ? currentDue({ amount: 0, every: unit, interval, nextDue }, today()) : nextDue;
}

/** "Goal: $6,000.00 by Jun 30, 2027" and similar. */
function planSummary(b: BucketDetail['bucket'], home: string): string | null {
  const cur = b.targetCurrency ?? home;
  switch (b.targetType) {
    case 'by_date':
      return `${v2Amount(b.targetAmount ?? 0, cur, home)} by ${formatDate(b.targetDate ?? '', true)}`;
    case 'repeats':
      return `${v2Amount(b.targetAmount ?? 0, cur, home)} ${every(b.repeatInterval ?? 1, b.repeatEvery ?? 'month')}, next ${formatDate(nextOf(b.repeatEvery ?? 'month', b.repeatInterval ?? 1, b.nextDue ?? ''))}`;
    case 'items':
      return 'A list of repeating items';
    default:
      return null;
  }
}

export function V2BucketPage() {
  const { id = '' } = useParams();
  const household = useV2Household();
  const detail = useV2BucketDetail(id);
  const locations = useV2Locations();
  const loans = useV2Loans();
  const allBuckets = useV2Buckets();
  const error = household.error ?? detail.error ?? locations.error ?? loans.error ?? allBuckets.error;
  if (error) return <LoadError error={error} />;
  if (!household.data || !detail.data || !locations.data || !loans.data || !allBuckets.data) return <Loading />;
  const home = household.data.homeCurrency;
  const { bucket: b, items, places, totals, progress } = detail.data;
  const locationName = new Map(locations.data.map((l) => [l.id, l.name]));
  const summary = planSummary(b, home);
  const totalsList = [...totals.entries()].sort(([a], [c]) => (a === home ? -1 : c === home ? 1 : a.localeCompare(c)));
  const kindLabel = b.systemRole ? 'Built in' : b.kind === 'bill' ? 'Bill' : b.kind === 'goal' ? 'Goal' : null;

  return (
    <Page className="pt-2">
      <BackHeader
        to="/v2/buckets"
        backLabel="Buckets"
        title={b.name}
        action={
          b.systemRole ? undefined : (
            <Link
              to={`/v2/buckets/${b.id}/edit`}
              className="flex min-h-11 items-center px-2 font-semibold text-primary"
            >
              Edit
            </Link>
          )
        }
      />
      <section className="flex flex-col gap-1">
        {(totalsList.length ? totalsList : [[home, 0] as const]).map(([currency, cents]) => (
          <p key={currency} className={cn('text-4xl font-semibold tracking-tight', cents < 0 && 'text-destructive')}>
            {v2Amount(cents, currency, home)}
          </p>
        ))}
        {(kindLabel || summary) && (
          <p className="text-sm text-muted-foreground">{[kindLabel, summary].filter(Boolean).join(': ')}</p>
        )}
      </section>

      {progress && (
        <Card className="flex flex-col divide-y divide-border">
          <div className="flex items-center justify-between p-4">
            <span className="text-base text-muted-foreground">Save each week</span>
            <span className="text-xl font-semibold">{v2Amount(progress.weekly, progress.currency, home)}</span>
          </div>
          <div className="flex items-center justify-between p-4">
            <span className="text-base text-muted-foreground">Status</span>
            <PlanStatus progress={progress} home={home} className="text-base font-semibold" />
          </div>
          <p className="p-4 text-sm text-muted-foreground">
            Put in this week: {v2Amount(progress.putIn, progress.currency, home)}. Paying out what it's for doesn't
            count against it.
          </p>
        </Card>
      )}

      <BucketLoans
        bucketId={b.id}
        loans={loans.data}
        bucketName={new Map(allBuckets.data.map((x) => [x.id, x.name]))}
        home={home}
      />

      {items.length > 0 && (
        <section className="flex flex-col gap-2" aria-labelledby="items">
          <SectionTitle id="items">Items</SectionTitle>
          <List label="Items">
            {items.map((i) => (
              <li key={i.id} className="flex items-center gap-3 px-4 py-3">
                <div className="flex flex-1 flex-col">
                  <span className="text-base">{i.name}</span>
                  <span className="text-sm text-muted-foreground">
                    {every(i.interval, i.every)} · next {formatDate(nextOf(i.every, i.interval, i.nextDue))}
                  </span>
                </div>
                <span className="text-base font-semibold">{v2Amount(i.amount, b.targetCurrency ?? home, home)}</span>
              </li>
            ))}
          </List>
        </section>
      )}

      <Link
        to={`/v2/history?bucket=${b.id}`}
        className="flex min-h-11 items-center justify-center text-base font-semibold text-primary"
      >
        History
      </Link>

      <section className="flex flex-col gap-2" aria-labelledby="where">
        <SectionTitle id="where">Where it is</SectionTitle>
        {places.length === 0 ? (
          <p className="text-base text-muted-foreground">Nothing in it yet.</p>
        ) : (
          <List label="Where it is">
            {places.map((p) => (
              <li key={p.locationId}>
                <Link to={`/v2/locations/${p.locationId}`} className="flex min-h-12 items-center justify-between px-4">
                  <span className="text-base">{locationName.get(p.locationId) ?? '?'}</span>
                  <span className={cn('text-base font-semibold', p.balance < 0 && 'text-destructive')}>
                    {v2Amount(p.balance, p.currency, home)}
                  </span>
                </Link>
              </li>
            ))}
          </List>
        )}
      </section>
    </Page>
  );
}

const item = z.object({
  name: z.string().trim().min(1, 'Name it'),
  amount: z.string(),
  every: z.enum(['week', 'month', 'year']),
  interval: z.string().regex(/^[1-9]\d*$/, '1 or more'),
  nextDue: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'),
});

const schema = z
  .object({
    name: z.string().trim().min(1, 'Give the bucket a name'),
    kind: z.enum(['bill', 'goal', 'none']),
    targetType: z.enum(['none', 'by_date', 'repeats', 'items']),
    currency: z.string().regex(/^[A-Z]{3}$/),
    amount: z.string(),
    date: z.string(),
    every: z.enum(['week', 'month', 'year']),
    interval: z.string(),
    nextDue: z.string(),
    items: z.array(item),
  })
  .superRefine((v, ctx) => {
    const money = (text: string, path: (string | number)[]) => {
      const cents = parseMoney(text, v.currency);
      if (cents === null || cents <= 0) ctx.addIssue({ code: 'custom', path, message: 'Enter an amount, like 60.00' });
    };
    const date = (text: string, path: string[]) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) ctx.addIssue({ code: 'custom', path, message: 'Choose a date' });
    };
    if (v.targetType === 'by_date') {
      money(v.amount, ['amount']);
      date(v.date, ['date']);
    }
    if (v.targetType === 'repeats') {
      money(v.amount, ['amount']);
      date(v.nextDue, ['nextDue']);
      if (!/^[1-9]\d*$/.test(v.interval)) ctx.addIssue({ code: 'custom', path: ['interval'], message: '1 or more' });
    }
    if (v.targetType === 'items') {
      if (v.items.length === 0) ctx.addIssue({ code: 'custom', path: ['items'], message: 'Add at least one item' });
      for (const [n, i] of v.items.entries()) money(i.amount, ['items', n, 'amount']);
    }
  });

type Values = z.infer<typeof schema>;

function toInput(v: Values): BucketInput {
  const cents = (text: string) => parseMoney(text, v.currency) as number;
  const base = { name: v.name, kind: v.kind, targetCurrency: v.targetType === 'none' ? null : v.currency };
  switch (v.targetType) {
    case 'none':
      return { ...base, target: { type: 'none' } };
    case 'by_date':
      return { ...base, target: { type: 'by_date', amount: cents(v.amount), date: v.date } };
    case 'repeats':
      return {
        ...base,
        target: {
          type: 'repeats',
          amount: cents(v.amount),
          every: v.every,
          interval: Number(v.interval),
          nextDue: v.nextDue,
        },
      };
    case 'items':
      return {
        ...base,
        target: {
          type: 'items',
          items: v.items.map((i) => ({
            name: i.name,
            amount: cents(i.amount),
            every: i.every,
            interval: Number(i.interval),
            nextDue: i.nextDue,
          })),
        },
      };
  }
}

const EVERY_OPTIONS = [
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
  { value: 'year', label: 'Year' },
] as const;

/** New bucket (no id) or Edit bucket: name, kind and plan. */
export function V2BucketFormPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const household = useV2Household();
  const detail = useV2BucketDetail(id ?? '');
  const locations = useV2Locations();
  const keptInNow = useV2BucketLocationIds(id ?? '');
  // Null until changed: then it replaces where the bucket is kept.
  const [keptIn, setKeptIn] = useState<Set<string> | null>(null);
  const save = useSave(async (v: Values): Promise<string> => {
    const bucketId = id ?? (await createBucket(toInput(v)));
    if (id) await updateBucket(id, toInput(v));
    if (keptIn !== null) await setBucketLocations(bucketId, [...keptIn]);
    return bucketId;
  });
  const archive = useSave(() => archiveBucket(id ?? ''));
  const home = household.data?.homeCurrency ?? 'USD';
  const b = id ? detail.data?.bucket : undefined;
  const cur = b?.targetCurrency ?? home;
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    values:
      id && !detail.data
        ? undefined
        : {
            name: b?.name ?? '',
            kind: b?.kind ?? 'none',
            targetType: b?.targetType ?? 'none',
            currency: cur,
            amount: b?.targetAmount ? centsToInput(b.targetAmount, cur) : '',
            date: b?.targetDate ?? '',
            every: b?.repeatEvery ?? 'month',
            interval: String(b?.repeatInterval ?? 1),
            nextDue: b?.nextDue ?? today(),
            items: (detail.data?.items ?? []).map((i) => ({
              name: i.name,
              amount: centsToInput(i.amount, cur),
              every: i.every,
              interval: String(i.interval),
              nextDue: i.nextDue,
            })),
          },
    resetOptions: { keepDirtyValues: true },
  });
  const items = useFieldArray({ control: form.control, name: 'items' });
  if (household.error) return <LoadError error={household.error} />;
  if (id && detail.error) return <LoadError error={detail.error} />;
  if (!household.data || (id && !detail.data)) return <Loading />;
  const target = form.watch('targetType');
  const errors = form.formState.errors;
  const back = id ? `/v2/buckets/${id}` : '/v2/buckets';

  return (
    <>
      <Page>
        <FormHeader title={id ? 'Edit bucket' : 'New bucket'} cancelTo={back} />
        <form
          id="v2-bucket"
          className="flex flex-col gap-5"
          onSubmit={form.handleSubmit((v) =>
            save.mutate(v, { onSuccess: (newId) => navigate(`/v2/buckets/${newId}`) }),
          )}
        >
          <Field label="Name" htmlFor="name" error={errors.name?.message}>
            <Input id="name" placeholder="Monthly bills" {...form.register('name')} />
          </Field>
          <Field label="Kind">
            <Controller
              control={form.control}
              name="kind"
              render={({ field }) => (
                <Segmented
                  label="Kind"
                  value={field.value}
                  onChange={field.onChange}
                  options={[
                    { value: 'bill', label: 'Bill' },
                    { value: 'goal', label: 'Goal' },
                    { value: 'none', label: 'Neither' },
                  ]}
                />
              )}
            />
          </Field>
          <Field label="Target">
            <Controller
              control={form.control}
              name="targetType"
              render={({ field }) => (
                <Segmented
                  label="Target"
                  value={field.value}
                  onChange={field.onChange}
                  options={[
                    { value: 'by_date', label: 'By date' },
                    { value: 'repeats', label: 'Repeats' },
                    { value: 'items', label: 'Items' },
                    { value: 'none', label: 'None' },
                  ]}
                />
              )}
            />
          </Field>

          {target !== 'none' && (
            <Field label="Currency" htmlFor="currency">
              <NativeSelect id="currency" {...form.register('currency')}>
                {CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          )}

          {target === 'by_date' && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Amount" htmlFor="amount" error={errors.amount?.message}>
                <MoneyInput id="amount" placeholder="6,000.00" {...form.register('amount')} />
              </Field>
              <Field label="By" htmlFor="date" error={errors.date?.message}>
                <Input id="date" type="date" {...form.register('date')} />
              </Field>
            </div>
          )}

          {target === 'repeats' && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Amount" htmlFor="amount" error={errors.amount?.message}>
                <MoneyInput id="amount" placeholder="60.00" {...form.register('amount')} />
              </Field>
              <Field label="Next due" htmlFor="next-due" error={errors.nextDue?.message}>
                <Input id="next-due" type="date" {...form.register('nextDue')} />
              </Field>
              <Field label="Every" htmlFor="interval" error={errors.interval?.message}>
                <Input id="interval" inputMode="numeric" {...form.register('interval')} />
              </Field>
              <Field label="Unit" htmlFor="every">
                <NativeSelect id="every" {...form.register('every')}>
                  {EVERY_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            </div>
          )}

          {target === 'items' && (
            <fieldset className="flex flex-col gap-3">
              <legend className="mb-2 text-sm font-semibold text-foreground/80">Items</legend>
              {items.fields.map((f, n) => (
                <div key={f.id} className="flex flex-col gap-3 rounded-2xl border bg-card p-4">
                  <div className="flex items-end gap-2">
                    <Field
                      label="Name"
                      htmlFor={`item-${n}-name`}
                      className="flex-1"
                      error={errors.items?.[n]?.name?.message}
                    >
                      <Input id={`item-${n}-name`} placeholder="Phone" {...form.register(`items.${n}.name`)} />
                    </Field>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove item ${n + 1}`}
                      onClick={() => items.remove(n)}
                    >
                      <Trash2 className="size-5" aria-hidden />
                    </Button>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Amount" htmlFor={`item-${n}-amount`} error={errors.items?.[n]?.amount?.message}>
                      <MoneyInput id={`item-${n}-amount`} placeholder="60.00" {...form.register(`items.${n}.amount`)} />
                    </Field>
                    <Field label="Next due" htmlFor={`item-${n}-due`} error={errors.items?.[n]?.nextDue?.message}>
                      <Input id={`item-${n}-due`} type="date" {...form.register(`items.${n}.nextDue`)} />
                    </Field>
                    <Field label="Every" htmlFor={`item-${n}-interval`} error={errors.items?.[n]?.interval?.message}>
                      <Input id={`item-${n}-interval`} inputMode="numeric" {...form.register(`items.${n}.interval`)} />
                    </Field>
                    <Field label="Unit" htmlFor={`item-${n}-every`}>
                      <NativeSelect id={`item-${n}-every`} {...form.register(`items.${n}.every`)}>
                        {EVERY_OPTIONS.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </NativeSelect>
                    </Field>
                  </div>
                </div>
              ))}
              {errors.items?.message && (
                <p role="alert" className="text-sm text-destructive">
                  {errors.items.message}
                </p>
              )}
              <AddButton
                onClick={() => items.append({ name: '', amount: '', every: 'month', interval: '1', nextDue: today() })}
              >
                Add item
              </AddButton>
            </fieldset>
          )}
          {b?.systemRole !== 'unassigned' && locations.data && (
            <Checklist
              legend="Kept in"
              items={locations.data.filter((l) => l.owner === 'mine')}
              chosen={keptIn ?? new Set(keptInNow.data ?? [])}
              onChange={setKeptIn}
              idPrefix="kept-in"
            />
          )}
        </form>
        <SaveError error={save.error ?? archive.error} />
        {id && (
          <>
            <Button
              variant="destructive"
              onClick={() => archive.mutate(undefined, { onSuccess: () => navigate('/v2/buckets') })}
              disabled={archive.isPending}
            >
              Archive bucket
            </Button>
            <p className="text-sm text-muted-foreground">
              You can archive a bucket once it holds nothing. Its history stays.
            </p>
          </>
        )}
      </Page>
      <BottomBar>
        <Button type="submit" form="v2-bucket" className="flex-1" disabled={save.isPending}>
          Save bucket
        </Button>
      </BottomBar>
    </>
  );
}
