/** New subsection and Edit subsection (locked currency, priority, balance, archive). */
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { NativeSelect, SaveError } from '@/components/form';
import { FormDialog } from '@/components/form-dialog';
import { BottomBar, Card, FormHeader, LoadError, Loading, Page } from '@/components/screen';
import { Button } from '@/components/ui/button';
import {
  archiveSubsection,
  createSubsection,
  isSubsectionCurrencyLocked,
  moveSubsectionPriority,
  type PlanOverview,
  type SubsectionPlan,
  updateSubsection,
} from '@/db/repo';
import { formatAmount } from '@/lib/format';
import { useIncomeSources, usePlan, useSave } from '@/lib/queries';
import { findPlan } from './subsection';
import { SubsectionForm, type SubsectionFormResult } from './subsection-form';

export function NewSubsectionPage() {
  const navigate = useNavigate();
  const plan = usePlan();
  const incomes = useIncomeSources();
  const save = useSave((input: SubsectionFormResult) => createSubsection(input));
  const error = plan.error ?? incomes.error;
  if (error) return <LoadError error={error} />;
  if (!plan.data || !incomes.data) return <Loading />;
  const p = plan.data;
  return (
    <>
      <Page>
        <FormHeader title="New subsection" cancelTo="/subsections" />
        <SubsectionForm
          id="new-subsection"
          mode="new"
          incomes={incomes.data}
          plan={p}
          unassignedCents={(c) => p.pools.find((pool) => pool.currency === c)?.unassignedCents ?? 0}
          onSubmit={(input) => save.mutate(input, { onSuccess: (id) => navigate(`/subsections/${id}`) })}
        />
        <SaveError error={save.error} />
      </Page>
      <BottomBar>
        <Button type="submit" form="new-subsection" className="flex-1" disabled={save.isPending}>
          Create subsection
        </Button>
      </BottomBar>
    </>
  );
}

export function EditSubsectionPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const plan = usePlan();
  const incomes = useIncomeSources();
  const locked = useQuery({ queryKey: ['subsection-locked', id], queryFn: () => isSubsectionCurrencyLocked(id) });
  const save = useSave(({ startingBalanceCents: _, ...input }: SubsectionFormResult) => updateSubsection(id, input));
  const move = useSave((direction: 'up' | 'down') => moveSubsectionPriority(id, direction));
  const [archiving, setArchiving] = useState(false);

  const error = plan.error ?? incomes.error ?? locked.error;
  if (error) return <LoadError error={error} />;
  if (!plan.data || !incomes.data || locked.data === undefined) return <Loading />;
  const found = findPlan(plan.data, id);
  if (!found) return <LoadError error={new Error('This subsection is archived or does not exist.')} />;
  const { sub, income, position } = found;
  const home = plan.data.homeCurrency;
  const show = (cents: number) => formatAmount(cents, sub.subsection.currency, home);
  const count = income?.subsections.length ?? 0;

  return (
    <>
      <Page>
        <FormHeader title="Edit subsection" cancelTo={`/subsections/${id}`} />
        <SubsectionForm
          id="edit-subsection"
          mode="edit"
          initial={sub.subsection}
          incomes={incomes.data}
          plan={plan.data}
          currencyLocked={locked.data}
          balanceCents={sub.balanceCents}
          onSubmit={(input) => save.mutate(input, { onSuccess: () => navigate(`/subsections/${id}`) })}
        />

        {income && position && (
          <div className="flex min-h-14 items-center justify-between rounded-xl border bg-card px-5 py-2">
            <span className="text-base">
              Priority {position} of {count} in {income.source.name}
            </span>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="Fund it earlier"
                disabled={position === 1 || move.isPending}
                onClick={() => move.mutate('up')}
              >
                <ChevronUp className="size-5" aria-hidden />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="Fund it later"
                disabled={position === count || move.isPending}
                onClick={() => move.mutate('down')}
              >
                <ChevronDown className="size-5" aria-hidden />
              </Button>
            </div>
          </div>
        )}

        <Card className="flex items-center justify-between gap-4">
          <div>
            <p className="text-sm text-muted-foreground">Balance</p>
            <p className="text-lg font-semibold tabular-nums">{show(sub.balanceCents)}</p>
          </div>
          <p className="max-w-52 text-right text-sm text-muted-foreground">
            Changes only through entries: add money, log an expense or move it.
          </p>
        </Card>

        <section className="flex flex-col gap-3 rounded-2xl border border-destructive/30 bg-card p-5">
          <h2 className="text-lg font-semibold">Archive subsection</h2>
          <p className="text-base text-muted-foreground">
            Stops funding it and hides it. Its history stays.
            {sub.balanceCents !== 0 &&
              ` First move its ${show(sub.balanceCents)} to another subsection or to spending money.`}
          </p>
          <Button variant="destructive" onClick={() => setArchiving(true)}>
            {sub.balanceCents !== 0 ? 'Move money and archive' : 'Archive subsection'}
          </Button>
        </section>
        <SaveError error={save.error ?? move.error} />
      </Page>
      <BottomBar>
        <Button type="submit" form="edit-subsection" className="flex-1" disabled={save.isPending}>
          Save changes
        </Button>
      </BottomBar>
      {archiving && <ArchiveDialog sub={sub} plan={plan.data} onClose={() => setArchiving(false)} />}
    </>
  );
}

function ArchiveDialog({ sub, plan, onClose }: { sub: SubsectionPlan; plan: PlanOverview; onClose: () => void }) {
  const navigate = useNavigate();
  const s = sub.subsection;
  const pools = plan.pools.find((p) => p.currency === s.currency);
  const others = [...plan.incomes.flatMap((i) => i.subsections), ...plan.byHand]
    .map((p) => p.subsection)
    .filter((o) => o.id !== s.id && o.currency === s.currency);
  const [moveTo, setMoveTo] = useState(pools?.remainderId ?? '');
  const archive = useSave(() => archiveSubsection(s.id, sub.balanceCents !== 0 ? { moveTo } : {}));
  const show = (cents: number) => formatAmount(cents, s.currency, plan.homeCurrency);

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Archive ${s.name}`}
      formId="archive-subsection"
      submitLabel={sub.balanceCents !== 0 ? 'Move money and archive' : 'Archive subsection'}
      pending={archive.isPending}
      error={archive.error}
    >
      <form
        id="archive-subsection"
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          archive.mutate(undefined, { onSuccess: () => navigate('/subsections') });
        }}
      >
        {sub.balanceCents !== 0 ? (
          <>
            <p className="text-base text-muted-foreground">
              {sub.balanceCents > 0
                ? `Its ${show(sub.balanceCents)} moves to:`
                : `It is overdrawn by ${show(-sub.balanceCents)}. Cover it from:`}
            </p>
            <label htmlFor="archive-move-to" className="sr-only">
              Move the money to
            </label>
            <NativeSelect id="archive-move-to" value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
              {pools && <option value={pools.remainderId}>Spending money</option>}
              {pools && <option value={pools.unassignedId}>Unassigned</option>}
              {others.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </NativeSelect>
          </>
        ) : (
          <p className="text-base text-muted-foreground">It holds no money. Its history stays.</p>
        )}
      </form>
    </FormDialog>
  );
}
