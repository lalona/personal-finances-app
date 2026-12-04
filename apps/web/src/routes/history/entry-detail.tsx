/**
 * Entry detail (EntryDetail): what an entry was, what it changed, and its change history.
 * Edit opens the original form pre-filled (spends, bills, transfers, unexpected money); Undo
 * writes a reversal. Nothing is overwritten.
 */
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { SaveError } from '@/components/form';
import { BackHeader, Badge, BottomBar, LoadError, Loading, Page, SectionTitle } from '@/components/screen';
import { Button, buttonVariants } from '@/components/ui/button';
import { type EntryDetail, type HistoryItem, undoEntry } from '@/db/repo';
import { formatAmount, formatDate, weekdayDate } from '@/lib/format';
import { useEntryDetail, useHousehold, useSave } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { entryAmount } from './history';

export function EntryDetailPage() {
  const { entryId = '' } = useParams();
  const household = useHousehold();
  const detail = useEntryDetail(entryId);
  const error = household.error ?? detail.error;
  if (error) return <LoadError error={error} />;
  if (!household.data || detail.isPending) return <Loading />;
  if (!detail.data) return <LoadError error={new Error('This entry does not exist')} />;
  return <Detail entry={detail.data} home={household.data.homeCurrency} />;
}

/** Where Edit goes for each kind of entry. */
function editPath(e: EntryDetail): string | null {
  if (!e.editable) return null;
  if (e.kind === 'expense')
    return e.tag === 'Spending' ? `/spending/log/${e.entryId}?from=history` : `/expense?edit=${e.entryId}`;
  if (e.kind === 'transfer') return `/move?edit=${e.entryId}`;
  if (e.kind === 'income') return `/income/unexpected?edit=${e.entryId}`;
  return null;
}

const KIND_LABELS: Record<string, string> = {
  Spending: 'Spend',
  Bill: 'Bill',
  Income: 'Income',
  Unassigned: 'Unexpected money',
  Move: 'Move',
  Planning: 'Planning',
  Count: 'Count',
  'Self-loan': 'Self-loan',
  Setup: 'Starting balance',
  Undo: 'Undo',
  Correction: 'Correction',
};

/** "Dec 2, 6:40 PM" in this device's time zone. */
const when = (iso: string) => {
  const d = new Date(iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
};

function change(newer: HistoryItem, older: HistoryItem, home: string): string {
  const parts: string[] = [];
  if (newer.amountCents !== older.amountCents || newer.currency !== older.currency) {
    parts.push(
      `Amount changed from ${entryAmount({ ...older, direction: 'none' }, home)} to ${entryAmount({ ...newer, direction: 'none' }, home)}`,
    );
  }
  if (newer.occurredOn !== older.occurredOn) parts.push(`date moved to ${formatDate(newer.occurredOn)}`);
  if (newer.subtitle !== older.subtitle && parts.length === 0) parts.push(`Changed: ${newer.subtitle}`);
  if (newer.title !== older.title && parts.length === 0) parts.push(`Changed to ${newer.title}`);
  const text = parts.join(', ') || 'Saved again';
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function Detail({ entry: e, home }: { entry: EntryDetail; home: string }) {
  const navigate = useNavigate();
  const [confirming, setConfirming] = useState(false);
  const undo = useSave(undoEntry, {
    // What undo couldn't put back (a due date changed since) is said on History.
    onSaved: ({ notes }) =>
      navigate('/history', { state: notes.length > 0 ? { notice: `Undone. ${notes.join('. ')}.` } : null }),
  });
  const edit = editPath(e);
  const show = (cents: number, currency: string) =>
    `${currency !== home ? `${currency} ` : ''}${formatAmount(cents, currency, home, true)}`;
  const account = e.lines.find((l) => l.side === 'account');
  const rows: [string, string][] = [
    ['Date', weekdayDate(e.occurredOn)],
    ...(account && (e.kind === 'expense' || e.kind === 'income' || e.kind === 'adjustment')
      ? [
          [
            e.kind === 'income' ? 'Landed in' : e.kind === 'adjustment' ? 'Account' : 'Paid from',
            `${account.name} · ${account.currency}`,
          ] as [string, string],
        ]
      : []),
    ...(e.tag === 'Spending' ? [['Category', e.categoryName ?? 'Unlabeled'] as [string, string]] : []),
    ...(e.spendingPeriod
      ? [
          ['Spending week', `${formatDate(e.spendingPeriod.start)}–${formatDate(e.spendingPeriod.end)}`] as [
            string,
            string,
          ],
        ]
      : []),
    ...(e.note && e.tag !== 'Unassigned' ? [['Note', e.note] as [string, string]] : []),
  ];
  const history = [e, ...e.versions];

  return (
    <>
      <Page>
        <BackHeader to="/history" backLabel="History" title={<span className="sr-only">Entry</span>} />
        <div className="-mt-4 flex flex-col gap-2">
          <div className="flex gap-2">
            <Badge>{KIND_LABELS[e.tag] ?? e.tag}</Badge>
            {e.edited && <Badge tone="warning">Edited</Badge>}
            {e.correction && <Badge tone="warning">{e.kind === 'reversal' ? 'Undo' : 'Replaced'}</Badge>}
          </div>
          <h1 className="font-display text-5xl font-semibold tabular-nums">{entryAmount(e, home)}</h1>
          <p className="text-lg text-muted-foreground">
            {[e.title, e.tag === 'Spending' ? e.note : e.subtitle].filter(Boolean).join(' · ')}
          </p>
        </div>

        <dl className="divide-y rounded-2xl border bg-card px-5">
          {rows.map(([label, value]) => (
            <div key={label} className="flex justify-between gap-3 py-4 text-base">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="text-right font-semibold">{value}</dd>
            </div>
          ))}
        </dl>

        <section aria-labelledby="changed" className="flex flex-col gap-3">
          <SectionTitle id="changed">What it changed</SectionTitle>
          <ul className="divide-y rounded-2xl border bg-card">
            {e.lines.map((l) => (
              <li
                key={`${l.subsectionId ?? l.locationId}-${l.amountCents}`}
                className="flex items-center justify-between gap-3 px-5 py-4"
              >
                <span className="flex flex-col">
                  <span className="text-lg font-semibold">{l.name}</span>
                  <span className="text-sm text-muted-foreground">
                    {l.side === 'planned' ? 'What the money was for' : 'Where the money was'}
                    {l.origCurrency && l.origAmountCents !== null
                      ? ` · ${show(l.origAmountCents, l.origCurrency)} originally`
                      : ''}
                  </span>
                </span>
                <span className="text-lg font-semibold tabular-nums">{show(l.amountCents, l.currency)}</span>
              </li>
            ))}
          </ul>
        </section>

        {e.children.length > 0 && (
          <section aria-labelledby="with-it" className="flex flex-col gap-3">
            <SectionTitle id="with-it">Goes with it</SectionTitle>
            <ul className="divide-y rounded-2xl border bg-card">
              {e.children.map((c) => (
                <li key={c.entryId}>
                  <Link
                    to={`/history/${c.entryId}`}
                    className="flex justify-between gap-3 px-5 py-4 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    <span className="text-base font-semibold">{c.title}</span>
                    <span className="text-base tabular-nums">{entryAmount(c, home)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section aria-labelledby="changes" className="flex flex-col gap-3">
          <SectionTitle id="changes">Changes</SectionTitle>
          <ul className="divide-y rounded-2xl border bg-card px-5">
            {history.map((version, i) => {
              const older = history[i + 1];
              return (
                <li key={version.entryId} className="flex flex-col py-4">
                  <span className="text-base font-semibold">{older ? change(version, older, home) : 'Logged'}</span>
                  <span className="text-sm text-muted-foreground">
                    {when(version.createdAt)}
                    {older ? ' · the original was reversed and this one saved' : ''}
                  </span>
                </li>
              );
            })}
            {e.reversedBy && (
              <li className="flex flex-col py-4">
                <span className="text-base font-semibold">Undone</span>
                <Link
                  to={`/history/${e.reversedBy}`}
                  className="text-sm text-primary underline-offset-2 hover:underline"
                >
                  See the reversal
                </Link>
              </li>
            )}
          </ul>
        </section>

        <p className="rounded-2xl bg-secondary p-4 text-base text-muted-foreground">
          Nothing is overwritten. Editing reverses the old entry and saves a new one, so balances you already counted
          still add up.
          {e.undoable && !edit ? ' To change this one, undo it and enter it again.' : ''}
        </p>
        {confirming && (
          <div role="alert" className="flex flex-col gap-3 rounded-2xl border border-destructive/30 bg-card p-4">
            <p className="text-base">
              Undo this entry
              {e.children.length > 0 ? ` and ${e.children.map((c) => c.title.toLowerCase()).join(', ')}` : ''}? Every
              balance goes back to what it was without it.
            </p>
            <div className="flex gap-3">
              <Button variant="outline" className="flex-1" onClick={() => setConfirming(false)}>
                Keep it
              </Button>
              <Button
                variant="destructive"
                className="flex-1"
                disabled={undo.isPending}
                onClick={() => undo.mutate(e.entryId)}
              >
                Yes, undo
              </Button>
            </div>
          </div>
        )}
        <SaveError error={undo.error} />
      </Page>
      {(edit || e.undoable) && (
        <BottomBar>
          {edit && (
            <Link to={edit} className={cn(buttonVariants(), 'flex-1')}>
              Edit
            </Link>
          )}
          {e.undoable && (
            <Button
              variant="outline"
              className={cn('border-destructive/40 text-destructive', !edit && 'flex-1')}
              onClick={() => setConfirming(true)}
            >
              Undo entry
            </Button>
          )}
        </BottomBar>
      )}
    </>
  );
}
