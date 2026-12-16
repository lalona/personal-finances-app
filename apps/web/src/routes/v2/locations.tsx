/** v2 Locations: yours with their balances, then outside ones; and the New location form. */
import { zodResolver } from '@hookform/resolvers/zod';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { Link, useNavigate } from 'react-router';
import { z } from 'zod';
import { Field, NativeSelect, SaveError, Segmented } from '@/components/form';
import { BottomBar, FormHeader, List, LoadError, Loading, Page, SectionTitle } from '@/components/screen';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { createLocation, setLocationBuckets } from '@/db-v2/repo';
import { CURRENCIES } from '@/lib/format';
import { useSave } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { useV2Buckets, useV2Household, useV2LocationBalances, useV2Locations } from '@/lib/v2-queries';
import { Checklist, keepableBuckets } from './kept';
import { TabPage, v2Amount } from './layout';

export const KIND_LABELS = {
  checking: 'Checking',
  savings: 'Savings',
  cash: 'Cash',
  credit_card: 'Credit card',
  someone_else: "Someone else's account",
  other: 'Other',
  outside: 'Outside',
} as const;

export function V2LocationsPage() {
  const household = useV2Household();
  const locations = useV2Locations();
  const balances = useV2LocationBalances();
  const error = household.error ?? locations.error ?? balances.error;
  if (error) return <LoadError error={error} />;
  if (!household.data || !locations.data || !balances.data) return <Loading />;
  const home = household.data.homeCurrency;
  const mine = locations.data.filter((l) => l.owner === 'mine');
  const outside = locations.data.filter((l) => l.owner === 'outside');
  return (
    <TabPage>
      <header className="flex items-center justify-between">
        <h1 className="font-display text-2xl font-semibold">Locations</h1>
        <NewLink to="/v2/locations/new" />
      </header>
      <section className="flex flex-col gap-2" aria-labelledby="yours">
        <SectionTitle id="yours">Yours</SectionTitle>
        <List label="Your locations">
          {mine.map((l) => {
            const balance = balances.data.get(l.id) ?? 0;
            return (
              <li key={l.id}>
                <Link to={`/v2/locations/${l.id}`} className="flex items-center gap-3 px-4 py-3">
                  <div className="flex flex-1 flex-col">
                    <span className="text-base font-medium">{l.name}</span>
                    <span className="text-sm text-muted-foreground">
                      {KIND_LABELS[l.kind]} · {l.currency}
                    </span>
                  </div>
                  <span className={cn('text-base font-semibold', balance < 0 && 'text-destructive')}>
                    {v2Amount(balance, l.currency, home)}
                  </span>
                </Link>
              </li>
            );
          })}
        </List>
      </section>
      <section className="flex flex-col gap-2" aria-labelledby="outside">
        <SectionTitle id="outside" right="Not counted as yours">
          Outside
        </SectionTitle>
        {outside.length === 0 ? (
          <p className="text-base text-muted-foreground">
            Where money comes from and goes, like Work. Add one with New.
          </p>
        ) : (
          <List label="Outside locations">
            {outside.map((l) => (
              <li key={l.id}>
                <Link to={`/v2/locations/${l.id}`} className="flex min-h-12 flex-col justify-center px-4 py-2">
                  <span className="text-base">
                    {l.name}
                    {l.currency !== home && <span className="ml-2 text-sm text-muted-foreground">{l.currency}</span>}
                  </span>
                  {l.systemRole === 'spent' && (
                    <span className="text-sm text-muted-foreground">Everything you spend goes here</span>
                  )}
                </Link>
              </li>
            ))}
          </List>
        )}
      </section>
    </TabPage>
  );
}

export function NewLink({ to }: { to: string }) {
  return (
    <Link
      to={to}
      className="flex min-h-11 items-center gap-1.5 rounded-lg px-1 text-base font-semibold text-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <Plus className="size-5" aria-hidden />
      New
    </Link>
  );
}

const schema = z.object({
  name: z.string().trim().min(1, 'Give the location a name'),
  owner: z.enum(['mine', 'outside']),
  kind: z.enum(['checking', 'savings', 'cash', 'credit_card', 'someone_else', 'other']),
  currency: z.string().regex(/^[A-Z]{3}$/),
});

type Values = z.infer<typeof schema>;

export function V2NewLocationPage() {
  const navigate = useNavigate();
  const household = useV2Household();
  const buckets = useV2Buckets();
  const [kept, setKept] = useState<Set<string>>(new Set());
  const save = useSave(async (v: Values) => {
    const id = await createLocation({
      name: v.name,
      kind: v.owner === 'outside' ? 'outside' : v.kind,
      currency: v.currency,
    });
    if (v.owner === 'mine' && kept.size > 0) await setLocationBuckets(id, [...kept]);
    return id;
  });
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    values: {
      name: '',
      owner: 'mine',
      kind: 'checking',
      currency: household.data?.homeCurrency ?? 'USD',
    },
    resetOptions: { keepDirtyValues: true },
  });
  if (household.error) return <LoadError error={household.error} />;
  if (!household.data) return <Loading />;
  const owner = form.watch('owner');
  return (
    <>
      <Page>
        <FormHeader title="New location" cancelTo="/v2/locations" />
        <form
          id="v2-location"
          className="flex flex-col gap-5"
          onSubmit={form.handleSubmit((v) => save.mutate(v, { onSuccess: () => navigate('/v2/locations') }))}
        >
          <Field label="Name" htmlFor="name" error={form.formState.errors.name?.message}>
            <Input id="name" placeholder="Checking FCB" {...form.register('name')} />
          </Field>
          <Field
            label="Whose money is it?"
            hint={
              owner === 'mine'
                ? "Counted in your balances, even if it's someone else's account."
                : 'Where money comes from or goes, like Work or a person you pay.'
            }
          >
            <Controller
              control={form.control}
              name="owner"
              render={({ field }) => (
                <Segmented
                  label="Whose money is it?"
                  value={field.value}
                  onChange={field.onChange}
                  options={[
                    { value: 'mine', label: 'Mine' },
                    { value: 'outside', label: 'Outside' },
                  ]}
                />
              )}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            {owner === 'mine' && (
              <Field label="Type" htmlFor="kind">
                <NativeSelect id="kind" {...form.register('kind')}>
                  {(['checking', 'savings', 'cash', 'credit_card', 'someone_else', 'other'] as const).map((k) => (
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
          {owner === 'mine' && buckets.data && (
            <Checklist
              legend="Buckets kept here"
              items={keepableBuckets(buckets.data)}
              chosen={kept}
              onChange={setKept}
              idPrefix="new-kept"
              empty="No buckets yet. Unassigned is kept everywhere."
            />
          )}
        </form>
        <SaveError error={save.error} />
      </Page>
      <BottomBar>
        <Button type="submit" form="v2-location" className="flex-1" disabled={save.isPending}>
          Save location
        </Button>
      </BottomBar>
    </>
  );
}
