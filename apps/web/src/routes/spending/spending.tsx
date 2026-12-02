/**
 * Spending: how much is left this period and where it went (plan/weekly-spending.md). States:
 * on track, prepaid used up, borrowing, overspent, not started, nothing logged.
 */
import { dayNumber, today } from '@sfa/core';
import { CreditCard, Plus } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import { Segmented } from '@/components/form';
import { BackHeader, Card, List, LoadError, Loading, Page, SectionTitle } from '@/components/screen';
import { buttonVariants } from '@/components/ui/button';
import { UnassignedBanner } from '@/components/unassigned-banner';
import type { AccountSummary, SpendingItem, SpendingPeriod } from '@/db/repo';
import { formatAmount, formatDate, periodNoun } from '@/lib/format';
import { useAccounts, useIncomeSources, usePlan, useSpending } from '@/lib/queries';
import { cn } from '@/lib/utils';

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function SpendingPage() {
  const [params, setParams] = useSearchParams();
  const plan = usePlan();
  const sources = useIncomeSources();
  const accounts = useAccounts();
  const currencies = (sources.data ?? []).filter((s) => s.isSpendingPeriodSource).map((s) => s.currency);
  const home = plan.data?.homeCurrency ?? 'USD';
  const currency = currencies.includes(params.get('currency') ?? '')
    ? (params.get('currency') as string)
    : (currencies.find((c) => c === home) ?? currencies[0]);
  const spending = useSpending(currency);

  const error = plan.error ?? sources.error ?? accounts.error ?? spending.error;
  if (error) return <LoadError error={error} />;
  if (!plan.data || !sources.data || !accounts.data) return <Loading />;
  if (!currency) {
    return (
      <Page>
        <BackHeader to="/" title="Spending" />
        <p className="text-base text-muted-foreground">
          Spending money follows an income source that sets the spending week. Choose one in Income.
        </p>
      </Page>
    );
  }
  if (spending.isPending || !spending.data) return <Loading />;

  const { current, previous, items } = spending.data;
  const source = sources.data.find((s) => s.id === current.incomeSourceId);
  const noun = periodNoun(source?.cadence ?? 'weekly');
  const pool = plan.data.pools.find((p) => p.currency === currency);
  const cards = accounts.data.filter((a) => a.currency === currency && a.kind === 'credit_card');
  const show = (cents: number) => formatAmount(cents, currency, home);
  const range = `${formatDate(current.period.start)}–${formatDate(current.period.end)}`;
  const daysLeft = dayNumber(current.period.end) - dayNumber(today()) + 1;

  return (
    <Page>
      <BackHeader
        to="/"
        title="Spending"
        action={
          currencies.length > 1 ? (
            <div className="w-36">
              <Segmented
                label="Currency"
                value={currency}
                onChange={(c) => setParams({ currency: c }, { replace: true })}
                options={currencies.map((c) => ({ value: c, label: c }))}
              />
            </div>
          ) : undefined
        }
      />
      <p className="-mt-3 text-sm font-semibold text-muted-foreground">
        This {noun} · {range} · {current.started ? `${daysLeft} day${daysLeft === 1 ? '' : 's'} left` : 'not started'}
      </p>

      {current.started && current.summary ? (
        <>
          <SummaryCard period={current} noun={noun} show={show} />
          {cards.map((c) => (
            <CardTile key={c.id} card={c} show={show} noun={noun} />
          ))}
          {pool && <UnassignedBanner currency={currency} cents={pool.unassignedCents} home={home} />}
          <Link to={`/spending/log?currency=${currency}`} className={cn(buttonVariants(), 'h-14 rounded-2xl text-lg')}>
            <Plus className="size-5" aria-hidden /> Log a spend
          </Link>
          <Spends items={items} noun={noun} show={show} />
          <ByCategory items={items} show={show} />
        </>
      ) : (
        <>
          {previous?.summary && (
            <Card className="flex flex-col gap-2">
              <p className="text-sm font-semibold text-muted-foreground">
                Last {noun} · {formatDate(previous.period.start)}–{formatDate(previous.period.end)}
              </p>
              <p className="font-display text-3xl font-semibold tabular-nums">
                {previous.summary.leftCents < 0
                  ? `Over ${show(-previous.summary.leftCents)}`
                  : `Left ${show(previous.summary.leftCents)}`}
              </p>
              <p className="text-base text-muted-foreground">
                Spent {show(previous.summary.spentCents + previous.summary.untrackedCents)} of{' '}
                {show(previous.summary.availableCents + previous.summary.addedCents)} ·{' '}
                {show(previous.summary.spentCents)} logged, {show(previous.summary.untrackedCents)} untracked
              </p>
            </Card>
          )}
          <div className="flex flex-col gap-4 rounded-2xl bg-secondary p-5">
            <p className="text-base">
              Spending money appears when this {noun}'s {source?.name.toLowerCase() ?? 'income'} is allocated.
              Allocating also closes last {noun}.
            </p>
            {source && (
              <Link to={`/allocate/${source.id}`} className={buttonVariants()}>
                Log &amp; allocate {source.cadence === 'weekly' ? 'paycheck' : source.name.toLowerCase()}
              </Link>
            )}
          </div>
        </>
      )}
    </Page>
  );
}

function SummaryCard({ period, noun, show }: { period: SpendingPeriod; noun: string; show: (c: number) => string }) {
  const s = period.summary;
  if (!s) return null;
  const available = s.availableCents + s.addedCents;
  const spent = available - s.leftCents;
  const over = s.leftCents < 0;
  const fill = available > 0 ? Math.min(100, Math.max(0, (spent / available) * 100)) : over ? 100 : 0;
  return (
    <Card className="flex flex-col gap-4">
      <div>
        <p className={cn('text-base font-semibold', over ? 'text-warning' : 'text-muted-foreground')}>
          {over ? 'Over by' : `Left this ${noun}`}
        </p>
        <p className={cn('font-display text-5xl font-semibold tabular-nums', over && 'text-warning')}>
          {show(s.leftCents)}
        </p>
      </div>
      <div className="h-2.5 overflow-hidden rounded-full bg-secondary" aria-hidden>
        <div
          className={cn('h-full rounded-full', over ? 'bg-warning' : 'bg-primary')}
          style={{ width: `${over ? 100 : 100 - fill}%` }}
        />
      </div>
      <dl className="grid grid-cols-2 gap-3">
        <div>
          <dt className="text-sm text-muted-foreground">Available</dt>
          <dd className="text-xl font-semibold tabular-nums">{show(available)}</dd>
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">Spent</dt>
          <dd className="text-xl font-semibold tabular-nums">{show(spent)}</dd>
        </div>
      </dl>
      {over && (
        <p className="rounded-xl bg-warning-soft p-4 text-base text-warning">
          Over by {show(-s.leftCents)}. It comes out of next {noun}, which starts {show(-s.leftCents)} lower.
        </p>
      )}
      <div className="flex flex-col gap-1 border-t pt-4 text-base">
        <p className="text-sm font-semibold text-muted-foreground">Where it came from</p>
        <Row label={`From this ${noun === 'week' ? 'paycheck' : 'income'}`} value={show(s.fromIncomeCents)} />
        {s.carriedCents !== 0 && <Row label={`Carried from last ${noun}`} value={signed(s.carriedCents, show)} />}
        {s.addedCents !== 0 && <Row label="Added from unassigned" value={signed(s.addedCents, show)} />}
        {s.movedOutCents !== 0 && <Row label="Moved to subsections" value={signed(-s.movedOutCents, show)} />}
      </div>
    </Card>
  );
}

const signed = (cents: number, show: (c: number) => string) => (cents > 0 ? `+${show(cents)}` : `−${show(-cents)}`);

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <span>{label}</span>
      <span className="font-semibold tabular-nums">{value}</span>
    </div>
  );
}

function CardTile({ card, show, noun }: { card: AccountSummary; show: (c: number) => string; noun: string }) {
  const prepay = card.card?.prepayCents ?? null;
  const cap = card.card?.selfCapCents ?? null;
  const balance = card.balanceCents;
  const borrowing = balance < 0;
  const title = borrowing
    ? `${show(-balance)} borrowed from next ${noun}`
    : prepay
      ? `${show(balance)} of ${show(prepay)} prepaid left`
      : `${show(balance)} on the card`;
  const detail = borrowing
    ? [
        prepay ? `Prepaid ${show(prepay)} used up` : null,
        cap ? (-balance <= cap ? `still within your ${show(cap)} cap` : `over your ${show(cap)} cap`) : null,
      ]
    : balance === 0 && prepay
      ? [`More card spends are borrowed from next ${noun}`, cap ? `cap ${show(cap)}` : null]
      : [card.name, cap ? `your cap ${show(cap)}` : null];
  return (
    <div
      className={cn(
        'flex items-center gap-4 rounded-2xl border p-5',
        borrowing ? 'border-warning/30 bg-warning-soft' : 'bg-card',
      )}
    >
      <span
        className={cn('grid size-12 shrink-0 place-items-center rounded-xl', borrowing ? 'bg-card' : '')}
        aria-hidden
      >
        <CreditCard className="size-5" />
      </span>
      <div className="flex flex-col">
        <span className={cn('text-lg font-semibold', borrowing && 'text-warning')}>{title}</span>
        <span className="text-sm text-muted-foreground">{detail.filter(Boolean).join(' · ')}</span>
      </div>
    </div>
  );
}

function Spends({ items, noun, show }: { items: SpendingItem[]; noun: string; show: (c: number) => string }) {
  if (items.length === 0) {
    return (
      <section aria-labelledby="spends" className="flex flex-col gap-3">
        <SectionTitle id="spends">This {noun}'s spends</SectionTitle>
        <div className="flex flex-col items-center gap-1 rounded-2xl border border-dashed p-6 text-center">
          <p className="text-lg font-semibold">Nothing logged yet</p>
          <p className="text-base text-muted-foreground">
            Logging is optional. When you count your accounts, anything you didn't log shows up here as Untracked.
          </p>
        </div>
      </section>
    );
  }
  const days = [...new Set(items.map((i) => i.occurredOn))];
  return (
    <section aria-labelledby="spends" className="flex flex-col gap-3">
      <SectionTitle id="spends">This {noun}'s spends</SectionTitle>
      {days.map((day) => (
        <div key={day} className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold text-muted-foreground">
            {WEEKDAY_NAMES[new Date(`${day}T00:00:00Z`).getUTCDay()]}, {formatDate(day)}
          </h3>
          <List>
            {items
              .filter((i) => i.occurredOn === day)
              .map((i) =>
                i.kind === 'adjustment' ? (
                  <li key={i.entryId} className="flex items-center justify-between gap-3 px-5 py-4">
                    <span className="flex flex-col">
                      <span className="text-lg font-semibold">
                        {i.amountCents >= 0 ? 'Untracked' : 'Found when counting'}
                      </span>
                      <span className="text-sm text-muted-foreground">From count on {formatDate(i.occurredOn)}</span>
                    </span>
                    <span className="text-lg font-semibold text-warning tabular-nums">
                      {show(Math.abs(i.amountCents))}
                    </span>
                  </li>
                ) : (
                  <li key={i.entryId}>
                    <Link
                      to={`/spending/log/${i.entryId}`}
                      className="flex items-center justify-between gap-3 px-5 py-4 hover:bg-secondary/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    >
                      <span className="flex flex-col">
                        <span className="text-lg font-semibold">{i.categoryName ?? 'Unlabeled'}</span>
                        <span className="text-sm text-muted-foreground">
                          {[i.note, i.locationName].filter(Boolean).join(' · ')}
                        </span>
                      </span>
                      <span className="text-lg font-semibold tabular-nums">{show(i.amountCents)}</span>
                    </Link>
                  </li>
                ),
              )}
          </List>
        </div>
      ))}
    </section>
  );
}

function ByCategory({ items, show }: { items: SpendingItem[]; show: (c: number) => string }) {
  const totals = new Map<string, number>();
  for (const i of items) {
    if (i.kind !== 'expense') continue;
    const key = i.categoryName ?? 'Unlabeled';
    totals.set(key, (totals.get(key) ?? 0) + i.amountCents);
  }
  if (totals.size === 0) return null;
  const sorted = [...totals].sort((a, b) => b[1] - a[1]);
  const max = Math.max(...sorted.map(([, c]) => c), 1);
  return (
    <section aria-labelledby="by-category" className="flex flex-col gap-3">
      <SectionTitle id="by-category">By category</SectionTitle>
      <Card className="flex flex-col gap-3">
        {sorted.map(([name, cents]) => (
          <div key={name} className="flex flex-col gap-1">
            <div className="flex justify-between text-base">
              <span>{name}</span>
              <span className="font-semibold tabular-nums">{show(cents)}</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-secondary" aria-hidden>
              <div
                className="h-full rounded-full bg-muted-foreground/60"
                style={{ width: `${(cents / max) * 100}%` }}
              />
            </div>
          </div>
        ))}
        <p className="text-sm text-muted-foreground">Labels only. No limits per category.</p>
      </Card>
    </section>
  );
}
