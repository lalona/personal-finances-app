/** v2 Buckets: Unassigned first, then the rest with their balances; and the New bucket form. */
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm } from 'react-hook-form';
import { useNavigate } from 'react-router';
import { z } from 'zod';
import { Field, SaveError, Segmented } from '@/components/form';
import { BottomBar, FormHeader, List, LoadError, Loading, Page, SectionTitle } from '@/components/screen';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { createBucket } from '@/db-v2/repo';
import { useSave } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { useV2BucketBalances, useV2Buckets, useV2Household } from '@/lib/v2-queries';
import { TabPage, v2Amount } from './layout';
import { NewLink } from './locations';

/** "$640.00 · MXN 4,800.00": a bucket's balance in each currency, home first. */
function Balances({ perCurrency, home }: { perCurrency: Map<string, number> | undefined; home: string }) {
  const entries = [...(perCurrency ?? new Map<string, number>()).entries()]
    .filter(([, cents]) => cents !== 0)
    .sort(([a], [b]) => (a === home ? -1 : b === home ? 1 : a.localeCompare(b)));
  if (entries.length === 0) return <span className="text-base font-semibold">{v2Amount(0, home, home)}</span>;
  return (
    <span className="flex flex-col items-end">
      {entries.map(([currency, cents]) => (
        <span key={currency} className={cn('text-base font-semibold', cents < 0 && 'text-destructive')}>
          {v2Amount(cents, currency, home)}
        </span>
      ))}
    </span>
  );
}

const KIND_SECTIONS = [
  { kind: 'bill', title: 'Bills' },
  { kind: 'goal', title: 'Goals' },
  { kind: 'none', title: 'Other buckets' },
] as const;

export function V2BucketsPage() {
  const household = useV2Household();
  const buckets = useV2Buckets();
  const balances = useV2BucketBalances();
  const error = household.error ?? buckets.error ?? balances.error;
  if (error) return <LoadError error={error} />;
  if (!household.data || !buckets.data || !balances.data) return <Loading />;
  const home = household.data.homeCurrency;
  const unassigned = buckets.data.find((b) => b.systemRole === 'unassigned');
  return (
    <TabPage>
      <header className="flex items-center justify-between">
        <h1 className="font-display text-2xl font-semibold">Buckets</h1>
        <NewLink to="/v2/buckets/new" />
      </header>
      {unassigned && (
        <div className="flex items-center gap-3 rounded-2xl bg-primary-soft px-4 py-3">
          <div className="flex flex-1 flex-col">
            <span className="text-base font-semibold">Unassigned</span>
            <span className="text-sm text-muted-foreground">Ready to put in a bucket</span>
          </div>
          <Balances perCurrency={balances.data.get(unassigned.id)} home={home} />
        </div>
      )}
      {KIND_SECTIONS.map(({ kind, title }) => {
        const rows = buckets.data.filter((b) => !b.systemRole && b.kind === kind);
        if (rows.length === 0) return null;
        return (
          <section key={kind} className="flex flex-col gap-2" aria-labelledby={`bucket-${kind}`}>
            <SectionTitle id={`bucket-${kind}`}>{title}</SectionTitle>
            <List label={title}>
              {rows.map((b) => (
                <li key={b.id} className="flex items-center gap-3 px-4 py-3">
                  <span className="flex-1 text-base font-medium">{b.name}</span>
                  <Balances perCurrency={balances.data.get(b.id)} home={home} />
                </li>
              ))}
            </List>
          </section>
        );
      })}
    </TabPage>
  );
}

const schema = z.object({
  name: z.string().trim().min(1, 'Give the bucket a name'),
  kind: z.enum(['bill', 'goal', 'none']),
});

type Values = z.infer<typeof schema>;

/** A bucket's name and kind. Targets (by date, repeating, items) come in the next milestone. */
export function V2NewBucketPage() {
  const navigate = useNavigate();
  const save = useSave((v: Values) => createBucket({ name: v.name, kind: v.kind, target: { type: 'none' } }));
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { name: '', kind: 'none' } });
  return (
    <>
      <Page>
        <FormHeader title="New bucket" cancelTo="/v2/buckets" />
        <form
          id="v2-bucket"
          className="flex flex-col gap-5"
          onSubmit={form.handleSubmit((v) => save.mutate(v, { onSuccess: () => navigate('/v2/buckets') }))}
        >
          <Field label="Name" htmlFor="name" error={form.formState.errors.name?.message}>
            <Input id="name" placeholder="Monthly bills" {...form.register('name')} />
          </Field>
          <Field label="Kind">
            <Controller
              control={form.control}
              name="kind"
              render={({ field }) => (
                <Segmented
                  label="Kind"
                  value={field.value}
                  onChange={field.onChange}
                  options={[
                    { value: 'bill', label: 'Bill' },
                    { value: 'goal', label: 'Goal' },
                    { value: 'none', label: 'Neither' },
                  ]}
                />
              )}
            />
          </Field>
        </form>
        <SaveError error={save.error} />
      </Page>
      <BottomBar>
        <Button type="submit" form="v2-bucket" className="flex-1" disabled={save.isPending}>
          Save bucket
        </Button>
      </BottomBar>
    </>
  );
}
