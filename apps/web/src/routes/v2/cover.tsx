/**
 * Cover it later (M27b): money that left a place now, put back later from another source and maybe
 * another currency. A cover made on Plan a movement can repeat (M32): each period covers what left. `CoverFields` is the part shared by Add movement's switch and the cover form;
 * `CoverForm` is Plan a movement's "Cover later" mode, for a saved movement (from the pop-up) or an
 * amount typed with no movement.
 */
import { addDays, parseMoney, today } from '@sfa/core';
import type { Pair } from '@sfa/core-v2';
import { type ReactNode, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { Field, MoneyInput, SaveError, Segmented } from '@/components/form';
import { BottomBar, FormHeader, LoadError, Loading, Page } from '@/components/screen';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { addToCover, type ComingUp, createCover } from '@/db-v2/repo';
import { useSave } from '@/lib/queries';
import { useV2Buckets, useV2Household, useV2Locations, useV2OpenCovers } from '@/lib/v2-queries';
import { dayLabel } from './dates';
import { v2Amount } from './layout';
import { BucketSelect, LocationSelect } from './pickers';

/** What the cover fields hold: join an open cover, or a new one from a source by a date. */
export interface CoverChoice {
  /** 'new', or the id of an open cover to add to. */
  target: string;
  sourceLocation: string;
  sourceBucket: string;
  dueOn: string;
}

export const newCoverChoice = (): CoverChoice => ({
  target: 'new',
  sourceLocation: '',
  sourceBucket: '',
  dueOn: addDays(today(), 7),
});

/** What's wrong with a choice, by field; empty when it's fine. */
export function coverErrors(choice: CoverChoice, place: Pair): Partial<Record<keyof CoverChoice, string>> {
  if (choice.target !== 'new') return {};
  const errors: Partial<Record<keyof CoverChoice, string>> = {};
  if (!choice.sourceLocation) errors.sourceLocation = 'Choose where it will come from';
  if (!choice.sourceBucket) errors.sourceBucket = 'Choose a bucket';
  if (choice.sourceLocation === place.locationId && choice.sourceBucket === place.bucketId) {
    errors.sourceBucket = 'Choose another place than the one it goes back to';
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(choice.dueOn)) errors.dueOn = 'Choose a date';
  return errors;
}

/** "Cover Weekly spending in MX card", or the cover's name. */
export function coverTitle(o: ComingUp, location: (id: string) => string, bucket: (id: string) => string) {
  return o.plan.note ?? `Cover ${bucket(o.plan.toBucketId)} in ${location(o.plan.toLocationId)}`;
}

export function CoverFields({
  place,
  choice,
  onChange,
  errors,
  idPrefix = 'cover',
  allowJoin = true,
  dueLabel = 'By',
}: {
  place: Pair;
  choice: CoverChoice;
  onChange: (choice: CoverChoice) => void;
  errors: Partial<Record<keyof CoverChoice, string>>;
  idPrefix?: string;
  /** Offer the place's open covers to add to (only for a movement). */
  allowJoin?: boolean;
  /** "By" for a one-off cover; "First due" for a repeating one. */
  dueLabel?: string;
}) {
  const household = useV2Household();
  const locations = useV2Locations();
  const buckets = useV2Buckets();
  const open = useV2OpenCovers(place.locationId, place.bucketId);
  if (!household.data || !locations.data || !buckets.data) return null;
  const home = household.data.homeCurrency;
  const set = (change: Partial<CoverChoice>) => onChange({ ...choice, ...change });
  const covers = allowJoin ? (open.data ?? []) : [];
  return (
    <div className="flex flex-col gap-3">
      {covers.length > 0 && (
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-2 text-sm font-semibold text-foreground/80">Cover</legend>
          {covers.map((c) => (
            <label key={c.plannedId} className="flex min-h-11 items-center gap-3 text-base">
              <input
                type="radio"
                name={`${idPrefix}-target`}
                className="size-5 accent-primary"
                checked={choice.target === c.plannedId}
                onChange={() => set({ target: c.plannedId })}
              />
              <span>
                Add to the cover due {dayLabel(c.showOn)} ({v2Amount(c.expectedAmount, c.currency, home)} so far)
              </span>
            </label>
          ))}
          <label className="flex min-h-11 items-center gap-3 text-base">
            <input
              type="radio"
              name={`${idPrefix}-target`}
              className="size-5 accent-primary"
              checked={choice.target === 'new'}
              onChange={() => set({ target: 'new' })}
            />
            <span>A new cover</span>
          </label>
        </fieldset>
      )}
      {choice.target === 'new' && (
        <>
          <Field label="Will come from" htmlFor={`${idPrefix}-source`} error={errors.sourceLocation}>
            <LocationSelect
              id={`${idPrefix}-source`}
              locations={locations.data}
              home={home}
              value={choice.sourceLocation}
              onChange={(e) => set({ sourceLocation: e.target.value })}
            />
          </Field>
          <Field label="Bucket there" htmlFor={`${idPrefix}-source-bucket`} error={errors.sourceBucket}>
            <BucketSelect
              id={`${idPrefix}-source-bucket`}
              locationId={choice.sourceLocation}
              buckets={buckets.data}
              value={choice.sourceBucket}
              onChange={(e) => set({ sourceBucket: e.target.value })}
            />
          </Field>
          <Field label={dueLabel} htmlFor={`${idPrefix}-due`} error={errors.dueOn}>
            <Input
              id={`${idPrefix}-due`}
              type="date"
              value={choice.dueOn}
              onChange={(e) => set({ dueOn: e.target.value })}
            />
          </Field>
        </>
      )}
      <p className="text-sm text-muted-foreground">
        A reminder in Coming up to put it back. You type the exact amount, in the source's currency, when you record it.
      </p>
    </div>
  );
}

/** What the pop-up after Add movement passes: the saved movement to cover. */
export interface CoverOf {
  movementId: string;
  place: Pair;
  amount: number;
  currency: string;
  note?: string | null;
}

/** Plan a movement's "Cover later" mode. */
export function CoverForm({ top }: { top: ReactNode }) {
  const navigate = useNavigate();
  const of = (useLocation().state as { coverOf?: CoverOf } | null)?.coverOf;
  const household = useV2Household();
  const locations = useV2Locations();
  const buckets = useV2Buckets();
  const [place, setPlace] = useState<Pair>(of?.place ?? { locationId: '', bucketId: '' });
  const [amount, setAmount] = useState('');
  const [name, setName] = useState(of?.note ?? '');
  const [choice, setChoice] = useState<CoverChoice>(newCoverChoice);
  // Without a movement, a cover can repeat (M32): every period covers what left the place.
  const [repeat, setRepeat] = useState<'once' | 'week' | 'month' | 'year'>('once');
  const [every, setEvery] = useState('1');
  const repeating = !of && repeat !== 'once';
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useSave(async () => {
    if (choice.target !== 'new' && of) return addToCover(choice.target, of.movementId);
    const placeCurrency = locations.data?.find((l) => l.id === place.locationId)?.currency ?? '';
    return createCover({
      place,
      source: { locationId: choice.sourceLocation, bucketId: choice.sourceBucket },
      dueOn: choice.dueOn,
      note: name,
      ...(of
        ? { movementIds: [of.movementId] }
        : repeating
          ? { repeat, interval: Number(every) }
          : { amount: parseMoney(amount, placeCurrency) ?? 0 }),
    });
  });
  const error = household.error ?? locations.error ?? buckets.error;
  if (error) return <LoadError error={error} />;
  if (!household.data || !locations.data || !buckets.data) return <Loading />;
  const home = household.data.homeCurrency;
  const byId = new Map(locations.data.map((l) => [l.id, l]));
  const bucketName = new Map(buckets.data.map((b) => [b.id, b.name]));
  const currency = byId.get(place.locationId)?.currency ?? home;
  const mine = locations.data.filter((l) => l.owner === 'mine');

  const submit = () => {
    const problems: Record<string, string> = { ...coverErrors(choice, place) };
    if (!of) {
      if (!place.locationId) problems.placeLocation = 'Choose where it goes back';
      if (!place.bucketId) problems.placeBucket = 'Choose a bucket';
      if (repeating) {
        if (!/^[1-9]\d*$/.test(every)) problems.interval = 'Enter 1 or more';
      } else {
        const cents = parseMoney(amount, currency);
        if (cents === null || cents <= 0) problems.amount = 'Enter an amount, like 500.00';
      }
    }
    setErrors(problems);
    if (Object.keys(problems).length === 0) save.mutate(undefined, { onSuccess: () => navigate('/v2') });
  };

  return (
    <>
      <Page>
        <FormHeader title="Plan a movement" cancelTo="/v2" />
        {top}
        <form
          id="v2-cover"
          className="flex flex-col gap-5"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          {of ? (
            <p className="rounded-2xl border bg-card p-4 text-base">
              Put back {v2Amount(of.amount, of.currency, home)} into {byId.get(of.place.locationId)?.name} /{' '}
              {bucketName.get(of.place.bucketId)}.
            </p>
          ) : (
            <fieldset className="flex flex-col gap-3 rounded-2xl border bg-card p-4">
              <legend className="px-1 text-sm font-semibold">Goes back to</legend>
              <Field label="Location" htmlFor="place-location" error={errors.placeLocation}>
                <LocationSelect
                  id="place-location"
                  locations={mine}
                  home={home}
                  value={place.locationId}
                  onChange={(e) => setPlace({ ...place, locationId: e.target.value })}
                />
              </Field>
              <Field label="Bucket" htmlFor="place-bucket" error={errors.placeBucket}>
                <BucketSelect
                  id="place-bucket"
                  locationId={place.locationId}
                  buckets={buckets.data}
                  value={place.bucketId}
                  onChange={(e) => setPlace({ ...place, bucketId: e.target.value })}
                />
              </Field>
              <Segmented
                label="Repeats"
                value={repeat}
                onChange={setRepeat}
                options={[
                  { value: 'once', label: 'Once' },
                  { value: 'week', label: 'Weekly' },
                  { value: 'month', label: 'Monthly' },
                  { value: 'year', label: 'Yearly' },
                ]}
              />
              {repeating ? (
                <>
                  <Field label={`Every how many ${repeat}s`} htmlFor="cover-interval" error={errors.interval}>
                    <Input
                      id="cover-interval"
                      inputMode="numeric"
                      value={every}
                      onChange={(e) => setEvery(e.target.value)}
                    />
                  </Field>
                  <p className="text-sm text-muted-foreground">
                    Everything that leaves this place each {repeat} is put back by its due date: no amount to type.
                    Money coming back in, like a refund, lowers it.
                  </p>
                </>
              ) : (
                <Field label={`How much · ${currency}`} htmlFor="cover-amount" error={errors.amount}>
                  <MoneyInput
                    id="cover-amount"
                    placeholder="0.00"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                  />
                </Field>
              )}
            </fieldset>
          )}
          {(choice.target === 'new' || !of) && (
            <Field label="Name" htmlFor="cover-name" hint="Optional: shown in Coming up.">
              <Input id="cover-name" placeholder="Card" value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
          )}
          {place.locationId && place.bucketId ? (
            <fieldset className="flex flex-col gap-3 rounded-2xl border bg-card p-4">
              <legend className="px-1 text-sm font-semibold">Cover it</legend>
              <CoverFields
                place={place}
                choice={choice}
                onChange={setChoice}
                errors={errors}
                allowJoin={!!of}
                dueLabel={repeating ? 'First due' : 'By'}
              />
            </fieldset>
          ) : null}
        </form>
        <SaveError error={save.error} />
      </Page>
      <BottomBar>
        <Button type="submit" form="v2-cover" className="flex-1" disabled={save.isPending}>
          Save cover
        </Button>
      </BottomBar>
    </>
  );
}
