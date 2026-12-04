/**
 * Add or remove money (M15, `/subsections/move`): move money between any two subsections or
 * pools (spending money, Unassigned, Corrections) inside one account. Only whose money it is
 * changes; the account's balance stays the same. Query: `account`, `subsection` (put in From
 * when it has money there, else in To), `from`, `to`, `amount` (cents).
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { parseMoney } from '@sfa/core';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpDown } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useForm } from 'react-hook-form';
import { useNavigate, useSearchParams } from 'react-router';
import { z } from 'zod';
import { Field, MoneyInput, NativeSelect, SaveError } from '@/components/form';
import { BottomBar, FormHeader, LoadError, Loading, Note, Page } from '@/components/screen';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { type Bucket, getBuckets, moveBetweenSubsections } from '@/db/repo';
import { centsToInput, formatAmount } from '@/lib/format';
import { useAccounts, useHousehold, useMainAccounts, useSave } from '@/lib/queries';

const schema = z
  .object({
    account: z.string().min(1, 'Choose an account'),
    from: z.string().min(1, 'Choose where the money comes from'),
    to: z.string().min(1, 'Choose where the money goes'),
    amount: z.string(),
    note: z.string().max(120, 'Keep the note under 120 characters'),
  })
  .refine((v) => !v.from || v.from !== v.to, { path: ['to'], message: 'Choose a different subsection' });
type Values = z.infer<typeof schema>;

export function MoveBetweenPage() {
  const [params] = useSearchParams();
  const household = useHousehold();
  const accounts = useAccounts();
  const mains = useMainAccounts();
  const error = household.error ?? accounts.error ?? mains.error;
  if (error) return <LoadError error={error} />;
  if (!household.data || !accounts.data || !mains.data) return <Loading />;
  const usable = accounts.data;
  // The account from the link, else the subsection's main account, else the first one.
  const subsectionMain = mains.data[params.get('subsection') ?? ''];
  const initialAccount =
    usable.find((a) => a.id === params.get('account'))?.id ??
    usable.find((a) => a.id === subsectionMain)?.id ??
    usable[0]?.id ??
    '';
  return <MoveForm home={household.data.homeCurrency} accounts={usable} initialAccount={initialAccount} />;
}

function MoveForm({
  home,
  accounts,
  initialAccount,
}: {
  home: string;
  accounts: { id: string; name: string; currency: string }[];
  initialAccount: string;
}) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { account: initialAccount, from: '', to: '', amount: '', note: '' },
  });
  const v = form.watch();
  const account = accounts.find((a) => a.id === v.account);
  const buckets = useQuery({
    queryKey: ['buckets', v.account],
    queryFn: () => getBuckets(v.account),
    enabled: !!v.account,
  });

  // Pre-fill once from the link that opened the screen.
  const prefilled = useRef(false);
  const { setValue } = form;
  useEffect(() => {
    if (prefilled.current || !buckets.data || buckets.data.account.id !== initialAccount) return;
    prefilled.current = true;
    const list = buckets.data.buckets;
    const has = (id: string | null) => !!id && list.some((b) => b.subsectionId === id);
    const sub = params.get('subsection');
    if (has(sub)) {
      const hereCents = list.find((b) => b.subsectionId === sub)?.hereCents ?? 0;
      setValue(hereCents > 0 ? 'from' : 'to', sub as string);
    }
    if (has(params.get('from'))) setValue('from', params.get('from') as string);
    if (has(params.get('to'))) setValue('to', params.get('to') as string);
    const cents = Number(params.get('amount'));
    if (Number.isSafeInteger(cents) && cents > 0)
      setValue('amount', centsToInput(cents, buckets.data.account.currency));
  }, [buckets.data, initialAccount, params, setValue]);

  const currency = account?.currency ?? 'USD';
  const show = (cents: number) => formatAmount(cents, currency, home);
  const list = buckets.data?.account.id === v.account ? buckets.data.buckets : [];
  const from = list.find((b) => b.subsectionId === v.from);
  const to = list.find((b) => b.subsectionId === v.to);
  const cents = parseMoney(v.amount, currency);
  const amountError = v.amount.trim() && (cents === null || cents <= 0) ? 'Enter an amount, like 50.00' : undefined;
  const ready = !!from && !!to && from !== to && cents !== null && cents > 0;

  const save = useSave(
    (input: { locationId: string; from: string; to: string; amountCents: number; note: string }) =>
      moveBetweenSubsections({
        locationId: input.locationId,
        fromSubsectionId: input.from,
        toSubsectionId: input.to,
        amountCents: input.amountCents,
        note: input.note,
      }),
    { onSaved: () => navigate(`/accounts/${v.account}`) },
  );
  const submit = form.handleSubmit((values) => {
    if (!ready || cents === null) return;
    save.mutate({
      locationId: values.account,
      from: values.from,
      to: values.to,
      amountCents: cents,
      note: values.note,
    });
  });

  const label = (b: Bucket) => `${b.name} · ${show(b.hereCents)}`;
  const spending = !ready ? 0 : from.role === 'remainder' ? -(cents ?? 0) : to.role === 'remainder' ? (cents ?? 0) : 0;
  const fromAfter = from && cents ? from.hereCents - cents : null;

  return (
    <>
      <Page>
        <FormHeader
          title="Add or remove money"
          subtitle={account?.name}
          cancelTo={v.account ? `/accounts/${v.account}` : '/accounts'}
        />
        <form id="move-between" onSubmit={submit} className="flex flex-col gap-5">
          <Field
            label="In account"
            htmlFor="mb-account"
            hint="Only whose money it is changes. The balance stays the same."
          >
            <NativeSelect
              id="mb-account"
              {...form.register('account', {
                onChange: () => {
                  setValue('from', '');
                  setValue('to', '');
                },
              })}
            >
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} · {a.currency}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="From" htmlFor="mb-from" error={form.formState.errors.from?.message}>
            <NativeSelect id="mb-from" aria-invalid={!!form.formState.errors.from} {...form.register('from')}>
              <option value="">Choose where it comes from</option>
              {list.map((b) => (
                <option key={b.subsectionId} value={b.subsectionId}>
                  {label(b)}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Button
            type="button"
            variant="outline"
            className="min-h-11 self-center"
            onClick={() => {
              setValue('from', v.to);
              setValue('to', v.from);
            }}
          >
            <ArrowUpDown aria-hidden className="size-4" />
            Swap
          </Button>
          <Field label="To" htmlFor="mb-to" error={form.formState.errors.to?.message}>
            <NativeSelect id="mb-to" aria-invalid={!!form.formState.errors.to} {...form.register('to')}>
              <option value="">Choose where it goes</option>
              {list.map((b) => (
                <option key={b.subsectionId} value={b.subsectionId}>
                  {label(b)}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label={`Amount (${currency})`} htmlFor="mb-amount" error={amountError}>
            <MoneyInput
              id="mb-amount"
              className="text-right text-lg"
              aria-invalid={!!amountError}
              {...form.register('amount')}
            />
          </Field>
          <Field label="Note (optional)" htmlFor="mb-note" error={form.formState.errors.note?.message}>
            <Input id="mb-note" autoComplete="off" placeholder="E.g. It was the predial" {...form.register('note')} />
          </Field>
        </form>
        {ready && account && (
          <Note tone="neutral">
            <span className="flex flex-col gap-1">
              <span data-testid="move-from">
                {from.name}: {show(from.hereCents)} → <strong>{show(from.hereCents - (cents ?? 0))}</strong> in{' '}
                {account.name}
              </span>
              <span data-testid="move-to">
                {to.name}: {show(to.hereCents)} → <strong>{show(to.hereCents + (cents ?? 0))}</strong> in {account.name}
              </span>
              {spending !== 0 && (
                <span>
                  This week's spending money goes {spending > 0 ? 'up' : 'down'} by {show(Math.abs(spending))}.
                </span>
              )}
              {fromAfter !== null && fromAfter < 0 && from.hereCents >= 0 && (
                <span className="text-warning">
                  {from.name} will be below zero in {account.name}.
                </span>
              )}
            </span>
          </Note>
        )}
        <SaveError error={save.error} />
      </Page>
      <BottomBar>
        <Button type="submit" form="move-between" className="w-full" disabled={save.isPending || !ready}>
          {ready ? `Move ${show(cents ?? 0)}` : 'Move'}
        </Button>
      </BottomBar>
    </>
  );
}
