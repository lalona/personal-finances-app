/** Location and bucket pickers shared by the v2 forms. */
import { type ChangeEvent, type ComponentProps, type Ref, useEffect, useRef, useState } from 'react';
import { NativeSelect, Segmented } from '@/components/form';
import { useV2KeptBuckets } from '@/lib/v2-queries';

type LocationOption = { id: string; name: string; owner: 'mine' | 'outside'; currency: string };

/** Your locations first, then outside ones, each with its currency when it isn't the home one. */
export function LocationSelect({
  locations,
  home,
  placeholder = 'Choose a location',
  ...props
}: ComponentProps<'select'> & { locations: readonly LocationOption[]; home: string; placeholder?: string }) {
  const label = (l: LocationOption) => (l.currency === home ? l.name : `${l.name} · ${l.currency}`);
  const mine = locations.filter((l) => l.owner === 'mine');
  const outside = locations.filter((l) => l.owner === 'outside');
  return (
    <NativeSelect {...props}>
      <option value="">{placeholder}</option>
      {mine.length > 0 && (
        <optgroup label="Yours">
          {mine.map((l) => (
            <option key={l.id} value={l.id}>
              {label(l)}
            </option>
          ))}
        </optgroup>
      )}
      {outside.length > 0 && (
        <optgroup label="Outside">
          {outside.map((l) => (
            <option key={l.id} value={l.id}>
              {label(l)}
            </option>
          ))}
        </optgroup>
      )}
    </NativeSelect>
  );
}

const ANOTHER = '__another__';

/**
 * A bucket list. Given the location it's for, it offers only the buckets kept there (plus Unassigned and
 * any bucket with money there) and "Another bucket…", which shows the rest. When the location changes,
 * a chosen bucket that isn't offered there is cleared. Outside locations, or no location, show them all.
 */
export function BucketSelect({
  buckets,
  placeholder = 'Choose a bucket',
  locationId,
  ref,
  onChange,
  ...props
}: ComponentProps<'select'> & {
  buckets: readonly { id: string; name: string }[];
  placeholder?: string;
  /** The location this bucket is in; leave out to list every bucket. */
  locationId?: string;
}) {
  const kept = useV2KeptBuckets();
  const [showAll, setShowAll] = useState(false);
  const select = useRef<HTMLSelectElement | null>(null);
  const previous = useRef(locationId);
  const offered = locationId ? kept.data?.get(locationId) : undefined;

  const setRef = (el: HTMLSelectElement | null) => {
    select.current = el;
    if (typeof ref === 'function') ref(el);
    else if (ref) (ref as { current: HTMLSelectElement | null }).current = el;
  };
  const change = (value: string) => {
    if (select.current) select.current.value = value;
    onChange?.({ target: { name: props.name, value }, type: 'change' } as unknown as ChangeEvent<HTMLSelectElement>);
  };

  // A new location: show its buckets again, and clear a bucket it doesn't offer.
  useEffect(() => {
    if (previous.current === locationId) return;
    previous.current = locationId;
    setShowAll(false);
    const value = select.current?.value;
    if (value && offered && !offered.has(value)) change('');
  });

  const value = typeof props.value === 'string' ? props.value : undefined;
  const filtered = offered !== undefined && !showAll;
  const shown = filtered ? buckets.filter((b) => offered.has(b.id) || b.id === value) : buckets;
  const rest = filtered ? buckets.length - shown.length : 0;
  return (
    <NativeSelect
      {...props}
      ref={setRef as Ref<HTMLSelectElement>}
      onChange={(e) => {
        if (e.target.value === ANOTHER) {
          setShowAll(true);
          change('');
          return;
        }
        onChange?.(e);
      }}
    >
      <option value="">{placeholder}</option>
      {shown.map((b) => (
        <option key={b.id} value={b.id}>
          {b.name}
        </option>
      ))}
      {rest > 0 && <option value={ANOTHER}>Another bucket…</option>}
    </NativeSelect>
  );
}

/**
 * For a plan between two currencies: which one its amount is in (M29). Shown only when they differ;
 * recording fills in the side in this currency and leaves the other to type.
 */
export function PlanCurrency({
  from,
  to,
  value,
  onChange,
}: {
  from: string;
  to: string;
  value: string;
  onChange: (currency: string) => void;
}) {
  if (!from || !to || from === to) return null;
  return (
    <Segmented
      label="Amount in"
      value={value === to ? to : from}
      onChange={onChange}
      options={[
        { value: from, label: `${from} (leaving)` },
        { value: to, label: `${to} (arriving)` },
      ]}
    />
  );
}
