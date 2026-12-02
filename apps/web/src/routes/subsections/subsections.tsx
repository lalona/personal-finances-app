/**
 * Subsections: the system pools, then every subsection grouped by the income that funds it, in
 * priority order. Drag a row (or use the keyboard: focus the handle, Space, arrows, Space) to
 * change the order it gets funded in.
 */
import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { SaveError } from '@/components/form';
import { BackHeader, Badge, BottomBar, LoadError, Loading, Page, SectionTitle } from '@/components/screen';
import { buttonVariants } from '@/components/ui/button';
import { type PlanOverview, reorderSubsections, type SubsectionPlan } from '@/db/repo';
import { describeSubsectionPlan, subsectionTag } from '@/lib/describe';
import { formatAmount, perCadence } from '@/lib/format';
import { usePlan, useSave } from '@/lib/queries';
import { cn } from '@/lib/utils';

export function SubsectionsPage() {
  const plan = usePlan();
  if (plan.error) return <LoadError error={plan.error} />;
  if (!plan.data) return <Loading />;
  const p = plan.data;
  const home = p.homeCurrency;

  return (
    <>
      <Page>
        <BackHeader
          to="/"
          title="Subsections"
          description="Grouped by the income that funds them. Drag to change the order they get funded in."
        />
        <section aria-labelledby="pools" className="flex flex-col gap-3">
          <SectionTitle id="pools">System pools</SectionTitle>
          <div className="grid grid-cols-2 gap-3">
            {p.pools.flatMap((pool) => [
              <PoolCard
                key={`${pool.currency}-r`}
                label={`${pool.currency} spending money`}
                value={formatAmount(pool.remainderCents, pool.currency, home)}
              />,
              <PoolCard
                key={`${pool.currency}-u`}
                label={`${pool.currency} unassigned`}
                value={formatAmount(pool.unassignedCents, pool.currency, home)}
              />,
            ])}
          </div>
          <p className="text-sm text-muted-foreground">
            Spending money is what each allocation leaves for everyday costs. Unassigned holds unexpected money until
            you decide where it goes.
          </p>
        </section>

        {p.incomes.map((income) => {
          const show = (cents: number) => formatAmount(cents, income.source.currency, home);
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
              {income.subsections.length === 0 ? (
                <p className="text-base text-muted-foreground">Funds nothing yet.</p>
              ) : (
                <SortableGroup incomeSourceId={income.source.id} plans={income.subsections} plan={p} per={per} />
              )}
            </section>
          );
        })}
        {p.byHand.length > 0 && (
          <section aria-labelledby="group-by-hand" className="flex flex-col gap-3">
            <SectionTitle id="group-by-hand">Funded by hand</SectionTitle>
            <ul className="divide-y rounded-2xl border bg-card">
              {p.byHand.map((s) => (
                <SubsectionItem key={s.subsection.id} plan={s} overview={p} per="/ wk" />
              ))}
            </ul>
          </section>
        )}
      </Page>
      <BottomBar>
        <Link to="/subsections/new" className={cn(buttonVariants(), 'flex-1')}>
          + New subsection
        </Link>
      </BottomBar>
    </>
  );
}

function PoolCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border bg-card p-4">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="text-2xl font-semibold tabular-nums">{value}</p>
    </div>
  );
}

function SortableGroup({
  incomeSourceId,
  plans,
  plan,
  per,
}: {
  incomeSourceId: string;
  plans: SubsectionPlan[];
  plan: PlanOverview;
  per: string;
}) {
  // While a reorder saves, show the new order straight away.
  const [order, setOrder] = useState<string[] | null>(null);
  const reorder = useSave((ids: string[]) => reorderSubsections(incomeSourceId, ids));
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const ids = order ?? plans.map((s) => s.subsection.id);
  const byId = new Map(plans.map((s) => [s.subsection.id, s]));

  const name = (id: string | number) => byId.get(String(id))?.subsection.name ?? 'Subsection';
  const position = (id: string | number | undefined) => `position ${ids.indexOf(String(id)) + 1} of ${ids.length}`;
  const announcements = {
    onDragStart: ({ active }: { active: { id: string | number } }) =>
      `Picked up ${name(active.id)}, ${position(active.id)}.`,
    onDragOver: ({ active, over }: { active: { id: string | number }; over: { id: string | number } | null }) =>
      over ? `${name(active.id)} moved to ${position(over.id)}.` : `${name(active.id)} is not over the list.`,
    onDragEnd: ({ active, over }: { active: { id: string | number }; over: { id: string | number } | null }) =>
      over ? `${name(active.id)} dropped at ${position(over.id)}.` : `${name(active.id)} dropped.`,
    onDragCancel: ({ active }: { active: { id: string | number } }) => `Moving ${name(active.id)} was cancelled.`,
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const next = arrayMove(ids, ids.indexOf(String(active.id)), ids.indexOf(String(over.id)));
    setOrder(next);
    reorder.mutate(next, { onSettled: () => setOrder(null) });
  };

  return (
    <>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={onDragEnd}
        accessibility={{
          announcements,
          screenReaderInstructions: {
            draggable:
              'To reorder, press Space or Enter, use the arrow keys to move, and press Space or Enter again to drop.',
          },
        }}
      >
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>
          <ul className="divide-y rounded-2xl border bg-card">
            {ids.map((id) => {
              const s = byId.get(id);
              return s ? <SubsectionItem key={id} plan={s} overview={plan} per={per} sortable /> : null;
            })}
          </ul>
        </SortableContext>
      </DndContext>
      <SaveError error={reorder.error} />
    </>
  );
}

function SubsectionItem({
  plan: s,
  overview,
  per,
  sortable = false,
}: {
  plan: SubsectionPlan;
  overview: PlanOverview;
  per: string;
  sortable?: boolean;
}) {
  const sub = s.subsection;
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: sub.id,
    disabled: !sortable,
  });
  const home = overview.homeCurrency;
  const show = (cents: number) => formatAmount(cents, sub.currency, home);
  const tag = subsectionTag(sub);
  const plan = describeSubsectionPlan(sub, s.lineItems.length, home);
  const status = s.status;
  const line = s.error
    ? { text: s.error, tone: 'text-warning' }
    : {
        text: [
          sub.planKind === 'dated' ? null : `${show(s.contributionCents)} ${per}`,
          sub.planKind === 'dated' ? plan : plan.charAt(0).toLowerCase() + plan.slice(1),
          status?.kind === 'behind'
            ? `behind ${show(status.amountCents)}`
            : status?.kind === 'ahead'
              ? `ahead ${show(status.amountCents)}`
              : status && sub.planKind === 'dated'
                ? 'on track'
                : null,
        ]
          .filter(Boolean)
          .join(' · '),
        tone:
          status?.kind === 'behind'
            ? 'text-warning'
            : status?.kind === 'ahead'
              ? 'text-accent-foreground'
              : 'text-muted-foreground',
      };

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        'flex items-center bg-card first:rounded-t-2xl last:rounded-b-2xl',
        isDragging && 'relative z-10 shadow-lg',
      )}
    >
      {sortable && (
        <button
          type="button"
          aria-label={`Reorder ${sub.name}`}
          className="ml-2 grid size-11 shrink-0 cursor-grab touch-none place-items-center rounded-lg text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          {...attributes}
          {...listeners}
        >
          <GripVertical className="size-5" aria-hidden />
        </button>
      )}
      <Link
        to={`/subsections/${sub.id}`}
        className={cn(
          'flex min-w-0 flex-1 items-center gap-3 py-4 pr-5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
          !sortable && 'pl-5',
        )}
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex flex-wrap items-center gap-2 text-lg font-semibold">
            {sub.name} {tag && <Badge tone={tag === 'bill' ? 'neutral' : 'goal'}>{tag}</Badge>}
          </span>
          <span className={cn('text-sm', line.tone)}>{line.text}</span>
        </span>
        <span className="text-lg font-semibold tabular-nums">{show(s.balanceCents)}</span>
      </Link>
    </li>
  );
}
