/**
 * Setup step 1: the household and its income sources. Before the household exists the sources
 * are kept here and written together with it; afterwards (coming back from step 2) every change
 * is saved straight away.
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useNavigate } from 'react-router';
import { z } from 'zod';
import { Field, NativeSelect, SaveError, Segmented } from '@/components/form';
import { FormDialog } from '@/components/form-dialog';
import { AddButton, Badge, BottomBar, List, LoadError, Loading, Page, SectionTitle } from '@/components/screen';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  createHousehold,
  createIncomeSource,
  type IncomeSourceInput,
  type IncomeSourceRow,
  updateHousehold,
  updateIncomeSource,
} from '@/db/repo';
import { describeIncome } from '@/lib/describe';
import { CURRENCIES, formatAmount, WEEKDAYS } from '@/lib/format';
import { useHousehold, useIncomeSources, useSave } from '@/lib/queries';
import { IncomeForm } from '../income/income-form';
import { SetupHeader } from './setup-chrome';

const schema = z.object({
  name: z.string().trim().min(1, 'Give the household a name'),
  homeCurrency: z.string().regex(/^[A-Z]{3}$/),
  weekStartsOn: z.string(),
  weeksPerMonth: z.enum(['4', '4.3']),
});
type Values = z.infer<typeof schema>;

type Source = IncomeSourceInput & { id?: string };

export function SetupBasicsPage() {
  const household = useHousehold();
  const sources = useIncomeSources();
  if (household.isPending) return <Loading />;
  if (household.error) return <LoadError error={household.error} />;
  if (household.data && sources.isPending) return <Loading />;
  return <BasicsForm household={household.data} saved={household.data ? (sources.data ?? []) : []} />;
}

function BasicsForm({
  household,
  saved,
}: {
  household: { name: string; homeCurrency: string; weekStartsOn: number; weeksPerMonth: '4' | '4.3' } | null;
  saved: IncomeSourceRow[];
}) {
  const navigate = useNavigate();
  const [drafts, setDrafts] = useState<Source[]>([]);
  const [editing, setEditing] = useState<{ index: number | null } | null>(null);
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: household?.name ?? 'Our household',
      homeCurrency: household?.homeCurrency ?? 'USD',
      weekStartsOn: String(household?.weekStartsOn ?? 1),
      weeksPerMonth: household?.weeksPerMonth ?? '4',
    },
  });
  const { register, control, watch, formState } = form;
  const v = watch();
  const home = v.homeCurrency;
  const list: Source[] = household ? saved : drafts;

  const saveSource = useSave(async (input: IncomeSourceInput) => {
    const existing = editing?.index != null ? list[editing.index] : undefined;
    if (household) {
      if (existing?.id)
        await updateIncomeSource(existing.id, { ...input, defaultLocationId: existing.defaultLocationId });
      else await createIncomeSource(input);
      return;
    }
    const others = drafts.filter((_, i) => i !== editing?.index);
    if (input.isSpendingPeriodSource && others.some((d) => d.isSpendingPeriodSource && d.currency === input.currency)) {
      throw new Error(`Only one income source can set the ${input.currency} spending week`);
    }
    setDrafts(editing?.index != null ? drafts.map((d, i) => (i === editing.index ? input : d)) : [...drafts, input]);
  });

  const finish = useSave(
    async (values: Values) => {
      const settings = {
        name: values.name,
        homeCurrency: values.homeCurrency,
        weekStartsOn: Number(values.weekStartsOn),
        weeksPerMonth: values.weeksPerMonth,
      };
      if (household) await updateHousehold(settings);
      else await createHousehold({ ...settings, incomeSources: drafts });
    },
    { onSaved: () => navigate('/setup/accounts') },
  );

  const openSource = (index: number | null) => {
    saveSource.reset();
    setEditing({ index });
  };

  const tenths = v.weeksPerMonth === '4' ? 40 : 43;
  const example = formatAmount(Math.ceil((160000 * 10) / tenths), home, home);

  return (
    <>
      <Page>
        <SetupHeader
          step={1}
          canClose={!!household}
          title="Start with the basics"
          description="How your household plans and the money that comes in. You can change all of this later in Settings and Income."
        />
        <form
          id="setup-basics"
          noValidate
          className="flex flex-col gap-5"
          onSubmit={form.handleSubmit((values) => finish.mutate(values))}
        >
          <Field label="Household name" htmlFor="household-name" error={formState.errors.name?.message}>
            <Input id="household-name" aria-invalid={!!formState.errors.name} {...register('name')} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Home currency" htmlFor="home-currency">
              <NativeSelect id="home-currency" {...register('homeCurrency')}>
                {CURRENCIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Week starts on" htmlFor="week-starts">
              <NativeSelect id="week-starts" {...register('weekStartsOn')}>
                {WEEKDAYS.map((day, i) => (
                  <option key={day} value={i + 1}>
                    {day}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          </div>
          <Field
            label={<span id="weeks-per-month-label">Weeks in a month</span>}
            hint={`A ${formatAmount(160000, home, home)} monthly bill becomes ${example} a week with ${v.weeksPerMonth}.`}
          >
            <Controller
              control={control}
              name="weeksPerMonth"
              render={({ field }) => (
                <Segmented
                  id="weeks-per-month"
                  value={field.value}
                  onChange={field.onChange}
                  options={[
                    { value: '4', label: '4 · builds a buffer' },
                    { value: '4.3', label: '4.3' },
                  ]}
                />
              )}
            />
          </Field>
        </form>

        <section aria-labelledby="income-title" className="flex flex-col gap-3 pt-3">
          <SectionTitle id="income-title">Income sources</SectionTitle>
          <p className="-mt-1 text-base text-muted-foreground">
            Plan on the least you expect. Each source funds its own subsections.
          </p>
          {list.length > 0 && (
            <List label="Income sources">
              {list.map((source, i) => (
                <li key={source.id ?? `${source.name}-${i}`}>
                  <button
                    type="button"
                    onClick={() => openSource(i)}
                    className="flex w-full flex-col gap-0.5 px-5 py-4 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    <span className="flex items-center gap-2 text-lg font-semibold">
                      {source.name} <Badge>{source.currency}</Badge>
                    </span>
                    <span className="text-sm text-muted-foreground">{describeIncome(source, home)}</span>
                    {source.isSpendingPeriodSource && (
                      <span className="text-sm font-semibold text-primary">
                        Sets your {source.currency} spending week
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </List>
          )}
          <AddButton onClick={() => openSource(null)}>Add income source</AddButton>
          <p className="text-sm text-muted-foreground">You'll pick where each one lands in the next step.</p>
        </section>
        <SaveError error={finish.error} />
      </Page>

      <BottomBar>
        <Button type="submit" form="setup-basics" className="flex-1" disabled={finish.isPending}>
          Continue to accounts
        </Button>
      </BottomBar>

      <FormDialog
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
        title={editing?.index != null ? 'Edit income' : 'New income'}
        formId="income-form"
        submitLabel="Save income source"
        pending={saveSource.isPending}
        error={saveSource.error}
        extraAction={
          !household && editing?.index != null ? (
            <Button
              type="button"
              variant="destructive"
              onClick={() => {
                setDrafts(drafts.filter((_, i) => i !== editing.index));
                setEditing(null);
              }}
            >
              Remove
            </Button>
          ) : undefined
        }
      >
        {editing && (
          <IncomeForm
            id="income-form"
            homeCurrency={home}
            initial={editing.index != null ? list[editing.index] : { isSpendingPeriodSource: list.length === 0 }}
            onSubmit={(input) => saveSource.mutate(input, { onSuccess: () => setEditing(null) })}
          />
        )}
      </FormDialog>
    </>
  );
}
