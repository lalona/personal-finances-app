/**
 * History: every entry, grouped by day, newest first. Filter chips by kind; search by text.
 * Edited entries show their latest version; "Show undone and edited entries" also lists the originals and
 * the reversals that cancelled them.
 */
import { today } from '@sfa/core';
import {
  ArrowLeftRight,
  ArrowRight,
  ChartColumn,
  ChevronRight,
  Equal,
  type LucideIcon,
  Minus,
  PencilLine,
  Plus,
  Search,
  Undo2,
} from 'lucide-react';
import { useId, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { BackHeader, LoadError, Loading, Page } from '@/components/screen';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import type { HistoryGroup, HistoryItem } from '@/db/repo';
import { formatAmount, monthName, shiftMonth, weekdayDate } from '@/lib/format';
import { useHistory, useHousehold, useMonthReview } from '@/lib/queries';
import { cn } from '@/lib/utils';

const FILTERS: { value: HistoryGroup | 'all'; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'spending', label: 'Spending' },
  { value: 'income', label: 'Income' },
  { value: 'planning', label: 'Planning' },
  { value: 'moves', label: 'Moves' },
];

export function HistoryPage() {
  const id = useId();
  const [filter, setFilter] = useState<HistoryGroup | 'all'>('all');
  const [searching, setSearching] = useState(false);
  const [text, setText] = useState('');
  const [corrections, setCorrections] = useState(false);
  const household = useHousehold();
  const history = useHistory(corrections);
  // Set by Undo when it couldn't put everything back.
  const notice = (useLocation().state as { notice?: string } | null)?.notice;
  const error = household.error ?? history.error;
  if (error) return <LoadError error={error} />;
  if (!household.data || !history.data) return <Loading />;
  const home = household.data.homeCurrency;
  const query = text.trim().toLowerCase();
  const items = history.data.filter(
    (i) =>
      (filter === 'all' || i.group === filter) &&
      (!query || `${i.title} ${i.subtitle} ${i.note ?? ''} ${i.tag}`.toLowerCase().includes(query)),
  );
  const days = [...new Set(items.map((i) => i.occurredOn))];
  const now = today();

  return (
    <Page>
      <BackHeader
        to="/"
        backLabel="Home"
        title="History"
        action={
          <button
            type="button"
            aria-label="Search"
            aria-expanded={searching}
            aria-controls={`${id}-search`}
            onClick={() => setSearching(!searching)}
            className={cn(
              'grid size-11 place-items-center rounded-xl border bg-card focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              searching && 'border-primary bg-primary-soft',
            )}
          >
            <Search className="size-5" aria-hidden />
          </button>
        }
      />
      {notice && (
        <p role="status" className="rounded-xl bg-warning-soft p-3 text-base">
          {notice}
        </p>
      )}
      {searching && (
        <div id={`${id}-search`} className="flex flex-col gap-3">
          <label htmlFor={`${id}-text`} className="sr-only">
            Search history
          </label>
          <Input
            id={`${id}-text`}
            type="search"
            placeholder="Search notes, categories, accounts…"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <label htmlFor={`${id}-corrections`} className="flex min-h-11 cursor-pointer items-center gap-3 text-base">
            <Checkbox
              id={`${id}-corrections`}
              checked={corrections}
              onCheckedChange={(c) => setCorrections(c === true)}
            />
            Show undone and edited entries
          </label>
        </div>
      )}
      <fieldset className="-mx-5 flex gap-2 overflow-x-auto px-5">
        <legend className="sr-only">Show</legend>
        {FILTERS.map((f) => (
          <button
            key={f.value}
            type="button"
            aria-pressed={filter === f.value}
            onClick={() => setFilter(f.value)}
            className={cn(
              'min-h-11 shrink-0 rounded-full border border-input bg-card px-4 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring',
              filter === f.value && 'border-foreground bg-foreground text-background',
            )}
          >
            {f.label}
          </button>
        ))}
      </fieldset>

      <ReviewCard month={shiftMonth(now.slice(0, 7), -1)} home={home} thisYear={now.slice(0, 4)} />

      {items.length === 0 && (
        <p className="text-base text-muted-foreground">
          {history.data.length === 0 ? 'Nothing recorded yet.' : 'Nothing matches.'}
        </p>
      )}
      {days.map((day) => (
        <section key={day} aria-label={weekdayDate(day)} className="flex flex-col gap-2">
          <h2 className="text-base font-semibold text-muted-foreground">
            {day === now ? 'Today · ' : ''}
            {weekdayDate(day)}
          </h2>
          <ul className="divide-y rounded-2xl border bg-card">
            {items
              .filter((i) => i.occurredOn === day)
              .map((i) => (
                <Row key={i.entryId} item={i} home={home} />
              ))}
          </ul>
        </section>
      ))}
      <p className="px-4 text-center text-sm text-muted-foreground">
        Edited entries show their latest version. Turn on “Show undone and edited entries” in search to see the
        originals and reversals.
      </p>
    </Page>
  );
}

const ICONS: Record<string, { icon: LucideIcon; tone: string }> = {
  Income: { icon: Plus, tone: 'bg-primary-soft text-primary' },
  Unassigned: { icon: Plus, tone: 'bg-primary-soft text-primary' },
  Spending: { icon: Minus, tone: 'bg-secondary text-foreground' },
  Bill: { icon: Minus, tone: 'bg-secondary text-foreground' },
  Count: { icon: Equal, tone: 'bg-warning-soft text-warning' },
  Move: { icon: ArrowLeftRight, tone: 'bg-accent text-accent-foreground' },
  Planning: { icon: ArrowRight, tone: 'bg-accent text-accent-foreground' },
  'Self-loan': { icon: ArrowRight, tone: 'bg-accent text-accent-foreground' },
  Setup: { icon: ArrowRight, tone: 'bg-secondary text-foreground' },
  Undo: { icon: Undo2, tone: 'bg-secondary text-muted-foreground' },
  Correction: { icon: PencilLine, tone: 'bg-warning-soft text-warning' },
};

/** "+$120.00", "−$96.20" or "$100.00", with the currency for non-home amounts. */
export function entryAmount(i: Pick<HistoryItem, 'amountCents' | 'currency' | 'direction'>, home: string) {
  const sign = i.direction === 'in' ? '+' : i.direction === 'out' ? '−' : '';
  return `${sign}${i.currency !== home ? `${i.currency} ` : ''}${formatAmount(Math.abs(i.amountCents), i.currency, home)}`;
}

function Row({ item: i, home }: { item: HistoryItem; home: string }) {
  const look = ICONS[i.tag] ?? (ICONS.Planning as { icon: LucideIcon; tone: string });
  const Icon = look.icon;
  const tag = i.correction && i.kind !== 'reversal' ? 'Replaced' : i.edited ? 'Edited' : i.tag;
  return (
    <li>
      <Link
        to={`/history/${i.entryId}`}
        className={cn(
          'flex items-center gap-4 px-4 py-4 hover:bg-secondary/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
          i.correction && 'opacity-70',
        )}
      >
        <span className={cn('grid size-10 shrink-0 place-items-center rounded-xl', look.tone)} aria-hidden>
          <Icon className="size-4" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className={cn('text-lg font-semibold', i.correction && 'line-through')}>{i.title}</span>
          <span className="truncate text-sm text-muted-foreground">{i.subtitle}</span>
        </span>
        <span className="flex flex-col items-end">
          <span
            className={cn(
              'text-lg font-semibold tabular-nums',
              i.direction === 'in' && 'text-primary',
              i.tag === 'Count' && 'text-warning',
            )}
          >
            {entryAmount(i, home)}
          </span>
          <span className="text-sm text-muted-foreground">{tag}</span>
        </span>
      </Link>
    </li>
  );
}

function ReviewCard({ month, home, thisYear }: { month: string; home: string; thisYear: string }) {
  const review = useMonthReview(month);
  const r = review.data;
  if (!r?.hasData) return null;
  const spending = r.spending.find((s) => s.currency === home) ?? r.spending[0];
  const parts = [
    r.total > 0 ? `${r.met} of ${r.total} targets met` : null,
    spending
      ? `spending ${spending.underCents >= 0 ? 'under' : 'over'} by ${formatAmount(Math.abs(spending.underCents), spending.currency, home)}`
      : null,
  ].filter(Boolean);
  return (
    <Link
      to={`/review/${month}`}
      className="flex items-center gap-4 rounded-2xl border bg-card p-4 hover:bg-secondary/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-primary-soft text-primary" aria-hidden>
        <ChartColumn className="size-5" />
      </span>
      <span className="flex flex-1 flex-col">
        <span className="text-lg font-semibold">{monthName(month, thisYear)} review</span>
        <span className="text-sm text-muted-foreground">{parts.join(' · ') || 'Targets, bills and spending'}</span>
      </span>
      <ChevronRight className="size-5 text-muted-foreground" aria-hidden />
    </Link>
  );
}
