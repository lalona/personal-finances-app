/**
 * Setup step 4, also reachable later per currency (/setup/balances?currency=MXN): what each
 * subsection already holds, moved out of Unassigned as starting balances.
 */

import { parseMoney, today } from '@sfa/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { MoneyInput, SaveError, Segmented } from '@/components/form';
import { BottomBar, Card, List, LoadError, Loading, Note, Page, SectionTitle } from '@/components/screen';
import { Button, buttonVariants } from '@/components/ui/button';
import { getStartingBalances, type PlanOverview, type SubsectionPlan, setStartingBalances } from '@/db/repo';
import { centsToInput, formatAmount } from '@/lib/format';
import { useAccounts, usePlan, useSave } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { SetupHeader } from './setup-chrome';

export function StartingBalancesPage() {
  const plan = usePlan();
  const accounts = useAccounts();
  const [params, setParams] = useSearchParams();
  const [done, setDone] = useState<Set<string>>(new Set());

  const error = plan.error ?? accounts.error;
  if (error) return <LoadError error={error} />;
  if (!plan.data || !accounts.data) return <Loading />;
  const p = plan.data;
  const home = p.homeCurrency;
  const all = [...p.incomes.flatMap((i) => i.subsections), ...p.byHand];
  const currencies = [
    ...new Set([home, ...accounts.data.map((a) => a.currency), ...all.map((s) => s.subsection.currency)]),
  ];
  const currency = currencies.includes(params.get('currency') ?? '')
    ? (params.get('currency') as string)
    : currencies[0];
  const next = currencies[currencies.indexOf(currency as string) + 1];
  // With more than one account in a currency, the last step says which account each subsection's money is in.
  const finishTo = currencies.some((c) => accounts.data.filter((a) => a.currency === c).length > 1)
    ? '/placement?setup=1'
    : '/';
  const select = (c: string) => setParams({ currency: c }, { replace: true });

  return (
    <Page>
      <SetupHeader
        step={4}
        canClose
        title="What have you already set aside?"
        description="Copy each subsection's current balance from your spreadsheet. Whatever you don't assign waits in Unassigned until you decide."
      />
      {currencies.length > 1 && (
        <Segmented
          label="Currency"
          value={currency}
          onChange={select}
          options={currencies.map((c) => ({ value: c, label: c === currency || done.has(c) ? c : `${c} · not done` }))}
        />
      )}
      {currency && (
        <CurrencyBalances
          key={currency}
          currency={currency}
          plan={p}
          accountsTotal={accounts.data
            .filter((a) => a.currency === currency)
            .reduce((sum, a) => sum + a.balanceCents, 0)}
          next={next}
          finishTo={finishTo}
          onSaved={() => {
            setDone(new Set([...done, currency]));
            if (next) select(next);
          }}
        />
      )}
    </Page>
  );
}

function CurrencyBalances({
  currency,
  plan,
  accountsTotal,
  next,
  finishTo,
  onSaved,
}: {
  currency: string;
  plan: PlanOverview;
  accountsTotal: number;
  next: string | undefined;
  finishTo: string;
  onSaved: () => void;
}) {
  const navigate = useNavigate();
  const home = plan.homeCurrency;
  const existing = useQuery({
    queryKey: ['starting-balances', currency],
    queryFn: () => getStartingBalances(currency),
  });
  const save = useSave((values: Record<string, number>) => setStartingBalances(currency, values, today()));
  const groups: { id: string; title: string; subs: SubsectionPlan[] }[] = [
    ...plan.incomes
      .filter((i) => i.source.currency === currency)
      .map((i) => ({ id: i.source.id, title: `Funded by ${i.source.name}`, subs: i.subsections })),
    { id: 'by-hand', title: 'Funded by hand', subs: plan.byHand.filter((s) => s.subsection.currency === currency) },
  ].filter((g) => g.subs.length > 0);
  if (existing.error) return <LoadError error={existing.error} />;
  if (!existing.data) return <Loading />;
  return (
    <BalancesForm
      key={existing.dataUpdatedAt}
      currency={currency}
      home={home}
      groups={groups}
      existing={existing.data}
      unassignedCents={plan.pools.find((p) => p.currency === currency)?.unassignedCents ?? 0}
      accountsTotal={accountsTotal}
      next={next}
      pending={save.isPending}
      error={save.error}
      onSubmit={(values) =>
        save.mutate(values, {
          onSuccess: () => (next ? onSaved() : navigate(finishTo)),
        })
      }
    />
  );
}

function BalancesForm({
  currency,
  home,
  groups,
  existing,
  unassignedCents,
  accountsTotal,
  next,
  pending,
  error,
  onSubmit,
}: {
  currency: string;
  home: string;
  groups: { id: string; title: string; subs: SubsectionPlan[] }[];
  existing: Map<string, { entryId: string; cents: number }>;
  unassignedCents: number;
  accountsTotal: number;
  next: string | undefined;
  pending: boolean;
  error: Error | null;
  onSubmit: (values: Record<string, number>) => void;
}) {
  const inputs = groups.flatMap((g) => g.subs).filter((s) => s.subsection.behavior !== 'pass_through');
  const form = useForm<Record<string, string>>({
    defaultValues: Object.fromEntries(
      inputs.map((s) => [s.subsection.id, centsToInput(existing.get(s.subsection.id)?.cents ?? null, currency)]),
    ),
  });
  const values = form.watch();
  const parse = (text: string | undefined) => (text?.trim() ? parseMoney(text, currency) : 0);
  const setAside = inputs.reduce((sum, s) => sum + (parse(values[s.subsection.id]) ?? 0), 0);
  // Money that is in Unassigned now, plus what the current starting balances took out of it.
  const available = unassignedCents + [...existing.values()].reduce((sum, e) => sum + e.cents, 0);
  const left = available - setAside;
  const show = (cents: number) => formatAmount(cents, currency, home);
  const fill = accountsTotal > 0 ? Math.min(100, Math.max(0, (setAside / accountsTotal) * 100)) : 0;

  const submit = form.handleSubmit((raw) => {
    const result: Record<string, number> = {};
    let ok = true;
    for (const s of inputs) {
      const cents = parse(raw[s.subsection.id]);
      if (cents === null || cents < 0) {
        form.setError(s.subsection.id, { message: 'Enter an amount, like 80.00' });
        ok = false;
      } else result[s.subsection.id] = cents;
    }
    if (ok) onSubmit(result);
  });

  return (
    <form id="starting-balances" onSubmit={submit} noValidate className="flex flex-col gap-5">
      <Card className="flex flex-col gap-3">
        <div className="flex items-baseline justify-between">
          <span className="text-base text-muted-foreground">In your {currency} accounts</span>
          <span className="text-2xl font-semibold tabular-nums">{show(accountsTotal)}</span>
        </div>
        <div className="h-2.5 overflow-hidden rounded-full bg-secondary" aria-hidden>
          <div className="h-full rounded-full bg-primary" style={{ width: `${fill}%` }} />
        </div>
        <div className="flex justify-between text-base">
          <span>
            Set aside <strong className="tabular-nums">{show(setAside)}</strong>
          </span>
          <span>
            Unassigned{' '}
            <strong className={cn('tabular-nums', left < 0 ? 'text-destructive' : 'text-primary')}>{show(left)}</strong>
          </span>
        </div>
      </Card>
      {left < 0 && (
        <Note tone="warning">
          That's {show(-left)} more than is waiting in Unassigned. Lower a balance or add an account.
        </Note>
      )}

      {groups.length === 0 && (
        <Note tone="neutral">No {currency} subsections yet. Everything in these accounts waits in Unassigned.</Note>
      )}
      {groups.map((g) => (
        <section key={g.id} aria-labelledby={`balances-${g.id}`} className="flex flex-col gap-3">
          <SectionTitle id={`balances-${g.id}`}>{g.title}</SectionTitle>
          <List>
            {g.subs.map(({ subsection: s }) => {
              const err = form.formState.errors[s.id]?.message;
              return (
                <li key={s.id} className="flex min-h-18 items-center justify-between gap-4 px-5 py-3">
                  {s.behavior === 'pass_through' ? (
                    <>
                      <span className="flex flex-col">
                        <span className="text-lg font-semibold">{s.name}</span>
                        <span className="text-sm text-muted-foreground">Pass-through: starts empty</span>
                      </span>
                      <span aria-hidden className="text-muted-foreground">
                        —
                      </span>
                    </>
                  ) : (
                    <>
                      <label htmlFor={`start-${s.id}`} className="text-lg font-semibold">
                        {s.name}
                      </label>
                      <div className="flex w-40 flex-col items-end gap-1">
                        <MoneyInput
                          id={`start-${s.id}`}
                          placeholder="0.00"
                          className="text-right"
                          aria-invalid={!!err}
                          {...form.register(s.id)}
                        />
                        {err && (
                          <span role="alert" className="text-sm text-destructive">
                            {err}
                          </span>
                        )}
                      </div>
                    </>
                  )}
                </li>
              );
            })}
          </List>
        </section>
      ))}

      <Note>
        These are saved as <strong>starting balances</strong>, not income or allocations, so your first weekly reports
        start clean. You can change them later.
      </Note>
      <SaveError error={error} />

      <BottomBar>
        <Link to="/setup/subsections" className={cn(buttonVariants({ variant: 'outline' }), 'w-28')}>
          Back
        </Link>
        <Button type="submit" form="starting-balances" className="flex-1" disabled={pending || left < 0}>
          {next ? `Save and continue to ${next}` : 'Save and finish'}
        </Button>
      </BottomBar>
    </form>
  );
}
