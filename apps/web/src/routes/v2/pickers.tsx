/** Location and bucket pickers shared by the v2 forms. */
import type { ComponentProps } from 'react';
import { NativeSelect } from '@/components/form';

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

export function BucketSelect({
  buckets,
  placeholder = 'Choose a bucket',
  ...props
}: ComponentProps<'select'> & { buckets: readonly { id: string; name: string }[]; placeholder?: string }) {
  return (
    <NativeSelect {...props}>
      <option value="">{placeholder}</option>
      {buckets.map((b) => (
        <option key={b.id} value={b.id}>
          {b.name}
        </option>
      ))}
    </NativeSelect>
  );
}
