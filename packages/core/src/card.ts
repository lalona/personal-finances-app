/**
 * Credit card status (data-model.md, "Card status"). A card is a location whose balance is
 * negative when money is owed and positive when spending money was prepaid onto it.
 */

export interface CardStatus {
  /** What is owed (positive), or 0 when nothing is. */
  owedCents: number;
  /** Prepaid spending money left on the card, or 0. */
  prepaidCents: number;
  /** Share of the self-imposed cap in use, whole percent rounded down; null without a cap. */
  capUsedPercent: number | null;
  /** What to pay each week to clear what is owed within the payoff weeks, rounded up; null when not set. */
  payPerWeekCents: number | null;
}

export function cardStatus(balanceCents: number, selfCapCents: number | null, payoffWeeks: number | null): CardStatus {
  const owed = Math.max(0, -balanceCents);
  return {
    owedCents: owed,
    prepaidCents: Math.max(0, balanceCents),
    capUsedPercent: selfCapCents && selfCapCents > 0 ? Math.floor((owed * 100) / selfCapCents) : null,
    payPerWeekCents: payoffWeeks && payoffWeeks > 0 ? Math.ceil(owed / payoffWeeks) : null,
  };
}
