/**
 * "Whose money" on Move money (MoveCardPayment): which subsections' money moves between the two
 * accounts, pre-filled (plan/money-locations.md, "Moving money"). Save waits until it adds up.
 * M13: "Fill in from a group" fills the rows from one of the paying account's groups (M12), in
 * proportion to what each subsection has there; the rows stay editable.
 */
import { fillFromGroup, parseMoney, type TransferPart } from '@sfa/core';
import { useQuery } from '@tanstack/react-query';
import { Check, Plus } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { Chips, NativeSelect } from '@/components/form';
import { Note, SectionTitle } from '@/components/screen';
import { Input } from '@/components/ui/input';
import { getAccountGroups, getTransferPrefill } from '@/db/repo';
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
  const groups = useQuery({ queryKey: ['groups', fromId], queryFn: () => getAccountGroups(fromId) });
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [adding, setAdding] = useState(false);
  /** The group the rows were last filled from, until a row is changed by hand. */
  const [picked, setPicked] = useState<{ id: string; leftCents: number } | null>(null);
  const show = (cents: number) => formatAmount(cents, currency, home);

  useEffect(() => {
    if (!prefill.data) return;
    const initial =
      initialSubsectionId && prefill.data.subsections.some((s) => s.subsectionId === initialSubsectionId)
        ? [{ subsectionId: initialSubsectionId, amountCents }]
        : prefill.data.parts;
    setTexts(Object.fromEntries(initial.map((p) => [p.subsectionId, centsToInput(p.amountCents, currency)])));
    setPicked(null);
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
  // M13: the paying account's groups that have money there.
  const groupChoices = (groups.data?.groups ?? [])
    .map((g) => {
      const members = subsections
        .filter((s) => groups.data?.memberOf.get(s.subsectionId) === g.id)
        .map((s) => ({ subsectionId: s.subsectionId, availableCents: s.inFromCents }));
      return { ...g, members, totalCents: members.reduce((t, m) => t + Math.max(m.availableCents, 0), 0) };
    })
    .filter((g) => g.totalCents > 0);
  const pickedGroup = groupChoices.find((g) => g.id === picked?.id) ?? null;
  const fillFrom = (groupId: string | null) => {
    const g = groupChoices.find((x) => x.id === groupId);
    if (!g) return;
    const filled = fillFromGroup(amountCents, g.members);
    setTexts(Object.fromEntries(filled.parts.map((p) => [p.subsectionId, centsToInput(p.amountCents, currency)])));
    setPicked({ id: g.id, leftCents: filled.leftCents });
    setAdding(false);
  };

  return (
    <section aria-labelledby={`${id}-whose`} className="flex flex-col gap-3">
      <SectionTitle id={`${id}-whose`}>{isCardPayment ? 'Whose money pays it' : 'Whose money moves'}</SectionTitle>
      <p className="text-sm text-muted-foreground">
        {isCardPayment
          ? `Filled in from what was spent on the card, oldest first. Each part comes out of that subsection's money in ${fromName}.`
          : `Filled in with money that belongs in ${toName}, then spending money. Each part comes out of that subsection's money in ${fromName}.`}
      </p>
      {groupChoices.length > 0 && (
        <Chips
          label={`Fill in from a group in ${fromName}`}
          value={picked?.id ?? null}
          onChange={fillFrom}
          options={groupChoices.map((g) => ({ value: g.id, label: `${g.name} · ${show(g.totalCents)}` }))}
        />
      )}
      {pickedGroup && picked && (
        <p className="text-sm text-muted-foreground" data-testid="group-fill">
          {picked.leftCents > 0
            ? `${pickedGroup.name} has ${show(pickedGroup.totalCents)} in ${fromName}, all filled in below. Assign the other ${show(picked.leftCents)} yourself.`
            : `Filled in from ${pickedGroup.name}, in proportion to what each has in ${fromName}. Change any amount before saving.`}
        </p>
      )}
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
                onChange={(e) => {
                  setTexts({ ...texts, [s.subsectionId]: e.target.value });
                  setPicked(null);
                }}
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
            if (e.target.value) {
              setTexts({ ...texts, [e.target.value]: '' });
              setPicked(null);
            }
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
