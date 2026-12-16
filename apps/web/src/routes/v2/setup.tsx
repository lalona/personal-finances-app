/** v2 first run: currency, first account, weekly spending and the day weeks start. */
import { zodResolver } from '@hookform/resolvers/zod';
import { parseMoney } from '@sfa/core';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { Navigate, useNavigate } from 'react-router';
import { z } from 'zod';
import { Field, MoneyInput, NativeSelect, SaveError, Segmented } from '@/components/form';
import { BottomBar, Page } from '@/components/screen';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { setUp } from '@/db-v2/repo';
import { CURRENCIES } from '@/lib/format';
import { useSave } from '@/lib/queries';
import { useV2Household } from '@/lib/v2-queries';
import { V2RestoreDialog } from './backup';
import { V2SetupFromDrive } from './sync';

export const DAYS_FROM_SUNDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

const schema = z
  .object({
    currency: z.string().regex(/^[A-Z]{3}$/),
    accountName: z.string().trim().min(1, 'Give the account a name'),
    accountKind: z.enum(['checking', 'savings', 'cash', 'credit_card']),
    weekly: z.string(),
    weekStartsOn: z.string(),
  })
  .superRefine((v, ctx) => {
    if (v.weekly.trim() === '') return;
    const cents = parseMoney(v.weekly, v.currency);
    if (cents === null || cents <= 0)
      ctx.addIssue({ code: 'custom', path: ['weekly'], message: 'Enter an amount, like 200.00' });
  });

type Values = z.infer<typeof schema>;

export function V2SetupPage() {
  const navigate = useNavigate();
  const household = useV2Household();
  const [restoring, setRestoring] = useState(false);
  const save = useSave((v: Values) =>
    setUp({
      name: 'Home',
      homeCurrency: v.currency,
      weekStartsOn: Number(v.weekStartsOn),
      firstLocation: { name: v.accountName, kind: v.accountKind },
      weeklySpending: v.weekly.trim() === '' ? null : parseMoney(v.weekly, v.currency),
    }),
  );
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { currency: 'USD', accountName: '', accountKind: 'checking', weekly: '', weekStartsOn: '5' },
  });
  if (household.data) return <Navigate to="/v2" replace />;
  const errors = form.formState.errors;
  return (
    <>
      <Page className="pt-7">
        <header className="flex flex-col gap-2">
          <h1 className="font-display text-2xl font-semibold">Welcome to the new version</h1>
          <p className="text-base text-muted-foreground">
            Money sits in locations (your accounts) and buckets (what it's for). Start with one account; you can add
            more later.
          </p>
        </header>
        <form
          id="v2-setup"
          className="flex flex-col gap-5"
          onSubmit={form.handleSubmit((v) => save.mutate(v, { onSuccess: () => navigate('/v2') }))}
        >
          <Field label="Main currency" htmlFor="currency">
            <NativeSelect id="currency" {...form.register('currency')}>
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Your first account" htmlFor="account-name" error={errors.accountName?.message}>
            <Input id="account-name" placeholder="Checking" {...form.register('accountName')} />
          </Field>
          <Field label="Type" htmlFor="account-kind">
            <Controller
              control={form.control}
              name="accountKind"
              render={({ field }) => (
                <Segmented
                  label="Type"
                  value={field.value}
                  onChange={field.onChange}
                  options={[
                    { value: 'checking', label: 'Checking' },
                    { value: 'savings', label: 'Savings' },
                    { value: 'cash', label: 'Cash' },
                    { value: 'credit_card', label: 'Card' },
                  ]}
                />
              )}
            />
          </Field>
          <Field
            label="Weekly spending · optional"
            htmlFor="weekly"
            hint="What you plan to spend each week. Home shows what's left of it."
            error={errors.weekly?.message}
          >
            <MoneyInput id="weekly" placeholder="200.00" {...form.register('weekly')} />
          </Field>
          <Field label="Weeks start on" htmlFor="week-start">
            <NativeSelect id="week-start" {...form.register('weekStartsOn')}>
              {DAYS_FROM_SUNDAY.map((d, i) => (
                <option key={d} value={String(i)}>
                  {d}
                </option>
              ))}
            </NativeSelect>
          </Field>
        </form>
        <SaveError error={save.error} />
        <V2SetupFromDrive />
        <Button type="button" variant="ghost" className="text-primary" onClick={() => setRestoring(true)}>
          Restore a backup of the new version instead
        </Button>
        {restoring && <V2RestoreDialog onClose={() => setRestoring(false)} onRestored={() => navigate('/v2')} />}
      </Page>
      <BottomBar>
        <Button type="submit" form="v2-setup" className="flex-1" disabled={save.isPending}>
          Start
        </Button>
      </BottomBar>
    </>
  );
}
