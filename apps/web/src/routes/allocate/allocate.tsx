/**
 * Allocate paycheck (Allocate, AllocateLight): log what arrived and split it. The proposal
 * follows priority on the least expected income (or what arrived, if less), after "Keep for
 * spending first"; every amount can be changed. What isn't allocated is spending money.
 */
import { isIsoDate, parseMoney, proposeAllocation, today } from '@sfa/core';
import { useState } from 'react';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router';
import { Field, MoneyInput, NativeSelect, SaveError } from '@/components/form';
import { PendingMoveCards } from '@/components/pending-moves';
import {
  BackHeader,
  Badge,
  BottomBar,
  Card,
  List,
  LoadError,
  Loading,
  Note,
  Page,
  SectionTitle,
} from '@/components/screen';
import { SkipPeriodButton } from '@/components/skip-period';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { type AllocateIncomeInput, type AllocationSetup, allocateIncome, getPendingMoves } from '@/db/repo';
import { subsectionTag } from '@/lib/describe';
import { cadenceAdjective, centsToInput, formatAmount, formatDate, perCadence, periodNoun } from '@/lib/format';
import { splitToLenders } from '@/lib/loans';
import { useAllocationSetup, usePendingMoves, useSave } from '@/lib/queries';
import { cn } from '@/lib/utils';

export function AllocatePage() {
  const { incomeSourceId = '' } = useParams();
  const [params] = useSearchParams();
  const setup = useAllocationSetup(incomeSourceId);
  // Kept here, above the close-week redirect: once saved, the refreshed setup sees this week as
  // started. Its update can render this page again before the navigation away commits (navigations
  // are transitions), and would then send the user to Close week. 'leaving' = saved, navigating on.
  const [done, setDone] = useState<Allocated | 'leaving' | null>(null);
  if (setup.error) return <LoadError error={setup.error} />;
  if (!setup.data) return <Loading />;
  if (done === 'leaving') return <Loading />;
  if (done) {
    const { income, plan } = setup.data;
    const names = new Map(rows0(setup.data).map((r) => [r.id, r.name]));
    return (
      <AllocatedScreen
        allocated={done}
        names={names}
        sourceName={income.source.name}
        currency={income.source.currency}
        home={plan.homeCurrency}
      />
    );
  }
  // The spending-period income closes last period first (step 1 of 2).
  if (setup.data.closing && params.get('closed') !== '1') {
    return <Navigate to={`/allocate/${incomeSourceId}/close-week`} replace />;
  }
  return <AllocateForm setup={setup.data} onDone={setDone} />;
}

type Row = {
  key: string;
  name: string;
  tag: string | null;
  plannedCents: number;
  detail: string | null;
  status: 'behind' | 'ahead' | null;
  statusCents: number;
  loan?: AllocationSetup['loans'][number];
  subsectionId?: string;
};

function AllocateForm({ setup, onDone }: { setup: AllocationSetup; onDone: (done: Allocated | 'leaving') => void }) {
  const navigate = useNavigate();
  const { income, plan } = setup;
  const source = income.source;
  const currency = source.currency;
  const home = plan.homeCurrency;
  const show = (cents: number) => formatAmount(cents, currency, home);
  const per = perCadence(source.cadence);

  const [received, setReceived] = useState(centsToInput(source.minExpectedCents, currency));
  const [receivedOn, setReceivedOn] = useState(today());
  const [countsFor, setCountsFor] = useState(income.nextPeriod.start);
  const [locationId, setLocationId] = useState(source.defaultLocationId ?? setup.locations[0]?.id ?? '');
  const [keepFirst, setKeepFirst] = useState('');
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const save = useSave(
    async (input: AllocateIncomeInput) => {
      const result = await allocateIncome(input);
      const moves = result.allocationEntryId ? await getPendingMoves({ entryIds: [result.allocationEntryId] }) : [];
      return { result, input, moves };
    },
    {
      // With money to move to other accounts, say so (AllocateMoves); otherwise on to Spending.
      onSaved: ({ result, input, moves }) => {
        if (moves.length === 0 || !result.allocationEntryId) {
          onDone('leaving');
          navigate('/spending');
          return;
        }
        onDone({
          allocationEntryId: result.allocationEntryId,
          receivedCents: input.amountCents,
          lines: input.lines.filter((l) => l.amountCents > 0),
          landing: setup.locations.find((l) => l.id === input.locationId)?.name ?? '',
        });
      },
    },
  );

  const receivedCents = parseMoney(received, currency);
  const keepFirstCents = keepFirst.trim() ? parseMoney(keepFirst, currency) : 0;
  const rows: Row[] = [
    ...income.subsections.map((s) => ({
      key: s.subsection.id,
      subsectionId: s.subsection.id,
      name: s.subsection.name,
      tag: subsectionTag(s.subsection),
      plannedCents: s.contributionCents,
      detail:
        s.subsection.planKind === 'dated' && s.subsection.targetCents !== null && s.subsection.targetDate
          ? `${show(s.subsection.targetCents)} by ${formatDate(s.subsection.targetDate)}`
          : s.subsection.behavior === 'pass_through'
            ? `paid out each ${periodNoun(source.cadence)}`
            : null,
      status: s.status?.kind === 'behind' ? ('behind' as const) : null,
      statusCents: s.status?.kind === 'behind' ? s.status.amountCents : 0,
    })),
    ...setup.loans.map((l) => ({
      key: `loan:${l.loanId}`,
      name: `Repay: ${l.name}`,
      tag: null,
      plannedCents: l.plannedCents,
      detail: l.setAsideIn
        ? `Set aside in ${l.setAsideIn.name} · owes ${formatAmount(l.balanceCents, l.lenderCurrency, setup.plan.homeCurrency)} ${l.lenderCurrency}`
        : `To ${l.lenders.map((x) => x.name).join(', ')} · owes ${show(l.balanceCents)}`,
      status: null,
      statusCents: 0,
      loan: l,
    })),
  ];
  const proposal = proposeAllocation({
    receivedCents: receivedCents ?? 0,
    minExpectedCents: source.minExpectedCents,
    keepFirstCents: keepFirstCents ?? 0,
    plans: rows.map((r) => ({ id: r.key, plannedCents: r.plannedCents })),
  });
  const proposed = new Map(proposal.lines.map((l) => [l.id, l]));
  const amountOf = (key: string) => {
    const text = overrides[key];
    if (text === undefined) return proposed.get(key)?.amountCents ?? 0;
    return text.trim() ? parseMoney(text, currency) : 0;
  };
  const amounts = rows.map((r) => amountOf(r.key));
  const invalid =
    receivedCents === null || receivedCents <= 0 || keepFirstCents === null || amounts.some((a) => a === null || a < 0);
  const allocated = amounts.reduce<number>((sum, a) => sum + (a ?? 0), 0);
  const spending = (receivedCents ?? 0) - allocated;
  const light = receivedCents !== null && receivedCents < source.minExpectedCents;
  const carried = setup.closing?.summary?.leftCents ?? null;

  const confirm = () => {
    if (invalid || receivedCents === null || !isIsoDate(receivedOn) || !isIsoDate(countsFor)) return;
    save.mutate({
      incomeSourceId: source.id,
      locationId,
      amountCents: receivedCents,
      occurredOn: receivedOn,
      planningDate: countsFor,
      // A cross-currency repayment is set aside in its borrower: merged into that subsection's line.
      lines: [
        ...rows
          .reduce((byId, r, i) => {
            const id = r.subsectionId ?? r.loan?.setAsideIn?.subsectionId;
            if (id) byId.set(id, (byId.get(id) ?? 0) + (amounts[i] ?? 0));
            return byId;
          }, new Map<string, number>())
          .entries(),
      ].map(([subsectionId, amountCents]) => ({ subsectionId, amountCents })),
      repayments: rows.flatMap((r, i) => {
        const cents = amounts[i] ?? 0;
        if (!r.loan || r.loan.setAsideIn || cents <= 0) return [];
        return [{ loanId: r.loan.loanId, lenders: splitToLenders(cents, r.loan.lenders) }];
      }),
    });
  };

  return (
    <>
      <Page>
        <BackHeader
          to="/"
          title={source.isSpendingPeriodSource ? 'Allocate paycheck' : `Allocate ${source.name.toLowerCase()}`}
        />
        <Card className="flex flex-col gap-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">{source.name}</h2>
            <Badge>
              {currency} · {cadenceAdjective(source.cadence)}
            </Badge>
          </div>
          <Field
            label="Amount received"
            htmlFor="received"
            error={receivedCents === null ? 'Enter an amount, like 1,250.00' : undefined}
          >
            <MoneyInput
              id="received"
              className="h-14 text-2xl font-semibold"
              value={received}
              aria-invalid={receivedCents === null}
              onChange={(e) => setReceived(e.target.value)}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Received" htmlFor="received-on">
              <Input id="received-on" type="date" value={receivedOn} onChange={(e) => setReceivedOn(e.target.value)} />
            </Field>
            <Field label={`Counts for ${periodNoun(source.cadence)} of`} htmlFor="counts-for">
              <Input id="counts-for" type="date" value={countsFor} onChange={(e) => setCountsFor(e.target.value)} />
            </Field>
          </div>
          <Field label="Landed in" htmlFor="landed-in">
            <NativeSelect id="landed-in" value={locationId} onChange={(e) => setLocationId(e.target.value)}>
              {setup.locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </NativeSelect>
          </Field>
          {receivedCents !== null &&
            (light ? (
              <Note tone="warning">
                <strong>{show(source.minExpectedCents - receivedCents)} less</strong> than the{' '}
                {show(source.minExpectedCents)} you plan on. Subsections are funded in priority order until the money
                runs out, so the last ones get less.
              </Note>
            ) : (
              <Note tone="neutral">
                Planned on the minimum expected <strong>{show(source.minExpectedCents)}</strong>.
                {receivedCents > source.minExpectedCents &&
                  ` The extra ${show(receivedCents - source.minExpectedCents)} becomes spending money unless you direct it somewhere.`}
              </Note>
            ))}
        </Card>

        {(light || keepFirst.trim() !== '') && (
          <Card className="flex items-center justify-between gap-4">
            <label htmlFor="keep-first" className="flex flex-col gap-0.5">
              <span className="text-lg font-semibold">Keep for spending first</span>
              <span className="text-sm text-muted-foreground">
                Set aside before subsections.
                {carried !== null && keepFirstCents !== null
                  ? ` Plus ${show(carried)} carried, this ${periodNoun(source.cadence)} has ${show(carried + keepFirstCents)}.`
                  : ''}
              </span>
            </label>
            <MoneyInput
              id="keep-first"
              className="w-32 text-right"
              placeholder="0.00"
              value={keepFirst}
              aria-invalid={keepFirstCents === null}
              onChange={(e) => setKeepFirst(e.target.value)}
            />
          </Card>
        )}

        <section aria-labelledby="proposed" className="flex flex-col gap-3">
          <SectionTitle
            id="proposed"
            right={
              <button
                type="button"
                className="min-h-11 font-semibold text-primary hover:underline disabled:opacity-50"
                disabled={Object.keys(overrides).length === 0}
                onClick={() => setOverrides({})}
              >
                Reset
              </button>
            }
          >
            Proposed, by priority
          </SectionTitle>
          {rows.length === 0 ? (
            <Note tone="neutral">{source.name} funds no subsections yet. All of it becomes spending money.</Note>
          ) : (
            <List label="Proposed, by priority">
              {rows.map((r, i) => {
                const amount = amounts[i];
                const planned = proposed.get(r.key);
                const extra = amount !== null && amount !== undefined ? amount - r.plannedCents : 0;
                const short = amount !== null && amount !== undefined ? r.plannedCents - amount : 0;
                const tone =
                  extra > 0
                    ? 'text-accent-foreground'
                    : short > 0 || r.status
                      ? 'text-warning'
                      : 'text-muted-foreground';
                const parts = [`Plan ${show(r.plannedCents)}${r.loan ? '' : ` ${per}`}`];
                if (r.detail) parts.push(r.detail);
                if (r.status === 'behind') parts.push(`behind ${show(r.statusCents)}`);
                if (extra > 0) parts.push(`+${show(extra)} extra`);
                if (short > 0)
                  parts.push(
                    amount === 0 && r.loan
                      ? 'skipped'
                      : `short ${show(short)}, spread over later ${periodNoun(source.cadence)}s`,
                  );
                return (
                  <li key={r.key} className={cn('flex items-center gap-4 px-5 py-4', r.loan && 'bg-secondary/40')}>
                    <label htmlFor={`amount-${r.key}`} className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="flex flex-wrap items-center gap-2 text-lg font-semibold">
                        {r.name} {r.tag && <Badge tone={r.tag === 'bill' ? 'neutral' : 'goal'}>{r.tag}</Badge>}
                      </span>
                      <span className={cn('text-sm', tone)}>{parts.join(' · ')}</span>
                    </label>
                    <MoneyInput
                      id={`amount-${r.key}`}
                      className={cn('w-32 text-right', short > 0 && planned && 'bg-warning-soft')}
                      value={overrides[r.key] ?? centsToInput(planned?.amountCents ?? 0, currency)}
                      aria-invalid={amount === null}
                      onChange={(e) => setOverrides({ ...overrides, [r.key]: e.target.value })}
                    />
                  </li>
                );
              })}
            </List>
          )}
        </section>
        <SaveError error={save.error} />
        {isIsoDate(countsFor) && <SkipPeriodButton source={source} date={countsFor} />}
      </Page>
      <BottomBar>
        <div className="flex w-full flex-col gap-3">
          <dl className="grid grid-cols-3 gap-2">
            <div>
              <dt className="text-sm text-muted-foreground">Received</dt>
              <dd className="text-lg font-semibold tabular-nums">{show(receivedCents ?? 0)}</dd>
            </div>
            <div>
              <dt className="text-sm text-muted-foreground">Allocated</dt>
              <dd className="text-lg font-semibold tabular-nums">{show(allocated)}</dd>
            </div>
            <div>
              <dt className="text-sm text-muted-foreground">Spending money</dt>
              <dd
                className={cn('text-lg font-semibold tabular-nums', spending < 0 ? 'text-destructive' : 'text-primary')}
              >
                {show(spending)}
              </dd>
            </div>
          </dl>
          <Button onClick={confirm} disabled={invalid || spending < 0 || !locationId || save.isPending}>
            Confirm allocation
          </Button>
        </div>
      </BottomBar>
    </>
  );
}

/** Splits a repayment between lenders by what each is still owed (the last one takes the rounding). */

interface Allocated {
  allocationEntryId: string;
  receivedCents: number;
  lines: { subsectionId: string; amountCents: number }[];
  landing: string;
}

/** The subsections an allocation can fund, by ID, for naming them after it is saved. */
function rows0(setup: AllocationSetup) {
  return setup.income.subsections.map((s) => ({ id: s.subsection.id, name: s.subsection.name }));
}

/** After confirming (AllocateMoves): what was allocated, and the money to move to other accounts. */
function AllocatedScreen({
  allocated,
  names,
  sourceName,
  currency,
  home,
}: {
  allocated: Allocated;
  names: Map<string, string>;
  sourceName: string;
  currency: string;
  home: string;
}) {
  const pending = usePendingMoves();
  const show = (cents: number) => formatAmount(cents, currency, home);
  const total = allocated.lines.reduce((s, l) => s + l.amountCents, 0);
  const spending = allocated.receivedCents - total;
  const moves = (pending.data ?? []).filter((m) => m.sourceEntryId === allocated.allocationEntryId);
  const moving = new Set(moves.map((m) => m.subsectionId));
  const staying = allocated.lines.filter((l) => !moving.has(l.subsectionId));
  const subs = new Set(allocated.lines.map((l) => l.subsectionId)).size;
  return (
    <>
      <Page>
        <BackHeader to="/" backLabel="Home" title="" />
        <section className="flex flex-col gap-2 rounded-2xl bg-primary-soft p-5" aria-live="polite">
          <h2 className="text-lg font-semibold text-primary">✓ {sourceName} allocated</h2>
          <p className="flex flex-wrap items-baseline gap-2">
            <span className="font-display text-4xl font-semibold tabular-nums">{show(total)}</span>
            <span className="text-lg text-muted-foreground">
              to {subs} subsection{subs === 1 ? '' : 's'}
            </span>
          </p>
          <p className="text-base">
            {show(spending)} is this week's spending money. All of it is in {allocated.landing}, where the paycheck
            landed.
          </p>
        </section>
        <section aria-labelledby="next-moves" className="flex flex-col gap-3">
          <SectionTitle id="next-moves">Next: move the money</SectionTitle>
          <PendingMoveCards moves={moves} home={home} variant="allocate" />
          {staying.length > 0 && (
            <div className="flex items-center justify-between gap-3 rounded-2xl border bg-card px-5 py-4">
              <span className="flex flex-col">
                <span className="text-lg font-semibold">Staying in {allocated.landing}</span>
                <span className="text-sm text-muted-foreground">
                  {staying.map((l) => names.get(l.subsectionId) ?? '').join(', ')}
                </span>
              </span>
              <span className="text-lg text-muted-foreground tabular-nums">
                {show(staying.reduce((s, l) => s + l.amountCents, 0))}
              </span>
            </div>
          )}
          <Note tone="neutral">
            Move it at your bank whenever you like. Until you mark each one Done or Skip, it stays on Home.
          </Note>
        </section>
      </Page>
      <BottomBar>
        <Link to="/" className={cn(buttonVariants(), 'flex-1')}>
          Go to Home
        </Link>
      </BottomBar>
    </>
  );
}
