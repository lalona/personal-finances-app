/**
 * Paying a credit card (M9): what the payment is for. The prepay part is spending money's money
 * for this week's card spends; the rest pays down what other subsections owe on the card (debt
 * from before), oldest first. "Choose whose money instead" opens the full Whose money rows.
 *
 * M11: "Paid with" says whose money pays that debt: the money set aside for it (the debt's owner
 * pays) or this week's spending money (spending money goes down; the owner's money is freed).
 * The default is spending money when the owners have too little in the paying account.
 */
import { cardPaymentSplit, parseMoney, type TransferPart } from '@sfa/core';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useId, useState } from 'react';
import { ChoiceCards, MoneyInput } from '@/components/form';
import { Note, SectionTitle } from '@/components/screen';
import { type AccountSummary, getTransferPrefill } from '@/db/repo';
import { centsToInput, formatAmount } from '@/lib/format';

type PaidWith = 'spending' | 'set_aside';

export function CardPayment({
  from,
  card,
  amountCents,
  home,
  onChange,
  onChooseWhose,
}: {
  from: AccountSummary;
  card: AccountSummary;
  amountCents: number;
  home: string;
  /** The parts when the split is valid (else null), and whether spending money pays the debt (M11). */
  onChange: (parts: TransferPart[] | null, debtPaidWithSpending: boolean) => void;
  onChooseWhose: () => void;
}) {
  const id = useId();
  const currency = card.currency;
  const show = (cents: number) => formatAmount(cents, currency, home);
  const prefill = useQuery({
    queryKey: ['transfer-prefill', from.id, card.id, amountCents],
    queryFn: () => getTransferPrefill({ fromLocationId: from.id, toLocationId: card.id, amountCents }),
  });
  const suggested = Math.min(amountCents, card.card?.topUpCents ?? 0);
  const [prepayText, setPrepayText] = useState<string | null>(null);
  const [paidWithChoice, setPaidWith] = useState<PaidWith | null>(null);
  const prepayInput = prepayText ?? centsToInput(suggested, currency);
  const prepayCents = prepayInput.trim() ? parseMoney(prepayInput, currency) : 0;
  const prepayError =
    prepayCents === null || prepayCents < 0
      ? 'Enter an amount, like 100.00'
      : prepayCents > amountCents
        ? `At most ${show(amountCents)}, the whole payment`
        : undefined;

  const remainderId = prefill.data?.remainderId ?? null;
  const parts =
    remainderId && !prepayError && prepayCents !== null
      ? cardPaymentSplit({ amountCents, prepayCents, debts: prefill.data?.debts ?? [], remainderId })
      : null;
  const debtParts = (parts ?? []).filter((p) => p.subsectionId !== remainderId);
  const toDebt = debtParts.reduce((s, p) => s + p.amountCents, 0);
  // What the debts' owners have in the paying account: if it can't cover their part, this week's
  // spending money is what really paid it (the default then).
  const ownersHere = debtParts.reduce(
    (s, p) =>
      s + Math.max(0, prefill.data?.subsections.find((x) => x.subsectionId === p.subsectionId)?.inFromCents ?? 0),
    0,
  );
  const paidWith: PaidWith = paidWithChoice ?? (ownersHere < toDebt ? 'spending' : 'set_aside');
  const withSpending = toDebt > 0 && paidWith === 'spending';
  const key = JSON.stringify([parts, withSpending]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: reported when the parts change
  useEffect(() => {
    onChange(parts, withSpending);
  }, [key]);

  const borrowed = card.card?.borrowedCents ?? 0;
  const prepay = card.card?.prepayCents ?? 0;
  const spendingHint =
    borrowed > 0
      ? `Clears the ${show(borrowed)} spending money borrowed${prepay ? ` and prepays ${show(prepay)}` : ''}`
      : (card.card?.topUpCents ?? 0) > 0
        ? `Prepay · suggested ${show(card.card?.topUpCents ?? 0)}`
        : 'Spending money · your prepay is already full';

  if (!prefill.data) return null;
  const names = new Map(prefill.data.subsections.map((s) => [s.subsectionId, s.name]));
  const owners = [...new Set(debtParts.map((p) => names.get(p.subsectionId) ?? 'Subsection'))].join(', ');
  const extra = amountCents - (prepayCents ?? 0) - toDebt;
  const owedBefore = (prefill.data.debts ?? [])
    .filter((d) => d.subsectionId !== remainderId)
    .reduce((s, d) => s + d.owedCents, 0);

  return (
    <section aria-labelledby={`${id}-for`} className="flex flex-col gap-3">
      <SectionTitle id={`${id}-for`}>What is this payment for?</SectionTitle>
      <ul className="divide-y rounded-2xl border bg-card">
        <li className="flex flex-col gap-2 px-5 py-4">
          <div className="flex items-center justify-between gap-3">
            <span className="flex min-w-0 flex-col">
              <label htmlFor={`${id}-prepay`} className="text-lg font-semibold">
                This week's spending
              </label>
              <span className="text-sm text-muted-foreground">{spendingHint}</span>
            </span>
            <MoneyInput
              id={`${id}-prepay`}
              className="w-32 text-right"
              value={prepayInput}
              aria-invalid={!!prepayError}
              onChange={(e) => setPrepayText(e.target.value)}
            />
          </div>
          {prepayError && <p className="text-sm text-destructive">{prepayError}</p>}
        </li>
        <li className="flex items-center justify-between gap-3 px-5 py-4">
          <span className="flex min-w-0 flex-col">
            <span className="text-lg font-semibold">Pay down card debt</span>
            <span className="text-sm text-muted-foreground" data-testid="debt-parts">
              {owedBefore === 0
                ? 'No card debt from before'
                : debtParts.length > 0
                  ? debtParts
                      .map((p) => `${names.get(p.subsectionId) ?? 'Subsection'} ${show(p.amountCents)}`)
                      .join(' · ')
                  : `${show(owedBefore)} owed from before`}
            </span>
          </span>
          <span className="text-lg font-semibold tabular-nums">{show(toDebt)}</span>
        </li>
        {toDebt > 0 && (
          <li className="flex flex-col gap-2 px-5 py-4">
            <span className="text-base font-semibold">Paid with</span>
            <ChoiceCards<PaidWith>
              label="Paid with"
              columns={1}
              value={paidWith}
              onChange={setPaidWith}
              options={[
                {
                  value: 'spending',
                  label: "This week's spending money",
                  description: `Spending money goes down by ${show(toDebt)}. The ${show(toDebt)} ${owners} set aside for this debt is freed.`,
                },
                {
                  value: 'set_aside',
                  label: 'Money set aside for it',
                  description:
                    ownersHere < toDebt
                      ? `${owners} pays its own debt, but has only ${show(ownersHere)} in ${from.name}: the rest shows as Not sorted yet there.`
                      : `${owners} pays its own debt. Weekly spending stays the same.`,
                },
              ]}
            />
          </li>
        )}
        {extra > 0 && (
          <li className="flex items-center justify-between gap-3 bg-secondary/40 px-5 py-3 text-base">
            <span>More than the debt: extra prepay</span>
            <span className="font-semibold tabular-nums">{show(extra)}</span>
          </li>
        )}
      </ul>
      <button
        type="button"
        onClick={onChooseWhose}
        className="flex min-h-11 items-center self-start rounded px-1 text-base font-semibold text-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        Choose whose money instead
      </button>
      <Note tone="neutral">
        The prepay is this week's spending money on {card.name}. Card debt from before only lowers this week's spending
        when you pay it with spending money. Each part comes out of that money in {from.name}.
      </Note>
    </section>
  );
}
