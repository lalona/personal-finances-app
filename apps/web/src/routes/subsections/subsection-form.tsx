/**
 * The subsection form, shared by NewSubsection, EditSubsection and the third setup step.
 * Shows what the plan works out to per period of the funding income as you type.
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { isIsoDate, PlanError, type PlanSubsection, parseMoney, plannedContribution } from '@sfa/core';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import { ChoiceCards, Field, LockedValue, MoneyInput, NativeSelect, Segmented } from '@/components/form';
import { Note } from '@/components/screen';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import {
  getKeptIn,
  getKeptInChoices,
  type IncomeSourceRow,
  type KeptInChoice,
  type PlanOverview,
  type SubsectionInput,
  type SubsectionRow,
} from '@/db/repo';
import { CADENCE_OPTIONS, CURRENCIES, centsToInput, formatAmount, periodNoun } from '@/lib/format';
import { previewContext } from '@/lib/plan-preview';

const PLAN_OPTIONS = [
  { value: 'recurring', label: 'Repeats' },
  { value: 'dated', label: 'By a date' },
  { value: 'line_items', label: 'From bills' },
] as const;

const schema = z
  .object({
    name: z.string().trim().min(1, 'Give it a name'),
    role: z.enum(['obligatory', 'goal']),
    behavior: z.enum(['accumulating', 'pass_through']),
    currency: z.string().regex(/^[A-Z]{3}$/),
    fundedBy: z.string(),
    planKind: z.enum(['recurring', 'dated', 'line_items']),
    amount: z.string(),
    cadence: z.enum(['weekly', 'biweekly', 'monthly', 'yearly']),
    nextDueDate: z.string(),
    target: z.string(),
    targetDate: z.string(),
    paymentCurrency: z.string(),
    alreadySaved: z.string(),
  })
  .superRefine((v, ctx) => {
    const money = (field: 'amount' | 'target' | 'alreadySaved', currency: string, required: boolean) => {
      if (!required && v[field].trim() === '') return null;
      const cents = parseMoney(v[field], currency);
      if (cents === null || cents < 0 || (required && cents === 0)) {
        ctx.addIssue({ code: 'custom', path: [field], message: 'Enter an amount, like 400.00' });
      }
      return cents;
    };
    if (v.planKind === 'recurring') {
      money('amount', v.paymentCurrency, true);
      if (v.cadence === 'yearly' && !isIsoDate(v.nextDueDate)) {
        ctx.addIssue({ code: 'custom', path: ['nextDueDate'], message: 'A yearly plan needs its next due date' });
      }
    }
    if (v.planKind === 'dated') {
      money('target', v.currency, true);
      if (!isIsoDate(v.targetDate)) ctx.addIssue({ code: 'custom', path: ['targetDate'], message: 'Choose the date' });
    }
    money('alreadySaved', v.currency, false);
  });

type Values = z.infer<typeof schema>;

export type SubsectionFormResult = SubsectionInput & { startingBalanceCents?: number };

/** Form values → repository input. Exported for the edit screen's "changes the plan" preview. */
function toInput(v: Values): SubsectionFormResult {
  const cents = (text: string, currency: string) => (text.trim() ? (parseMoney(text, currency) ?? 0) : 0);
  return {
    name: v.name,
    currency: v.currency,
    role: v.role,
    behavior: v.behavior,
    fundedByIncomeSourceId: v.fundedBy || null,
    planKind: v.planKind,
    amountCents: v.planKind === 'recurring' ? cents(v.amount, v.paymentCurrency) : null,
    cadence: v.planKind === 'recurring' ? v.cadence : null,
    nextDueDate: v.planKind === 'recurring' && v.nextDueDate ? v.nextDueDate : null,
    targetCents: v.planKind === 'dated' ? cents(v.target, v.currency) : null,
    targetDate: v.planKind === 'dated' ? v.targetDate : null,
    paymentCurrency: v.planKind === 'recurring' ? v.paymentCurrency : v.currency,
    startingBalanceCents: cents(v.alreadySaved, v.currency),
  };
}

export function SubsectionForm({
  id,
  initial,
  mode,
  incomes,
  plan,
  currencyLocked,
  balanceCents = 0,
  unassignedCents,
  onSubmit,
}: {
  id: string;
  initial?: Partial<SubsectionRow>;
  mode: 'new' | 'edit';
  incomes: IncomeSourceRow[];
  plan: PlanOverview;
  currencyLocked?: boolean;
  /** Current balance (edit), for the plan preview. */
  balanceCents?: number;
  /** Unassigned money available in each currency, for the "Already saved" hint. */
  unassignedCents?: (currency: string) => number;
  onSubmit: (input: SubsectionFormResult) => void;
}) {
  const home = plan.homeCurrency;
  const currency = initial?.currency ?? home;
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: initial?.name ?? '',
      role: initial?.role === 'goal' ? 'goal' : 'obligatory',
      behavior: initial?.behavior ?? 'accumulating',
      currency,
      fundedBy: initial?.fundedByIncomeSourceId ?? incomes.find((i) => i.currency === currency)?.id ?? '',
      planKind: initial?.planKind && initial.planKind !== 'none' ? initial.planKind : 'recurring',
      amount: centsToInput(initial?.amountCents ?? null, initial?.paymentCurrency ?? currency),
      cadence: initial?.cadence ?? 'monthly',
      nextDueDate: initial?.nextDueDate ?? '',
      target: centsToInput(initial?.targetCents ?? null, currency),
      targetDate: initial?.targetDate ?? '',
      paymentCurrency: initial?.paymentCurrency ?? currency,
      alreadySaved: '',
    },
  });
  const { register, control, watch, formState, setValue } = form;
  const errors = formState.errors;
  const v = watch();
  const funders = incomes.filter((i) => i.currency === v.currency && !i.archivedAt);
  const kept = useKeptIn(
    initial?.id ?? null,
    v.currency,
    incomes.find((i) => i.id === v.fundedBy)?.defaultLocationId ?? null,
  );

  // The plan preview, with the same math the allocation uses.
  const preview = (() => {
    const input = toInput(v);
    const { ctx, cadence, income } = previewContext(plan, input.fundedByIncomeSourceId);
    const existing = [...plan.incomes.flatMap((i) => i.subsections), ...plan.byHand].find(
      (s) => s.subsection.id === initial?.id,
    );
    const asPlan: PlanSubsection = {
      currency: input.currency,
      planKind: input.planKind ?? 'none',
      amountCents: input.amountCents ?? null,
      cadence: input.cadence ?? null,
      nextDueDate: input.nextDueDate ?? null,
      targetCents: input.targetCents ?? null,
      targetDate: input.targetDate ?? null,
      startDate: initial?.startDate ?? null,
      paymentCurrency: input.paymentCurrency ?? input.currency,
      lineItems: existing?.lineItems ?? [],
    };
    const balance = mode === 'edit' ? balanceCents : (input.startingBalanceCents ?? 0);
    try {
      const cents = plannedContribution(asPlan, balance, ctx);
      const position = income
        ? mode === 'new' || income.source.id !== initial?.fundedByIncomeSourceId
          ? income.subsections.length + 1
          : income.subsections.findIndex((s) => s.subsection.id === initial?.id) + 1 || income.subsections.length
        : null;
      const last = income?.subsections.filter((s) => s.subsection.id !== initial?.id).at(-1);
      return {
        cents,
        cadence,
        income,
        position,
        after: mode === 'new' ? last?.subsection.name : undefined,
        before: existing?.contributionCents,
      };
    } catch (error) {
      if (error instanceof PlanError) return { error: error.message };
      return null;
    }
  })();

  const show = (cents: number) => formatAmount(cents, v.currency, home);
  const unassigned = unassignedCents?.(v.currency);

  return (
    <form
      id={id}
      onSubmit={form.handleSubmit((values) =>
        onSubmit({
          ...toInput(values),
          ...(kept.show && kept.main ? { mainLocationId: kept.main, otherLocationIds: kept.others } : {}),
        }),
      )}
      noValidate
      className="flex flex-col gap-5"
    >
      <Field label="Name" htmlFor={`${id}-name`} error={errors.name?.message}>
        <Input id={`${id}-name`} placeholder="Car insurance" aria-invalid={!!errors.name} {...register('name')} />
      </Field>

      <Field label="What kind?">
        <Controller
          control={control}
          name="role"
          render={({ field }) => (
            <ChoiceCards
              label="What kind?"
              value={field.value}
              onChange={field.onChange}
              options={[
                { value: 'obligatory', label: 'Bill', description: 'Required, funded first' },
                { value: 'goal', label: 'Goal', description: 'Savings or a planned treat' },
              ]}
            />
          )}
        />
      </Field>

      <Field label="Each cycle, the money…">
        <Controller
          control={control}
          name="behavior"
          render={({ field }) => (
            <ChoiceCards
              label="Each cycle, the money…"
              columns={1}
              value={field.value}
              onChange={field.onChange}
              options={[
                {
                  value: 'accumulating',
                  label: 'Builds up',
                  description: 'Saves toward the next payment and keeps any surplus',
                },
                {
                  value: 'pass_through',
                  label: 'Is paid out every time',
                  description: 'Like an allowance or card spending',
                },
              ]}
            />
          )}
        />
      </Field>

      <div className="grid grid-cols-2 gap-3">
        <Field
          label="Currency"
          htmlFor={`${id}-currency`}
          hint={currencyLocked ? 'Fixed once money has moved in.' : undefined}
        >
          {currencyLocked ? (
            <LockedValue id={`${id}-currency`} label="Currency" value={v.currency} />
          ) : (
            <NativeSelect
              id={`${id}-currency`}
              {...register('currency', {
                onChange: (e) => {
                  setValue('paymentCurrency', e.target.value);
                  setValue('fundedBy', incomes.find((i) => i.currency === e.target.value)?.id ?? '');
                },
              })}
            >
              {CURRENCIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </NativeSelect>
          )}
        </Field>
        <Field label="Funded by" htmlFor={`${id}-funded`}>
          <NativeSelect id={`${id}-funded`} {...register('fundedBy')}>
            {funders.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name}
              </option>
            ))}
            <option value="">By hand</option>
          </NativeSelect>
        </Field>
      </div>

      <Field label={<span id={`${id}-plan-label`}>Plan</span>}>
        <Controller
          control={control}
          name="planKind"
          render={({ field }) => (
            <Segmented id={`${id}-plan`} value={field.value} onChange={field.onChange} options={PLAN_OPTIONS} />
          )}
        />
      </Field>

      {v.planKind === 'recurring' && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Amount" htmlFor={`${id}-amount`} error={errors.amount?.message}>
              <MoneyInput
                id={`${id}-amount`}
                placeholder="0.00"
                aria-invalid={!!errors.amount}
                {...register('amount')}
              />
            </Field>
            <Field label="Every" htmlFor={`${id}-cadence`}>
              <NativeSelect id={`${id}-cadence`} {...register('cadence')}>
                {CADENCE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          </div>
          <Field
            label="Next due"
            htmlFor={`${id}-due`}
            error={errors.nextDueDate?.message}
            hint={
              v.cadence === 'yearly'
                ? 'Saved for by then.'
                : 'Optional. Shows it in "Due now" and checks it is on track.'
            }
          >
            <Input id={`${id}-due`} type="date" aria-invalid={!!errors.nextDueDate} {...register('nextDueDate')} />
          </Field>
        </>
      )}

      {v.planKind === 'dated' && (
        <div className="grid grid-cols-2 gap-3">
          <Field label="Target" htmlFor={`${id}-target`} error={errors.target?.message}>
            <MoneyInput id={`${id}-target`} placeholder="0.00" aria-invalid={!!errors.target} {...register('target')} />
          </Field>
          <Field label="By" htmlFor={`${id}-by`} error={errors.targetDate?.message}>
            <Input id={`${id}-by`} type="date" aria-invalid={!!errors.targetDate} {...register('targetDate')} />
          </Field>
        </div>
      )}

      {v.planKind === 'line_items' && (
        <Note tone="neutral">
          The plan is the sum of its bills. {mode === 'new' ? 'Add them from its page once it is created.' : ''}
        </Note>
      )}

      {preview && 'error' in preview ? (
        <Note tone="warning">{preview.error}</Note>
      ) : preview && preview.cents > 0 ? (
        <Note>
          {mode === 'edit' && preview.before !== undefined && preview.before !== preview.cents ? (
            <>
              This changes the plan from <strong>{show(preview.before)}</strong> to{' '}
              <strong>
                {show(preview.cents)} a {periodNoun(preview.cadence)}
              </strong>
              , starting with the next {preview.income ? 'allocation' : 'week'}.
            </>
          ) : (
            <>
              That's{' '}
              <strong>
                {show(preview.cents)} a {periodNoun(preview.cadence)}
              </strong>{' '}
              {preview.income ? (
                <>
                  from your {preview.income.source.name.toLowerCase()}
                  {preview.position ? (
                    <>
                      , funded {preview.after ? `after ${preview.after} ` : ''}({ordinal(preview.position)} of{' '}
                      {Math.max(preview.position, preview.income.subsections.length + (mode === 'new' ? 1 : 0))})
                    </>
                  ) : null}
                  .
                </>
              ) : (
                'that you add by hand.'
              )}
            </>
          )}
        </Note>
      ) : null}

      {v.planKind === 'recurring' && (
        <details className="group border-t pt-4">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between text-base">
            Charged in another currency?
            <ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden />
          </summary>
          <Field
            label="Charged in"
            htmlFor={`${id}-pay-currency`}
            className="mt-3"
            hint="Converted at the planning rate."
          >
            <NativeSelect id={`${id}-pay-currency`} {...register('paymentCurrency')}>
              {CURRENCIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </NativeSelect>
          </Field>
        </details>
      )}

      {mode === 'new' && v.behavior === 'accumulating' && (
        <Field
          label="Already saved for this"
          htmlFor={`${id}-saved`}
          error={errors.alreadySaved?.message}
          hint={`Optional. Moved from Unassigned${unassigned !== undefined ? ` (${show(unassigned)} available)` : ''} as a starting balance, not this week's allocation.`}
        >
          <MoneyInput id={`${id}-saved`} placeholder="0.00" {...register('alreadySaved')} />
        </Field>
      )}
      {kept.show && <KeptInSection id={id} kept={kept} currency={v.currency} home={home} />}
    </form>
  );
}

function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${s}`;
}

type KeptInState = ReturnType<typeof useKeptIn>;

/**
 * Where the subsection keeps its money (EditKeptIn). Offered when its currency has more than
 * one account; a new subsection starts with the default (where its income lands).
 */
function useKeptIn(subsectionId: string | null, currency: string, landingId: string | null) {
  const choices = useQuery({
    queryKey: ['kept-in-choices', currency, subsectionId],
    queryFn: () => getKeptInChoices(currency, subsectionId),
  });
  const current = useQuery({
    queryKey: ['kept-in', subsectionId],
    enabled: !!subsectionId,
    queryFn: () => getKeptIn(subsectionId as string),
  });
  const [main, setMain] = useState<string | null>(null);
  const [others, setOthers] = useState<string[]>([]);
  const list: KeptInChoice[] = choices.data ?? [];
  useEffect(() => {
    if (current.data) {
      setMain(current.data.mainLocationId);
      setOthers([...current.data.otherLocationIds]);
    }
  }, [current.data]);
  // A new subsection (or a changed currency) starts with the default main account.
  const valid = main && list.some((c) => c.locationId === main) ? main : null;
  const fallback =
    list.find((c) => c.locationId === landingId) ??
    list.find((c) => c.kind === 'bank') ??
    list.find((c) => c.kind !== 'credit_card');
  return {
    show: list.length > 1,
    choices: list,
    main: valid ?? fallback?.locationId ?? null,
    others: others.filter((o) => o !== (valid ?? fallback?.locationId) && list.some((c) => c.locationId === o)),
    setMain,
    toggleOther: (locationId: string) =>
      setOthers((prev) => (prev.includes(locationId) ? prev.filter((x) => x !== locationId) : [...prev, locationId])),
  };
}

function KeptInSection({
  id,
  kept,
  currency,
  home,
}: {
  id: string;
  kept: KeptInState;
  currency: string;
  home: string;
}) {
  const show = (cents: number) => formatAmount(cents, currency, home);
  const others = kept.choices.filter((c) => c.locationId !== kept.main);
  return (
    <section id="kept-in" aria-labelledby={`${id}-kept-in`} className="flex flex-col gap-3">
      <h2 id={`${id}-kept-in`} className="text-sm font-semibold tracking-wide text-muted-foreground uppercase">
        Kept in
      </h2>
      <p className="text-sm text-muted-foreground">
        Where this money should end up. New money is suggested to move here, and bills are paid from here by default.
      </p>
      <ChoiceCards
        label="Kept in"
        columns={1}
        value={kept.main}
        onChange={(v) => kept.setMain(v)}
        options={kept.choices.map((c) => ({
          value: c.locationId,
          label: c.name,
          description: `${currency} · ${c.isLanding ? 'paycheck lands here' : show(c.balanceCents)}`,
        }))}
      />
      {others.length > 0 && (
        <>
          <h3 className="text-sm font-semibold tracking-wide text-muted-foreground uppercase">Also keep money in</h3>
          <p className="text-sm text-muted-foreground">Money here is fine where it is: no suggested moves.</p>
          <ul className="divide-y rounded-2xl border bg-card">
            {others.map((c) => (
              <li key={c.locationId}>
                <label
                  htmlFor={`also-kept-${c.locationId}`}
                  className="flex min-h-14 cursor-pointer items-center gap-4 px-5 py-3"
                >
                  <Checkbox
                    id={`also-kept-${c.locationId}`}
                    checked={kept.others.includes(c.locationId)}
                    onCheckedChange={() => kept.toggleOther(c.locationId)}
                  />
                  <span className="flex flex-col">
                    <span className="text-base font-semibold">{c.name}</span>
                    <span className="text-sm text-muted-foreground">{show(c.shareCents)} there now</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
      <Note tone="neutral">
        Changing the main account doesn't move money. The app will suggest moving what's in other accounts.
      </Note>
    </section>
  );
}
