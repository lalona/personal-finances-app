/**
 * The shortfall sheet (ExpenseShortfall): paying from an account where the subsection has too
 * little. Taking the rest from its money in another account swaps whose money is where, and adds
 * a move to Home so the physical money can follow.
 */
import { Dialog as DialogPrimitive } from 'radix-ui';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { getShortfall, type Shortfall } from '@/db/repo';
import { formatAmount } from '@/lib/format';

/** Checks for a shortfall before saving: `check` resolves true when the save can go ahead now. */
export function useShortfall() {
  const [pending, setPending] = useState<{ shortfall: Shortfall; amountCents: number; currency: string } | null>(null);
  const [error, setError] = useState<Error | null>(null);
  return {
    pending,
    error,
    close: () => setPending(null),
    async check(input: { subsectionId: string; locationId: string; amountCents: number; currency: string }) {
      setError(null);
      try {
        const shortfall = await getShortfall(input);
        if (!shortfall) return true;
        setPending({ shortfall, amountCents: input.amountCents, currency: input.currency });
        return false;
      } catch (e) {
        setError(e as Error);
        return false;
      }
    },
  };
}

export function ShortfallSheet({
  state,
  home,
  onTake,
  onClose,
  busy,
}: {
  state: { shortfall: Shortfall; amountCents: number; currency: string };
  home: string;
  onTake: () => void;
  onClose: () => void;
  busy?: boolean;
}) {
  const { shortfall: s, amountCents, currency } = state;
  const show = (cents: number) => formatAmount(cents, currency, home);
  const taken = s.plan.takeFrom.reduce((sum, t) => sum + t.cents, 0);
  const from = s.plan.takeFrom.map((t) => s.names[t.locationId]).join(' and ');
  const standIns = s.plan.swapWith;
  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/40" />
        <DialogPrimitive.Content className="fixed inset-x-0 bottom-0 z-50 mx-auto flex w-full max-w-md flex-col gap-4 rounded-t-2xl bg-background px-5 pt-6 pb-8 shadow-lg outline-none">
          <DialogPrimitive.Title className="font-display text-2xl font-semibold">
            {s.subsectionName} has {show(s.plan.heldCents)} in {s.locationName}
          </DialogPrimitive.Title>
          <DialogPrimitive.Description className="text-base">
            You're paying {show(amountCents)} from {s.locationName}. Take the other <strong>{show(taken)}</strong> from
            its money in {from}?
          </DialogPrimitive.Description>
          <div className="flex flex-col gap-2 rounded-xl bg-secondary/60 p-4 text-sm">
            {s.plan.heldCents > 0 && (
              <p className="flex justify-between">
                <span>
                  {s.subsectionName} in {s.locationName}
                </span>
                <span className="font-semibold tabular-nums">{show(-s.plan.heldCents)}</span>
              </p>
            )}
            {s.plan.takeFrom.map((t) => (
              <p key={t.locationId} className="flex justify-between">
                <span>
                  {s.subsectionName} in {s.names[t.locationId]}
                </span>
                <span className="font-semibold tabular-nums">{show(-t.cents)}</span>
              </p>
            ))}
            <p className="border-t pt-2 text-muted-foreground">
              {standIns.map((w, i) => (
                <span key={`${w.subsectionId}-${w.locationId}`}>
                  {i > 0 ? ' ' : ''}
                  The other {show(w.cents)} of {s.locationName.toLowerCase()} was {s.names[w.subsectionId]}'s. It now
                  counts as being in {s.names[w.locationId]}, so the app adds{' '}
                  <strong>
                    Move {show(w.cents)} from {s.names[w.locationId]} to {s.locationName}
                  </strong>{' '}
                  to Home.
                </span>
              ))}
            </p>
          </div>
          <Button onClick={onTake} disabled={busy}>
            Take {show(taken)} from {from}
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Pay from another account
          </Button>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
