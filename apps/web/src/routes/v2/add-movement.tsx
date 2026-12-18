/**
 * Add movement: an amount from one location/bucket to another. When the two locations use different
 * currencies, the amount that arrives is asked for too, and the rate comes from the two amounts.
 * Its "When" switch turns the same form into a plan (Later), keeping what's typed; after a movement is
 * saved, Home offers to plan one for later (`SavedPopup`).
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { parseMoney, today } from '@sfa/core';
import { ArrowDownUp } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useLocation, useNavigate, useSearchParams } from 'react-router';
import { z } from 'zod';
import { Field, MoneyInput, SaveError, Segmented } from '@/components/form';
import { BottomBar, FormHeader, LoadError, Loading, Page } from '@/components/screen';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import {
  createPlanned,
  type MovementInput,
  type PlannedInput,
  recordMovement,
  recordMovementWithCover,
} from '@/db-v2/repo';
import { centsToInput } from '@/lib/format';
import { useSave } from '@/lib/queries';
import {
  useV2Buckets,
  useV2Household,
  useV2Locations,
  useV2RepeatingCover,
  useV2Shortcut,
  useV2Shortcuts,
} from '@/lib/v2-queries';
import { type CoverChoice, CoverFields, coverErrors, newCoverChoice } from './cover';
import { BucketSelect, LocationSelect, PlanCurrency } from './pickers';
import { RepeatFields, repeatErrors, repeatInput, repeatShape } from './repeat-fields';
import { ShortcutChips, type ShortcutFormState } from './shortcuts';

const schema = z.object({
  amountOut: z.string(),
  amountIn: z.string(),
  fromLocation: z.string().min(1, 'Choose where the money comes from'),
  fromBucket: z.string().min(1, 'Choose a bucket'),
  toLocation: z.string().min(1, 'Choose where the money goes'),
  toBucket: z.string().min(1, 'Choose a bucket'),
  occurredOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date'),
  note: z.string(),
  when: z.enum(['now', 'later']),
  /** Later, between two currencies: which one the planned amount is in (empty = the from one's). */
  planCurrency: z.string(),
  ...repeatShape,
});

type Values = z.infer<typeof schema>;

/** What Home's pop-up gets after Add movement saves: the movement, to plan one like it or cover it. */
export interface SavedMovement {
  /** A new one for every save, so a new save replaces the pop-up. */
  key: number;
  id: string;
  input: MovementInput;
  /** Already covered by Add movement's switch: the pop-up doesn't offer it again. */
  covered: boolean;
}

/** Saves a movement, covering it when the switch was on. Returns its id. */
function saveMovement({ input, cover }: { input: MovementInput; cover?: CoverChoice }): Promise<string> {
  if (!cover) return recordMovement(input);
  return recordMovementWithCover(
    input,
    cover.target === 'new'
      ? {
          source: { locationId: cover.sourceLocation, bucketId: cover.sourceBucket },
          dueOn: cover.dueOn,
          note: input.note,
        }
      : { addTo: cover.target },
  );
}

/**
 * Add movement. `?shortcut=<id>` fills it in from a shortcut (M33), and the movement saved carries its
 * id; the shortcut chips at the top switch between them. Coming back from "Save as shortcut", the
 * route state keeps what was typed.
 */
export function V2AddMovementPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const shortcutId = params.get('shortcut');
  const typed = (location.state as { initial?: Partial<Values> } | null)?.initial;
  const shortcut = useV2Shortcut(shortcutId);
  const shortcuts = useV2Shortcuts();
  const locations = useV2Locations();
  const buckets = useV2Buckets();
  const save = useSave(saveMovement);
  const plan = useSave(createPlanned);
  const error = (shortcutId ? shortcut.error : null) ?? shortcuts.error ?? locations.error ?? buckets.error;
  if (error) return <LoadError error={error} />;
  if ((shortcutId && !shortcut.data) || !shortcuts.data || !locations.data || !buckets.data) return <Loading />;

  let initial = typed;
  if (!initial && shortcut.data) {
    // A location or bucket archived since is left for you to choose.
    const s = shortcut.data;
    const active = new Set(locations.data.map((l) => l.id));
    const activeBuckets = new Set(buckets.data.map((b) => b.id));
    const fromCurrency = locations.data.find((l) => l.id === s.from.locationId)?.currency;
    initial = {
      fromLocation: active.has(s.from.locationId) ? s.from.locationId : '',
      fromBucket: active.has(s.from.locationId) && activeBuckets.has(s.from.bucketId) ? s.from.bucketId : '',
      toLocation: active.has(s.to.locationId) ? s.to.locationId : '',
      toBucket: active.has(s.to.locationId) && activeBuckets.has(s.to.bucketId) ? s.to.bucketId : '',
      amountOut: s.amount !== null && s.currency === fromCurrency ? centsToInput(s.amount, s.currency) : '',
      note: s.note ?? '',
    };
  }

  return (
    <MovementForm
      key={location.key}
      title="New movement"
      cancelTo="/v2"
      submitLabel="Save movement"
      initial={initial}
      focusAmount={!!shortcutId && !initial?.amountOut}
      top={
        <ShortcutChips
          label="Shortcuts"
          items={shortcuts.data.filter((s) => s.inAddMovement).map((s) => ({ shortcut: s }))}
          current={shortcutId}
        />
      }
      save={{ error: save.error ?? plan.error, isPending: save.isPending || plan.isPending }}
      onSubmit={(input, cover) => {
        const withShortcut = { ...input, shortcutId };
        save.mutate(
          { input: withShortcut, cover },
          {
            onSuccess: (id) =>
              navigate('/v2', {
                state: {
                  saved: { key: Date.now(), id, input: withShortcut, covered: !!cover } satisfies SavedMovement,
                },
              }),
          },
        );
      }}
      onPlan={(input) => plan.mutate(input, { onSuccess: () => navigate('/v2') })}
      onSaveShortcut={(v) =>
        navigate('/v2/shortcuts/new', {
          state: {
            initial: {
              name: v.note,
              fromLocation: v.fromLocation,
              fromBucket: v.fromBucket,
              toLocation: v.toLocation,
              toBucket: v.toBucket,
              amount: v.amountOut,
              note: v.note,
            },
            back: { to: '/v2/move', state: { initial: v } },
          } satisfies ShortcutFormState,
        })
      }
    />
  );
}

export type MovementFormValues = Values;

/** The movement form, shared by Add movement and Edit movement. */
export function MovementForm({
  title,
  cancelTo,
  submitLabel,
  initial,
  save,
  onSubmit,
  onPlan,
  onSaveShortcut,
  top,
  focusAmount = false,
}: {
  title: string;
  cancelTo: string;
  submitLabel: string;
  initial?: Partial<Values>;
  save: { error: Error | null; isPending: boolean };
  /** `cover` is set when Add movement's "Cover it later" switch is on. */
  onSubmit: (input: MovementInput, cover?: CoverChoice) => void;
  /** Add movement only: shows the Now / Later switch and Cover it later; Later saves a plan through this. */
  onPlan?: (input: PlannedInput) => void;
  /** Add movement only: "Save as shortcut", with what's typed. */
  onSaveShortcut?: (values: Values) => void;
  /** Above the form: Add movement's shortcut chips. */
  top?: ReactNode;
  /** Filled in from a shortcut with no amount: start in the amount. */
  focusAmount?: boolean;
}) {
  const household = useV2Household();
  const locations = useV2Locations();
  const buckets = useV2Buckets();
  const [covering, setCovering] = useState(false);
  const [cover, setCover] = useState<CoverChoice>(newCoverChoice);
  const [coverProblems, setCoverProblems] = useState<Partial<Record<keyof CoverChoice, string>>>({});
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      amountOut: '',
      amountIn: '',
      fromLocation: '',
      fromBucket: '',
      toLocation: '',
      toBucket: '',
      occurredOn: today(),
      note: '',
      when: 'now',
      planCurrency: '',
      repeat: 'once',
      interval: '1',
      ends: 'never',
      count: '',
      ...initial,
    },
  });
  // A place with a repeating cover (M32) covers what leaves it by itself: no switch needed.
  const autoCover = useV2RepeatingCover(form.watch('fromLocation'), form.watch('fromBucket'));
  const error = household.error ?? locations.error ?? buckets.error;
  if (error) return <LoadError error={error} />;
  if (!household.data || !locations.data || !buckets.data) return <Loading />;
  const home = household.data.homeCurrency;
  const byId = new Map(locations.data.map((l) => [l.id, l]));
  const [fromId, fromBucketId, toId, when] = form.watch(['fromLocation', 'fromBucket', 'toLocation', 'when']);
  const later = onPlan !== undefined && when === 'later';
  const fromCurrency = byId.get(fromId)?.currency ?? home;
  const toCurrency = byId.get(toId)?.currency ?? fromCurrency;
  // A plan is in the from location's currency; what arrives is typed when it's recorded.
  const exchange = !later && fromCurrency !== toCurrency;
  const planCurrency = later && form.watch('planCurrency') === toCurrency ? toCurrency : fromCurrency;
  // Money leaving one of your locations can be covered later (put back from another source).
  const canCover = onPlan !== undefined && !later && byId.get(fromId)?.owner === 'mine' && fromBucketId !== '';
  const place = { locationId: fromId, bucketId: fromBucketId };
  const errors = form.formState.errors;

  const swap = () => {
    const v = form.getValues();
    form.setValue('fromLocation', v.toLocation);
    form.setValue('fromBucket', v.toBucket);
    form.setValue('toLocation', v.fromLocation);
    form.setValue('toBucket', v.fromBucket);
  };

  const submit = (v: Values) => {
    const out = parseMoney(v.amountOut, later ? planCurrency : fromCurrency);
    if (out === null || out <= 0) {
      form.setError('amountOut', { message: 'Enter an amount, like 24.80' });
      return;
    }
    if (later && onPlan) {
      const problems = repeatErrors(v);
      for (const [field, message] of Object.entries(problems)) form.setError(field as keyof Values, { message });
      if (Object.keys(problems).length > 0) return;
      onPlan({
        from: { locationId: v.fromLocation, bucketId: v.fromBucket },
        to: { locationId: v.toLocation, bucketId: v.toBucket },
        expectedAmount: out,
        expectedCurrency: planCurrency,
        firstOn: v.occurredOn,
        ...repeatInput(v),
        note: v.note,
      });
      return;
    }
    let amountIn: number | undefined;
    if (exchange) {
      const parsed = parseMoney(v.amountIn, toCurrency);
      if (parsed === null || parsed <= 0) {
        form.setError('amountIn', { message: `Enter what arrived in ${toCurrency}` });
        return;
      }
      amountIn = parsed;
    }
    const covered = canCover && covering && !autoCover.data;
    if (covered) {
      const problems = coverErrors(cover, place);
      setCoverProblems(problems);
      if (Object.keys(problems).length > 0) return;
    }
    onSubmit(
      {
        occurredOn: v.occurredOn,
        from: { locationId: v.fromLocation, bucketId: v.fromBucket },
        to: { locationId: v.toLocation, bucketId: v.toBucket },
        amountOut: out,
        ...(amountIn === undefined ? {} : { amountIn }),
        note: v.note,
      },
      covered ? cover : undefined,
    );
  };

  return (
    <>
      <Page>
        <FormHeader title={later ? 'Plan a movement' : title} cancelTo={cancelTo} />
        {!later && top}
        <form id="v2-movement" className="flex flex-col gap-5" onSubmit={form.handleSubmit(submit)}>
          {onPlan && (
            <Controller
              control={form.control}
              name="when"
              render={({ field }) => (
                <Segmented
                  label="When"
                  value={field.value}
                  onChange={field.onChange}
                  options={[
                    { value: 'now', label: 'Now' },
                    { value: 'later', label: 'Later' },
                  ]}
                />
              )}
            />
          )}
          <Field
            label={`${later ? 'About how much' : 'Amount'} · ${later ? planCurrency : fromCurrency}`}
            htmlFor="amount-out"
            hint={later ? 'You correct it when you record it.' : undefined}
            error={errors.amountOut?.message}
          >
            <MoneyInput
              id="amount-out"
              placeholder="0.00"
              className="h-14 text-2xl font-semibold"
              autoFocus={focusAmount}
              {...form.register('amountOut')}
            />
          </Field>
          {later && (
            <PlanCurrency
              from={fromCurrency}
              to={toCurrency}
              value={planCurrency}
              onChange={(c) => form.setValue('planCurrency', c)}
            />
          )}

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

          <div className="-my-2 flex justify-center">
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="rounded-full"
              aria-label="Swap from and to"
              onClick={swap}
            >
              <ArrowDownUp className="size-5" aria-hidden />
            </Button>
          </div>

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
            {exchange && (
              <Field
                label={`Amount arriving · ${toCurrency}`}
                htmlFor="amount-in"
                hint="What reached the destination. The rate is worked out from the two amounts."
                error={errors.amountIn?.message}
              >
                <MoneyInput id="amount-in" placeholder="0.00" {...form.register('amountIn')} />
              </Field>
            )}
          </fieldset>

          <div className="grid grid-cols-2 gap-3">
            <Field label={later ? 'First' : 'Date'} htmlFor="occurred-on" error={errors.occurredOn?.message}>
              <Input id="occurred-on" type="date" {...form.register('occurredOn')} />
            </Field>
            <Field label={later ? 'Name' : 'Note'} htmlFor="note">
              <Input id="note" placeholder={later ? 'Like Phone' : 'Optional'} {...form.register('note')} />
            </Field>
          </div>
          {canCover && autoCover.data && (
            <p role="note" className="rounded-2xl border bg-card p-4 text-base">
              Covered by itself: {autoCover.data.note ?? 'this place’s repeating cover'} puts back what leaves here each{' '}
              {autoCover.data.repeat}.
            </p>
          )}
          {canCover && !autoCover.data && (
            <div className="flex flex-col gap-3 rounded-2xl border bg-card p-4">
              <div className="flex min-h-11 items-center gap-3 text-base">
                <Checkbox id="cover-later" checked={covering} onCheckedChange={(on) => setCovering(on === true)} />
                <label htmlFor="cover-later" className="flex-1 font-semibold">
                  Cover it later
                </label>
              </div>
              {covering && <CoverFields place={place} choice={cover} onChange={setCover} errors={coverProblems} />}
            </div>
          )}
          {later && (
            <>
              <RepeatFields form={form} />
              <p className="text-sm text-muted-foreground">
                Only a reminder in Coming up: nothing moves until you record it, with the real amount.
              </p>
            </>
          )}
        </form>
        {onSaveShortcut && !later && (
          <Button
            type="button"
            variant="ghost"
            className="self-start font-semibold text-primary"
            onClick={() => onSaveShortcut(form.getValues())}
          >
            Save as shortcut
          </Button>
        )}
        <SaveError error={save.error} />
      </Page>
      <BottomBar>
        <Button type="submit" form="v2-movement" className="flex-1" disabled={save.isPending}>
          {later ? 'Save plan' : submitLabel}
        </Button>
      </BottomBar>
    </>
  );
}
