/** Add bill and Edit bill: one line item of a subsection planned from bills. */
import { zodResolver } from '@hookform/resolvers/zod';
import { isIsoDate, lineItemContribution, PlanError, parseMoney } from '@sfa/core';
import { useQuery } from '@tanstack/react-query';
import { Controller, useForm } from 'react-hook-form';
import { useNavigate, useParams } from 'react-router';
import { z } from 'zod';
import { Field, MoneyInput, NativeSelect, SaveError, Segmented } from '@/components/form';
import { BottomBar, FormHeader, List, LoadError, Loading, Note, Page, SectionTitle } from '@/components/screen';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  archiveLineItem,
  createLineItem,
  getLineItem,
  getLineItemPayments,
  type LineItemInput,
  type LineItemRow,
  type PlanOverview,
  updateLineItem,
} from '@/db/repo';
import { CADENCE_OPTIONS, CURRENCIES, centsToInput, formatAmount, formatDate, periodNoun } from '@/lib/format';
import { previewContext } from '@/lib/plan-preview';
import { usePlan, useSave } from '@/lib/queries';
import { findPlan } from './subsection';

const schema = z
  .object({
    name: z.string().trim().min(1, 'Give the bill a name'),
    estimate: z.string(),
    paymentCurrency: z.string(),
    cadence: z.enum(['weekly', 'biweekly', 'monthly', 'yearly']),
    nextDueDate: z.string(),
    pays: z.enum(['all', 'part']),
    share: z.string(),
    subsectionId: z.string(),
  })
  .superRefine((v, ctx) => {
    const cents = parseMoney(v.estimate, v.paymentCurrency);
    if (cents === null || cents <= 0)
      ctx.addIssue({ code: 'custom', path: ['estimate'], message: 'Enter the estimate, like 15.49' });
    if (v.cadence === 'yearly' && !isIsoDate(v.nextDueDate)) {
      ctx.addIssue({ code: 'custom', path: ['nextDueDate'], message: 'A yearly bill needs its next due date' });
    }
    if (v.pays === 'part') {
      const pct = Number(v.share);
      if (!Number.isFinite(pct) || pct <= 0 || pct > 100) {
        ctx.addIssue({ code: 'custom', path: ['share'], message: 'Enter a percent from 0.01 to 100' });
      }
    }
  });
type Values = z.infer<typeof schema>;

function toInput(v: Values): LineItemInput {
  return {
    subsectionId: v.subsectionId,
    name: v.name,
    estimateCents: parseMoney(v.estimate, v.paymentCurrency) ?? 0,
    paymentCurrency: v.paymentCurrency,
    cadence: v.cadence,
    nextDueDate: isIsoDate(v.nextDueDate) ? v.nextDueDate : null,
    shareBp: v.pays === 'all' ? 10000 : Math.round(Number(v.share) * 100),
  };
}

export function NewLineItemPage() {
  return <LineItemPage />;
}

export function EditLineItemPage() {
  const { lineItemId = '' } = useParams();
  const item = useQuery({ queryKey: ['line-item', lineItemId], queryFn: () => getLineItem(lineItemId) });
  if (item.error) return <LoadError error={item.error} />;
  if (!item.data) return <Loading />;
  return <LineItemPage item={item.data} />;
}

function LineItemPage({ item }: { item?: LineItemRow }) {
  const { id = '' } = useParams();
  const plan = usePlan();
  if (plan.error) return <LoadError error={plan.error} />;
  if (!plan.data) return <Loading />;
  const found = findPlan(plan.data, id);
  if (!found) return <LoadError error={new Error('This subsection is archived or does not exist.')} />;
  return <LineItemForm plan={plan.data} subsectionId={id} item={item} />;
}

function LineItemForm({ plan, subsectionId, item }: { plan: PlanOverview; subsectionId: string; item?: LineItemRow }) {
  const navigate = useNavigate();
  const found = findPlan(plan, subsectionId);
  const parent = found?.sub.subsection;
  const home = plan.homeCurrency;
  const back = `/subsections/${subsectionId}`;
  const all = [...plan.incomes.flatMap((i) => i.subsections), ...plan.byHand].filter(
    (s) => s.subsection.behavior !== 'pass_through',
  );
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: item?.name ?? '',
      estimate: centsToInput(item?.estimateCents ?? null, item?.paymentCurrency ?? parent?.paymentCurrency ?? home),
      paymentCurrency: item?.paymentCurrency ?? parent?.paymentCurrency ?? home,
      cadence: item?.cadence ?? 'monthly',
      nextDueDate: item?.nextDueDate ?? '',
      pays: item && item.shareBp < 10000 ? 'part' : 'all',
      share: item ? String(item.shareBp / 100) : '100',
      subsectionId,
    },
  });
  const { register, control, watch, formState } = form;
  const errors = formState.errors;
  const v = watch();
  const payments = useQuery({
    queryKey: ['line-item-payments', item?.id],
    queryFn: () => getLineItemPayments(item?.id as string),
    enabled: !!item,
  });
  const save = useSave(async (input: LineItemInput) => {
    if (item) await updateLineItem(item.id, input);
    else await createLineItem(input);
  });
  const archive = useSave(() => archiveLineItem(item?.id as string));

  // The subsection's plan before and after, with the same math the allocation uses.
  const target = findPlan(plan, v.subsectionId);
  const preview = (() => {
    if (!target) return null;
    const { ctx, cadence } = previewContext(plan, target.sub.subsection.fundedByIncomeSourceId);
    const before = target.sub.subsection.planKind === 'line_items' ? target.sub.contributionCents : 0;
    const others = target.sub.lineItems
      .filter((li) => li.id !== item?.id)
      .reduce((sum, li) => sum + li.contributionCents, 0);
    try {
      const input = toInput(v);
      if (!input.estimateCents) return null;
      const mine = lineItemContribution(
        {
          estimateCents: input.estimateCents,
          paymentCurrency: input.paymentCurrency ?? target.sub.subsection.currency,
          cadence: input.cadence,
          nextDueDate: input.nextDueDate ?? null,
          shareBp: input.shareBp ?? 10000,
        },
        target.sub.subsection.currency,
        ctx,
      );
      return {
        before,
        after: others + mine,
        cadence,
        name: target.sub.subsection.name,
        currency: target.sub.subsection.currency,
      };
    } catch (error) {
      if (error instanceof PlanError) return { error: error.message };
      return null;
    }
  })();
  const show = (cents: number, currency: string) => formatAmount(cents, currency, home);

  return (
    <>
      <Page>
        <FormHeader
          title={item ? 'Edit bill' : 'Add bill'}
          subtitle={parent ? `in ${parent.name}` : undefined}
          cancelTo={back}
        />
        <form
          id="line-item"
          noValidate
          className="flex flex-col gap-5"
          onSubmit={form.handleSubmit((values) =>
            save.mutate(toInput(values), { onSuccess: () => navigate(`/subsections/${values.subsectionId}`) }),
          )}
        >
          <Field label="Name" htmlFor="bill-name" error={errors.name?.message}>
            <Input id="bill-name" placeholder="Netflix" aria-invalid={!!errors.name} {...register('name')} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Estimate" htmlFor="bill-estimate" error={errors.estimate?.message}>
              <MoneyInput
                id="bill-estimate"
                placeholder="0.00"
                aria-invalid={!!errors.estimate}
                {...register('estimate')}
              />
            </Field>
            <Field label="Charged in" htmlFor="bill-currency">
              <NativeSelect id="bill-currency" {...register('paymentCurrency')}>
                {CURRENCIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </NativeSelect>
            </Field>
          </div>
          {item && payments.data?.[0] && (
            <p className="-mt-3 text-sm text-muted-foreground">
              Your last bill was {show(payments.data[0].inPaymentCurrency, item.paymentCurrency)}.
            </p>
          )}
          <Field label={<span id="bill-cadence-label">Every</span>}>
            <Controller
              control={control}
              name="cadence"
              render={({ field }) => (
                <Segmented id="bill-cadence" value={field.value} onChange={field.onChange} options={CADENCE_OPTIONS} />
              )}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Next due" htmlFor="bill-due" error={errors.nextDueDate?.message}>
              <Input id="bill-due" type="date" aria-invalid={!!errors.nextDueDate} {...register('nextDueDate')} />
            </Field>
            <Field label="This subsection pays" htmlFor="bill-pays">
              <NativeSelect id="bill-pays" {...register('pays')}>
                <option value="all">All of it</option>
                <option value="part">Part of it</option>
              </NativeSelect>
            </Field>
          </div>
          {v.pays === 'part' && (
            <Field label="Share it pays (%)" htmlFor="bill-share" error={errors.share?.message}>
              <Input id="bill-share" inputMode="decimal" aria-invalid={!!errors.share} {...register('share')} />
            </Field>
          )}
          {item && (
            <Field label="Belongs to" htmlFor="bill-parent">
              <NativeSelect id="bill-parent" {...register('subsectionId')}>
                {all.map((s) => (
                  <option key={s.subsection.id} value={s.subsection.id}>
                    {s.subsection.name}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          )}
          {preview && 'error' in preview ? (
            <Note tone="warning">{preview.error}</Note>
          ) : preview && preview.before !== preview.after ? (
            <Note>
              {preview.name} goes from{' '}
              <strong>
                {show(preview.before, preview.currency)} to {show(preview.after, preview.currency)} a{' '}
                {periodNoun(preview.cadence)}
              </strong>
              , starting with the next allocation.
            </Note>
          ) : null}
        </form>

        {item && payments.data && payments.data.length > 0 && (
          <section aria-labelledby="payments" className="flex flex-col gap-3">
            <SectionTitle id="payments">Recent payments</SectionTitle>
            <List label="Recent payments">
              {payments.data.map((p) => (
                <li key={p.entryId} className="flex items-center justify-between gap-3 px-5 py-4">
                  <span className="flex flex-col">
                    <span className="text-base font-semibold">{formatDate(p.occurredOn)}</span>
                    <span className={p.varianceCents > 0 ? 'text-sm text-warning' : 'text-sm text-muted-foreground'}>
                      {p.varianceCents === 0
                        ? 'As estimated'
                        : `${show(Math.abs(p.varianceCents), item.paymentCurrency)} ${p.varianceCents > 0 ? 'over' : 'under'} the estimate`}
                    </span>
                  </span>
                  <span className="text-lg font-semibold tabular-nums">
                    {show(p.inPaymentCurrency, item.paymentCurrency)}
                  </span>
                </li>
              ))}
            </List>
          </section>
        )}

        {item && (
          <div className="flex flex-col gap-2">
            <Button
              variant="destructive"
              disabled={archive.isPending}
              onClick={() => archive.mutate(undefined, { onSuccess: () => navigate(back) })}
            >
              Archive bill
            </Button>
            <p className="text-center text-sm text-muted-foreground">
              Stops its reminders and its share of the plan. Past payments stay in history.
            </p>
          </div>
        )}
        <SaveError error={save.error ?? archive.error} />
      </Page>
      <BottomBar>
        <Button type="submit" form="line-item" className="flex-1" disabled={save.isPending}>
          {item ? 'Save changes' : 'Add bill'}
        </Button>
      </BottomBar>
    </>
  );
}
