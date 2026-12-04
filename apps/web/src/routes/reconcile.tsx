/**
 * Count your accounts (Reconcile): enter what each account holds, compare with what the ledger
 * expects, and record a gap as untracked spending (an adjustment), as a correction (M14: left
 * unexplained in Corrections, never spending) or leave it open. Corrections are the default
 * for a currency with no weekly spending money.
 */
import { parseMoney, today } from '@sfa/core';
import { Check } from 'lucide-react';
import { useId, useState } from 'react';
import { useNavigate } from 'react-router';
import { ChoiceCards, MoneyInput, SaveError } from '@/components/form';
import { BackHeader, BottomBar, LoadError, Loading, Page, SectionTitle } from '@/components/screen';
import { Button } from '@/components/ui/button';
import { type AccountSummary, countAccounts } from '@/db/repo';
import { centsToInput, formatAmount, formatDate } from '@/lib/format';
import { useAccounts, useHousehold, useIncomeSources, useLastCount, useSave } from '@/lib/queries';
import { cn } from '@/lib/utils';

export function ReconcilePage() {
  const household = useHousehold();
  const accounts = useAccounts();
  const lastCount = useLastCount();
  const sources = useIncomeSources();
  const error = household.error ?? accounts.error ?? lastCount.error ?? sources.error;
  if (error) return <LoadError error={error} />;
  if (!household.data || !accounts.data || lastCount.isPending || !sources.data) return <Loading />;
  const weekly = new Set(sources.data.filter((s) => s.isSpendingPeriodSource).map((s) => s.currency));
  return (
    <CountForm
      home={household.data.homeCurrency}
      accounts={accounts.data}
      lastCount={lastCount.data ?? null}
      weeklyCurrencies={weekly}
    />
  );
}

export type GapChoice = 'untracked' | 'correction' | 'open';

/** The gap choices, worded for money missing (short) or found (over). */
export function gapOptions(short: boolean) {
  return [
    {
      value: 'untracked',
      label: short ? 'Untracked spending' : 'Add it to spending money',
      description: short
        ? "Shows as Untracked in this week's spending"
        : "Shows in this week's spending as found money",
    },
    {
      value: 'correction',
      label: 'Record it as a correction',
      description: 'Not spending: kept in Corrections, unexplained, until you sort it out',
    },
    { value: 'open', label: 'Leave it open', description: 'Keep the gap flagged until you find it' },
  ];
}

/** Cards are counted as what is owed, like the statement shows it; a credit on the card as what is left. */
const owedMode = (a: AccountSummary) => a.kind === 'credit_card' && a.balanceCents < 0;

function CountForm({
  home,
  accounts,
  lastCount,
  weeklyCurrencies,
}: {
  home: string;
  accounts: AccountSummary[];
  lastCount: string | null;
  /** Currencies with weekly spending money; elsewhere a gap defaults to a correction. */
  weeklyCurrencies: ReadonlySet<string>;
}) {
  const navigate = useNavigate();
  const id = useId();
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      accounts.map((a) => [a.id, centsToInput(owedMode(a) ? -a.balanceCents : a.balanceCents, a.currency)]),
    ),
  );
  const [skipped, setSkipped] = useState<Record<string, boolean>>({});
  const [choices, setChoices] = useState<Record<string, GapChoice>>({});
  const choiceFor = (a: AccountSummary): GapChoice =>
    choices[a.id] ?? (weeklyCurrencies.has(a.currency) ? 'untracked' : 'correction');
  const save = useSave(countAccounts, { onSaved: () => navigate('/') });

  const rows = accounts.map((a) => {
    const parsed = skipped[a.id] ? null : parseMoney(values[a.id] ?? '', a.currency);
    const actual = parsed === null ? null : owedMode(a) ? -parsed : parsed;
    const invalid = !skipped[a.id] && parsed === null;
    return { a, actual, invalid, diff: actual === null ? null : actual - a.balanceCents };
  });
  const counted = rows.filter((r) => r.actual !== null);
  const gaps = rows.filter((r) => r.diff !== null && r.diff !== 0);
  const anyInvalid = rows.some((r) => r.invalid);
  const currencies = [...new Set(accounts.map((a) => a.currency))];

  const submit = () => {
    if (anyInvalid || counted.length === 0) return;
    save.mutate({
      asOf: today(),
      counts: counted.map((r) => ({ locationId: r.a.id, actualCents: r.actual as number })),
      untrackedLocationIds: gaps.filter((g) => choiceFor(g.a) === 'untracked').map((g) => g.a.id),
      correctionLocationIds: gaps.filter((g) => choiceFor(g.a) === 'correction').map((g) => g.a.id),
    });
  };

  return (
    <>
      <Page>
        <BackHeader
          to="/"
          title="Count your accounts"
          description="Enter what each account actually holds. Skip any you don't want to count today."
        />
        {currencies.map((currency) => (
          <section key={currency} aria-labelledby={`${id}-${currency}`} className="flex flex-col gap-3">
            <SectionTitle id={`${id}-${currency}`}>{currency}</SectionTitle>
            <ul className="divide-y rounded-2xl border bg-card">
              {rows
                .filter((r) => r.a.currency === currency)
                .map(({ a, diff, invalid }) => {
                  const show = (cents: number) => formatAmount(cents, a.currency, home);
                  const owed = owedMode(a);
                  const inputId = `${id}-count-${a.id}`;
                  return (
                    <li key={a.id} className="flex items-center justify-between gap-3 px-5 py-4">
                      <div className="flex flex-col">
                        <label htmlFor={inputId} className="flex items-center gap-2 text-lg font-semibold">
                          {a.name}
                          {a.kind === 'credit_card' && (
                            <span className="rounded-md bg-secondary px-2 text-sm font-normal">card</span>
                          )}
                        </label>
                        <span className="text-sm text-muted-foreground">
                          Expected {show(owed ? -a.balanceCents : a.balanceCents)}
                          {owed ? ' owed' : ''}
                          {a.card?.selfCapCents ? ` · cap ${show(a.card.selfCapCents)}` : ''}
                          {skipped[a.id] ? ' · not counted' : ''}
                        </span>
                        {!skipped[a.id] && diff === 0 && (
                          <span className="flex items-center gap-1 text-sm font-semibold text-primary">
                            <Check className="size-4" aria-hidden /> Matches
                          </span>
                        )}
                        {!skipped[a.id] && diff !== null && diff !== 0 && (
                          <span className="text-sm font-semibold text-warning">
                            {diff < 0 ? `${show(-diff)} short` : `${show(diff)} over`}
                          </span>
                        )}
                        {invalid && (
                          <span role="alert" className="text-sm text-destructive">
                            Enter an amount, like 72.00
                          </span>
                        )}
                        {!skipped[a.id] && (
                          <button
                            type="button"
                            className="-ml-1 min-h-11 self-start rounded px-1 text-left text-sm text-muted-foreground underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                            onClick={() => setSkipped({ ...skipped, [a.id]: true })}
                          >
                            Skip {a.name}
                          </button>
                        )}
                      </div>
                      {skipped[a.id] ? (
                        <button
                          type="button"
                          aria-label={`Count ${a.name}`}
                          onClick={() => setSkipped({ ...skipped, [a.id]: false })}
                          className="h-12 w-36 rounded-xl border border-dashed bg-muted/40 pr-4 text-right text-lg text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                        >
                          Skip
                        </button>
                      ) : (
                        <MoneyInput
                          id={inputId}
                          aria-label={owed ? `${a.name}, amount owed` : undefined}
                          className={cn(
                            'h-12 w-36 text-right text-lg font-semibold',
                            diff !== null && diff !== 0 && 'border-2 border-warning',
                          )}
                          aria-invalid={invalid}
                          value={values[a.id] ?? ''}
                          onChange={(e) => setValues({ ...values, [a.id]: e.target.value })}
                        />
                      )}
                    </li>
                  );
                })}
            </ul>
          </section>
        ))}

        {gaps.map(({ a, diff }) => {
          const show = (cents: number) => formatAmount(cents, a.currency, home);
          const d = diff as number;
          return (
            <section
              key={a.id}
              aria-labelledby={`${id}-gap-${a.id}`}
              className="flex flex-col gap-3 rounded-2xl bg-warning-soft p-5"
            >
              <h2 id={`${id}-gap-${a.id}`} className="text-lg font-semibold">
                {a.name} is {show(Math.abs(d))} {d < 0 ? 'short' : 'over'}
              </h2>
              <p className="text-base text-warning">
                {d < 0
                  ? "Usually this is everyday spending you didn't log. How should the app record it?"
                  : 'Usually this is money you forgot to log coming in. How should the app record it?'}
              </p>
              <ChoiceCards
                label={`How to record ${a.name}'s gap`}
                columns={1}
                value={choiceFor(a)}
                onChange={(v) => setChoices({ ...choices, [a.id]: v as GapChoice })}
                options={gapOptions(d < 0)}
              />
            </section>
          );
        })}
        <SaveError error={save.error} />
      </Page>
      <BottomBar>
        <div className="flex w-full flex-col items-center gap-2">
          <Button className="w-full" onClick={submit} disabled={save.isPending || anyInvalid || counted.length === 0}>
            Save count
          </Button>
          <p className="text-sm text-muted-foreground">
            {lastCount ? `Last counted ${formatDate(lastCount)}` : 'Not counted yet'}
          </p>
        </div>
      </BottomBar>
    </>
  );
}
