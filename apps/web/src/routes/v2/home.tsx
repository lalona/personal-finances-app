/**
 * v2 Home: the weekly spending card, Add movement, shortcuts (always shown, or scheduled and due: M33),
 * Coming up and the latest movements.
 */

import { dayNumber, today } from '@sfa/core';
import { Plus } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router';
import { Card, List, LoadError, Loading, SectionTitle } from '@/components/screen';
import { formatDate } from '@/lib/format';
import { useShortcutNotNow } from '@/lib/shortcut-not-now';
import { cn } from '@/lib/utils';
import {
  useV2Buckets,
  useV2ComingUp,
  useV2HomeShortcuts,
  useV2Household,
  useV2Locations,
  useV2RecentMovements,
  useV2SpendingCard,
} from '@/lib/v2-queries';
import type { SavedMovement } from './add-movement';
import { coverTitle } from './cover';
import { dayLabel } from './dates';
import { TabPage, v2Amount } from './layout';
import { SavedPopup } from './saved-popup';
import { ShortcutChips } from './shortcuts';

export function V2HomePage() {
  const navigate = useNavigate();
  const saved = (useLocation().state as { saved?: SavedMovement } | null)?.saved;
  const household = useV2Household();
  const card = useV2SpendingCard();
  const recent = useV2RecentMovements();
  const locations = useV2Locations();
  const buckets = useV2Buckets();
  const coming = useV2ComingUp();
  const [notNow, putOff] = useShortcutNotNow();
  const shortcuts = useV2HomeShortcuts(notNow);
  const error = household.error ?? card.error ?? recent.error ?? locations.error ?? buckets.error ?? coming.error;
  if (error) return <LoadError error={error} />;
  if (!household.data || card.isPending || !recent.data || !locations.data || !buckets.data || !coming.data) {
    return <Loading />;
  }
  const home = household.data.homeCurrency;
  const s = card.data;
  const locationName = new Map(locations.data.map((l) => [l.id, l]));
  const bucketName = new Map(buckets.data.map((b) => [b.id, b.name]));
  const pairLabel = (locationId: string, bucketId: string) =>
    `${locationName.get(locationId)?.name ?? '?'} / ${bucketName.get(bucketId) ?? '?'}`;

  return (
    <TabPage>
      <header className="flex flex-col gap-0.5">
        {s && (
          <p className="text-sm text-muted-foreground">
            This week · {formatDate(s.week.start)} – {formatDate(s.week.end)}
          </p>
        )}
        <h1 className="font-display text-2xl font-semibold">Home</h1>
      </header>

      {s ? (
        <section aria-labelledby="spending-card" className="flex flex-col gap-3 rounded-2xl border bg-card p-5">
          <p id="spending-card" className="text-sm font-medium text-muted-foreground">
            {bucketName.get(s.bucketId) ?? 'Weekly spending'}
          </p>
          <p className="flex items-baseline gap-2">
            <span className={cn('text-5xl font-semibold tracking-tight', s.left < 0 && 'text-destructive')}>
              {v2Amount(s.left, s.currency, home)}
            </span>
            <span className="text-base text-muted-foreground">left</span>
          </p>
          {s.weekly !== null && (
            <div
              role="progressbar"
              aria-label="Weekly spending left"
              aria-valuemin={0}
              aria-valuemax={s.weekly}
              aria-valuenow={Math.max(0, Math.min(s.left, s.weekly))}
              className="h-2 overflow-hidden rounded-full bg-muted"
            >
              <div
                className="h-full rounded-full bg-primary"
                style={{ width: `${Math.max(0, Math.min(100, (s.left / s.weekly) * 100))}%` }}
              />
            </div>
          )}
          <p className="flex justify-between text-sm text-muted-foreground">
            <span>
              {v2Amount(s.spent, s.currency, home)} spent
              {s.weekly !== null && ` of ${v2Amount(s.weekly, s.currency, home)}`}
            </span>
            <span>
              {s.daysLeft} {s.daysLeft === 1 ? 'day' : 'days'} left
            </span>
          </p>
        </section>
      ) : (
        <Card>
          <p className="text-base text-muted-foreground">
            Choose the bucket you spend from each week in{' '}
            <Link to="/v2/settings" className="font-semibold text-primary underline-offset-4 hover:underline">
              Settings
            </Link>{' '}
            to see what's left here.
          </p>
        </Card>
      )}

      <Link
        to="/v2/move"
        className="flex h-13 items-center justify-center gap-2 rounded-xl bg-primary text-base font-semibold text-primary-foreground hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <Plus className="size-5" aria-hidden />
        Add movement
      </Link>
      <Link
        to="/v2/count"
        className="-mt-2 flex h-12 items-center justify-center rounded-xl border text-base font-semibold hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        Count
      </Link>
      <ShortcutChips label="Shortcuts" items={shortcuts.data ?? []} onNotNow={putOff} />

      <section className="flex flex-col gap-2" aria-labelledby="coming-up">
        <SectionTitle
          id="coming-up"
          right={
            <Link to="/v2/plan" className="font-semibold text-primary">
              Plan
            </Link>
          }
        >
          Coming up
        </SectionTitle>
        {coming.data.length === 0 ? (
          <p className="text-base text-muted-foreground">
            Nothing in the next two weeks. Plan bills and transfers to be reminded here.
          </p>
        ) : (
          <List label="Coming up">
            {coming.data.map((o) => {
              const overdue = dayNumber(o.showOn) < dayNumber(today());
              const currency = o.currency || home;
              const cover = o.plan.kind === 'cover';
              return (
                <li key={`${o.plannedId}|${o.dueOn}`}>
                  <Link to={`/v2/coming/${o.plannedId}/${o.dueOn}`} className="flex items-center gap-3 px-4 py-3">
                    <div className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-base">
                        {cover
                          ? coverTitle(
                              o,
                              (id) => locationName.get(id)?.name ?? '?',
                              (id) => bucketName.get(id) ?? '?',
                            )
                          : (o.plan.note ?? bucketName.get(o.plan.toBucketId) ?? 'Planned movement')}
                      </span>
                      <span className={cn('truncate text-sm', overdue ? 'text-warning' : 'text-muted-foreground')}>
                        {overdue ? 'Was due ' : ''}
                        {dayLabel(o.showOn)} ·{' '}
                        {cover ? 'Cover' : o.plan.loanId ? 'Loan' : (bucketName.get(o.plan.fromBucketId) ?? '?')}
                      </span>
                    </div>
                    <span className="text-base font-semibold">{v2Amount(o.expectedAmount, currency, home)}</span>
                  </Link>
                </li>
              );
            })}
          </List>
        )}
      </section>

      <section className="flex flex-col gap-2" aria-labelledby="recent">
        <SectionTitle
          id="recent"
          right={
            <Link to="/v2/history" className="font-semibold text-primary">
              See all
            </Link>
          }
        >
          Latest movements
        </SectionTitle>
        {recent.data.length === 0 ? (
          <p className="text-base text-muted-foreground">Nothing yet. Add your first movement above.</p>
        ) : (
          <List label="Latest movements">
            {recent.data.map((m) => {
              const from = locationName.get(m.fromLocationId);
              return (
                <li key={m.id}>
                  <Link to={`/v2/movements/${m.id}`} className="flex items-center gap-3 px-4 py-3">
                    <div className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-base">
                        {m.reversesId ? 'Undo: ' : ''}
                        {pairLabel(m.fromLocationId, m.fromBucketId)}
                      </span>
                      <span className="truncate text-sm text-muted-foreground">
                        → {pairLabel(m.toLocationId, m.toBucketId)} · {formatDate(m.occurredOn)}
                      </span>
                    </div>
                    <span className="text-base font-semibold">
                      {v2Amount(m.amountOut, from?.currency ?? home, home)}
                    </span>
                  </Link>
                </li>
              );
            })}
          </List>
        )}
      </section>
      {saved && (
        <SavedPopup key={saved.key} saved={saved} onClose={() => navigate('/v2', { replace: true, state: null })} />
      )}
    </TabPage>
  );
}
