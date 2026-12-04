/**
 * Suggested moves (M8Home, AllocateMoves): one card per pair of accounts ("Move $154.65 to
 * Savings"), with Done and Skip for each subsection's part.
 */
import { ArrowRight, Check } from 'lucide-react';
import { SaveError } from '@/components/form';
import { Button } from '@/components/ui/button';
import { groupPendingMoves, markMoveDone, type PendingMoveRow, skipMove } from '@/db/repo';
import { formatAmount } from '@/lib/format';
import { useSave } from '@/lib/queries';

export function PendingMoveCards({
  moves,
  home,
  variant,
}: {
  moves: PendingMoveRow[];
  home: string;
  /** Home names where the moves come from; Allocate how many subsections keep money there. */
  variant: 'home' | 'allocate';
}) {
  const done = useSave((id: string) => markMoveDone(id));
  const skip = useSave((id: string) => skipMove(id));
  const busy = done.isPending || skip.isPending;
  return (
    <>
      {groupPendingMoves(moves).map((g) => {
        const show = (cents: number) => formatAmount(cents, g.currency, home);
        const subs = new Set(g.moves.map((m) => m.subsectionId)).size;
        return (
          <section
            key={g.key}
            aria-label={`Move ${show(g.totalCents)} to ${g.toName}`}
            className="flex flex-col rounded-2xl border bg-card px-5 py-4"
          >
            <div className="flex items-center gap-4 border-b pb-4">
              <span
                className="grid size-12 shrink-0 place-items-center rounded-xl bg-accent text-accent-foreground"
                aria-hidden
              >
                <ArrowRight className="size-5" />
              </span>
              <span className="flex min-w-0 flex-col">
                <span className="text-lg font-semibold">
                  Move {show(g.totalCents)} to {g.toName}
                </span>
                <span className="text-sm text-muted-foreground">
                  {variant === 'home'
                    ? `From ${g.fromName} · ${g.sourceLabel}`
                    : `${subs} subsection${subs === 1 ? ' keeps its' : 's keep their'} money in ${g.toName}`}
                </span>
              </span>
            </div>
            <ul className="divide-y">
              {g.moves.map((m) => (
                <li key={m.id} className="flex flex-col gap-3 py-4 last:pb-0">
                  <span className="flex items-start justify-between gap-3">
                    <span className="flex flex-col">
                      <span className="text-lg font-semibold">{m.subsectionName}</span>
                      <span className="text-sm text-muted-foreground">
                        {variant === 'home' ? `Main account ${m.toName}` : `Kept in ${m.toName}`}
                      </span>
                    </span>
                    <span className="text-lg font-semibold tabular-nums">{show(m.amountCents)}</span>
                  </span>
                  <span className="flex justify-end gap-3">
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={() => skip.mutate(m.id)}
                      aria-label={`Skip moving ${m.subsectionName}`}
                    >
                      Skip
                    </Button>
                    <Button
                      disabled={busy}
                      onClick={() => done.mutate(m.id)}
                      aria-label={`Done moving ${m.subsectionName}`}
                    >
                      <Check className="size-5" aria-hidden /> Done
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      <SaveError error={done.error ?? skip.error} />
    </>
  );
}
