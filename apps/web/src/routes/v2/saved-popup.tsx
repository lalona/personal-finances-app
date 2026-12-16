/**
 * The pop-up Home shows after Add movement saves: "Saved." with Plan one for later, Cover it later (for
 * money that left one of your locations) and ×.
 * It closes by itself after a few seconds, but not while it has focus or the pointer is on it, and is
 * announced politely to screen readers. Plan opens Plan a movement filled in from the movement.
 */
import { addMonths } from '@sfa/core';
import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import { centsToInput } from '@/lib/format';
import { useV2Locations } from '@/lib/v2-queries';
import type { SavedMovement } from './add-movement';
import type { CoverOf } from './cover';
import type { PlanFormValues } from './plan';

/** How long the pop-up stays when left alone. */
export const SAVED_POPUP_MS = 6000;

export function SavedPopup({ saved, onClose }: { saved: SavedMovement; onClose: () => void }) {
  const navigate = useNavigate();
  const locations = useV2Locations();
  const [held, setHeld] = useState({ focus: false, pointer: false });
  const close = useRef(onClose);
  close.current = onClose;
  const paused = held.focus || held.pointer;

  useEffect(() => {
    if (paused) return;
    const timer = setTimeout(() => close.current(), SAVED_POPUP_MS);
    return () => clearTimeout(timer);
  }, [paused]);

  const plan = () => {
    const { input } = saved;
    const currency = locations.data?.find((l) => l.id === input.from.locationId)?.currency ?? 'USD';
    const initial: Partial<PlanFormValues> = {
      amount: centsToInput(input.amountOut, currency),
      fromLocation: input.from.locationId,
      fromBucket: input.from.bucketId,
      toLocation: input.to.locationId,
      toBucket: input.to.bucketId,
      firstOn: addMonths(input.occurredOn, 1),
      repeat: 'month',
      note: input.note ?? '',
    };
    navigate('/v2/plan', { state: { initial } });
  };

  const cover = () => {
    const { input } = saved;
    const currency = locations.data?.find((l) => l.id === input.from.locationId)?.currency ?? 'USD';
    const coverOf: CoverOf = {
      movementId: saved.id,
      place: input.from,
      amount: input.amountOut,
      currency,
      note: input.note ?? null,
    };
    navigate('/v2/plan?kind=cover', { state: { coverOf } });
  };
  // Money that left one of your locations can be covered, unless Add movement already did.
  const canCover =
    !saved.covered && locations.data?.find((l) => l.id === saved.input.from.locationId)?.owner === 'mine';

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-x-0 bottom-24 z-20 mx-auto flex max-w-md px-4"
      onPointerEnter={() => setHeld((h) => ({ ...h, pointer: true }))}
      onPointerLeave={() => setHeld((h) => ({ ...h, pointer: false }))}
      onFocus={() => setHeld((h) => ({ ...h, focus: true }))}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHeld((h) => ({ ...h, focus: false }));
      }}
    >
      <div className="flex w-full flex-col rounded-2xl border bg-card py-2 pr-2 pl-4 shadow-lg">
        <div className="flex items-center gap-2">
          <span className="flex-1 text-base">{saved.covered ? 'Saved, with a cover.' : 'Saved.'}</span>
          <Button type="button" variant="ghost" size="icon" aria-label="Close" onClick={() => close.current()}>
            <X className="size-5" aria-hidden />
          </Button>
        </div>
        <div className="-ml-3 flex flex-wrap gap-1">
          <Button type="button" variant="ghost" className="font-semibold text-primary" onClick={plan}>
            Plan one for later
          </Button>
          {canCover && (
            <Button type="button" variant="ghost" className="font-semibold text-primary" onClick={cover}>
              Cover it later
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
