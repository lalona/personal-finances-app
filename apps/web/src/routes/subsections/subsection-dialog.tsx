/** New or edit subsection in a sheet, for setup step 3 where the list stays in view. */
import { useQuery } from '@tanstack/react-query';
import { FormDialog } from '@/components/form-dialog';
import {
  createSubsection,
  isSubsectionCurrencyLocked,
  type PlanOverview,
  type SubsectionPlan,
  type SubsectionRow,
  updateSubsection,
} from '@/db/repo';
import { useIncomeSources, useSave } from '@/lib/queries';
import { SubsectionForm, type SubsectionFormResult } from './subsection-form';

export function SubsectionDialog({
  plan,
  editing,
  initial,
  onClose,
}: {
  plan: PlanOverview;
  /** The subsection being edited, or null for a new one. */
  editing: SubsectionPlan | null;
  /** Starting values for a new one (quick add). */
  initial?: Partial<SubsectionRow>;
  onClose: () => void;
}) {
  const incomes = useIncomeSources();
  const locked = useQuery({
    queryKey: ['subsection-locked', editing?.subsection.id],
    queryFn: () => isSubsectionCurrencyLocked(editing?.subsection.id as string),
    enabled: !!editing,
  });
  const save = useSave(async ({ startingBalanceCents, ...input }: SubsectionFormResult) => {
    if (editing) await updateSubsection(editing.subsection.id, input);
    else await createSubsection({ ...input, startingBalanceCents });
  });

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={editing ? 'Edit subsection' : 'New subsection'}
      formId="subsection-form"
      submitLabel={editing ? 'Save changes' : 'Create subsection'}
      pending={save.isPending}
      error={save.error}
    >
      {incomes.data && (!editing || locked.data !== undefined) && (
        <SubsectionForm
          id="subsection-form"
          mode={editing ? 'edit' : 'new'}
          initial={editing?.subsection ?? initial}
          incomes={incomes.data}
          plan={plan}
          currencyLocked={locked.data}
          balanceCents={editing?.balanceCents}
          unassignedCents={(c) => plan.pools.find((p) => p.currency === c)?.unassignedCents ?? 0}
          onSubmit={(input) => save.mutate(input, { onSuccess: onClose })}
        />
      )}
    </FormDialog>
  );
}
