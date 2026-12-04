/**
 * M12: the sheets that group subsections inside one account. "Add to a group" opens from a
 * subsection's row on the account screen (with a link to the subsection itself); "Edit group"
 * from inside an open group. Groups are
 * only for seeing a total: nothing here moves money.
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { type AccountGroup, parseGroupName } from '@sfa/core';
import { ChevronRight } from 'lucide-react';
import { useEffect } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { Link } from 'react-router';
import { z } from 'zod';
import { ChoiceCards, Field } from '@/components/form';
import { FormDialog } from '@/components/form-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { addToGroup, removeFromGroup, removeGroup, renameGroup } from '@/db/repo';
import { useSave } from '@/lib/queries';

const NEW = 'new';

const nameRule = (name: string, ctx: z.RefinementCtx) => {
  const parsed = parseGroupName(name);
  if (!parsed.ok) ctx.addIssue({ code: 'custom', path: ['name'], message: parsed.error });
};

const chooseSchema = z
  .object({ choice: z.string().min(1, 'Choose a group'), name: z.string() })
  .superRefine((v, ctx) => {
    if (v.choice === NEW) nameRule(v.name, ctx);
  });
type ChooseValues = z.infer<typeof chooseSchema>;

export function AddToGroupSheet({
  open,
  onOpenChange,
  locationId,
  accountName,
  subsection,
  groups,
  currentGroupId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  locationId: string;
  accountName: string;
  subsection: { id: string; name: string };
  groups: readonly AccountGroup[];
  currentGroupId: string | null;
}) {
  const others = groups.filter((g) => g.id !== currentGroupId);
  const current = groups.find((g) => g.id === currentGroupId) ?? null;
  const form = useForm<ChooseValues>({
    resolver: zodResolver(chooseSchema),
    defaultValues: { choice: others.length === 0 ? NEW : '', name: '' },
  });
  const { reset } = form;
  useEffect(() => {
    if (open) reset({ choice: others.length === 0 ? NEW : '', name: '' });
  }, [open, others.length, reset]);
  const close = () => onOpenChange(false);
  const add = useSave(
    (v: ChooseValues) =>
      addToGroup({
        locationId,
        subsectionId: subsection.id,
        ...(v.choice === NEW ? { newName: v.name } : { groupId: v.choice }),
      }),
    { onSaved: close },
  );
  const remove = useSave(() => removeFromGroup({ locationId, subsectionId: subsection.id }), { onSaved: close });
  const choice = form.watch('choice');
  const formId = 'add-to-group';

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={current ? 'Move to another group' : 'Add to a group'}
      formId={formId}
      submitLabel={current ? 'Move to group' : 'Add to group'}
      pending={add.isPending || remove.isPending}
      error={add.error ?? remove.error}
      extraAction={
        current && (
          <Button type="button" variant="outline" disabled={remove.isPending} onClick={() => remove.mutate(undefined)}>
            Remove from group
          </Button>
        )
      }
    >
      <form id={formId} onSubmit={form.handleSubmit((v) => add.mutate(v))} className="flex flex-col gap-5">
        <p className="text-base text-muted-foreground">
          {current ? (
            <>
              <strong className="text-foreground">{subsection.name}</strong> is in{' '}
              <strong className="text-foreground">{current.name}</strong> in {accountName}.
            </>
          ) : (
            <>
              Group <strong className="text-foreground">{subsection.name}</strong> with other subsections in{' '}
              {accountName} to see their total. No money moves.
            </>
          )}
        </p>
        <Link
          to={`/subsections/${subsection.id}`}
          className="flex min-h-11 items-center gap-1 self-start rounded px-1 text-base font-semibold text-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          Open {subsection.name}
          <ChevronRight aria-hidden className="size-5" />
        </Link>
        <Link
          to={`/subsections/move?account=${locationId}&subsection=${subsection.id}`}
          className="-mt-4 flex min-h-11 items-center gap-1 self-start rounded px-1 text-base font-semibold text-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          Add or remove money
          <ChevronRight aria-hidden className="size-5" />
        </Link>
        <Controller
          control={form.control}
          name="choice"
          render={({ field, fieldState }) => (
            <div className="flex flex-col gap-2">
              <ChoiceCards
                label="Group"
                columns={1}
                value={field.value}
                onChange={field.onChange}
                options={[...others.map((g) => ({ value: g.id, label: g.name })), { value: NEW, label: 'New group' }]}
              />
              {fieldState.error && (
                <p role="alert" className="text-sm text-destructive">
                  {fieldState.error.message}
                </p>
              )}
            </div>
          )}
        />
        {choice === NEW && (
          <Field label="Group name" htmlFor="group-name" error={form.formState.errors.name?.message} hint="E.g. Bills">
            <Input
              id="group-name"
              autoComplete="off"
              aria-invalid={!!form.formState.errors.name}
              {...form.register('name')}
            />
          </Field>
        )}
      </form>
    </FormDialog>
  );
}

const editSchema = z.object({ name: z.string() }).superRefine((v, ctx) => nameRule(v.name, ctx));
type EditValues = z.infer<typeof editSchema>;

export function EditGroupSheet({
  group,
  onOpenChange,
}: {
  group: AccountGroup | null;
  onOpenChange: (open: boolean) => void;
}) {
  const form = useForm<EditValues>({ resolver: zodResolver(editSchema), defaultValues: { name: group?.name ?? '' } });
  const { reset } = form;
  useEffect(() => {
    if (group) reset({ name: group.name });
  }, [group, reset]);
  const close = () => onOpenChange(false);
  const save = useSave((v: EditValues) => renameGroup(group?.id ?? '', v.name), { onSaved: close });
  const remove = useSave(() => removeGroup(group?.id ?? ''), { onSaved: close });
  const formId = 'edit-group';
  return (
    <FormDialog
      open={group !== null}
      onOpenChange={onOpenChange}
      title="Edit group"
      formId={formId}
      submitLabel="Save"
      pending={save.isPending || remove.isPending}
      error={save.error ?? remove.error}
      extraAction={
        <Button
          type="button"
          variant="destructive"
          disabled={remove.isPending}
          onClick={() => remove.mutate(undefined)}
        >
          Remove group
        </Button>
      }
    >
      <form id={formId} onSubmit={form.handleSubmit((v) => save.mutate(v))} className="flex flex-col gap-5">
        <Field label="Group name" htmlFor="edit-group-name" error={form.formState.errors.name?.message}>
          <Input
            id="edit-group-name"
            autoComplete="off"
            aria-invalid={!!form.formState.errors.name}
            {...form.register('name')}
          />
        </Field>
        <p className="text-sm text-muted-foreground">
          Removing the group lists its subsections on their own again. No money moves.
        </p>
      </form>
    </FormDialog>
  );
}
