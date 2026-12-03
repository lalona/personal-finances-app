/** The planning rate dialog, used by Accounts and Settings. */
import { zodResolver } from '@hookform/resolvers/zod';
import { formatRate, parseRate, type RateE8, today } from '@sfa/core';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Field, NativeSelect } from '@/components/form';
import { FormDialog } from '@/components/form-dialog';
import { Input } from '@/components/ui/input';
import { addExchangeRate } from '@/db/repo';
import { useSave } from '@/lib/queries';

const rateSchema = z.object({
  from: z.string(),
  rate: z.string().refine((t) => parseRate(t) !== null, 'Enter a rate, like 17.00'),
});

/** Sets the planning rate for a currency pair, from today. */
export function RateDialog({
  from,
  to,
  current,
  onClose,
}: {
  from: string;
  to: string;
  current?: number;
  onClose: () => void;
}) {
  const form = useForm<z.infer<typeof rateSchema>>({
    resolver: zodResolver(rateSchema),
    defaultValues: { from, rate: current ? formatRate(current as RateE8, 4) : '' },
  });
  const save = useSave((values: { from: string; rate: string }) =>
    addExchangeRate({
      fromCurrency: values.from,
      toCurrency: values.from === from ? to : from,
      rateE8: parseRate(values.rate) as number,
      kind: 'planning',
      effectiveDate: today(),
    }),
  );
  const v = form.watch();
  const other = v.from === from ? to : from;
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Planning rate"
      formId="rate-form"
      submitLabel="Save rate"
      pending={save.isPending}
      error={save.error}
    >
      <form
        id="rate-form"
        noValidate
        className="flex flex-col gap-5"
        onSubmit={form.handleSubmit((values) => save.mutate(values, { onSuccess: onClose }))}
      >
        <div className="grid grid-cols-2 gap-3">
          <Field label="One" htmlFor="rate-from">
            <NativeSelect id="rate-from" {...form.register('from')}>
              <option>{from}</option>
              <option>{to}</option>
            </NativeSelect>
          </Field>
          <Field label={`Is worth (${other})`} htmlFor="rate-value" error={form.formState.errors.rate?.message}>
            <Input id="rate-value" inputMode="decimal" {...form.register('rate')} />
          </Field>
        </div>
        <p className="text-sm text-muted-foreground">
          Use a pessimistic rate: plans convert with it, so a worse rate builds a buffer. It applies from today.
        </p>
      </form>
    </FormDialog>
  );
}
