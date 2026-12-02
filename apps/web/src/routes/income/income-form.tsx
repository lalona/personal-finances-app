/**
 * The income source form, shared by NewIncome, EditIncome and the first setup step.
 * Money is typed as text and parsed with `parseMoney`; errors show inline.
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { type Cadence, isIsoDate, parseMoney, periodStart, today } from '@sfa/core';
import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import { ChoiceCards, Field, LockedValue, MoneyInput, NativeSelect, Segmented } from '@/components/form';
import { Note } from '@/components/screen';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import type { IncomeSourceInput } from '@/db/repo';
import { CADENCE_OPTIONS, CURRENCIES, centsToInput, formatDate, periodNoun, WEEKDAYS } from '@/lib/format';

const schema = z
  .object({
    name: z.string().trim().min(1, 'Give it a name'),
    currency: z.string().regex(/^[A-Z]{3}$/, 'Choose a currency'),
    defaultLocationId: z.string(),
    cadence: z.enum(['weekly', 'biweekly', 'monthly', 'yearly']),
    anchorDate: z.string().refine(isIsoDate, 'Pick the first planning date'),
    arrival: z.enum(['fixed', 'irregular']),
    minExpected: z.string(),
    isSpendingPeriodSource: z.boolean(),
  })
  .superRefine((values, ctx) => {
    const cents = parseMoney(values.minExpected, values.currency);
    if (cents === null || cents < 0) {
      ctx.addIssue({ code: 'custom', path: ['minExpected'], message: 'Enter an amount, like 1,200.00' });
    }
  });

type Values = z.infer<typeof schema>;

export interface IncomeFormProps {
  id: string;
  initial?: Partial<IncomeSourceInput>;
  /** Accounts the money can land in; leave out to hide the field (first setup step). */
  locations?: { id: string; name: string; currency: string }[];
  currencyLocked?: boolean;
  homeCurrency: string;
  /** "Sets the USD spending week" is shown as a checkbox card when editing. */
  onSubmit: (input: IncomeSourceInput) => void;
}

function sentenceAbout(cadence: Cadence, anchorDate: string): string {
  if (!isIsoDate(anchorDate)) return '';
  const next = [1, 2].map((n) => formatDate(periodStart(cadence, anchorDate, n)));
  return `Later periods follow from this: ${next.join(', ')}…`;
}

function reminderText(cadence: Cadence, anchorDate: string): string {
  if (!isIsoDate(anchorDate)) return '';
  const day = Number(anchorDate.slice(8));
  const ordinal = `${day}${day % 10 === 1 && day !== 11 ? 'st' : day % 10 === 2 && day !== 12 ? 'nd' : day % 10 === 3 && day !== 13 ? 'rd' : 'th'}`;
  const weekday = WEEKDAYS[((new Date(`${anchorDate}T00:00:00Z`).getUTCDay() + 6) % 7) as number];
  const when = {
    weekly: `every ${weekday}`,
    biweekly: `every other ${weekday}`,
    monthly: `on the ${ordinal} of each month`,
    yearly: `on ${formatDate(anchorDate)} each year`,
  }[cadence];
  return `You'll get a "Log & allocate" reminder ${when}.`;
}

export function IncomeForm({ id, initial, locations, currencyLocked, homeCurrency, onSubmit }: IncomeFormProps) {
  const currency = initial?.currency ?? homeCurrency;
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: initial?.name ?? '',
      currency,
      defaultLocationId: initial?.defaultLocationId ?? '',
      cadence: initial?.cadence ?? 'weekly',
      anchorDate: initial?.anchorDate ?? today(),
      arrival: initial?.arrival ?? 'fixed',
      minExpected: centsToInput(initial?.minExpectedCents ?? null, currency),
      isSpendingPeriodSource: initial?.isSpendingPeriodSource ?? false,
    },
  });
  const { register, control, watch, formState } = form;
  const errors = formState.errors;
  const values = watch();
  const landing = (locations ?? []).filter((l) => l.currency === values.currency);

  const submit = form.handleSubmit((v) =>
    onSubmit({
      name: v.name,
      currency: v.currency,
      cadence: v.cadence,
      anchorDate: v.anchorDate,
      arrival: v.arrival,
      minExpectedCents: parseMoney(v.minExpected, v.currency) as number,
      isSpendingPeriodSource: v.isSpendingPeriodSource,
      ...(locations ? { defaultLocationId: v.defaultLocationId || null } : {}),
    }),
  );

  return (
    <form id={id} onSubmit={submit} noValidate className="flex flex-col gap-5">
      <Field label="Name" htmlFor={`${id}-name`} error={errors.name?.message}>
        <Input id={`${id}-name`} placeholder="Weekly paycheck" aria-invalid={!!errors.name} {...register('name')} />
      </Field>

      <div className="grid grid-cols-2 gap-3">
        <Field label="Currency" htmlFor={`${id}-currency`}>
          {currencyLocked ? (
            <LockedValue id={`${id}-currency`} label="Currency" value={values.currency} />
          ) : (
            <NativeSelect id={`${id}-currency`} {...register('currency')}>
              {CURRENCIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </NativeSelect>
          )}
        </Field>
        {locations && (
          <Field label="Usually lands in" htmlFor={`${id}-landing`}>
            <NativeSelect id={`${id}-landing`} {...register('defaultLocationId')}>
              <option value="">Choose later</option>
              {landing.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </NativeSelect>
          </Field>
        )}
      </div>

      <Field label={<span id={`${id}-cadence-label`}>Plan it every</span>}>
        <Controller
          control={control}
          name="cadence"
          render={({ field }) => (
            <Segmented id={`${id}-cadence`} value={field.value} onChange={field.onChange} options={CADENCE_OPTIONS} />
          )}
        />
      </Field>

      <Field
        label="First planning date"
        htmlFor={`${id}-anchor`}
        error={errors.anchorDate?.message}
        hint={sentenceAbout(values.cadence, values.anchorDate)}
      >
        <Input id={`${id}-anchor`} type="date" aria-invalid={!!errors.anchorDate} {...register('anchorDate')} />
      </Field>

      <Field label="When does the money arrive?">
        <Controller
          control={control}
          name="arrival"
          render={({ field }) => (
            <ChoiceCards
              label="When does the money arrive?"
              value={field.value}
              onChange={field.onChange}
              options={[
                { value: 'fixed', label: 'On schedule', description: 'Same day each period' },
                { value: 'irregular', label: 'Irregularly', description: 'Early, late or in parts' },
              ]}
            />
          )}
        />
      </Field>

      <Field
        label={`Least you expect each ${periodNoun(values.cadence)}`}
        htmlFor={`${id}-min`}
        error={errors.minExpected?.message}
        hint="Allocations are planned on this amount. Anything above it goes wherever you direct it."
      >
        <MoneyInput
          id={`${id}-min`}
          placeholder="0.00"
          className="text-xl font-semibold"
          aria-invalid={!!errors.minExpected}
          {...register('minExpected')}
        />
      </Field>

      <Controller
        control={control}
        name="isSpendingPeriodSource"
        render={({ field }) => (
          <label
            htmlFor={`${id}-spending`}
            className="flex cursor-pointer items-center gap-4 rounded-xl border bg-card p-4 has-focus-visible:ring-2 has-focus-visible:ring-ring"
          >
            <span className="flex flex-1 flex-col gap-0.5">
              <span className="text-base font-semibold">Sets the {values.currency} spending week</span>
              <span className="text-sm text-muted-foreground">
                Each allocation of this income closes last {periodNoun(values.cadence)}'s spending money and starts a
                new one
              </span>
            </span>
            <Checkbox
              id={`${id}-spending`}
              checked={field.value}
              onCheckedChange={(checked) => field.onChange(checked === true)}
            />
          </label>
        )}
      />

      <Note>{reminderText(values.cadence, values.anchorDate)} Next, pick the subsections this income funds.</Note>
    </form>
  );
}
