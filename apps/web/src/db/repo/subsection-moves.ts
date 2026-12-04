/**
 * M15: move money between subsections (and the pools: spending money, Unassigned, Corrections)
 * inside one account. Only whose money it is changes; the account's balance doesn't. Moving
 * into or out of spending money changes this week's spending, like any allocation.
 */
import { buildSubsectionMove, type IsoDate, today } from '@sfa/core';
import { and, eq, isNull } from 'drizzle-orm';
import { db } from '@/db/client';
import { location, subsection, vSubsectionBalance } from '@/db/schema';
import { RepoError, requireContext } from './context';
import { writeEntry } from './entries';
import { getShareRows } from './places';

export interface Bucket {
  subsectionId: string;
  name: string;
  role: string;
  /** What it has in the account (its whole balance before money is placed). Can be negative. */
  hereCents: number;
}

const POOL_ORDER: Record<string, number> = { remainder: 1, unassigned: 2, correction: 3 };

/** The account and every subsection and pool of its currency, with what each has there. */
export async function getBuckets(locationId: string): Promise<{
  account: { id: string; name: string; currency: string; kind: string };
  buckets: Bucket[];
}> {
  const ctx = await requireContext();
  const loc = await db
    .select()
    .from(location)
    .where(and(eq(location.id, locationId), eq(location.householdId, ctx.householdId)))
    .get();
  if (!loc || loc.archivedAt) throw new RepoError('This account is archived or does not exist');
  const subs = await db
    .select()
    .from(subsection)
    .where(
      and(
        eq(subsection.householdId, ctx.householdId),
        eq(subsection.currency, loc.currency),
        isNull(subsection.archivedAt),
      ),
    )
    .orderBy(subsection.priority, subsection.id)
    .all();
  const here = new Map<string, number>();
  if (ctx.placed) {
    for (const r of await getShareRows({ locationId })) here.set(r.subsectionId, r.cents);
  } else {
    const totals = await db
      .select()
      .from(vSubsectionBalance)
      .where(and(eq(vSubsectionBalance.householdId, ctx.householdId), eq(vSubsectionBalance.currency, loc.currency)))
      .all();
    for (const t of totals) here.set(t.subsectionId, t.balanceCents);
  }
  const buckets = subs
    .map((s) => ({ subsectionId: s.id, name: s.name, role: s.role, hereCents: here.get(s.id) ?? 0 }))
    .sort((a, b) => (POOL_ORDER[a.role] ?? 0) - (POOL_ORDER[b.role] ?? 0));
  return { account: { id: loc.id, name: loc.name, currency: loc.currency, kind: loc.kind }, buckets };
}

/** Moves money from one subsection or pool to another inside one account. Returns the entry ID. */
export async function moveBetweenSubsections(input: {
  locationId: string;
  fromSubsectionId: string;
  toSubsectionId: string;
  amountCents: number;
  occurredOn?: IsoDate;
  note?: string | null;
}): Promise<string> {
  const ctx = await requireContext();
  if (input.fromSubsectionId === input.toSubsectionId) throw new RepoError('Choose two different subsections');
  const { account, buckets } = await getBuckets(input.locationId);
  for (const id of [input.fromSubsectionId, input.toSubsectionId]) {
    if (!buckets.some((b) => b.subsectionId === id)) {
      throw new RepoError(`Only active ${account.currency} subsections can move money in ${account.name}`);
    }
  }
  if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0) {
    throw new RepoError('Move an amount above zero');
  }
  return writeEntry(
    buildSubsectionMove({
      occurredOn: input.occurredOn ?? today(),
      currency: account.currency,
      fromSubsectionId: input.fromSubsectionId,
      toSubsectionId: input.toSubsectionId,
      amountCents: input.amountCents,
      heldLocationId: ctx.placed ? account.id : null,
      note: input.note?.trim() || null,
    }),
  );
}
