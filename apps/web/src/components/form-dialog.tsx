/**
 * A form in a full-height sheet: title and Cancel on top, the form scrolling in the middle and
 * the save button at the bottom. Used in setup, where adding an item must not leave the step.
 */
import { Dialog as DialogPrimitive } from 'radix-ui';
import type { ReactNode } from 'react';
import { SaveError } from '@/components/form';
import { Button } from '@/components/ui/button';

export function FormDialog({
  open,
  onOpenChange,
  title,
  formId,
  submitLabel,
  pending,
  error,
  children,
  extraAction,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  formId: string;
  submitLabel: string;
  pending?: boolean;
  error?: Error | null;
  children: ReactNode;
  /** E.g. a "Remove" button next to the save button. */
  extraAction?: ReactNode;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/40" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className="fixed inset-x-0 bottom-0 z-50 mx-auto flex max-h-[95dvh] w-full max-w-md flex-col rounded-t-2xl bg-background shadow-lg outline-none"
        >
          <header className="relative flex min-h-14 items-center justify-center border-b px-5">
            <DialogPrimitive.Close className="absolute left-4 flex min-h-11 items-center rounded-lg px-1 text-base text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
              Cancel
            </DialogPrimitive.Close>
            <DialogPrimitive.Title className="font-display text-xl font-semibold">{title}</DialogPrimitive.Title>
          </header>
          <div className="flex-1 overflow-y-auto px-5 py-5">{children}</div>
          <footer className="flex flex-col gap-3 border-t px-5 py-4">
            <SaveError error={error ?? null} />
            <div className="flex gap-3">
              {extraAction}
              <Button type="submit" form={formId} disabled={pending} className="flex-1">
                {submitLabel}
              </Button>
            </div>
          </footer>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
