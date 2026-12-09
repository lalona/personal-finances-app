/**
 * Form building blocks matching the mockups: labelled fields, a segmented control and choice
 * cards (both real radio groups, so arrow keys and screen readers work), and a native select.
 */
import { ChevronDown, Lock } from 'lucide-react';
import { RadioGroup as RadioGroupPrimitive } from 'radix-ui';
import type { ComponentProps, ReactNode } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';

export function Field({
  label,
  htmlFor,
  hint,
  error,
  children,
  className,
}: {
  label: ReactNode;
  htmlFor?: string;
  hint?: ReactNode;
  error?: string | undefined;
  children: ReactNode;
  className?: string;
}) {
  const hintId = htmlFor ? `${htmlFor}-hint` : undefined;
  return (
    <div className={cn('flex flex-col gap-2', className)}>
      <Label htmlFor={htmlFor} className="text-sm font-semibold text-foreground/80">
        {label}
      </Label>
      {children}
      {error ? (
        <p id={hintId} role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : hint ? (
        <p id={hintId} className="text-sm text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/** A text input for money: decimal keypad, text parsed with `parseMoney` by the form. */
/** A multi-line text box styled like `Input`. */
export const textareaClass =
  'min-h-32 w-full rounded-xl border border-input bg-card px-4 py-3 text-base shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-destructive';

export function MoneyInput({ className, ...props }: ComponentProps<typeof Input>) {
  return <Input inputMode="decimal" autoComplete="off" className={cn('tabular-nums', className)} {...props} />;
}

export function NativeSelect({ className, children, ...props }: ComponentProps<'select'>) {
  return (
    <div className="relative">
      <select
        className={cn(
          'h-12 w-full appearance-none rounded-xl border border-input bg-card pr-10 pl-4 text-base shadow-xs outline-none',
          'focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:bg-muted disabled:text-muted-foreground',
          'aria-invalid:border-destructive',
          className,
        )}
        {...props}
      >
        {children}
      </select>
      <ChevronDown
        className="pointer-events-none absolute top-1/2 right-4 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden
      />
    </div>
  );
}

export interface Option<T extends string> {
  value: T;
  label: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
}

/** A row of mutually exclusive options ("Week · 2 weeks · Month · Year"). */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  id,
  disabled,
}: {
  value: T | null | undefined;
  onChange: (value: T) => void;
  options: readonly Option<T>[];
  /** Accessible name when no visible label points at `id`. */
  label?: string;
  id?: string;
  disabled?: boolean;
}) {
  return (
    <RadioGroupPrimitive.Root
      id={id}
      aria-label={label}
      aria-labelledby={id && !label ? `${id}-label` : undefined}
      value={value ?? ''}
      onValueChange={(v) => onChange(v as T)}
      disabled={disabled}
      className="flex rounded-xl bg-muted p-1"
    >
      {options.map((option) => (
        <RadioGroupPrimitive.Item
          key={option.value}
          value={option.value}
          disabled={option.disabled}
          className={cn(
            'min-h-11 flex-1 rounded-lg px-2 text-base text-muted-foreground transition-colors outline-none',
            'focus-visible:ring-2 focus-visible:ring-ring data-[state=checked]:bg-card data-[state=checked]:font-semibold',
            'data-[state=checked]:text-foreground data-[state=checked]:shadow-sm disabled:opacity-60',
          )}
        >
          {option.label}
        </RadioGroupPrimitive.Item>
      ))}
    </RadioGroupPrimitive.Root>
  );
}

/** Larger radio cards with a title and a description ("Bill · Required, funded first"). */
export function ChoiceCards<T extends string>({
  value,
  onChange,
  options,
  label,
  columns = 2,
}: {
  value: T | null | undefined;
  onChange: (value: T) => void;
  options: readonly Option<T>[];
  label: string;
  columns?: 1 | 2;
}) {
  return (
    <RadioGroupPrimitive.Root
      aria-label={label}
      value={value ?? ''}
      onValueChange={(v) => onChange(v as T)}
      className={cn('grid gap-3', columns === 2 ? 'grid-cols-2' : 'grid-cols-1')}
    >
      {options.map((option) => (
        <RadioGroupPrimitive.Item
          key={option.value}
          value={option.value}
          className={cn(
            'group flex items-start gap-3 rounded-xl border border-input bg-card p-4 text-left outline-none transition-colors',
            'focus-visible:ring-2 focus-visible:ring-ring data-[state=checked]:border-2 data-[state=checked]:border-primary',
            'data-[state=checked]:bg-primary-soft',
          )}
        >
          <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border-2 border-input group-data-[state=checked]:border-primary">
            <span className="size-2.5 rounded-full bg-primary opacity-0 group-data-[state=checked]:opacity-100" />
          </span>
          <span className="flex flex-col gap-0.5">
            <span className="text-base font-semibold">{option.label}</span>
            {option.description && <span className="text-sm text-muted-foreground">{option.description}</span>}
          </span>
        </RadioGroupPrimitive.Item>
      ))}
    </RadioGroupPrimitive.Root>
  );
}

/** A field that cannot change, with a lock (e.g. currency once money has moved). */
export function LockedValue({ id, value, label }: { id: string; value: string; label: string }) {
  return (
    <div className="relative">
      <Input id={id} readOnly value={value} aria-label={label} className="bg-muted pr-10 text-muted-foreground" />
      <Lock
        className="pointer-events-none absolute top-1/2 right-4 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden
      />
    </div>
  );
}

/** Shows a failed save's message. */
export function SaveError({ error }: { error: Error | null }) {
  if (!error) return null;
  return (
    <p role="alert" className="rounded-xl bg-warning-soft p-3 text-sm text-destructive">
      {error.message}
    </p>
  );
}

/**
 * Pill buttons for one choice ("Paid with", "Category · optional"). Pressed state is announced;
 * when `optional`, pressing the chosen chip again clears it.
 */
export function Chips<T extends string>({
  label,
  value,
  onChange,
  options,
  optional = false,
}: {
  label: string;
  value: T | null;
  onChange: (value: T | null) => void;
  options: readonly { value: T; label: string }[];
  optional?: boolean;
}) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-2 text-sm font-semibold text-foreground/80">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((option) => {
          const pressed = option.value === value;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={pressed}
              onClick={() => onChange(pressed && optional ? null : option.value)}
              className={cn(
                'min-h-11 rounded-full border border-input bg-card px-5 text-base outline-none transition-colors',
                'focus-visible:ring-2 focus-visible:ring-ring',
                pressed && 'border-2 border-primary bg-primary-soft font-semibold',
              )}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
