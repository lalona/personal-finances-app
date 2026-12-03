/**
 * The account form, shared by NewAccount, the second setup step and EditAccount. Editing has no
 * opening balance, and the type and currency are locked once the account has entries.
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { parseMoney } from '@sfa/core';
import { Banknote, CreditCard, Ellipsis, Landmark } from 'lucide-react';
import { RadioGroup as RadioGroupPrimitive } from 'radix-ui';
import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import { Field, MoneyInput, NativeSelect, Segmented } from '@/components/form';
import { Note } from '@/components/screen';
import { Input } from '@/components/ui/input';
import type { LocationRow, NewLocation } from '@/db/repo';
import { CURRENCIES, centsToInput, formatAmount } from '@/lib/format';
import { cn } from '@/lib/utils';

const KINDS = [
  { value: 'bank', label: 'Bank', icon: Landmark },
  { value: 'cash', label: 'Cash', icon: Banknote },
  { value: 'credit_card', label: 'Card', icon: CreditCard },
  { value: 'other', label: 'Other', icon: Ellipsis },
] as const;

const schema = z
  .object({
    kind: z.enum(['bank', 'cash', 'credit_card', 'other']),
    name: z.string().trim().min(1, 'Give the account a name'),
    currency: z.string().regex(/^[A-Z]{3}$/),
    balance: z.string(),
    cap: z.string(),
    payoffWeeks: z.enum(['1', '2', '3', '4']),
    prepay: z.string(),
  })
  .superRefine((v, ctx) => {
    const check = (field: 'balance' | 'cap' | 'prepay', optional: boolean, allowNegative: boolean) => {
      if (optional && v[field].trim() === '') return;
      const cents = parseMoney(v[field], v.currency);
      if (cents === null || (!allowNegative && cents < 0)) {
        ctx.addIssue({ code: 'custom', path: [field], message: 'Enter an amount, like 100.00' });
      }
    };
    const isCard = v.kind === 'credit_card';
    check('balance', true, !isCard);
    if (isCard) {
      check('cap', true, false);
      check('prepay', true, false);
    }
  });

type Values = z.infer<typeof schema>;

export function AccountForm({
  id,
  homeCurrency,
  initial,
  locked = false,
  onSubmit,
}: {
  id: string;
  homeCurrency: string;
  /** Editing this account: no opening balance. */
  initial?: LocationRow;
  /** Type and currency can't change (the account has entries). */
  locked?: boolean;
  onSubmit: (input: NewLocation) => void;
}) {
  const money = (cents: number | null, currency: string) => (cents === null ? '' : centsToInput(cents, currency));
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: initial
      ? {
          kind: initial.kind,
          name: initial.name,
          currency: initial.currency,
          balance: '',
          cap: money(initial.selfCapCents, initial.currency),
          payoffWeeks: String(initial.payoffWeeks ?? 3) as Values['payoffWeeks'],
          prepay: money(initial.prepayCents, initial.currency),
        }
      : {
          kind: 'bank',
          name: '',
          currency: homeCurrency,
          balance: '',
          cap: '',
          payoffWeeks: '3',
          prepay: '',
        },
  });
  const { register, control, watch, formState } = form;
  const errors = formState.errors;
  const v = watch();
  const isCard = v.kind === 'credit_card';
  const amount = (text: string) => (text.trim() === '' ? 0 : (parseMoney(text, v.currency) ?? 0));

  const submit = form.handleSubmit((values) => {
    const balance = amount(values.balance);
    onSubmit({
      name: values.name,
      currency: values.currency,
      kind: values.kind,
      // A card's "owed right now" is a negative balance.
      openingBalanceCents: isCard ? -balance : balance,
      ...(isCard
        ? {
            selfCapCents: values.cap.trim() ? amount(values.cap) : null,
            payoffWeeks: Number(values.payoffWeeks),
            prepayCents: values.prepay.trim() ? amount(values.prepay) : null,
          }
        : {}),
    });
  });

  const prepay = amount(v.prepay);
  const cap = amount(v.cap);
  const show = (cents: number) => formatAmount(cents, v.currency, homeCurrency);

  return (
    <form id={id} onSubmit={submit} noValidate className="flex flex-col gap-5">
      <Field label="Type">
        <Controller
          control={control}
          name="kind"
          render={({ field }) => (
            <RadioGroupPrimitive.Root
              aria-label="Type"
              disabled={locked}
              value={field.value}
              onValueChange={field.onChange}
              className="grid grid-cols-4 gap-2"
            >
              {KINDS.map(({ value, label, icon: Icon }) => (
                <RadioGroupPrimitive.Item
                  key={value}
                  value={value}
                  className={cn(
                    'flex min-h-20 flex-col items-center justify-center gap-1 rounded-xl border border-input bg-card text-sm outline-none disabled:opacity-60',
                    'focus-visible:ring-2 focus-visible:ring-ring data-[state=checked]:border-2 data-[state=checked]:border-primary data-[state=checked]:bg-primary-soft',
                  )}
                >
                  <Icon className="size-5" aria-hidden />
                  {label}
                </RadioGroupPrimitive.Item>
              ))}
            </RadioGroupPrimitive.Root>
          )}
        />
      </Field>

      <Field label="Name" htmlFor={`${id}-name`} error={errors.name?.message}>
        <Input
          id={`${id}-name`}
          placeholder={isCard ? 'Visa' : 'Checking'}
          aria-invalid={!!errors.name}
          {...register('name')}
        />
      </Field>

      <div className="grid grid-cols-2 gap-3">
        <Field label="Currency" htmlFor={`${id}-currency`}>
          {locked ? (
            // Not registered: the value stays the default one (React Hook Form drops disabled fields).
            <Input id={`${id}-currency`} readOnly value={v.currency} />
          ) : (
            <NativeSelect id={`${id}-currency`} {...register('currency')}>
              {CURRENCIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </NativeSelect>
          )}
        </Field>
        {!initial && (
          <Field
            label={isCard ? 'Owed right now' : 'Balance right now'}
            htmlFor={`${id}-balance`}
            error={errors.balance?.message}
          >
            <MoneyInput
              id={`${id}-balance`}
              placeholder="0.00"
              aria-invalid={!!errors.balance}
              {...register('balance')}
            />
          </Field>
        )}
      </div>
      {initial ? (
        locked && (
          <p className="-mt-3 text-sm text-muted-foreground">
            The type and currency can't change once the account has entries.
          </p>
        )
      ) : (
        <p className="-mt-3 text-sm text-muted-foreground">
          Saved as the {isCard ? "card's" : "account's"} opening balance in Unassigned, so your books balance from day
          one. It never counts as spending or income.
        </p>
      )}

      {isCard && (
        <section aria-labelledby={`${id}-limit`} className="flex flex-col gap-4 rounded-2xl border bg-card p-5">
          <h2 id={`${id}-limit`} className="text-lg font-semibold">
            Your own limit
          </h2>
          <Field label="Cap (below the bank's limit)" htmlFor={`${id}-cap`} error={errors.cap?.message}>
            <MoneyInput id={`${id}-cap`} placeholder="300.00" aria-invalid={!!errors.cap} {...register('cap')} />
          </Field>
          <Field label={<span id={`${id}-payoff-label`}>Pay it off within</span>}>
            <Controller
              control={control}
              name="payoffWeeks"
              render={({ field }) => (
                <Segmented
                  id={`${id}-payoff`}
                  value={field.value}
                  onChange={field.onChange}
                  options={['1', '2', '3', '4'].map((n) => ({
                    value: n as Values['payoffWeeks'],
                    label: `${n} wk${n === '1' ? '' : 's'}`,
                  }))}
                />
              )}
            />
          </Field>
          <Field label="Prepay each week from spending money" htmlFor={`${id}-prepay`} error={errors.prepay?.message}>
            <MoneyInput
              id={`${id}-prepay`}
              placeholder="100.00"
              aria-invalid={!!errors.prepay}
              {...register('prepay')}
            />
          </Field>
          {prepay > 0 && (
            <Note>
              Card spends up to <strong>{show(prepay)} a week</strong> are already paid for. Past that, they're borrowed
              from next week's spending money{cap > 0 ? `, up to your ${show(cap)} cap` : ''}. Bills on this card still
              pay from their own subsection.
            </Note>
          )}
        </section>
      )}
    </form>
  );
}
