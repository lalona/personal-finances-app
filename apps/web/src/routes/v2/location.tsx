/** v2 Location: its balance and what makes it up, by group and bucket; groups; edit and archive. */
import { zodResolver } from '@hookform/resolvers/zod';
import { ChevronDown } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate, useParams } from 'react-router';
import { z } from 'zod';
import { Field, LockedValue, NativeSelect, SaveError } from '@/components/form';
import { FormDialog } from '@/components/form-dialog';
import { BackHeader, BottomBar, FormHeader, List, LoadError, Loading, Page, SectionTitle } from '@/components/screen';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { archiveGroup, archiveLocation, createGroup, renameGroup, setGroupBuckets, updateLocation } from '@/db-v2/repo';
import { CURRENCIES, formatDate } from '@/lib/format';
import { useSave } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { useV2Buckets, useV2Household, useV2LocationDetail } from '@/lib/v2-queries';
import { KeptBucketsSection } from './kept';
import { v2Amount } from './layout';
import { KIND_LABELS } from './locations';

type GroupEdit = { id: string | null; name: string; bucketIds: string[] };

export function V2LocationPage() {
  const { id = '' } = useParams();
  const household = useV2Household();
  const detail = useV2LocationDetail(id);
  const buckets = useV2Buckets();
  const [editing, setEditing] = useState<GroupEdit | null>(null);
  const error = household.error ?? detail.error ?? buckets.error;
  if (error) return <LoadError error={error} />;
  if (!household.data || !detail.data || !buckets.data) return <Loading />;
  const home = household.data.homeCurrency;
  const d = detail.data;
  const loc = d.location;
  const name = new Map(buckets.data.map((b) => [b.id, b.name]));
  const amount = (cents: number) => v2Amount(cents, loc.currency, home);

  const bucketRow = (b: { bucketId: string; balance: number; shareBp: number | null }, indent = false) => (
    <li key={b.bucketId}>
      <Link
        to={`/v2/buckets/${b.bucketId}`}
        className={cn('flex min-h-12 items-center gap-3 px-4 py-2', indent && 'pl-10')}
      >
        <span className="flex-1 text-base">{name.get(b.bucketId) ?? '?'}</span>
        {b.shareBp !== null && <span className="text-sm text-muted-foreground">{Math.round(b.shareBp / 100)}%</span>}
        <span className={cn('w-28 text-right text-base font-semibold', b.balance < 0 && 'text-destructive')}>
          {amount(b.balance)}
        </span>
      </Link>
    </li>
  );

  return (
    <Page className="pt-2">
      <BackHeader
        to="/v2/locations"
        backLabel="Locations"
        title={loc.name}
        action={
          loc.systemRole ? undefined : (
            <Link
              to={`/v2/locations/${loc.id}/edit`}
              className="flex min-h-11 items-center px-2 font-semibold text-primary"
            >
              Edit
            </Link>
          )
        }
      />
      <section className="flex flex-col gap-1">
        <p className={cn('text-4xl font-semibold tracking-tight', d.total < 0 && 'text-destructive')}>
          {amount(d.total)}
        </p>
        <p className="text-sm text-muted-foreground">
          {KIND_LABELS[loc.kind]} · {loc.currency}
          {loc.owner === 'outside' && ' · not counted as yours'}
          {d.lastCountedOn && ` · last counted ${formatDate(d.lastCountedOn)}`}
        </p>
      </section>
      <Link
        to="/v2/move"
        className="flex h-12 items-center justify-center rounded-xl bg-primary text-base font-semibold text-primary-foreground hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        Add movement
      </Link>
      <div className="-mt-2 flex justify-center gap-6">
        {loc.owner === 'mine' && (
          <Link
            to={`/v2/count?location=${loc.id}`}
            className="flex min-h-11 items-center text-base font-semibold text-primary"
          >
            Count
          </Link>
        )}
        <Link
          to={`/v2/history?location=${loc.id}`}
          className="flex min-h-11 items-center text-base font-semibold text-primary"
        >
          History
        </Link>
      </div>

      {loc.owner === 'mine' && (
        <section className="flex flex-col gap-2" aria-labelledby="whats-in-it">
          <SectionTitle id="whats-in-it">What's in it</SectionTitle>
          {d.groups.map((g) => (
            <details key={g.id} open className="group rounded-2xl border bg-card">
              <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 px-4">
                <ChevronDown className="size-4 transition-transform group-not-open:-rotate-90" aria-hidden />
                <span className="flex-1 text-base font-semibold">{g.name}</span>
                <span className="text-base font-semibold">{amount(g.total)}</span>
              </summary>
              <ul className="divide-y border-t">
                {g.buckets.map((b) => bucketRow(b, true))}
                <li>
                  <button
                    type="button"
                    className="flex min-h-11 w-full items-center px-10 text-sm font-semibold text-primary"
                    onClick={() => setEditing({ id: g.id, name: g.name, bucketIds: g.buckets.map((b) => b.bucketId) })}
                  >
                    Edit group
                  </button>
                </li>
              </ul>
            </details>
          ))}
          {d.ungrouped.length > 0 && (
            <List label={d.groups.length ? 'Not in a group' : 'Buckets'}>{d.ungrouped.map((b) => bucketRow(b))}</List>
          )}
          {d.groups.length === 0 && d.ungrouped.length === 0 && (
            <p className="text-base text-muted-foreground">Nothing here yet.</p>
          )}
          <Button variant="outline" onClick={() => setEditing({ id: null, name: '', bucketIds: [] })}>
            New group
          </Button>
        </section>
      )}

      {loc.owner === 'mine' && <KeptBucketsSection locationId={loc.id} />}

      {editing && (
        <GroupDialog
          locationId={loc.id}
          edit={editing}
          buckets={buckets.data.filter((b) => !b.archivedAt)}
          onClose={() => setEditing(null)}
        />
      )}
    </Page>
  );
}

/** Create or edit a group: its name and which buckets it shows. Groups never move money. */
function GroupDialog({
  locationId,
  edit,
  buckets,
  onClose,
}: {
  locationId: string;
  edit: GroupEdit;
  buckets: { id: string; name: string }[];
  onClose: () => void;
}) {
  const [name, setName] = useState(edit.name);
  const [chosen, setChosen] = useState(new Set(edit.bucketIds));
  const save = useSave(async () => {
    if (edit.id) {
      await renameGroup(edit.id, name);
      await setGroupBuckets(edit.id, [...chosen]);
    } else {
      await createGroup(locationId, name, [...chosen]);
    }
  });
  const remove = useSave(async () => (edit.id ? archiveGroup(edit.id) : undefined));
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={edit.id ? 'Edit group' : 'New group'}
      formId="v2-group"
      submitLabel="Save group"
      pending={save.isPending}
      error={save.error ?? remove.error}
      extraAction={
        edit.id ? (
          <Button type="button" variant="destructive" onClick={() => remove.mutate(undefined, { onSuccess: onClose })}>
            Remove
          </Button>
        ) : undefined
      }
    >
      <form
        id="v2-group"
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate(undefined, { onSuccess: onClose });
        }}
      >
        <Field label="Name" htmlFor="group-name">
          <Input id="group-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Long term" />
        </Field>
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-2 text-sm font-semibold text-foreground/80">Buckets in this group</legend>
          {buckets.map((b) => (
            <div key={b.id} className="flex min-h-11 items-center gap-3 text-base">
              <Checkbox
                id={`group-bucket-${b.id}`}
                checked={chosen.has(b.id)}
                onCheckedChange={(on) => {
                  const next = new Set(chosen);
                  if (on) next.add(b.id);
                  else next.delete(b.id);
                  setChosen(next);
                }}
              />
              <label htmlFor={`group-bucket-${b.id}`} className="flex-1">
                {b.name}
              </label>
            </div>
          ))}
        </fieldset>
        <p className="text-sm text-muted-foreground">
          Groups only make this screen easier to read. Removing one keeps its buckets and their money.
        </p>
      </form>
    </FormDialog>
  );
}

const editSchema = z.object({
  name: z.string().trim().min(1, 'Give the location a name'),
  kind: z.enum(['checking', 'savings', 'cash', 'credit_card', 'someone_else', 'other', 'outside']),
  currency: z.string().regex(/^[A-Z]{3}$/),
});

/** Rename a location; its kind and currency change only while no movement uses it. Archive at zero. */
export function V2EditLocationPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const detail = useV2LocationDetail(id);
  const save = useSave((v: z.infer<typeof editSchema>) => updateLocation(id, v));
  const archive = useSave(() => archiveLocation(id));
  const form = useForm<z.infer<typeof editSchema>>({
    resolver: zodResolver(editSchema),
    values: detail.data
      ? { name: detail.data.location.name, kind: detail.data.location.kind, currency: detail.data.location.currency }
      : undefined,
  });
  if (detail.error) return <LoadError error={detail.error} />;
  if (!detail.data) return <Loading />;
  const { location: loc, used } = detail.data;
  const kinds =
    loc.owner === 'outside'
      ? (['outside'] as const)
      : (['checking', 'savings', 'cash', 'credit_card', 'someone_else', 'other'] as const);
  return (
    <>
      <Page>
        <FormHeader title="Edit location" cancelTo={`/v2/locations/${id}`} />
        <form
          id="v2-edit-location"
          className="flex flex-col gap-5"
          onSubmit={form.handleSubmit((v) => save.mutate(v, { onSuccess: () => navigate(`/v2/locations/${id}`) }))}
        >
          <Field label="Name" htmlFor="name" error={form.formState.errors.name?.message}>
            <Input id="name" {...form.register('name')} />
          </Field>
          {used ? (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Type" htmlFor="kind" hint="Locked: movements use it.">
                <LockedValue id="kind" label="Type" value={KIND_LABELS[loc.kind]} />
              </Field>
              <Field label="Currency" htmlFor="currency">
                <LockedValue id="currency" label="Currency" value={loc.currency} />
              </Field>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              {loc.owner === 'mine' && (
                <Field label="Type" htmlFor="kind">
                  <NativeSelect id="kind" {...form.register('kind')}>
                    {kinds.map((k) => (
                      <option key={k} value={k}>
                        {KIND_LABELS[k]}
                      </option>
                    ))}
                  </NativeSelect>
                </Field>
              )}
              <Field label="Currency" htmlFor="currency">
                <NativeSelect id="currency" {...form.register('currency')}>
                  {CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            </div>
          )}
        </form>
        <SaveError error={save.error ?? archive.error} />
        <Button
          variant="destructive"
          onClick={() => archive.mutate(undefined, { onSuccess: () => navigate('/v2/locations') })}
          disabled={archive.isPending}
        >
          Archive location
        </Button>
        <p className="text-sm text-muted-foreground">
          {loc.owner === 'mine'
            ? 'You can archive a location once every bucket in it is at zero. Its history stays.'
            : 'Archiving hides it from pickers. Its history stays.'}
        </p>
      </Page>
      <BottomBar>
        <Button type="submit" form="v2-edit-location" className="flex-1" disabled={save.isPending}>
          Save
        </Button>
      </BottomBar>
    </>
  );
}
