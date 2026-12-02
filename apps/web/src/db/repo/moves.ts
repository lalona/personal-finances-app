/**
 * Move money (MoveMoney, MoveMoneyConvert): between two accounts of one currency (only where the
 * money sits changes), or from one currency to another, where the planned money moves too.
 */
import { buildConversion, buildTransfer, type IsoDate } from '@sfa/core';
import { eq } from 'drizzle-orm';
import { db } from '@/db/client';
import { location, subsection } from '@/db/schema';
import { RepoError, requireContext } from './context';
import { writeEntry } from './entries';

async function own<T extends { householdId: string; archivedAt: string | null }>(row: T | undefined, what: string) {
  const ctx = await requireContext();
  if (!row || row.householdId !== ctx.householdId || row.archivedAt) throw new RepoError(`Choose the ${what}`);
  return row;
}

/** A transfer between two locations of the same currency. Subsections are unchanged. */
export async function transferMoney(input: {
  fromLocationId: string;
  toLocationId: string;
  amountCents: number;
  occurredOn: IsoDate;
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
  return writeEntry(
    buildTransfer({
      occurredOn: input.occurredOn,
      currency: from.currency,
      fromLocationId: from.id,
      toLocationId: to.id,
      amountCents: input.amountCents,
      note: input.note ?? null,
    }),
  );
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
