/**
 * Account detail (AccountDetail): what an account holds, by subsection. Fix the split opens
 * "Where is your money?" for the account's currency. M12: subsections can be grouped here to
 * see their total; tap a subsection to add it to a group, tap a group to open it.
 */
import { type AccountGroup, groupAccountRows } from '@sfa/core';
import { useQuery } from '@tanstack/react-query';
import { Check, ChevronRight, Pencil } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { AddToGroupSheet, EditGroupSheet } from '@/components/account-groups';
import { BackHeader, Badge, BottomBar, List, LoadError, Loading, Note, Page, SectionTitle } from '@/components/screen';
import { Button, buttonVariants } from '@/components/ui/button';
import { getAccountGroups, getShareRows, type ShareRow } from '@/db/repo';
import { formatAmount, formatDate } from '@/lib/format';
import { useAccounts, useHousehold } from '@/lib/queries';
import { cn } from '@/lib/utils';

const KIND_LABELS = { bank: 'Bank', cash: 'Cash', credit_card: 'Credit card', other: 'Other' } as const;

export function AccountDetailPage() {
  const { id = '' } = useParams();
  const accounts = useAccounts();
  const household = useHousehold();
  const shares = useQuery({ queryKey: ['shares', 'all'], queryFn: () => getShareRows() });
  const groups = useQuery({ queryKey: ['groups', id], queryFn: () => getAccountGroups(id) });
  const [openGroups, toggleGroup] = useOpenGroups(id);
  const [grouping, setGrouping] = useState<ShareRow | null>(null);
  const [editing, setEditing] = useState<AccountGroup | null>(null);
  const error = accounts.error ?? shares.error ?? household.error ?? groups.error;
  if (error) return <LoadError error={error} />;
  if (!accounts.data || !shares.data || !household.data || !groups.data) return <Loading />;
  const account = accounts.data.find((a) => a.id === id);
  if (!account) return <LoadError error={new Error('This account is archived or does not exist.')} />;
  const home = household.data.homeCurrency;
  const show = (cents: number) => formatAmount(cents, account.currency, home);
  const placed = household.data.placedAt !== null;
  const here = shares.data.filter((s) => s.locationId === id);
  const total = here.reduce((s, x) => s + x.cents, 0);
  const matches = total === account.balanceCents;
  const { groups: accountGroups, memberOf } = groups.data;
  const rows = groupAccountRows(
    here.map((s) => ({ ...s, system: isPool(s.role) })),
    accountGroups,
    memberOf,
  );
  const owedElsewhere = (subsectionId: string) =>
    shares.data.filter(
      (s) => s.subsectionId === subsectionId && s.cents < 0 && s.locationKind === 'credit_card' && s.locationId !== id,
    );
  /** One subsection's share here. Subsections open "Add to a group"; the two pools don't group. */
  const line = (s: ShareRow & { system?: boolean }, nested = false) => {
    const owes = owedElsewhere(s.subsectionId);
    // M10: Unassigned's money in an account is "Not sorted yet" below zero (subsections
    // count more here than the account holds) and unclaimed money above zero.
    const unassigned = s.role === 'unassigned';
    const unsorted = unassigned && s.cents < 0 && account.kind !== 'credit_card';
    const name = unsorted ? 'Not sorted yet' : s.subsectionName;
    const detail =
      s.role === 'correction'
        ? 'Not explained yet'
        : s.cents < 0 && account.kind === 'credit_card'
          ? 'Owed on the card'
          : unsorted
            ? `Subsections count ${show(-s.cents)} more here than it holds · Fix the split`
            : unassigned
              ? 'Not tied to a subsection yet'
              : s.status === 'out_of_place'
                ? `Should be in ${s.mainLocationName ?? 'its main account'}`
                : [
                    'Kept here',
                    ...owes.map((o) => `also owes ${formatAmount(-o.cents, o.currency, home)} on ${o.locationName}`),
                  ].join(' · ');
    const content = (
      <>
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="flex flex-wrap items-center gap-2 text-lg font-semibold">
            {name}
            {unsorted ? (
              <Badge tone="warning">To sort</Badge>
            ) : (
              !unassigned &&
              s.role !== 'correction' &&
              s.status === 'out_of_place' &&
              !(s.cents < 0 && account.kind === 'credit_card') && <Badge tone="warning">Out of place</Badge>
            )}
          </span>
          <span className="text-sm text-muted-foreground">{detail}</span>
        </span>
        <span className="text-lg font-semibold tabular-nums">{show(s.cents)}</span>
      </>
    );
    const layout = cn('flex w-full items-center justify-between gap-3 py-4 pr-5', nested ? 'pl-12' : 'pl-5');
    // M15: a pool's row opens Move between subsections; Corrections pre-fills what clears it.
    if (isPool(s.role)) {
      const amount = s.role === 'correction' ? `&amount=${Math.abs(s.cents)}` : '';
      return (
        <Link
          to={`/subsections/move?account=${account.id}&subsection=${s.subsectionId}${amount}`}
          className={cn(
            layout,
            'min-h-14 outline-none hover:bg-secondary/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
          )}
        >
          {content}
        </Link>
      );
    }
    return (
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => setGrouping(s)}
        className={cn(
          layout,
          'min-h-14 text-left outline-none hover:bg-secondary/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
        )}
      >
        {content}
      </button>
    );
  };
  const subtitle = [
    account.lastCount ? `Counted ${formatDate(account.lastCount.asOf)}` : null,
    account.landingFor.length > 0 ? 'paycheck lands here' : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <>
      <Page>
        <BackHeader
          to="/accounts"
          backLabel="Accounts"
          title={account.name}
          description={`${KIND_LABELS[account.kind]} · ${account.currency}`}
        />
        <div className="flex flex-col gap-1">
          <p className="font-display text-4xl font-semibold tabular-nums">{show(account.balanceCents)}</p>
          {subtitle && <p className="text-base text-muted-foreground">{subtitle}</p>}
          <Link
            to={`/accounts/${account.id}/correct`}
            className="flex min-h-11 items-center gap-1 self-start rounded px-1 -ml-1 text-base font-semibold text-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            Correct balance
            <ChevronRight aria-hidden className="size-5" />
          </Link>
        </div>
        {!placed ? (
          <Note tone="neutral">
            <Link to="/placement" className="font-semibold text-primary underline">
              Finish setting up where your money is
            </Link>{' '}
            to see which subsections' money is in this account.
          </Note>
        ) : (
          <>
            <section aria-labelledby="whats-in-it" className="flex flex-col gap-3">
              <SectionTitle id="whats-in-it">What's in it</SectionTitle>
              {here.length === 0 ? (
                <p className="text-base text-muted-foreground">Nothing is held here.</p>
              ) : (
                <List label="What's in it">
                  {rows.map((r) =>
                    r.kind === 'row' ? (
                      <li key={r.row.subsectionId}>{line(r.row)}</li>
                    ) : (
                      <li key={r.group.id}>
                        <button
                          type="button"
                          aria-expanded={openGroups.has(r.group.id)}
                          aria-controls={`group-${r.group.id}`}
                          onClick={() => toggleGroup(r.group.id)}
                          className="flex min-h-14 w-full items-center justify-between gap-3 px-5 py-4 text-left outline-none hover:bg-secondary/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                        >
                          <span className="flex min-w-0 items-center gap-2 text-lg font-semibold">
                            <ChevronRight
                              aria-hidden
                              className={cn(
                                'size-5 shrink-0 text-muted-foreground transition-transform',
                                openGroups.has(r.group.id) && 'rotate-90',
                              )}
                            />
                            {r.group.name}
                            <span className="text-base font-normal text-muted-foreground">({r.rows.length})</span>
                          </span>
                          <span className="text-lg font-semibold tabular-nums">{show(r.totalCents)}</span>
                        </button>
                        {openGroups.has(r.group.id) && (
                          <div id={`group-${r.group.id}`} className="border-t bg-secondary/30">
                            <ul aria-label={r.group.name} className="divide-y">
                              {r.rows.map((s) => (
                                <li key={s.subsectionId}>{line(s, true)}</li>
                              ))}
                            </ul>
                            <div className="flex justify-end border-t px-3 py-1">
                              <Button
                                type="button"
                                variant="ghost"
                                className="min-h-11 text-primary"
                                onClick={() => setEditing(r.group)}
                              >
                                <Pencil aria-hidden className="size-4" />
                                Edit group
                              </Button>
                            </div>
                          </div>
                        )}
                      </li>
                    ),
                  )}
                </List>
              )}
              <div className="flex items-center justify-between gap-3 rounded-2xl border bg-card px-5 py-4">
                <span className="text-base">Adds up to the account balance</span>
                <span
                  className={cn(
                    'flex items-center gap-1 font-semibold tabular-nums',
                    matches ? 'text-primary' : 'text-warning',
                  )}
                >
                  {show(total)} {matches && <Check className="size-4" aria-label="matches" />}
                </span>
              </div>
            </section>
            <Note tone="neutral">
              <strong>Fix the split</strong> if a subsection's money is really somewhere else. It only changes whose
              money is where; nothing moves and the balance stays the same.
            </Note>
          </>
        )}
      </Page>
      <BottomBar>
        <Link to={`/move?from=${account.id}`} className={cn(buttonVariants(), 'flex-1')}>
          Move money
        </Link>
        {placed && (
          <Link to={`/placement?currency=${account.currency}`} className={buttonVariants({ variant: 'outline' })}>
            Fix the split
          </Link>
        )}
      </BottomBar>
      {grouping && (
        <AddToGroupSheet
          open
          onOpenChange={(o) => !o && setGrouping(null)}
          locationId={account.id}
          accountName={account.name}
          subsection={{ id: grouping.subsectionId, name: grouping.subsectionName }}
          groups={accountGroups}
          currentGroupId={memberOf.get(grouping.subsectionId) ?? null}
        />
      )}
      <EditGroupSheet group={editing} onOpenChange={(o) => !o && setEditing(null)} />
    </>
  );
}

/** Spending money, Unassigned and (M14) Corrections: never grouped, listed last. */
const isPool = (role: string) => role === 'remainder' || role === 'unassigned' || role === 'correction';

/** Which groups are open on this account, remembered on this device only (starts closed). */
function useOpenGroups(locationId: string): [Set<string>, (groupId: string) => void] {
  const key = `sfa.openGroups.${locationId}`;
  const [open, setOpen] = useState<Set<string>>(() => {
    try {
      const saved = localStorage.getItem(key);
      return new Set(saved ? (JSON.parse(saved) as string[]) : []);
    } catch {
      return new Set();
    }
  });
  const toggle = (groupId: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      try {
        localStorage.setItem(key, JSON.stringify([...next]));
      } catch {
        // Storage can be unavailable (private mode); the state still works for this visit.
      }
      return next;
    });
  return [open, toggle];
}
