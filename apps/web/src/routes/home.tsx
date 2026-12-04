/**
 * Home (Main): this period's spending, money waiting in Unassigned, what is due now, money per
 * currency, the home currency's subsections and the Manage grid.
 */
import { addDays, dayNumber, today } from '@sfa/core';
import {
  ArrowLeftRight,
  ChevronRight,
  CircleAlert,
  Clock,
  CreditCard,
  Download,
  Landmark,
  LayoutPanelTop,
  type LucideIcon,
  MapPin,
  Plus,
  ReceiptText,
  Settings,
} from 'lucide-react';
import { Link, Navigate } from 'react-router';
import { PendingMoveCards } from '@/components/pending-moves';
import { Badge, BottomBar, LoadError, Loading, Page, SectionTitle } from '@/components/screen';
import { SyncChip } from '@/components/sync-chip';
import { buttonVariants } from '@/components/ui/button';
import { UnassignedBanner } from '@/components/unassigned-banner';
import type { AccountSummary, PlanOverview, SubsectionPlan } from '@/db/repo';
import { describeIncome, describeSubsectionPlan } from '@/lib/describe';
import { formatAmount, formatDate, periodNoun } from '@/lib/format';
import {
  useAccounts,
  useHousehold,
  useIncomeSources,
  useLastCount,
  useLoans,
  usePayables,
  usePendingMoves,
  usePlan,
  useSpending,
} from '@/lib/queries';
import { cn } from '@/lib/utils';

const PLACEMENT_OFFERED = 'sfa-placement-offered';
const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function HomePage() {
  const plan = usePlan();
  const accounts = useAccounts();
  const payables = usePayables();
  const lastCount = useLastCount();
  const loans = useLoans();
  const sources = useIncomeSources();
  const moves = usePendingMoves();
  const household = useHousehold();
  const error =
    plan.error ??
    accounts.error ??
    payables.error ??
    lastCount.error ??
    sources.error ??
    moves.error ??
    household.error;
  if (error) return <LoadError error={error} />;
  if (!plan.data || !accounts.data || !payables.data || lastCount.isPending || !sources.data || !moves.data)
    return <Loading />;
  const notPlaced = !!household.data && household.data.placedAt === null;
  // The first time after the update, "Where is your money?" opens once; after that it waits in Due now.
  if (notPlaced && !sessionStorage.getItem(PLACEMENT_OFFERED)) {
    sessionStorage.setItem(PLACEMENT_OFFERED, '1');
    return <Navigate to="/placement" replace />;
  }

  const overview = plan.data;
  const openLoans = loans.data?.length ?? 0;
  const home = overview.homeCurrency;
  const now = today();
  const spendingCurrencies = [
    ...new Set(sources.data.filter((s) => s.isSpendingPeriodSource).map((s) => s.currency)),
  ].sort((a, b) => Number(b === home) - Number(a === home));
  const currencies = [...new Set(accounts.data.map((a) => a.currency))].sort(
    (a, b) => Number(b === home) - Number(a === home),
  );
  const subsections = [...overview.incomes.flatMap((i) => i.subsections), ...overview.byHand].filter(
    (s) => s.subsection.currency === home,
  );
  const allSubsections = [...overview.incomes.flatMap((i) => i.subsections), ...overview.byHand];
  const bills = payables.data.filter((p) => p.nextDueDate && p.nextDueDate <= addDays(now, 7));
  const countDays = lastCount.data ? dayNumber(now) - dayNumber(lastCount.data) : null;
  const countDue = countDays === null || countDays >= 7;
  const openGaps = accounts.data.filter((a) => a.lastCount?.status === 'gap_open');
  const day = new Date(`${now}T00:00:00Z`);

  return (
    <>
      <Page className="gap-6">
        <header className="flex items-start justify-between gap-3 pt-4">
          <div>
            <p className="text-base text-muted-foreground">
              {WEEKDAY_NAMES[day.getUTCDay()]}, {formatDate(now)}
            </p>
            <h1 className="font-display text-3xl font-semibold">This week</h1>
          </div>
          <SyncChip />
        </header>

        {spendingCurrencies[0] && (
          <SpendingCard currency={spendingCurrencies[0]} home={home} accounts={accounts.data} overview={overview} />
        )}
        {overview.pools.map((p) => (
          <UnassignedBanner key={p.currency} currency={p.currency} cents={p.unassignedCents} home={home} />
        ))}

        {(overview.incomes.some((i) => i.due) ||
          bills.length > 0 ||
          openGaps.length > 0 ||
          countDue ||
          notPlaced ||
          moves.data.length > 0) && (
          <section aria-labelledby="due-now" className="flex flex-col gap-3">
            <SectionTitle id="due-now">Due now</SectionTitle>
            {notPlaced && (
              <DueRow
                to="/placement"
                icon={MapPin}
                tone="bg-accent text-accent-foreground"
                title="Finish setting up where your money is"
                detail="Which account each subsection's money is in"
              />
            )}
            {moves.data.length > 0 && <PendingMoveCards moves={moves.data} home={home} variant="home" />}
            {overview.incomes
              .filter((i) => i.due)
              .map((i) => (
                <DueRow
                  key={i.source.id}
                  to={`/allocate/${i.source.id}`}
                  icon={Plus}
                  tone="bg-primary-soft text-primary"
                  title={`Log & allocate ${i.source.isSpendingPeriodSource ? 'paycheck' : i.source.name.toLowerCase()}`}
                  detail={
                    i.duePeriods.length > 1
                      ? `${i.source.name} · ${i.duePeriods.length} not logged yet, oldest the ${periodNoun(i.source.cadence)} of ${formatDate(i.duePeriods[0]?.start as string)}`
                      : `${i.source.name} · ${describeIncome(i.source, home).split(' · ')[1]}`
                  }
                />
              ))}
            {bills.map((b) => (
              <DueRow
                key={b.key}
                to={`/expense?pay=${b.key}`}
                icon={ReceiptText}
                tone="bg-warning-soft text-warning"
                title={b.lineItemId ? `${b.name} bill` : b.name}
                detail={[
                  `${(b.nextDueDate as string) < now ? 'Was due' : 'Due'} ${formatDate(b.nextDueDate as string)}`,
                  b.estimateCents !== null
                    ? `estimated ${formatAmount(b.estimateCents, b.paymentCurrency, home)}${b.paymentCurrency !== home ? ` ${b.paymentCurrency}` : ''}`
                    : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              />
            ))}
            {openGaps.map((a) => (
              <DueRow
                key={a.id}
                to={`/accounts/${a.id}/resolve`}
                icon={CircleAlert}
                tone="bg-warning-soft text-warning"
                title={`Resolve ${a.name}'s gap`}
                detail={`${formatAmount(Math.abs(a.lastCount?.differenceCents ?? 0), a.currency, home)} ${
                  (a.lastCount?.differenceCents ?? 0) < 0 ? 'short' : 'over'
                } · counted ${formatDate(a.lastCount?.asOf as string)}`}
              />
            ))}
            {countDue && (
              <DueRow
                to="/reconcile"
                icon={CreditCard}
                tone="bg-secondary text-foreground"
                title="Count your accounts"
                detail={
                  countDays === null
                    ? 'Not counted yet'
                    : `Last counted ${countDays} day${countDays === 1 ? '' : 's'} ago`
                }
              />
            )}
            {moves.data.length > 0 && (
              <p className="text-sm text-muted-foreground">
                Tap Done once you've moved it at your bank. Skip leaves the money where it is; the subsection then shows
                it as out of place.
              </p>
            )}
          </section>
        )}

        {currencies.length > 0 && (
          <section aria-labelledby="your-money" className="flex flex-col gap-3">
            <SectionTitle id="your-money">Your money</SectionTitle>
            <div className="grid grid-cols-2 gap-3">
              {currencies.map((c) => (
                <MoneyTile
                  key={c}
                  currency={c}
                  home={home}
                  inAccountsCents={accounts.data
                    .filter((a) => a.currency === c)
                    .reduce((s, a) => s + a.balanceCents, 0)}
                  hasSpending={spendingCurrencies.includes(c)}
                />
              ))}
            </div>
          </section>
        )}

        {subsections.length > 0 && (
          <section aria-labelledby="home-subsections" className="flex flex-col gap-3">
            <div className="flex items-baseline justify-between">
              <SectionTitle id="home-subsections">Subsections · {home}</SectionTitle>
              <Link
                to="/subsections"
                className="flex min-h-11 items-center rounded px-1 text-base font-semibold text-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                See all
              </Link>
            </div>
            <ul className="divide-y rounded-2xl border bg-card">
              {subsections.slice(0, 5).map((s) => (
                <SubsectionRow key={s.subsection.id} plan={s} home={home} />
              ))}
            </ul>
          </section>
        )}

        <nav aria-labelledby="manage" className="flex flex-col gap-3">
          <SectionTitle id="manage">Manage</SectionTitle>
          <div className="grid grid-cols-3 gap-3">
            <ManageTile
              to="/income"
              icon={Download}
              label="Income"
              detail={`${sources.data.length} source${sources.data.length === 1 ? '' : 's'}`}
            />
            <ManageTile
              to="/subsections"
              icon={LayoutPanelTop}
              label="Subsections"
              detail={`${allSubsections.length}${currencyList(allSubsections.map((s) => s.subsection.currency))}`}
            />
            <ManageTile
              to="/accounts"
              icon={Landmark}
              label="Accounts"
              detail={`${accounts.data.length}${currencyList(accounts.data.map((a) => a.currency))}`}
            />
            <ManageTile to="/loans" icon={ArrowLeftRight} label="Self-loans" detail={`${openLoans} open`} />
            <ManageTile to="/history" icon={Clock} label="History" detail="Edit or undo" />
            <ManageTile to="/settings" icon={Settings} label="Settings" detail="Sync, backup" />
          </div>
        </nav>
      </Page>
      <BottomBar>
        <Link to="/expense" className={cn(buttonVariants(), 'flex-1')}>
          <Plus className="size-5" aria-hidden /> Log expense
        </Link>
        <Link to="/income/unexpected" className={buttonVariants({ variant: 'outline' })}>
          Add income
        </Link>
      </BottomBar>
    </>
  );
}

const currencyList = (codes: string[]) => {
  const unique = [...new Set(codes)];
  return unique.length > 0 ? ` · ${unique.join(', ')}` : '';
};

function SpendingCard({
  currency,
  home,
  accounts,
  overview,
}: {
  currency: string;
  home: string;
  accounts: AccountSummary[];
  overview: PlanOverview;
}) {
  const spending = useSpending(currency);
  const show = (cents: number) => formatAmount(cents, currency, home);
  const current = spending.data?.current;
  if (!current) return null;
  const source = overview.incomes.find((i) => i.source.id === current.incomeSourceId)?.source;
  const noun = periodNoun(source?.cadence ?? 'weekly');
  const s = current.started ? current.summary : null;
  const available = s ? s.availableCents + s.addedCents : 0;
  const over = !!s && s.leftCents < 0;
  const card = accounts.find((a) => a.currency === currency && a.kind === 'credit_card');
  const prepay = card?.card?.prepayCents ?? null;
  return (
    <Link
      to={`/spending?currency=${currency}`}
      className="flex flex-col gap-3 rounded-2xl border bg-card p-5 hover:bg-secondary/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <span className="flex items-center justify-between text-base text-muted-foreground">
        <span>
          Spending this {noun} · {formatDate(current.period.start)}–{formatDate(current.period.end)}
        </span>
        <ChevronRight className="size-5" aria-hidden />
      </span>
      {s ? (
        <>
          <span className="flex flex-wrap items-baseline gap-3">
            <span
              className={cn('font-display text-5xl font-semibold tabular-nums', over && 'text-warning')}
              data-testid="home-spending-left"
            >
              {show(s.leftCents)}
            </span>
            <span className="text-lg text-muted-foreground">
              {over ? 'over' : 'left'} of {show(available)}
            </span>
          </span>
          <span className="h-2.5 overflow-hidden rounded-full bg-secondary" aria-hidden>
            <span
              className={cn('block h-full rounded-full', over ? 'bg-warning' : 'bg-primary')}
              style={{
                width: `${over ? 100 : available > 0 ? Math.max(0, Math.min(100, (s.leftCents / available) * 100)) : 0}%`,
              }}
            />
          </span>
          {card && (
            <span className="text-base">
              {card.balanceCents < 0
                ? `Card: ${show(-card.balanceCents)} borrowed from next ${noun}`
                : prepay
                  ? `Card: ${show(card.balanceCents)} of ${show(prepay)} prepaid left`
                  : `Card: ${show(card.balanceCents)} on it`}
            </span>
          )}
        </>
      ) : (
        <span className="text-lg">Not started · log &amp; allocate this {noun}'s paycheck to start it</span>
      )}
    </Link>
  );
}

function DueRow({
  to,
  icon: Icon,
  tone,
  title,
  detail,
}: {
  to: string;
  icon: LucideIcon;
  tone: string;
  title: string;
  detail: string;
}) {
  return (
    <Link
      to={to}
      className="flex items-center gap-4 rounded-2xl border bg-card p-4 hover:bg-secondary/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <span className={cn('grid size-12 shrink-0 place-items-center rounded-xl', tone)} aria-hidden>
        <Icon className="size-5" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-lg font-semibold">{title}</span>
        <span className="text-sm text-muted-foreground">{detail}</span>
      </span>
      <ChevronRight className="size-5 text-muted-foreground" aria-hidden />
    </Link>
  );
}

function MoneyTile({
  currency,
  home,
  inAccountsCents,
  hasSpending,
}: {
  currency: string;
  home: string;
  inAccountsCents: number;
  hasSpending: boolean;
}) {
  const spending = useSpending(hasSpending ? currency : undefined);
  const current = spending.data?.current;
  const left = current?.started ? (current.summary?.leftCents ?? null) : null;
  const show = (cents: number) => formatAmount(cents, currency, home);
  return (
    <div className="flex flex-col gap-1 rounded-2xl border bg-card p-4" data-testid={`money-${currency}`}>
      <span className="text-sm font-semibold text-muted-foreground">{currency} · in accounts</span>
      <span className="font-display text-2xl font-semibold tabular-nums">{show(inAccountsCents)}</span>
      {left !== null && <span className="text-base">Spending left {show(left)}</span>}
    </div>
  );
}

function SubsectionRow({ plan: s, home }: { plan: SubsectionPlan; home: string }) {
  const sub = s.subsection;
  const show = (cents: number) => formatAmount(cents, sub.currency, home);
  const status = s.status;
  const target = status?.target;
  const detail =
    sub.planKind === 'dated' || !target
      ? describeSubsectionPlan(sub, s.lineItems.length, home)
      : `${sub.planKind === 'line_items' ? '~' : ''}${show(target.amountCents)} due ${formatDate(target.dueDate)}`;
  const badge: { text: string; tone: 'neutral' | 'warning' | 'primary' } | null =
    status?.kind === 'behind'
      ? { text: `Behind ${show(status.amountCents)}`, tone: 'warning' }
      : status?.kind === 'ahead'
        ? { text: `Ahead ${show(status.amountCents)}`, tone: 'primary' }
        : status && sub.role === 'obligatory' && s.balanceCents >= status.target.amountCents
          ? { text: 'Ready', tone: 'neutral' }
          : status
            ? { text: 'On track', tone: 'neutral' }
            : null;
  const goal =
    sub.planKind === 'dated' && sub.targetCents ? Math.min(100, (s.balanceCents / sub.targetCents) * 100) : null;
  return (
    <li>
      <Link
        to={`/subsections/${sub.id}`}
        className="flex flex-col gap-2 px-5 py-4 hover:bg-secondary/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <span className="flex items-start justify-between gap-3">
          <span className="flex min-w-0 flex-col">
            <span className="text-lg font-semibold">{sub.name}</span>
            <span className="text-sm text-muted-foreground">{detail}</span>
          </span>
          <span className="flex flex-col items-end gap-1">
            <span className="text-lg font-semibold tabular-nums">{show(s.balanceCents)}</span>
            {badge && <Badge tone={badge.tone}>{badge.text}</Badge>}
          </span>
        </span>
        {goal !== null && (
          <span className="h-1.5 overflow-hidden rounded-full bg-secondary" aria-hidden>
            <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.max(0, goal)}%` }} />
          </span>
        )}
      </Link>
    </li>
  );
}

function ManageTile({
  to,
  icon: Icon,
  label,
  detail,
}: {
  to: string;
  icon: LucideIcon;
  label: string;
  detail: string;
}) {
  return (
    <Link
      to={to}
      className="flex flex-col gap-1 rounded-2xl border bg-card p-4 hover:bg-secondary/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <Icon className="mb-2 size-6 text-primary" aria-hidden />
      <span className="text-base font-semibold">{label}</span>
      <span className="text-sm text-muted-foreground">{detail}</span>
    </Link>
  );
}
