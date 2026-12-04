/**
 * Where is your money? (WhereIsMoney): each subsection's money split across accounts, until
 * every account's placed total matches what it holds. Shown once after the M8 update, as the
 * last setup step when a currency has more than one account, and as Fix the split
 * (`/placement?currency=XXX`).
 */
import { parseMoney } from '@sfa/core';
import { Check } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { SaveError } from '@/components/form';
import { BackHeader, Badge, BottomBar, List, LoadError, Loading, Note, Page, SectionTitle } from '@/components/screen';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { confirmPlacement, type PlacementCurrency, type PlacementState } from '@/db/repo';
import { centsToInput, formatAmount } from '@/lib/format';
import { useHousehold, usePlacement, useSave } from '@/lib/queries';
import { cn } from '@/lib/utils';

type Texts = Record<string, Record<string, string>>;

export function PlacementPage() {
  const [params] = useSearchParams();
  const currency = params.get('currency') ?? undefined;
  const state = usePlacement(currency);
  const household = useHousehold();
  const error = state.error ?? household.error;
  if (error) return <LoadError error={error} />;
  // The form copies the splits once: wait for fresh ones after a write (a cached copy may be old).
  if (!state.data || !household.data || state.isFetching) return <Loading />;
  return (
    <PlacementForm
      key={state.dataUpdatedAt}
      state={state.data}
      home={household.data.homeCurrency}
      setup={params.get('setup') === '1'}
      oneCurrency={!!currency}
    />
  );
}

function initialTexts(state: PlacementState): Texts {
  const texts: Texts = {};
  for (const c of state.currencies) {
    for (const s of c.subsections) {
      texts[s.subsectionId] = Object.fromEntries(
        c.accounts.map((a) => [
          a.locationId,
          s.split[a.locationId] ? centsToInput(s.split[a.locationId], c.currency) : '',
        ]),
      );
    }
  }
  return texts;
}

function PlacementForm({
  state,
  home,
  setup,
  oneCurrency,
}: {
  state: PlacementState;
  home: string;
  setup: boolean;
  oneCurrency: boolean;
}) {
  const navigate = useNavigate();
  const [texts, setTexts] = useState<Texts>(() => initialTexts(state));
  const [open, setOpen] = useState<Set<string>>(new Set());
  const firstTime = !state.placed;
  const done = setup || firstTime ? '/' : oneCurrency ? `/accounts` : '/';
  const save = useSave(
    (input: { splits: Record<string, Record<string, number>>; leaveUnsorted: boolean }) => confirmPlacement(input),
    { onSaved: () => navigate(done) },
  );

  const parsed = (c: PlacementCurrency, subsectionId: string): Record<string, number> | null => {
    const out: Record<string, number> = {};
    for (const [loc, text] of Object.entries(texts[subsectionId] ?? {})) {
      if (!text.trim()) continue;
      const cents = parseMoney(text, c.currency);
      if (cents === null) return null;
      if (cents !== 0) out[loc] = cents;
    }
    return out;
  };
  const totals = (c: PlacementCurrency) => {
    const t = new Map(c.accounts.map((a) => [a.locationId, 0]));
    for (const s of c.subsections) {
      for (const [loc, cents] of Object.entries(parsed(c, s.subsectionId) ?? {})) t.set(loc, (t.get(loc) ?? 0) + cents);
    }
    return t;
  };
  const mismatched = state.currencies.flatMap((c) => {
    const t = totals(c);
    return c.accounts.filter((a) => (t.get(a.locationId) ?? 0) !== a.balanceCents);
  });
  const badSplits = state.currencies.flatMap((c) =>
    c.subsections.filter((s) => {
      const p = parsed(c, s.subsectionId);
      return p === null || Object.values(p).reduce((x, y) => x + y, 0) !== s.balanceCents;
    }),
  );
  // M10: accounts don't have to match. Each subsection's own split must still add up to its
  // balance; whatever doesn't line up in an account is kept as "Not sorted yet".
  const ready = badSplits.length === 0;
  const unsorted = mismatched.length > 0;
  const changedSplits = () => {
    const splits: Record<string, Record<string, number>> = {};
    for (const c of state.currencies) {
      for (const s of c.subsections) splits[s.subsectionId] = parsed(c, s.subsectionId) ?? {};
    }
    return splits;
  };
  const setText = (subsectionId: string, loc: string, text: string) =>
    setTexts((prev) => ({ ...prev, [subsectionId]: { ...prev[subsectionId], [loc]: text } }));

  const shown = state.currencies.filter((c) => c.accounts.length > 1 || oneCurrency);
  const single = state.currencies.filter((c) => c.accounts.length <= 1 && !oneCurrency);

  return (
    <>
      <Page className="gap-6">
        {firstTime || setup ? (
          <header className="flex flex-col gap-2 pt-4">
            <p className="text-base text-muted-foreground">{setup ? 'Last step' : 'New in this version · one time'}</p>
            <h1 className="font-display text-3xl font-semibold">Where is your money?</h1>
            <p className="text-base text-muted-foreground">
              {setup
                ? "The app keeps track of which account each subsection's money is in. Adjust what you know; anything that doesn't line up stays as Not sorted yet, and you can fix it later from each account."
                : "The app now keeps track of which account each subsection's money is in. We started by putting everything in its main account. Adjust what you know; anything that doesn't line up stays as Not sorted yet, and you can fix it later from each account."}
            </p>
          </header>
        ) : (
          <BackHeader
            to={oneCurrency ? '/accounts' : '/'}
            backLabel="Back"
            title="Fix the split"
            description="Change whose money is in which account. Nothing moves; each account's balance stays the same."
          />
        )}

        {shown.map((c) => {
          const t = totals(c);
          const show = (cents: number) => formatAmount(cents, c.currency, home);
          return (
            <div key={c.currency} className="flex flex-col gap-6">
              <section aria-labelledby={`accounts-${c.currency}`} className="flex flex-col gap-3">
                <SectionTitle id={`accounts-${c.currency}`}>{c.currency} accounts</SectionTitle>
                <List label={`${c.currency} accounts`}>
                  {c.accounts.map((a) => {
                    const placed = t.get(a.locationId) ?? 0;
                    const diff = a.balanceCents - placed;
                    const card = a.kind === 'credit_card';
                    return (
                      <li key={a.locationId} className="flex items-center justify-between gap-3 px-5 py-4">
                        <span className="flex min-w-0 flex-col">
                          <span className="text-lg font-semibold">{a.name}</span>
                          <span className="text-sm text-muted-foreground">
                            Placed {show(placed)} · holds {show(a.balanceCents)}
                          </span>
                        </span>
                        {diff === 0 ? (
                          <Badge tone="primary">Matches</Badge>
                        ) : (
                          <Badge tone="warning">
                            {card && diff < 0
                              ? `${show(-diff)} owed to place`
                              : diff > 0
                                ? `${show(diff)} to place`
                                : `${show(-diff)} too much`}
                          </Badge>
                        )}
                      </li>
                    );
                  })}
                </List>
              </section>

              <section aria-labelledby={`subsections-${c.currency}`} className="flex flex-col gap-3">
                <SectionTitle id={`subsections-${c.currency}`}>{c.currency} subsections</SectionTitle>
                <List label={`${c.currency} subsections`}>
                  {c.subsections.map((s) => {
                    const p = parsed(c, s.subsectionId);
                    const sum = Object.values(p ?? {}).reduce((x, y) => x + y, 0);
                    const isOpen = open.has(s.subsectionId);
                    const summary = Object.entries(p ?? {})
                      .map(
                        ([loc, cents]) => `${c.accounts.find((a) => a.locationId === loc)?.name ?? ''} ${show(cents)}`,
                      )
                      .join(' · ');
                    return (
                      <li
                        key={s.subsectionId}
                        className={cn('flex flex-col gap-3 px-5 py-4', isOpen && 'bg-secondary/40')}
                      >
                        <div className="flex items-center justify-between gap-3">
                          <span className="flex min-w-0 flex-col">
                            <span className="text-lg font-semibold">{s.name}</span>
                            {!isOpen && (
                              <span className="text-sm text-muted-foreground">{summary || 'Nothing yet'}</span>
                            )}
                          </span>
                          <span className="flex items-center gap-3">
                            <span
                              className={cn('tabular-nums', isOpen ? 'text-muted-foreground' : 'text-lg font-semibold')}
                            >
                              {show(s.balanceCents)}
                              {isOpen ? ' total' : ''}
                            </span>
                            {!isOpen && (
                              <Button
                                variant="outline"
                                onClick={() => setOpen((prev) => new Set(prev).add(s.subsectionId))}
                                aria-label={`Split ${s.name}`}
                              >
                                Split
                              </Button>
                            )}
                          </span>
                        </div>
                        {isOpen && (
                          <div className="flex flex-col gap-2">
                            {c.accounts.map((a) => {
                              const id = `split-${s.subsectionId}-${a.locationId}`;
                              return (
                                <div key={a.locationId} className="flex items-center justify-between gap-3">
                                  <label htmlFor={id} className="text-base">
                                    {a.name}
                                    {a.locationId === s.mainLocationId ? ' · main' : ''}
                                    {a.kind === 'credit_card' ? ' (owed on the card)' : ''}
                                  </label>
                                  <Input
                                    id={id}
                                    inputMode="decimal"
                                    autoComplete="off"
                                    className="w-40 text-right tabular-nums"
                                    aria-label={`${s.name} in ${a.name}`}
                                    value={texts[s.subsectionId]?.[a.locationId] ?? ''}
                                    onChange={(e) => setText(s.subsectionId, a.locationId, e.target.value)}
                                  />
                                </div>
                              );
                            })}
                            <p
                              className={cn(
                                'flex items-center gap-1 text-sm font-semibold',
                                p !== null && sum === s.balanceCents ? 'text-primary' : 'text-warning',
                              )}
                            >
                              {p === null
                                ? 'Enter amounts like 120.00'
                                : sum === s.balanceCents
                                  ? `Split adds up to ${show(s.balanceCents)}`
                                  : `Split adds up to ${show(sum)} of ${show(s.balanceCents)}`}
                              {p !== null && sum === s.balanceCents && <Check className="size-4" aria-hidden />}
                            </p>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </List>
              </section>
            </div>
          );
        })}
        {single.length > 0 && (
          <Note>
            {single.map((c) => c.currency).join(', ')} {single.length === 1 ? 'has' : 'have'} one account each, so{' '}
            {single.length === 1 ? "it's" : "they're"} already done.
          </Note>
        )}
        <SaveError error={save.error} />
      </Page>
      <BottomBar>
        <div className="flex w-full flex-col items-center gap-2">
          <Button
            className="w-full"
            disabled={!ready || save.isPending}
            onClick={() => save.mutate({ splits: changedSplits(), leaveUnsorted: unsorted })}
          >
            {unsorted ? 'Confirm, leave the rest unsorted' : 'Confirm'}
          </Button>
          {unsorted && (
            <p className="text-center text-sm text-muted-foreground">
              {mismatched.length} account{mismatched.length === 1 ? " doesn't" : "s don't"} match. The difference stays
              as Not sorted yet in each one.
            </p>
          )}
          {(firstTime || setup) && (
            <p className="text-sm text-muted-foreground">
              <Link to="/" className="font-semibold text-foreground underline-offset-2 hover:underline">
                Finish later
              </Link>
            </p>
          )}
        </div>
      </BottomBar>
    </>
  );
}
