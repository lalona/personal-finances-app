/**
 * The "When" fields a plan needs (first date aside): repeats once, weekly, monthly or yearly, every how
 * many, and when it ends. Shared by Plan a movement and Add movement's Later.
 */
import { Controller, type FieldValues, type Path, type UseFormReturn } from 'react-hook-form';
import { z } from 'zod';
import { Field, Segmented } from '@/components/form';
import { Input } from '@/components/ui/input';
import type { PlannedInput } from '@/db-v2/repo';

export const repeatShape = {
  repeat: z.enum(['once', 'week', 'month', 'year']),
  interval: z.string(),
  ends: z.enum(['never', 'after']),
  count: z.string(),
};

export interface RepeatValues {
  repeat: PlannedInput['repeat'];
  interval: string;
  ends: 'never' | 'after';
  count: string;
}

const POSITIVE = /^[1-9]\d*$/;

/** Errors for the repeat fields, by field name; empty when they're fine. */
export function repeatErrors(v: RepeatValues): Partial<Record<keyof RepeatValues, string>> {
  if (v.repeat === 'once') return {};
  const errors: Partial<Record<keyof RepeatValues, string>> = {};
  if (!POSITIVE.test(v.interval)) errors.interval = 'Enter 1 or more';
  if (v.ends === 'after' && !POSITIVE.test(v.count)) errors.count = 'Enter how many times';
  return errors;
}

/** The plan's repeat, interval and count limit from the fields. */
export function repeatInput(v: RepeatValues): Pick<PlannedInput, 'repeat' | 'interval' | 'countLimit'> {
  return {
    repeat: v.repeat,
    interval: v.repeat === 'once' ? 1 : Number(v.interval),
    countLimit: v.repeat !== 'once' && v.ends === 'after' ? Number(v.count) : null,
  };
}

export function RepeatFields<T extends FieldValues & RepeatValues>({ form }: { form: UseFormReturn<T> }) {
  const name = (field: keyof RepeatValues) => field as Path<T>;
  const repeat = form.watch(name('repeat')) as RepeatValues['repeat'];
  const ends = form.watch(name('ends')) as RepeatValues['ends'];
  const errors = form.formState.errors as Partial<Record<keyof RepeatValues, { message?: string }>>;
  return (
    <>
      <Field label="Repeats">
        <Controller
          control={form.control}
          name={name('repeat')}
          render={({ field }) => (
            <Segmented
              label="Repeats"
              value={field.value}
              onChange={field.onChange}
              options={[
                { value: 'once', label: 'Once' },
                { value: 'week', label: 'Weekly' },
                { value: 'month', label: 'Monthly' },
                { value: 'year', label: 'Yearly' },
              ]}
            />
          )}
        />
      </Field>
      {repeat !== 'once' && (
        <>
          <Field label={`Every how many ${repeat}s`} htmlFor="interval" error={errors.interval?.message}>
            <Input id="interval" inputMode="numeric" {...form.register(name('interval'))} />
          </Field>
          <Field label="Ends">
            <Controller
              control={form.control}
              name={name('ends')}
              render={({ field }) => (
                <Segmented
                  label="Ends"
                  value={field.value}
                  onChange={field.onChange}
                  options={[
                    { value: 'never', label: 'Never' },
                    { value: 'after', label: 'After' },
                  ]}
                />
              )}
            />
          </Field>
          {ends === 'after' && (
            <Field label="How many times" htmlFor="count" error={errors.count?.message}>
              <Input id="count" inputMode="numeric" {...form.register(name('count'))} />
            </Field>
          )}
        </>
      )}
    </>
  );
}
