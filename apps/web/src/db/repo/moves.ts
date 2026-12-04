/**
 * Move money (MoveMoney, MoveMoneyConvert): between two accounts of one currency (only where the
 * money sits changes), or from one currency to another, where the planned money moves too.
 */
import {
  buildAllocation,
  buildConversion,
  buildTransfer,
  type CardDebt,
  cardPaymentParts,
  type IsoDate,
  newId,
  payDebtWithSpending,
  type TransferPart,
  transferParts,
} from '@sfa/core';
import { and, eq, sql } from 'drizzle-orm';
import { db } from '@/db/client';
import { entry, entryLine, location, subsection } from '@/db/schema';
import { RepoError, requireContext } from './context';
import { writeEntries, writeEntry } from './entries';
import { ensureMainAccounts, loadKeptIn, loadShares } from './places';
import { ensureCurrencyPools } from './pools';

async function own<T extends { householdId: string; archivedAt: string | null }>(row: T | undefined, what: string) {
  const ctx = await requireContext();
  if (!row || row.householdId !== ctx.householdId || row.archivedAt) throw new RepoError(`Choose the ${what}`);
  return row;
}

/** What each subsection owes on a card (its share there is below zero), and since when. */
export async function getCardDebts(cardId: string): Promise<CardDebt[]> {
  const ctx = await requireContext();
  const rows = await db
    .select({
      subsectionId: entryLine.subsectionId,
      cents: sql<number>`SUM(${entryLine.amountCents})`,
      since: sql<string>`MIN(CASE WHEN ${entryLine.amountCents} < 0 THEN ${entry.occurredOn} END)`,
    })
    .from(entryLine)
    .innerJoin(entry, eq(entry.id, entryLine.entryId))
    .where(and(eq(entryLine.householdId, ctx.householdId), eq(entryLine.heldLocationId, cardId)))
    .groupBy(entryLine.subsectionId)
    .all();
  return rows
    .filter((r) => r.subsectionId && r.cents < 0)
    .map((r) => ({ subsectionId: r.subsectionId as string, owedCents: -r.cents, since: r.since ?? '' }));
}

export interface TransferPrefill {
  /** Whose money moves, pre-filled. May add up to less than the amount: the rest is the user's to assign. */
  parts: TransferPart[];
  /** The to account is a credit card: the parts pay what subsections owe on it. */
  isCardPayment: boolean;
  /** Every subsection with money in either account, for the rows and "Add a subsection". */
  subsections: { subsectionId: string; name: string; inFromCents: number; owedOnToCents: number }[];
  /** The currency's spending money (M9: a card payment's prepay part is its money). */
  remainderId: string | null;
  /** What each subsection owes on the to card, for the M9 "what is it for" split. Empty otherwise. */
  debts: CardDebt[];
}

/** The "Whose money" pre-fill for Move money (plan/money-locations.md, "Moving money"). */
export async function getTransferPrefill(input: {
  fromLocationId: string;
  toLocationId: string;
  amountCents: number;
}): Promise<TransferPrefill> {
  const ctx = await requireContext();
  await ensureMainAccounts(ctx.householdId);
  const [from, to] = await Promise.all([
    db.select().from(location).where(eq(location.id, input.fromLocationId)).get(),
    db.select().from(location).where(eq(location.id, input.toLocationId)).get(),
  ]);
  if (!from || !to || from.currency !== to.currency)
    return { parts: [], isCardPayment: false, subsections: [], remainderId: null, debts: [] };
  const [shares, kept, subs, pools] = await Promise.all([
    loadShares(ctx.householdId),
    loadKeptIn(ctx.householdId),
    db.select().from(subsection).where(eq(subsection.householdId, ctx.householdId)).all(),
    ensureCurrencyPools(from.currency, ctx.householdId),
  ]);
  const isCardPayment = to.kind === 'credit_card';
  const debts = isCardPayment ? await getCardDebts(to.id) : [];
  const parts =
    input.amountCents <= 0
      ? []
      : isCardPayment
        ? cardPaymentParts(debts, input.amountCents)
        : transferParts({
            amountCents: input.amountCents,
            fromShares: [...shares]
              .map(([subsectionId, byLoc]) => ({
                subsectionId,
                cents: byLoc.get(from.id) ?? 0,
                mainLocationId: kept.get(subsectionId)?.mainLocationId ?? null,
              }))
              .filter((s) => s.cents > 0)
              .sort((a, b) => b.cents - a.cents),
            toLocationId: to.id,
            remainderId: pools.remainderId,
          });
  const rows = subs
    .filter((s) => s.currency === from.currency && !s.archivedAt)
    .map((s) => ({
      subsectionId: s.id,
      name: s.name,
      inFromCents: shares.get(s.id)?.get(from.id) ?? 0,
      owedOnToCents: debts.find((d) => d.subsectionId === s.id)?.owedCents ?? 0,
    }));
  return { parts, isCardPayment, subsections: rows, remainderId: pools.remainderId, debts };
}

/**
 * Whose money moves when nobody said: the pre-fill, and spending money's for whatever it
 * doesn't cover. Empty before money is placed (transfers then only move account money).
 */
export async function defaultTransferParts(input: {
  fromLocationId: string;
  toLocationId: string;
  amountCents: number;
}): Promise<TransferPart[]> {
  const ctx = await requireContext();
  if (!ctx.placed) return [];
  const { parts } = await getTransferPrefill(input);
  const from = await db.select().from(location).where(eq(location.id, input.fromLocationId)).get();
  if (!from) return parts;
  const pools = await ensureCurrencyPools(from.currency, ctx.householdId);
  const left = input.amountCents - parts.reduce((s, p) => s + p.amountCents, 0);
  if (left <= 0) return parts;
  const spending = parts.find((p) => p.subsectionId === pools.remainderId);
  if (spending) spending.amountCents += left;
  else parts.push({ subsectionId: pools.remainderId, amountCents: left });
  return parts;
}

/**
 * A transfer between two locations of the same currency. Subsection balances are unchanged;
 * once money is placed, `parts` says whose money moves (default: `defaultTransferParts`).
 *
 * M11: paying a credit card with `debtPaidWithSpending`, the parts that pay other subsections'
 * debt on the card are paid with this week's spending money instead. The transfer then moves only
 * spending money's money, and a child allocation (spending money → each debtor, on the card) hands
 * it to the debts, so spending money goes down and undoing the payment undoes both.
 */
export async function transferMoney(input: {
  fromLocationId: string;
  toLocationId: string;
  amountCents: number;
  occurredOn: IsoDate;
  parts?: TransferPart[] | null;
  /** Paying a card: pay the debt parts with this week's spending money (M11). */
  debtPaidWithSpending?: boolean;
  note?: string | null;
}): Promise<string> {
  const from = await own(
    await db.select().from(location).where(eq(location.id, input.fromLocationId)).get(),
    'account to move from',
  );
  const to = await own(
    await db.select().from(location).where(eq(location.id, input.toLocationId)).get(),
    'account to move to',
  );
  if (from.id === to.id) throw new RepoError('Choose two different accounts');
  if (from.currency !== to.currency)
    throw new RepoError('Both accounts must be in the same currency; use Change currency');
  const parts = await partsFor(input);
  if (input.debtPaidWithSpending) {
    const ctx = await requireContext();
    if (!ctx.placed) throw new RepoError('Finish "Where is your money?" first');
    if (to.kind !== 'credit_card') throw new RepoError('Only a card payment can pay card debt');
    const pools = await ensureCurrencyPools(to.currency, ctx.householdId);
    const paid = payDebtWithSpending(parts, pools.remainderId);
    const owed = new Map((await getCardDebts(to.id)).map((d) => [d.subsectionId, d.owedCents]));
    for (const part of paid.allocation) {
      if (part.amountCents > (owed.get(part.subsectionId) ?? 0)) {
        throw new RepoError('Spending money can only pay what is owed on the card');
      }
    }
    const transferId = newId();
    await writeEntries([
      {
        id: transferId,
        draft: buildTransfer({
          occurredOn: input.occurredOn,
          currency: from.currency,
          fromLocationId: from.id,
          toLocationId: to.id,
          amountCents: input.amountCents,
          parts: paid.parts,
          note: input.note ?? null,
        }),
      },
      ...(paid.allocation.length > 0
        ? [
            {
              draft: buildAllocation({
                occurredOn: input.occurredOn,
                currency: to.currency,
                fromSubsectionId: pools.remainderId,
                to: paid.allocation,
                parentEntryId: transferId,
                note: `Card debt on ${to.name}, paid with spending money`,
              }),
              // Spending money's money is on the card now: that's where it pays the debts.
              prefer: to.id,
            },
          ]
        : []),
    ]);
    return transferId;
  }
  return writeEntry(
    buildTransfer({
      occurredOn: input.occurredOn,
      currency: from.currency,
      fromLocationId: from.id,
      toLocationId: to.id,
      amountCents: input.amountCents,
      parts,
      note: input.note ?? null,
    }),
  );
}

async function partsFor(input: {
  fromLocationId: string;
  toLocationId: string;
  amountCents: number;
  parts?: TransferPart[] | null;
}): Promise<TransferPart[]> {
  const ctx = await requireContext();
  if (!ctx.placed) return [];
  const given = (input.parts ?? []).filter((p) => p.amountCents !== 0);
  if (given.length === 0) return defaultTransferParts(input);
  const assigned = given.reduce((s, p) => s + p.amountCents, 0);
  if (assigned !== input.amountCents) {
    throw new RepoError(`Say whose money moves: ${assigned} of ${input.amountCents} assigned`);
  }
  return given;
}

export interface ConvertInput {
  fromLocationId: string;
  /** Planned money in the first currency: a subsection or that currency's Unassigned. */
  fromSubsectionId: string;
  amountCents: number;
  toLocationId: string;
  toSubsectionId: string;
  /** What arrived, in the second currency. The actual rate is worked out from the two. */
  receivedCents: number;
  occurredOn: IsoDate;
  note?: string | null;
}

/** A conversion: account and planned money move together, and the actual rate is recorded. */
export async function convertMoney(input: ConvertInput): Promise<string> {
  const fromLoc = await own(
    await db.select().from(location).where(eq(location.id, input.fromLocationId)).get(),
    'account to convert from',
  );
  const toLoc = await own(
    await db.select().from(location).where(eq(location.id, input.toLocationId)).get(),
    'account the money arrives in',
  );
  const fromSub = await own(
    await db.select().from(subsection).where(eq(subsection.id, input.fromSubsectionId)).get(),
    'money to take',
  );
  const toSub = await own(
    await db.select().from(subsection).where(eq(subsection.id, input.toSubsectionId)).get(),
    'subsection to put it into',
  );
  if (fromLoc.currency === toLoc.currency)
    throw new RepoError('Both accounts are in the same currency; use Between accounts');
  if (fromSub.currency !== fromLoc.currency)
    throw new RepoError(`Take the planned money from a ${fromLoc.currency} subsection`);
  if (toSub.currency !== toLoc.currency)
    throw new RepoError(`Put the planned money into a ${toLoc.currency} subsection`);
  return writeEntry(
    buildConversion({
      occurredOn: input.occurredOn,
      from: {
        subsectionId: fromSub.id,
        locationId: fromLoc.id,
        currency: fromLoc.currency,
        amountCents: input.amountCents,
      },
      to: { subsectionId: toSub.id, locationId: toLoc.id, currency: toLoc.currency, amountCents: input.receivedCents },
      note: input.note ?? null,
    }),
  );
}
