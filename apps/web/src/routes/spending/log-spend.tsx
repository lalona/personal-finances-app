/**
 * Log a spend (LogSpend): amount, what paid it, an optional category and note. An amount and
 * Save is enough: "Paid with" starts on the last account used. Opening a logged spend edits it
 * (underneath, a reversal plus a new entry) or deletes it (a reversal).
 */
import { type IsoDate, parseMoney, today } from '@sfa/core';
import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { Chips, Field, SaveError } from '@/components/form';
import { BottomBar, FormHeader, LoadError, Loading, Page } from '@/components/screen';
import { ShortfallSheet, useShortfall } from '@/components/shortfall-sheet';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { type AccountSummary, deleteSpend, editSpend, getEntry, logSpend } from '@/db/repo';
import { centsToInput, formatAmount, periodNoun } from '@/lib/format';
import {
  useAccounts,
  useCategories,
  useIncomeSources,
  useMainAccounts,
  usePlan,
  useSave,
  useSpending,
} from '@/lib/queries';

interface Initial {
  amount: string;
  locationId: string | null;
  categoryId: string | null;
  note: string;
  occurredOn: IsoDate;
}

export function LogSpendPage() {
  const { entryId } = useParams();
  const [params] = useSearchParams();
  const plan = usePlan();
  const accounts = useAccounts();
  const mains = useMainAccounts();
  const categories = useCategories();
  const sources = useIncomeSources();
  const existing = useQuery({
    queryKey: ['entry', entryId],
    queryFn: async () => (entryId ? ((await getEntry(entryId)) ?? null) : null),
  });
  const existingLocation = existing.data?.lines.find((l) => l.locationId);
  const home = plan.data?.homeCurrency ?? 'USD';
  const currency = existingLocation?.currency ?? params.get('currency') ?? home;
  const spending = useSpending(currency);

  const error =
    plan.error ??
    accounts.error ??
    categories.error ??
    existing.error ??
    spending.error ??
    sources.error ??
    mains.error;
  if (error) return <LoadError error={error} />;
  if (
    !plan.data ||
    !accounts.data ||
    !categories.data ||
    !sources.data ||
    !mains.data ||
    existing.isPending ||
    spending.isPending
  )
    return <Loading />;
  if (entryId && existing.data?.kind !== 'expense') return <LoadError error={new Error('Unknown spend')} />;

  const locations = accounts.data.filter((a) => a.currency === currency);
  const remainderId = plan.data.pools.find((p) => p.currency === currency)?.remainderId ?? null;
  // Spending money's main account first (where spends are paid from by default).
  const main = remainderId ? locations.find((l) => l.id === mains.data[remainderId])?.id : undefined;
  const items = spending.data?.items ?? [];
  const initial: Initial = existing.data
    ? {
        amount: centsToInput(-(existingLocation?.amountCents ?? 0), currency),
        locationId: existingLocation?.locationId ?? null,
        categoryId: existing.data.spendingCategoryId,
        note: existing.data.note ?? '',
        occurredOn: existing.data.occurredOn,
      }
    : {
        amount: '',
        locationId:
          main ??
          items.find((i) => i.kind === 'expense' && locations.some((l) => l.id === i.locationId))?.locationId ??
          locations.find((l) => l.kind === 'credit_card')?.id ??
          locations[0]?.id ??
          null,
        categoryId: null,
        note: '',
        occurredOn: today(),
      };
  const source = sources.data.find((s) => s.currency === currency && s.isSpendingPeriodSource);
  const current = spending.data?.current;
  return (
    <LogSpendForm
      entryId={entryId ?? null}
      currency={currency}
      home={home}
      locations={locations}
      categories={categories.data.map((c) => ({ value: c.id, label: c.name }))}
      initial={initial}
      remainderId={remainderId}
      noun={periodNoun(source?.cadence ?? 'weekly')}
      leftCents={current?.started ? (current.summary?.leftCents ?? null) : null}
    />
  );
}

function LogSpendForm({
  entryId,
  currency,
  home,
  locations,
  categories,
  initial,
  remainderId,
  noun,
  leftCents,
}: {
  remainderId: string | null;
  entryId: string | null;
  currency: string;
  home: string;
  locations: AccountSummary[];
  categories: { value: string; label: string }[];
  initial: Initial;
  noun: string;
  leftCents: number | null;
}) {
  const navigate = useNavigate();
  const fromHistory = useSearchParams()[0].get('from') === 'history' && !!entryId;
  const id = useId();
  const [amount, setAmount] = useState(initial.amount);
  const [locationId, setLocationId] = useState(initial.locationId);
  const [categoryId, setCategoryId] = useState(initial.categoryId);
  const [note, setNote] = useState(initial.note);
  const [occurredOn, setOccurredOn] = useState(initial.occurredOn);
  const [touched, setTouched] = useState(false);
  // Opened from an entry in History: go back there (to the new version after an edit).
  const back = (newId?: string) =>
    fromHistory
      ? navigate(typeof newId === 'string' ? `/history/${newId}` : '/history', { replace: true })
      : navigate(`/spending?currency=${currency}`);
  const save = useSave(
    (input: {
      locationId: string;
      amountCents: number;
      occurredOn: IsoDate;
      spendingCategoryId: string | null;
      note: string | null;
      takeFromOtherAccounts?: boolean;
    }) => (entryId ? editSpend(entryId, input) : logSpend(input)),
    { onSaved: (newId) => back(newId) },
  );
  const remove = useSave(deleteSpend, { onSaved: () => back() });

  const show = (cents: number) => formatAmount(cents, currency, home);
  const cents = parseMoney(amount, currency);
  // When editing, the old amount is already counted in what is left.
  const before = leftCents === null ? null : leftCents + (entryId ? (parseMoney(initial.amount, currency) ?? 0) : 0);
  const amountError = touched && (cents === null || cents <= 0) ? 'Enter what you spent, like 42.50' : undefined;
  const location = locations.find((l) => l.id === locationId);
  const card = location?.kind === 'credit_card' ? location : null;
  // Spending money's prepay left on the card (M9); before placement, a positive balance.
  const cardLeft = card?.card?.prepaidCents ?? 0;

  const shortfallCheck = useShortfall();
  const submit = async (takeFromOtherAccounts = false) => {
    setTouched(true);
    if (cents === null || cents <= 0 || !locationId) return;
    if (!entryId && !takeFromOtherAccounts && remainderId) {
      const ok = await shortfallCheck.check({ subsectionId: remainderId, locationId, amountCents: cents, currency });
      if (!ok) return;
    }
    save.mutate({
      takeFromOtherAccounts,
      locationId,
      amountCents: cents,
      occurredOn,
      spendingCategoryId: categoryId,
      note: note.trim() || null,
    });
  };

  return (
    <>
      <Page>
        <FormHeader
          title={entryId ? 'Edit spend' : 'Log a spend'}
          subtitle={before !== null ? `${show(before)} left this ${noun}` : undefined}
          cancelTo={fromHistory ? `/history/${entryId}` : `/spending?currency=${currency}`}
        />
        <div className="flex flex-col items-center gap-1">
          <label htmlFor={`${id}-amount`} className="sr-only">
            Amount in {currency}
          </label>
          <Input
            id={`${id}-amount`}
            inputMode="decimal"
            autoComplete="off"
            autoFocus={!entryId}
            placeholder={centsToInput(0, currency)}
            value={amount}
            aria-invalid={!!amountError}
            aria-describedby={`${id}-leaves`}
            onChange={(e) => setAmount(e.target.value)}
            className="h-20 border-none text-center font-display text-5xl font-semibold shadow-none tabular-nums focus-visible:ring-2 md:text-5xl"
          />
          <p id={`${id}-leaves`} className="text-base text-muted-foreground" role={amountError ? 'alert' : undefined}>
            {amountError ??
              (before !== null && cents !== null && cents > 0
                ? `Leaves ${show(before - cents)} this ${noun}`
                : `In ${currency}`)}
          </p>
        </div>

        {locations.length === 0 ? (
          <p className="text-base text-muted-foreground">Add a {currency} account first.</p>
        ) : (
          <div className="flex flex-col gap-2">
            <Chips
              label="Paid with"
              value={locationId}
              onChange={(v) => v && setLocationId(v)}
              options={locations.map((l) => ({ value: l.id, label: l.name }))}
            />
            {card && (
              <p className="text-sm text-muted-foreground">
                {card.name}:{' '}
                {cardLeft > 0
                  ? `${show(cardLeft)} prepaid left, the rest would be borrowed from next ${noun}`
                  : `nothing prepaid left, this is borrowed from next ${noun}`}
              </p>
            )}
          </div>
        )}

        {categories.length > 0 && (
          <Chips
            label="Category · optional"
            optional
            value={categoryId}
            onChange={setCategoryId}
            options={categories}
          />
        )}

        <div className="grid grid-cols-2 gap-3">
          <Field label="Note · optional" htmlFor={`${id}-note`}>
            <Input id={`${id}-note`} placeholder="e.g. Costco" value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <Field label="Date" htmlFor={`${id}-date`}>
            <Input
              id={`${id}-date`}
              type="date"
              value={occurredOn}
              max={today()}
              onChange={(e) => setOccurredOn(e.target.value || today())}
            />
          </Field>
        </div>
        <SaveError error={save.error ?? remove.error ?? shortfallCheck.error} />
        {entryId && (
          <Button
            variant="ghost"
            className="text-destructive"
            disabled={remove.isPending}
            onClick={() => remove.mutate(entryId)}
          >
            Delete this spend
          </Button>
        )}
      </Page>
      {shortfallCheck.pending && (
        <ShortfallSheet
          state={shortfallCheck.pending}
          home={home}
          busy={save.isPending}
          onClose={shortfallCheck.close}
          onTake={() => {
            shortfallCheck.close();
            void submit(true);
          }}
        />
      )}
      <BottomBar>
        <Button className="w-full" onClick={() => void submit()} disabled={save.isPending || !locationId}>
          Save{cents !== null && cents > 0 ? ` ${show(cents)}` : ''}
        </Button>
      </BottomBar>
    </>
  );
}
