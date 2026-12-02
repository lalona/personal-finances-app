/** Setup step 3: the subsections each income funds, with what each one costs per period. */
import { useState } from 'react';
import { Link } from 'react-router';
import { AddButton, Badge, BottomBar, List, LoadError, Loading, Page, SectionTitle } from '@/components/screen';
import { buttonVariants } from '@/components/ui/button';
import type { PlanOverview, SubsectionPlan, SubsectionRow } from '@/db/repo';
import { describeSubsectionPlan, subsectionTag } from '@/lib/describe';
import { formatAmount, perCadence } from '@/lib/format';
import { usePlan } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { SubsectionDialog } from '../subsections/subsection-dialog';
import { SetupHeader } from './setup-chrome';

const QUICK_ADD: { name: string; role: SubsectionRow['role'] }[] = [
  { name: 'Car insurance', role: 'obligatory' },
  { name: 'Phone', role: 'obligatory' },
  { name: 'Internet', role: 'obligatory' },
  { name: 'Gifts', role: 'goal' },
  { name: 'Medical', role: 'obligatory' },
  { name: 'Holidays', role: 'goal' },
];

type Open = { editing: SubsectionPlan | null; initial?: Partial<SubsectionRow> };

export function SetupSubsectionsPage() {
  const plan = usePlan();
  const [open, setOpen] = useState<Open | null>(null);
  if (plan.error) return <LoadError error={plan.error} />;
  if (!plan.data) return <Loading />;
  const p = plan.data;
  const taken = new Set([...p.incomes.flatMap((i) => i.subsections), ...p.byHand].map((s) => s.subsection.name));

  return (
    <>
      <Page>
        <SetupHeader
          step={3}
          canClose
          title="What do you set money aside for?"
          description="Each subsection is a pot with its own target, funded by one income source."
        />
        <section aria-labelledby="quick-add" className="flex flex-col gap-3">
          <SectionTitle id="quick-add">Quick add</SectionTitle>
          <div className="flex flex-wrap gap-2">
            {QUICK_ADD.filter((q) => !taken.has(q.name)).map((q) => (
              <button
                key={q.name}
                type="button"
                onClick={() => setOpen({ editing: null, initial: { name: q.name, role: q.role } })}
                className="min-h-11 rounded-full border bg-card px-4 text-base hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <span aria-hidden className="text-muted-foreground">
                  +{' '}
                </span>
                {q.name}
              </button>
            ))}
          </div>
        </section>

        {p.incomes.map((income) => {
          const show = (cents: number) => formatAmount(cents, income.source.currency, p.homeCurrency);
          const per = perCadence(income.source.cadence);
          return (
            <section
              key={income.source.id}
              aria-labelledby={`group-${income.source.id}`}
              className="flex flex-col gap-3"
            >
              <SectionTitle
                id={`group-${income.source.id}`}
                right={`${show(income.plannedCents)} of ${show(income.source.minExpectedCents)} ${per}`}
              >
                {income.source.name} · {income.source.currency}
              </SectionTitle>
              {income.subsections.length > 0 && (
                <PlanRows plans={income.subsections} plan={p} per={per} onOpen={(s) => setOpen({ editing: s })} />
              )}
              {income.source.isSpendingPeriodSource && (
                <div className="flex justify-between rounded-xl bg-primary-soft px-5 py-3 text-base">
                  <span>Left for spending money</span>
                  <strong className="tabular-nums">
                    {show(income.leftForSpendingCents)} {per}
                  </strong>
                </div>
              )}
            </section>
          );
        })}
        {p.byHand.length > 0 && (
          <section aria-labelledby="group-by-hand" className="flex flex-col gap-3">
            <SectionTitle id="group-by-hand">Funded by hand</SectionTitle>
            <PlanRows plans={p.byHand} plan={p} per="/ wk" onOpen={(s) => setOpen({ editing: s })} />
          </section>
        )}

        <AddButton onClick={() => setOpen({ editing: null })}>New subsection</AddButton>
        <p className="text-sm text-muted-foreground">
          Add bills to a subsection later from its page. Spending money and Unassigned are created for you.
        </p>
      </Page>

      <BottomBar>
        <Link to="/setup/accounts" className={cn(buttonVariants({ variant: 'outline' }), 'w-28')}>
          Back
        </Link>
        <Link to="/setup/balances" className={cn(buttonVariants(), 'flex-1')}>
          Continue to balances
        </Link>
      </BottomBar>

      {open && (
        <SubsectionDialog plan={p} editing={open.editing} initial={open.initial} onClose={() => setOpen(null)} />
      )}
    </>
  );
}

function PlanRows({
  plans,
  plan,
  per,
  onOpen,
}: {
  plans: SubsectionPlan[];
  plan: PlanOverview;
  per: string;
  onOpen: (s: SubsectionPlan) => void;
}) {
  return (
    <List>
      {plans.map((s) => {
        const tag = subsectionTag(s.subsection);
        return (
          <li key={s.subsection.id}>
            <button
              type="button"
              onClick={() => onOpen(s)}
              className="flex w-full items-center gap-4 px-5 py-4 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex flex-wrap items-center gap-2 text-lg font-semibold">
                  {s.subsection.name} {tag && <Badge tone={tag === 'goal' ? 'goal' : 'neutral'}>{tag}</Badge>}
                </span>
                <span className="text-sm text-muted-foreground">
                  {describeSubsectionPlan(s.subsection, s.lineItems.length, plan.homeCurrency)}
                </span>
              </span>
              <span className={cn('text-lg font-semibold tabular-nums', s.error && 'text-warning')}>
                {s.error
                  ? 'Needs a rate'
                  : `${formatAmount(s.contributionCents, s.subsection.currency, plan.homeCurrency)} ${per}`}
              </span>
            </button>
          </li>
        );
      })}
    </List>
  );
}
