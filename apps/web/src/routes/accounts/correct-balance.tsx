/**
 * Correct balance (M14, `/accounts/:id/correct`): set an account's or card's real balance. The
 * difference is saved as a correction: a count of this one account whose gap goes to the
 * currency's Corrections pool, unexplained, never spending money or Unassigned.
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { parseMoney, today } from '@sfa/core';
import { useForm } from 'react-hook-form';
import { useNavigate, useParams } from 'react-router';
import { z } from 'zod';
import { Field, MoneyInput, SaveError } from '@/components/form';
import { BottomBar, FormHeader, LoadError, Loading, Note, Page } from '@/components/screen';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { type AccountSummary, countAccounts } from '@/db/repo';
import { centsToInput, formatAmount } from '@/lib/format';
import { useAccounts, useHousehold, useSave } from '@/lib/queries';

export function CorrectBalancePage() {
  const { id = '' } = useParams();
  const household = useHousehold();
  const accounts = useAccounts();
  const error = household.error ?? accounts.error;
  if (error) return <LoadError error={error} />;
  if (!household.data || !accounts.data) return <Loading />;
  const account = accounts.data.find((a) => a.id === id);
  if (!account) {
    return (
      <Page>
        <FormHeader title="Correct balance" cancelTo="/accounts" />
        <p className="text-base text-muted-foreground">This account doesn't exist or was archived.</p>
      </Page>
    );
  }
  return <CorrectForm account={account} home={household.data.homeCurrency} />;
}

function CorrectForm({ account, home }: { account: AccountSummary; home: string }) {
  const navigate = useNavigate();
  const card = account.kind === 'credit_card';
  const show = (cents: number) => formatAmount(cents, account.currency, home);
  // Cards are entered as what is owed, like the statement shows it.
  const toInput = (balance: number) => centsToInput(card ? -balance : balance, account.currency);
  const schema = z.object({
    amount: z.string().refine((v) => parseMoney(v, account.currency) !== null, 'Enter an amount, like 1,250.00'),
    note: z.string().max(120, 'Keep the note under 120 characters'),
  });
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { amount: toInput(account.balanceCents), note: '' },
  });
  const back = `/accounts/${account.id}`;
  const save = useSave(
    (v: { actualCents: number; note: string }) =>
      countAccounts({
        asOf: today(),
        counts: [{ locationId: account.id, actualCents: v.actualCents }],
        untrackedLocationIds: [],
        correctionLocationIds: [account.id],
        note: v.note.trim() || null,
      }),
    { onSaved: () => navigate(back) },
  );
  const parsed = parseMoney(form.watch('amount'), account.currency);
  const actual = parsed === null ? null : card ? -parsed : parsed;
  const diff = actual === null ? null : actual - account.balanceCents;
  const owedText = (balance: number) => (card ? `${show(-balance)} owed` : show(balance));

  return (
    <>
      <Page>
        <FormHeader title="Correct balance" subtitle={account.name} cancelTo={back} />
        <form
          id="correct-balance"
          className="flex flex-col gap-5"
          onSubmit={form.handleSubmit((v) => {
            if (actual === null || diff === 0) return;
            save.mutate({ actualCents: actual, note: v.note });
          })}
        >
          <Field
            label={card ? 'Owed on the card now' : 'Real balance'}
            htmlFor="correct-amount"
            hint={`The app shows ${owedText(account.balanceCents)}`}
            error={form.formState.errors.amount?.message}
          >
            <MoneyInput
              id="correct-amount"
              className="text-right text-lg"
              aria-invalid={!!form.formState.errors.amount}
              {...form.register('amount')}
            />
          </Field>
          <Field label="Note (optional)" htmlFor="correct-note" error={form.formState.errors.note?.message}>
            <Input
              id="correct-note"
              autoComplete="off"
              placeholder="E.g. Starting balance was rounded"
              {...form.register('note')}
            />
          </Field>
        </form>
        {diff === 0 && <Note tone="neutral">That's what the app already shows. Nothing to correct.</Note>}
        {diff !== null && diff !== 0 && actual !== null && (
          <Note tone="neutral">
            {account.name} goes from {owedText(account.balanceCents)} to {owedText(actual)}. The difference,{' '}
            <strong>
              {diff < 0 ? '−' : '+'}
              {show(Math.abs(diff))}
            </strong>
            , goes to <strong>Corrections</strong>, unexplained, until you sort it out. Weekly spending and Unassigned
            don't change.
          </Note>
        )}
        <SaveError error={save.error} />
      </Page>
      <BottomBar>
        <Button type="submit" form="correct-balance" className="w-full" disabled={save.isPending || !diff}>
          Save correction
        </Button>
      </BottomBar>
    </>
  );
}
