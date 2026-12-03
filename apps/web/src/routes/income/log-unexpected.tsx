/**
 * Unexpected money (LogUnexpected): income without a source. It lands in a location and waits in
 * Unassigned until the user decides where it goes. With `?edit=<entry id>` it corrects an earlier
 * one: the original is reversed and the new one saved.
 */
import { type IsoDate, parseMoney, today } from '@sfa/core';
import { useQuery } from '@tanstack/react-query';
import { CircleAlert } from 'lucide-react';
import { useId, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { ChoiceCards, Field, MoneyInput, NativeSelect, SaveError } from '@/components/form';
import { BottomBar, FormHeader, LoadError, Loading, Page } from '@/components/screen';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { type AccountSummary, editUnexpectedIncome, getEntry, logIncome } from '@/db/repo';
import { centsToInput, formatAmount } from '@/lib/format';
import { useAccounts, useHousehold, useSave } from '@/lib/queries';
import { cn } from '@/lib/utils';

const KINDS = ['Tax refund', 'Gift', 'Bonus', 'Refund', 'Sold something'];

export function LogUnexpectedPage() {
  const household = useHousehold();
  const accounts = useAccounts();
  const [params] = useSearchParams();
  const editId = params.get('edit');
  const existing = useQuery({
    queryKey: ['entry', editId],
    queryFn: async () => (editId ? ((await getEntry(editId)) ?? null) : null),
  });
  const error = household.error ?? accounts.error ?? existing.error;
  if (error) return <LoadError error={error} />;
  if (!household.data || !accounts.data || existing.isPending) return <Loading />;
  const e = existing.data;
  const landed = e?.lines.find((l) => l.locationId);
  if (editId && (e?.kind !== 'income' || e.incomeSourceId || !landed?.locationId)) {
    return <LoadError error={new Error('Unknown unexpected money')} />;
  }
  const editing =
    e && landed?.locationId
      ? {
          entryId: e.id,
          locationId: landed.locationId,
          currency: landed.currency,
          amount: centsToInput(landed.amountCents, landed.currency),
          occurredOn: e.occurredOn,
          note: e.note ?? '',
        }
      : null;
  // Money lands in an account you hold; paying a card back is a transfer, not income.
  const landing = accounts.data.filter((a) => a.kind !== 'credit_card');
  return <UnexpectedForm home={household.data.homeCurrency} accounts={landing} editing={editing} />;
}

type Editing = {
  entryId: string;
  locationId: string;
  currency: string;
  amount: string;
  occurredOn: IsoDate;
  note: string;
};

function UnexpectedForm({
  home,
  accounts,
  editing,
}: {
  home: string;
  accounts: AccountSummary[];
  editing: Editing | null;
}) {
  const navigate = useNavigate();
  const id = useId();
  const currencies = [...new Set(accounts.map((a) => a.currency))];
  const [currency, setCurrency] = useState(
    editing?.currency ?? (currencies.includes(home) ? home : (currencies[0] ?? home)),
  );
  const inCurrency = accounts.filter((a) => a.currency === currency);
  const [amount, setAmount] = useState(editing?.amount ?? '');
  const [what, setWhat] = useState(editing?.note ?? '');
  const [locationId, setLocationId] = useState<string | null>(editing?.locationId ?? inCurrency[0]?.id ?? null);
  const [occurredOn, setOccurredOn] = useState<IsoDate>(editing?.occurredOn ?? today());
  const [touched, setTouched] = useState(false);
  const save = useSave(
    ({ assignNow: _, ...input }: Parameters<typeof logIncome>[0] & { assignNow: boolean }) =>
      editing ? editUnexpectedIncome(editing.entryId, { ...input, note: input.note ?? null }) : logIncome(input),
    {
      onSaved: (newId, input) =>
        editing
          ? navigate(`/history/${newId}`, { replace: true })
          : navigate(input.assignNow ? `/unassigned?currency=${currency}` : '/'),
    },
  );

  const cents = parseMoney(amount, currency);
  const amountError = touched && (cents === null || cents <= 0) ? 'Enter an amount, like 120.00' : undefined;
  const submit = (now: boolean) => {
    setTouched(true);
    if (cents === null || cents <= 0 || !locationId) return;
    save.mutate({ locationId, amountCents: cents, occurredOn, note: what.trim() || null, assignNow: now });
  };

  return (
    <>
      <Page>
        <FormHeader
          title={editing ? 'Edit unexpected money' : 'Unexpected money'}
          cancelTo={editing ? `/history/${editing.entryId}` : '/income'}
        />
        <div className="grid grid-cols-[1fr_7rem] gap-3">
          <Field label="Amount" htmlFor={`${id}-amount`} error={amountError}>
            <MoneyInput
              id={`${id}-amount`}
              className="h-14 text-2xl font-semibold"
              value={amount}
              aria-invalid={!!amountError}
              onChange={(e) => setAmount(e.target.value)}
            />
          </Field>
          <Field label="Currency" htmlFor={`${id}-currency`}>
            <NativeSelect
              id={`${id}-currency`}
              className="h-14"
              value={currency}
              onChange={(e) => {
                setCurrency(e.target.value);
                setLocationId(accounts.find((a) => a.currency === e.target.value)?.id ?? null);
              }}
            >
              {currencies.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </NativeSelect>
          </Field>
        </div>

        <div className="flex flex-col gap-3">
          <Field label="What was it?" htmlFor={`${id}-what`}>
            <Input
              id={`${id}-what`}
              placeholder="e.g. Tax refund"
              value={what}
              onChange={(e) => setWhat(e.target.value)}
            />
          </Field>
          <fieldset className="flex flex-wrap gap-2">
            <legend className="sr-only">Suggestions</legend>
            {KINDS.map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={what === k}
                onClick={() => setWhat(k)}
                className={cn(
                  'min-h-11 rounded-full border border-input bg-card px-4 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  what === k && 'border-foreground bg-foreground text-background',
                )}
              >
                {k}
              </button>
            ))}
          </fieldset>
        </div>

        <div className="flex flex-col gap-2">
          <p className="text-sm font-semibold text-foreground/80" id={`${id}-where`}>
            Where did it land?
          </p>
          {inCurrency.length === 0 ? (
            <p className="text-base text-muted-foreground">Add a {currency} account first.</p>
          ) : (
            <ChoiceCards
              label="Where did it land?"
              columns={1}
              value={locationId}
              onChange={setLocationId}
              options={inCurrency.map((a) => ({
                value: a.id,
                label: a.name,
                description: `${a.currency} · ${formatAmount(a.balanceCents, a.currency, home)}`,
              }))}
            />
          )}
          <p className="text-sm text-muted-foreground">Only {currency} accounts are shown.</p>
        </div>

        <Field label="Date" htmlFor={`${id}-date`}>
          <Input
            id={`${id}-date`}
            type="date"
            value={occurredOn}
            onChange={(e) => setOccurredOn(e.target.value || today())}
          />
        </Field>

        <div className="flex gap-3 rounded-2xl border border-warning/30 bg-warning-soft p-4 text-base">
          <CircleAlert className="mt-0.5 size-5 shrink-0 text-warning" aria-hidden />
          <p>
            It goes to <strong>Unassigned</strong>, not your spending money. You decide where it goes next: top up a
            subsection, repay a self-loan or move it to this week's spending.
          </p>
        </div>
        <SaveError error={save.error} />
      </Page>
      <BottomBar>
        {editing ? (
          <Button className="w-full" onClick={() => submit(false)} disabled={save.isPending || !locationId}>
            Save
          </Button>
        ) : (
          <div className="flex w-full flex-col gap-2">
            <Button className="w-full" onClick={() => submit(true)} disabled={save.isPending || !locationId}>
              Save and assign now
            </Button>
            <Button
              variant="ghost"
              className="w-full"
              onClick={() => submit(false)}
              disabled={save.isPending || !locationId}
            >
              Save, assign later
            </Button>
          </div>
        )}
      </BottomBar>
    </>
  );
}
