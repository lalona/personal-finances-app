/**
 * Count: pick one of your locations, see what it should hold by group and bucket, type what's really
 * there, and add movements that explain the difference until nothing is left to balance. The count and
 * its movements are saved together (`saveCount`).
 */
import { parseMoney, today } from '@sfa/core';
import { Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Field, MoneyInput, NativeSelect, SaveError } from '@/components/form';
import { BottomBar, FormHeader, LoadError, Loading, Page, SectionTitle } from '@/components/screen';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { type MovementInput, saveCount } from '@/db-v2/repo';
import { centsToInput } from '@/lib/format';
import { useSave } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { useV2CountScreen, useV2Household, useV2Locations } from '@/lib/v2-queries';
import { v2Amount } from './layout';
import { BucketSelect, LocationSelect } from './pickers';

interface Row {
  key: number;
  /** Ignored while `auto`: the row then takes whatever the other rows leave. */
  amount: string;
  /** The first row follows the difference until its amount is edited. */
  auto: boolean;
  /** The bucket in the counted location. */
  bucket: string;
  /** The other side: where the money went (or came from). */
  otherLocation: string;
  otherBucket: string;
}

const pct = (bp: number | null) => (bp === null ? '' : `${Math.round(bp / 100)}%`);

export function V2CountPage() {
  const [params, setParams] = useSearchParams();
  const household = useV2Household();
  const locations = useV2Locations();
  const error = household.error ?? locations.error;
  if (error) return <LoadError error={error} />;
  if (!household.data || !locations.data) return <Loading />;
  const mine = locations.data.filter((l) => l.owner === 'mine');
  const locationId = params.get('location') ?? mine[0]?.id ?? '';
  return (
    <Page>
      <FormHeader title="Count" cancelTo={params.get('location') ? `/v2/locations/${locationId}` : '/v2'} />
      <Field label="Location" htmlFor="count-location">
        <NativeSelect
          id="count-location"
          value={locationId}
          onChange={(e) => setParams({ location: e.target.value }, { replace: true })}
        >
          {mine.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name} · {l.currency}
            </option>
          ))}
        </NativeSelect>
      </Field>
      {locationId ? (
        <CountForm key={locationId} locationId={locationId} home={household.data.homeCurrency} />
      ) : (
        <p className="text-base text-muted-foreground">Add one of your locations first.</p>
      )}
    </Page>
  );
}

function CountForm({ locationId, home }: { locationId: string; home: string }) {
  const navigate = useNavigate();
  const screen = useV2CountScreen(locationId);
  const locations = useV2Locations();
  const save = useSave(saveCount);
  const [actual, setActual] = useState('');
  const [countedOn, setCountedOn] = useState(today());
  const [rows, setRows] = useState<Row[]>([]);
  const [nextKey, setNextKey] = useState(1);

  const data = screen.data;
  const currency = data?.detail.location.currency ?? home;
  const expected = data?.detail.total ?? 0;
  const actualCents = actual.trim() === '' ? null : parseMoney(actual, currency);
  const diff = actualCents === null ? 0 : actualCents - expected;
  const out = diff < 0;
  const typed: number[] = rows.map((r) => (r.auto ? 0 : (parseMoney(r.amount, currency) ?? 0)));
  const rest = Math.max(0, Math.abs(diff) - typed.reduce((sum: number, c) => sum + c, 0));
  const rowCents: number[] = rows.map((r) => (r.auto ? rest : (parseMoney(r.amount, currency) ?? 0)));
  const left = Math.abs(diff) - rowCents.reduce((sum: number, c) => sum + c, 0);

  // The first balancing movement appears with the difference: from Unassigned to Spent / Corrections.
  const newRow = (amount: number, auto = false): Row => ({
    key: nextKey,
    auto,
    amount: amount > 0 ? centsToInput(amount, currency) : '',
    bucket: data?.unassignedId ?? '',
    otherLocation: data?.spentId ?? '',
    otherBucket: data?.correctionsId ?? '',
  });
  useEffect(() => {
    if (data && diff !== 0 && rows.length === 0) {
      setRows([newRow(0, true)]);
      setNextKey((k) => k + 1);
    }
  });

  if (screen.error ?? locations.error) return <LoadError error={(screen.error ?? locations.error) as Error} />;
  if (!data || !locations.data) return <Loading />;
  const d = data.detail;
  const name = new Map(data.buckets.map((b) => [b.id, b.name]));
  const others = locations.data.filter((l) => l.id !== locationId && l.currency === currency);
  const amount = (cents: number) => v2Amount(cents, currency, home);
  const update = (key: number, change: Partial<Row>) =>
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...change } : r)));

  const submit = () => {
    if (actualCents === null) return;
    const movements: MovementInput[] = rows.map((r, i) => {
      const here = { locationId, bucketId: r.bucket };
      const there = { locationId: r.otherLocation, bucketId: r.otherBucket };
      return {
        occurredOn: countedOn,
        from: out ? here : there,
        to: out ? there : here,
        amountOut: rowCents[i] ?? 0,
        note: 'From a count',
      };
    });
    save.mutate(
      { locationId, countedOn, actualAmount: actualCents, movements: diff === 0 ? [] : movements },
      { onSuccess: () => navigate(`/v2/locations/${locationId}`) },
    );
  };

  const rowsValid =
    diff === 0 ||
    rows.every((r, i) => (rowCents[i] ?? 0) > 0 && r.bucket !== '' && r.otherLocation !== '' && r.otherBucket !== '');
  const canSave = actualCents !== null && left === 0 && rowsValid;

  return (
    <>
      <section className="flex flex-col gap-2" aria-labelledby="expects">
        <SectionTitle id="expects">What's in {d.location.name}</SectionTitle>
        <div className="rounded-2xl border bg-card">
          <p className="flex items-baseline justify-between px-4 pt-4 pb-2">
            <span className="text-base text-muted-foreground">The app expects</span>
            <span className="text-2xl font-semibold">{amount(expected)}</span>
          </p>
          <ul aria-label="Expected by bucket" className="divide-y border-t">
            {d.groups.map((g) => (
              <li key={g.id}>
                <p className="flex items-center gap-3 px-4 py-2">
                  <span className="flex-1 text-base font-semibold">{g.name}</span>
                  <span className="text-sm text-muted-foreground">
                    {pct(expected > 0 && g.total > 0 ? Math.round((g.total * 10_000) / expected) : null)}
                  </span>
                  <span className="text-base font-semibold">{amount(g.total)}</span>
                </p>
                <ul>
                  {g.buckets.map((b) => (
                    <li key={b.bucketId} className="flex items-center gap-3 py-1.5 pr-4 pl-8 text-sm">
                      <span className="flex-1">{name.get(b.bucketId) ?? '?'}</span>
                      <span>{amount(b.balance)}</span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
            {d.ungrouped.map((b) => (
              <li key={b.bucketId} className="flex items-center gap-3 px-4 py-2">
                <span className="flex-1 text-base">{name.get(b.bucketId) ?? '?'}</span>
                <span className="text-sm text-muted-foreground">{pct(b.shareBp)}</span>
                <span className="text-base font-semibold">{amount(b.balance)}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <div className="flex flex-col gap-3">
        <Field
          label={`What's really there · ${currency}`}
          htmlFor="actual"
          error={actual.trim() !== '' && actualCents === null ? 'Enter an amount, like 733.00' : undefined}
        >
          <MoneyInput
            id="actual"
            placeholder={centsToInput(expected, currency)}
            className="h-14 text-2xl font-semibold"
            value={actual}
            onChange={(e) => setActual(e.target.value)}
          />
        </Field>
        <Field label="Counted on" htmlFor="counted-on">
          <Input id="counted-on" type="date" value={countedOn} onChange={(e) => setCountedOn(e.target.value)} />
        </Field>
      </div>

      {actualCents !== null && (
        <p role="status" className={cn('text-base font-medium', diff === 0 ? 'text-primary' : 'text-warning')}>
          {diff === 0
            ? 'It matches. Save the count to note the date.'
            : `${amount(Math.abs(diff))} ${out ? 'less' : 'more'} than expected. Add movements to explain it.`}
        </p>
      )}

      {diff !== 0 && (
        <section className="flex flex-col gap-3" aria-labelledby="balance-it">
          <SectionTitle id="balance-it">Balance it</SectionTitle>
          <p className="text-sm text-muted-foreground">
            {out
              ? 'Spent without noting it? Choose Spent and the bucket you spent from. Otherwise leave it as a correction.'
              : 'Money you forgot to add? Choose where it came from. Otherwise leave it as a correction.'}
          </p>
          {rows.map((r, i) => (
            <fieldset key={r.key} className="flex flex-col gap-3 rounded-2xl border bg-card p-4">
              <legend className="px-1 text-sm font-semibold">Movement {i + 1}</legend>
              <div className="flex items-end gap-2">
                <Field label={`Amount · ${currency}`} htmlFor={`row-${r.key}-amount`} className="flex-1">
                  <MoneyInput
                    id={`row-${r.key}-amount`}
                    value={r.auto ? centsToInput(rowCents[i] ?? 0, currency) : r.amount}
                    onChange={(e) => update(r.key, { amount: e.target.value, auto: false })}
                  />
                </Field>
                {rows.length > 1 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove movement ${i + 1}`}
                    onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
                  >
                    <Trash2 className="size-5" aria-hidden />
                  </Button>
                )}
              </div>
              <Field label={`${out ? 'From' : 'Into'} which bucket here`} htmlFor={`row-${r.key}-bucket`}>
                <BucketSelect
                  id={`row-${r.key}-bucket`}
                  locationId={locationId}
                  buckets={data.buckets}
                  value={r.bucket}
                  onChange={(e) => update(r.key, { bucket: e.target.value })}
                />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label={out ? 'Went to' : 'Came from'} htmlFor={`row-${r.key}-other`}>
                  <LocationSelect
                    id={`row-${r.key}-other`}
                    locations={others}
                    home={home}
                    value={r.otherLocation}
                    onChange={(e) => update(r.key, { otherLocation: e.target.value })}
                  />
                </Field>
                <Field label="Bucket there" htmlFor={`row-${r.key}-other-bucket`}>
                  <BucketSelect
                    id={`row-${r.key}-other-bucket`}
                    locationId={r.otherLocation}
                    buckets={data.buckets}
                    value={r.otherBucket}
                    onChange={(e) => update(r.key, { otherBucket: e.target.value })}
                  />
                </Field>
              </div>
            </fieldset>
          ))}
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setRows((rs) => [...rs, newRow(Math.max(0, left))]);
              setNextKey((k) => k + 1);
            }}
          >
            Add another movement
          </Button>
          <p className="flex items-baseline justify-between rounded-2xl bg-muted px-4 py-3" role="status">
            <span className="text-base">Left to balance</span>
            <span className={cn('text-xl font-semibold', left !== 0 && 'text-warning')}>{amount(left)}</span>
          </p>
        </section>
      )}
      <SaveError error={save.error} />
      <BottomBar>
        <Button type="button" className="flex-1" disabled={!canSave || save.isPending} onClick={submit}>
          Save count
        </Button>
      </BottomBar>
    </>
  );
}
