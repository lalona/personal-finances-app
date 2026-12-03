/**
 * Monthly review (Review): subsection targets met or behind, bills against their estimates,
 * each spending period and the totals per category. A month's spending periods are the ones
 * that start in it.
 */
import { today } from '@sfa/core';
import { Check, ChevronLeft, ChevronRight, CircleAlert } from 'lucide-react';
import { Link, Navigate, useNavigate, useParams } from 'react-router';
import { SaveError } from '@/components/form';
import { BackHeader, LoadError, Loading, Page, SectionTitle } from '@/components/screen';
import { Button } from '@/components/ui/button';
import { type MonthReview, raiseEstimate, type TargetRow } from '@/db/repo';
import { formatAmount, formatDate, formatRange, monthName, shiftMonth } from '@/lib/format';
import { useHousehold, useMonthReview, useSave } from '@/lib/queries';
import { cn } from '@/lib/utils';

export function ReviewPage() {
  const { month = '' } = useParams();
  const valid = /^\d{4}-(0[1-9]|1[0-2])$/.test(month);
  const household = useHousehold();
  const review = useMonthReview(valid ? month : '2000-01');
  if (!valid) return <Navigate to={`/review/${shiftMonth(today().slice(0, 7), -1)}`} replace />;
  const error = household.error ?? review.error;
  if (error) return <LoadError error={error} />;
  if (!household.data || !review.data) return <Loading />;
  return <Review review={review.data} home={household.data.homeCurrency} />;
}

function Review({ review: r, home }: { review: MonthReview; home: string }) {
  const navigate = useNavigate();
  const thisMonth = today().slice(0, 7);
  const show = (cents: number, currency: string, signed = false) =>
    `${currency !== home ? `${currency} ` : ''}${formatAmount(cents, currency, home, signed)}`;
  const spending = r.spending.find((s) => s.currency === home) ?? r.spending[0];
  const homeBills = r.bills.filter((b) => b.currency === home && b.estimateCents !== null);
  const billsOver = homeBills.reduce((s, b) => s + (b.paidCents - (b.estimateCents ?? 0)), 0);
  const raise = useSave(raiseEstimate);
  const next = shiftMonth(r.month, 1);
  const periodCount = spending?.periods.length ?? 0;

  const nav = (to: string, label: string, disabled: boolean, Icon: typeof ChevronLeft) =>
    disabled ? (
      <span className="grid size-11 place-items-center rounded-xl border text-muted-foreground/40" aria-hidden>
        <Icon className="size-5" />
      </span>
    ) : (
      <Link
        to={`/review/${to}`}
        aria-label={label}
        className="grid size-11 place-items-center rounded-xl border bg-card focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <Icon className="size-5" aria-hidden />
      </Link>
    );

  return (
    <Page>
      <BackHeader
        to="/history"
        backLabel="History"
        title={monthName(r.month, thisMonth.slice(0, 4))}
        description={`Did you hit your targets? ${formatDate(r.start)}–${formatDate(r.end)}${periodCount ? ` · ${periodCount} spending week${periodCount === 1 ? '' : 's'}` : ''}`}
        action={
          <div className="flex gap-2">
            {nav(shiftMonth(r.month, -1), 'Previous month', false, ChevronLeft)}
            {nav(next, 'Next month', next > thisMonth, ChevronRight)}
          </div>
        }
      />
      {!r.hasData && <p className="text-base text-muted-foreground">Nothing was recorded this month.</p>}

      <dl className="grid grid-cols-3 gap-3">
        <Tile label="Targets met" value={`${r.met} of ${r.total}`} />
        <Tile
          label="Spending"
          value={spending ? show(-spending.underCents, spending.currency, true) : '—'}
          note={spending ? (spending.underCents >= 0 ? 'under plan' : 'over plan') : 'no weeks'}
          tone={spending ? (spending.underCents >= 0 ? 'good' : 'bad') : undefined}
        />
        <Tile
          label="Bills"
          value={homeBills.length ? show(billsOver, home, true) : '—'}
          note={homeBills.length ? (billsOver > 0 ? 'over estimates' : 'within estimates') : 'none paid'}
          tone={homeBills.length ? (billsOver > 0 ? 'bad' : 'good') : undefined}
        />
      </dl>

      {r.targets.length > 0 && (
        <section aria-labelledby="targets" className="flex flex-col gap-3">
          <SectionTitle id="targets">Subsection targets</SectionTitle>
          {r.targets.map((g) => (
            <div key={g.label} className="overflow-hidden rounded-2xl border bg-card">
              <h3 className="border-b bg-secondary/50 px-5 py-3 text-sm font-semibold text-muted-foreground">
                {g.label}
              </h3>
              <ul className="divide-y">
                {g.rows.map((t) => (
                  <TargetItem key={t.subsectionId} target={t} show={show} />
                ))}
              </ul>
            </div>
          ))}
        </section>
      )}

      {r.bills.length > 0 && (
        <section aria-labelledby="bills" className="flex flex-col gap-3">
          <SectionTitle id="bills">Bills: estimate vs paid</SectionTitle>
          <ul className="divide-y rounded-2xl border bg-card">
            {r.bills.map((b) => {
              const diff = b.estimateCents === null ? null : b.paidCents - b.estimateCents;
              return (
                <li key={b.subsectionId} className="flex items-center justify-between gap-3 px-5 py-4">
                  <span className="flex flex-col">
                    <span className="text-lg font-semibold">{b.name}</span>
                    <span className="text-sm text-muted-foreground">
                      {b.estimateCents === null
                        ? `No estimate · paid ${show(b.paidCents, b.currency)}`
                        : b.fixed
                          ? `${diff === 0 ? 'Fixed' : `Planned ${show(b.estimateCents, b.currency)}`} · paid ${show(b.paidCents, b.currency)}`
                          : `${b.billCount > 1 ? `${b.billCount} bills · ` : ''}Estimated ~${show(b.estimateCents, b.currency)} · paid ${show(b.paidCents, b.currency)}`}
                    </span>
                  </span>
                  <span
                    className={cn(
                      'text-base font-semibold tabular-nums',
                      diff === null || diff === 0
                        ? 'text-muted-foreground'
                        : diff > 0
                          ? 'text-warning'
                          : 'text-primary',
                    )}
                  >
                    {diff === null ? '' : diff === 0 ? 'Exact' : show(diff, b.currency, true)}
                  </span>
                </li>
              );
            })}
          </ul>
          {r.raises.map((s) => (
            <Button
              key={s.key}
              variant="outline"
              disabled={raise.isPending}
              onClick={() =>
                raise.mutate({ lineItemId: s.lineItemId, subsectionId: s.subsectionId, estimateCents: s.estimateCents })
              }
            >
              Raise {s.name.toLowerCase()} estimate to {show(s.paidCents, s.currency)}
            </Button>
          ))}
          <SaveError error={raise.error} />
        </section>
      )}

      {r.spending.map((s) => (
        <section key={s.currency} aria-labelledby={`spending-${s.currency}`} className="flex flex-col gap-3">
          <SectionTitle id={`spending-${s.currency}`}>Weekly spending · {s.currency}</SectionTitle>
          <div className="flex flex-col gap-4 rounded-2xl border bg-card p-5">
            {s.periods.map((p, i) => {
              const over = p.leftCents < 0;
              const fill = p.availableCents > 0 ? Math.min(100, (p.spentCents / p.availableCents) * 100) : 100;
              return (
                <div key={p.start} className="flex flex-col gap-1.5">
                  <p className="flex justify-between text-base font-semibold">
                    <span>{formatRange(p.start, p.end)}</span>
                    <span className={over ? 'text-warning' : 'text-primary'}>
                      {over ? `Over ${show(-p.leftCents, s.currency)}` : `Left ${show(p.leftCents, s.currency)}`}
                    </span>
                  </p>
                  <div className="h-2.5 overflow-hidden rounded-full bg-secondary" aria-hidden>
                    <div
                      className={cn('h-full rounded-full', over ? 'bg-warning' : 'bg-primary')}
                      style={{ width: `${fill}%` }}
                    />
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {show(p.spentCents, s.currency)} of {show(p.availableCents, s.currency)}
                    {p.carriedCents > 0
                      ? ` · started with ${show(p.carriedCents, s.currency)}${i === 0 ? ' carried in' : ''}`
                      : p.carriedCents < 0
                        ? ` · started ${show(-p.carriedCents, s.currency)} lower`
                        : ''}
                  </p>
                </div>
              );
            })}
            <p className="flex justify-between gap-3 border-t pt-4 text-base">
              <span>
                Spent {show(s.spentCents, s.currency)} of {show(s.plannedCents, s.currency)} from paychecks
              </span>
              <strong className="tabular-nums">{show(s.carriedOutCents, s.currency)} carried</strong>
            </p>
          </div>
          {(s.categories.length > 0 || s.untrackedCents !== 0) && (
            <div className="flex flex-col gap-2 rounded-2xl border bg-card p-5">
              <h3 className="text-base font-semibold text-muted-foreground">By category</h3>
              {s.categories.map((c) => (
                <p key={c.name} className="flex justify-between text-base">
                  <span>{c.name}</span>
                  <span className="font-semibold tabular-nums">{show(c.cents, s.currency)}</span>
                </p>
              ))}
              {s.untrackedCents !== 0 && (
                <p className="flex justify-between text-base">
                  <span className="text-warning">Untracked</span>
                  <span className="font-semibold tabular-nums">{show(s.untrackedCents, s.currency)}</span>
                </p>
              )}
            </div>
          )}
        </section>
      ))}
      {r.hasData && (
        <Button variant="ghost" onClick={() => navigate('/history')}>
          Back to history
        </Button>
      )}
    </Page>
  );
}

function Tile({ label, value, note, tone }: { label: string; value: string; note?: string; tone?: 'good' | 'bad' }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-2xl border bg-card p-4">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          'font-display text-2xl font-semibold tabular-nums',
          tone === 'good' && 'text-primary',
          tone === 'bad' && 'text-warning',
        )}
      >
        {value}
      </dd>
      {note && <dd className="text-sm text-muted-foreground">{note}</dd>}
    </div>
  );
}

function TargetItem({ target: t, show }: { target: TargetRow; show: (cents: number, currency: string) => string }) {
  const behind = t.kind === 'behind';
  const label =
    t.kind === 'behind'
      ? `Behind ${show(t.amountCents, t.currency)}`
      : t.kind === 'ahead'
        ? `Ahead ${show(t.amountCents, t.currency)}`
        : t.goal
          ? 'On track'
          : 'Met';
  return (
    <li className="flex items-center gap-3 px-5 py-4">
      <span
        className={cn(
          'grid size-8 shrink-0 place-items-center rounded-full',
          behind ? 'bg-warning-soft text-warning' : 'bg-primary-soft text-primary',
        )}
        aria-hidden
      >
        {behind ? <CircleAlert className="size-4" /> : <Check className="size-4" />}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-lg font-semibold">{t.name}</span>
        <span className="text-sm text-muted-foreground">
          {t.goal
            ? `${show(t.goal.balanceCents, t.currency)} saved · goal ${show(t.goal.targetCents, t.currency)} by ${formatDate(t.goal.targetDate)}`
            : `${show(t.receivedCents, t.currency)} of ${show(t.plannedCents, t.currency)}`}
        </span>
      </span>
      <span className={cn('text-base font-semibold', behind ? 'text-warning' : 'text-primary')}>{label}</span>
    </li>
  );
}
