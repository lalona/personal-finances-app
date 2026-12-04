/**
 * "Whose money" on Move money (MoveCardPayment): which subsections' money moves between the two
 * accounts, pre-filled (plan/money-locations.md, "Moving money"). Save waits until it adds up.
 */
import { parseMoney, type TransferPart } from '@sfa/core';
import { useQuery } from '@tanstack/react-query';
import { Check, Plus } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { NativeSelect } from '@/components/form';
import { Note, SectionTitle } from '@/components/screen';
import { Input } from '@/components/ui/input';
import { getTransferPrefill } from '@/db/repo';
import { centsToInput, formatAmount } from '@/lib/format';
import { cn } from '@/lib/utils';

export function WhoseMoney({
  fromId,
  fromName,
  toId,
  toName,
  amountCents,
  currency,
  home,
  initialSubsectionId,
  onChange,
}: {
  fromId: string;
  fromName: string;
  toId: string;
  toName: string;
  amountCents: number;
  currency: string;
  home: string;
  /** Opened from "Move to Savings" on a subsection: all of it is that subsection's money. */
  initialSubsectionId?: string | null;
  /** The parts when they add up to the amount, else null. */
  onChange: (parts: TransferPart[] | null) => void;
}) {
  const id = useId();
  const prefill = useQuery({
    queryKey: ['transfer-prefill', fromId, toId, amountCents],
    queryFn: () => getTransferPrefill({ fromLocationId: fromId, toLocationId: toId, amountCents }),
  });
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [adding, setAdding] = useState(false);
  const show = (cents: number) => formatAmount(cents, currency, home);

  useEffect(() => {
    if (!prefill.data) return;
    const initial =
      initialSubsectionId && prefill.data.subsections.some((s) => s.subsectionId === initialSubsectionId)
        ? [{ subsectionId: initialSubsectionId, amountCents }]
        : prefill.data.parts;
    setTexts(Object.fromEntries(initial.map((p) => [p.subsectionId, centsToInput(p.amountCents, currency)])));
  }, [prefill.data, initialSubsectionId, amountCents, currency]);

  const parsed = Object.entries(texts).map(([subsectionId, text]) => ({
    subsectionId,
    amountCents: text.trim() ? parseMoney(text, currency) : 0,
  }));
  const valid = parsed.every((p) => p.amountCents !== null && p.amountCents >= 0);
  const assigned = parsed.reduce((s, p) => s + (p.amountCents ?? 0), 0);
  const adds = valid && assigned === amountCents && amountCents > 0;
  const key = JSON.stringify(parsed);
  // biome-ignore lint/correctness/useExhaustiveDependencies: reported when the parts change
  useEffect(() => {
    onChange(adds ? parsed.filter((p) => (p.amountCents ?? 0) > 0).map((p) => p as TransferPart) : null);
  }, [key, adds]);

  if (!prefill.data) return null;
  const { isCardPayment, subsections } = prefill.data;
  const rows = Object.keys(texts)
    .map((sid) => subsections.find((s) => s.subsectionId === sid))
    .filter((s) => !!s);
  const addable = subsections.filter((s) => !(s.subsectionId in texts));

  return (
    <section aria-labelledby={`${id}-whose`} className="flex flex-col gap-3">
      <SectionTitle id={`${id}-whose`}>{isCardPayment ? 'Whose money pays it' : 'Whose money moves'}</SectionTitle>
      <p className="text-sm text-muted-foreground">
        {isCardPayment
          ? `Filled in from what was spent on the card, oldest first. Each part comes out of that subsection's money in ${fromName}.`
          : `Filled in with money that belongs in ${toName}, then spending money. Each part comes out of that subsection's money in ${fromName}.`}
      </p>
      <ul className="divide-y rounded-2xl border bg-card">
        {rows.map((s) => {
          const inputId = `${id}-${s.subsectionId}`;
          return (
            <li key={s.subsectionId} className="flex items-center justify-between gap-3 px-5 py-4">
              <span className="flex min-w-0 flex-col">
                <label htmlFor={inputId} className="text-lg font-semibold">
                  {s.name}
                </label>
                <span className="text-sm text-muted-foreground">
                  {[
                    s.owedOnToCents > 0 ? `Owes ${show(s.owedOnToCents)} on ${toName}` : null,
                    `has ${show(s.inFromCents)} in ${fromName}`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </span>
              <Input
                id={inputId}
                inputMode="decimal"
                autoComplete="off"
                className="w-32 text-right tabular-nums"
                value={texts[s.subsectionId] ?? ''}
                onChange={(e) => setTexts({ ...texts, [s.subsectionId]: e.target.value })}
              />
            </li>
          );
        })}
        <li className="flex items-center justify-between gap-3 bg-secondary/40 px-5 py-3">
          <span className="text-base">Assigned</span>
          <span
            className={cn('flex items-center gap-1 font-semibold tabular-nums', adds ? 'text-primary' : 'text-warning')}
          >
            {show(assigned)} of {show(amountCents)} {adds && <Check className="size-4" aria-hidden />}
          </span>
        </li>
      </ul>
      {adding ? (
        <NativeSelect
          aria-label="Add a subsection"
          value=""
          onChange={(e) => {
            if (e.target.value) setTexts({ ...texts, [e.target.value]: '' });
            setAdding(false);
          }}
        >
          <option value="">Choose a subsection</option>
          {addable.map((s) => (
            <option key={s.subsectionId} value={s.subsectionId}>
              {s.name}
            </option>
          ))}
        </NativeSelect>
      ) : (
        addable.length > 0 && (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="flex min-h-11 items-center gap-2 self-start rounded px-1 text-base font-semibold text-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <Plus className="size-5" aria-hidden /> Add a subsection
          </button>
        )
      )}
      <Note tone="neutral">
        {isCardPayment
          ? 'Paying the card clears what each subsection owes on it. Nothing else changes.'
          : 'Only where the money sits changes. Your subsections and spending money stay exactly the same.'}
      </Note>
    </section>
  );
}
