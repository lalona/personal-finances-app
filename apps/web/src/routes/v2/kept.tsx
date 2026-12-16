/**
 * Buckets kept in a location (M28): the location screen's "Buckets kept here" with its dialog, and the
 * checklists used by New location ("Buckets kept here") and the bucket form ("Kept in"). Unassigned is
 * kept everywhere and isn't listed.
 */
import { useState } from 'react';
import { FormDialog } from '@/components/form-dialog';
import { SectionTitle } from '@/components/screen';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { setLocationBuckets } from '@/db-v2/repo';
import { useSave } from '@/lib/queries';
import { useV2Buckets, useV2LocationBucketIds } from '@/lib/v2-queries';

/** A list of checkboxes, by id. */
export function Checklist({
  legend,
  items,
  chosen,
  onChange,
  idPrefix,
  empty,
}: {
  legend: string;
  items: { id: string; name: string }[];
  chosen: ReadonlySet<string>;
  onChange: (chosen: Set<string>) => void;
  idPrefix: string;
  empty?: string;
}) {
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className="mb-2 text-sm font-semibold text-foreground/80">{legend}</legend>
      {items.length === 0 && empty && <p className="text-base text-muted-foreground">{empty}</p>}
      {items.map((item) => (
        <div key={item.id} className="flex min-h-11 items-center gap-3 text-base">
          <Checkbox
            id={`${idPrefix}-${item.id}`}
            checked={chosen.has(item.id)}
            onCheckedChange={(on) => {
              const next = new Set(chosen);
              if (on) next.add(item.id);
              else next.delete(item.id);
              onChange(next);
            }}
          />
          <label htmlFor={`${idPrefix}-${item.id}`} className="flex-1">
            {item.name}
          </label>
        </div>
      ))}
    </fieldset>
  );
}

/** The buckets you can keep somewhere: active ones, without Unassigned (kept everywhere). */
export function keepableBuckets(
  buckets: { id: string; name: string; systemRole: string | null; archivedAt: string | null }[],
) {
  return buckets.filter((b) => !b.archivedAt && b.systemRole !== 'unassigned');
}

export function KeptBucketsSection({ locationId }: { locationId: string }) {
  const kept = useV2LocationBucketIds(locationId);
  const buckets = useV2Buckets();
  const [editing, setEditing] = useState(false);
  if (!kept.data || !buckets.data) return null;
  const keepable = keepableBuckets(buckets.data);
  const names = keepable.filter((b) => kept.data.includes(b.id)).map((b) => b.name);
  return (
    <section className="flex flex-col gap-2" aria-labelledby="kept-here">
      <SectionTitle
        id="kept-here"
        right={
          <Button variant="ghost" className="font-semibold text-primary" onClick={() => setEditing(true)}>
            Change
          </Button>
        }
      >
        Buckets kept here
      </SectionTitle>
      <p className="text-base">{names.length > 0 ? names.join(', ') : 'Only Unassigned so far.'}</p>
      <p className="text-sm text-muted-foreground">
        Add movement offers these here, plus Unassigned and any bucket that still has money here.
      </p>
      {editing && (
        <KeptDialog locationId={locationId} buckets={keepable} kept={kept.data} onClose={() => setEditing(false)} />
      )}
    </section>
  );
}

function KeptDialog({
  locationId,
  buckets,
  kept,
  onClose,
}: {
  locationId: string;
  buckets: { id: string; name: string }[];
  kept: string[];
  onClose: () => void;
}) {
  const [chosen, setChosen] = useState(new Set(kept));
  const save = useSave(() => setLocationBuckets(locationId, [...chosen]), { onSaved: onClose });
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Buckets kept here"
      formId="v2-kept"
      submitLabel="Save"
      pending={save.isPending}
      error={save.error}
    >
      <form
        id="v2-kept"
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate(undefined);
        }}
      >
        <Checklist
          legend="Keep here"
          items={buckets}
          chosen={chosen}
          onChange={setChosen}
          idPrefix="kept"
          empty="No buckets yet."
        />
        <p className="text-sm text-muted-foreground">A bucket that still has money here can't be taken off.</p>
      </form>
    </FormDialog>
  );
}
