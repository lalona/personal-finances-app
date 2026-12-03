/**
 * Edit income: the source's settings, the subsections it funds in priority order, and archiving,
 * which asks where each of those subsections gets its money from now on.
 */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { NativeSelect, SaveError } from '@/components/form';
import { FormDialog } from '@/components/form-dialog';
import { BottomBar, FormHeader, List, LoadError, Loading, Page, SectionTitle } from '@/components/screen';
import { Button } from '@/components/ui/button';
import {
  archiveIncomeSource,
  getIncomeSource,
  type IncomePlan,
  type IncomeSourceInput,
  type IncomeSourceRow,
  isIncomeCurrencyLocked,
  listIncomeSkips,
  undoIncomeSkip,
  updateIncomeSource,
} from '@/db/repo';
import { formatAmount, formatDate, periodNoun } from '@/lib/format';
import { useHousehold, useIncomeSources, useLocations, usePlan, useSave } from '@/lib/queries';
import { IncomeForm } from './income-form';

export function EditIncomePage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const household = useHousehold();
  const locations = useLocations();
  const plan = usePlan();
  const source = useQuery({ queryKey: ['income-source', id], queryFn: () => getIncomeSource(id) });
  const locked = useQuery({ queryKey: ['income-locked', id], queryFn: () => isIncomeCurrencyLocked(id) });
  const save = useSave((input: IncomeSourceInput) => updateIncomeSource(id, input));
  const [archiving, setArchiving] = useState(false);

  const error = household.error ?? locations.error ?? plan.error ?? source.error ?? locked.error;
  if (error) return <LoadError error={error} />;
  if (!household.data || !locations.data || !plan.data || !source.data || locked.data === undefined) return <Loading />;
  const home = household.data.homeCurrency;
  const income = plan.data.incomes.find((i) => i.source.id === id);
  const show = (cents: number) => formatAmount(cents, source.data.currency, home);

  return (
    <>
      <Page>
        <FormHeader title="Edit income" cancelTo="/income" />
        <IncomeForm
          id="edit-income"
          initial={source.data}
          homeCurrency={home}
          currencyLocked={locked.data}
          locations={locations.data.filter((l) => l.kind !== 'credit_card')}
          onSubmit={(input) => save.mutate(input, { onSuccess: () => navigate('/income') })}
        />
        <p className="-mt-2 text-sm text-muted-foreground">
          Changes apply from the next planning period. Logged income stays as it was.
        </p>

        {income && income.subsections.length > 0 && (
          <section aria-labelledby="funds" className="flex flex-col gap-3">
            <SectionTitle
              id="funds"
              right={
                <Link to="/subsections" className="font-semibold text-primary hover:underline">
                  Reorder
                </Link>
              }
            >
              Funds, in this order
            </SectionTitle>
            <List label="Funds, in this order">
              {income.subsections.map((s, i) => (
                <li key={s.subsection.id} className="flex items-center gap-4 px-5 py-3">
                  <span className="w-5 text-sm text-muted-foreground">{i + 1}</span>
                  <span className="flex-1 text-base">{s.subsection.name}</span>
                  <span className="font-semibold tabular-nums">{show(s.contributionCents)}</span>
                </li>
              ))}
            </List>
            <div className="flex justify-between text-base">
              <span>
                Planned <strong>{show(income.plannedCents)}</strong> of {show(income.source.minExpectedCents)}
              </span>
              <span className="text-right">
                To spending money <strong className="text-primary">{show(income.leftForSpendingCents)}</strong>
              </span>
            </div>
          </section>
        )}

        <SkippedPeriods source={source.data} />

        <section className="flex flex-col gap-3 rounded-2xl border border-destructive/30 bg-card p-5">
          <h2 className="text-lg font-semibold">Stop this income</h2>
          <p className="text-base text-muted-foreground">
            Ends its reminders and its allocation loop.{' '}
            {income && income.subsections.length > 0
              ? `Its ${income.subsections.length} subsection${income.subsections.length === 1 ? '' : 's'} stay; you'll pick another income to fund them, or fund them by hand.`
              : 'Logged income stays in your history.'}
          </p>
          <Button variant="destructive" onClick={() => setArchiving(true)}>
            Archive income source
          </Button>
        </section>
        <SaveError error={save.error} />
      </Page>
      <BottomBar>
        <Button type="submit" form="edit-income" className="flex-1" disabled={save.isPending}>
          Save changes
        </Button>
      </BottomBar>
      {archiving && income && <ArchiveIncomeDialog income={income} home={home} onClose={() => setArchiving(false)} />}
    </>
  );
}

/** Periods marked "No paycheck", with Undo (the period is due again). */
function SkippedPeriods({ source }: { source: IncomeSourceRow }) {
  const skips = useQuery({ queryKey: ['income-skips', source.id], queryFn: () => listIncomeSkips(source.id) });
  const undo = useSave(undoIncomeSkip);
  if (!skips.data || skips.data.length === 0) return null;
  const noun = periodNoun(source.cadence);
  return (
    <section aria-labelledby="skipped" className="flex flex-col gap-3">
      <SectionTitle id="skipped">No paycheck</SectionTitle>
      <List label="Periods with no paycheck">
        {skips.data.map((k) => (
          <li key={k.id} className="flex items-center justify-between gap-3 px-5 py-2">
            <span className="text-base">
              The {noun} of {formatDate(k.periodStart)}
            </span>
            <Button variant="ghost" onClick={() => undo.mutate(k.id)} disabled={undo.isPending}>
              Undo
              <span className="sr-only">
                {' '}
                no paycheck for the {noun} of {formatDate(k.periodStart)}
              </span>
            </Button>
          </li>
        ))}
      </List>
      <SaveError error={undo.error} />
    </section>
  );
}

function ArchiveIncomeDialog({ income, home, onClose }: { income: IncomePlan; home: string; onClose: () => void }) {
  const navigate = useNavigate();
  const sources = useIncomeSources();
  const others = (sources.data ?? []).filter((s) => s.id !== income.source.id && s.currency === income.source.currency);
  const [reassign, setReassign] = useState<Record<string, string>>(() =>
    Object.fromEntries(income.subsections.map((s) => [s.subsection.id, others[0]?.id ?? ''])),
  );
  const archive = useSave(() =>
    archiveIncomeSource(
      income.source.id,
      Object.fromEntries(income.subsections.map((s) => [s.subsection.id, reassign[s.subsection.id] || null])),
    ),
  );

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Archive ${income.source.name}`}
      formId="archive-income"
      submitLabel="Archive income source"
      pending={archive.isPending}
      error={archive.error}
    >
      <form
        id="archive-income"
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          archive.mutate(undefined, { onSuccess: () => navigate('/income') });
        }}
      >
        <p className="text-base text-muted-foreground">
          {income.subsections.length > 0
            ? 'Choose who funds each subsection from now on. They keep their money and move to the end of the new list.'
            : 'It funds no subsections. Its logged income stays in your history.'}
        </p>
        {income.subsections.length > 0 && (
          <List>
            {income.subsections.map((s) => (
              <li key={s.subsection.id} className="flex items-center justify-between gap-3 px-5 py-3">
                <label htmlFor={`reassign-${s.subsection.id}`} className="flex flex-col">
                  <span className="text-base font-semibold">{s.subsection.name}</span>
                  <span className="text-sm text-muted-foreground">
                    {formatAmount(s.balanceCents, s.subsection.currency, home)} saved
                  </span>
                </label>
                <div className="w-44">
                  <NativeSelect
                    id={`reassign-${s.subsection.id}`}
                    value={reassign[s.subsection.id] ?? ''}
                    onChange={(e) => setReassign({ ...reassign, [s.subsection.id]: e.target.value })}
                  >
                    {others.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                    <option value="">By hand</option>
                  </NativeSelect>
                </div>
              </li>
            ))}
          </List>
        )}
      </form>
    </FormDialog>
  );
}
