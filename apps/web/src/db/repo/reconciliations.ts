/**
 * Reconciliation: count locations, compare with what the ledger expects, and close gaps with
 * `adjustment` entries against that currency's spending money ("Untracked").
 */
import { buildAdjustment, type EntryDraft, type IsoDate, newId, today } from '@sfa/core';
import { and, desc, eq, inArray, isNotNull, ne } from 'drizzle-orm';
import { db } from '@/db/client';
import { entry, entryLine, location, reconciliation, reconciliationBalance, vLocationBalance } from '@/db/schema';
import { type Query, RepoError, requireContext, transaction } from './context';
import { checkLineTargets, entryInserts } from './entries';
import { ensureCurrencyPools } from './pools';

export interface Count {
  locationId: string;
  actualCents: number;
}

/** Records a count. Each location's expected balance is frozen from the ledger now. */
export async function recordReconciliation(input: { asOf: IsoDate; counts: Count[] }): Promise<{
  id: string;
  status: 'matched' | 'gap_open';
  balances: { locationId: string; actualCents: number; expectedCents: number; differenceCents: number }[];
}> {
  const ctx = await requireContext();
  if (input.counts.length === 0) throw new RepoError('Count at least one location');
  const ids = input.counts.map((c) => c.locationId);
  if (new Set(ids).size !== ids.length) throw new RepoError('Each location can be counted once');
  const expected = await db
    .select()
    .from(vLocationBalance)
    .where(and(inArray(vLocationBalance.locationId, ids), eq(vLocationBalance.householdId, ctx.householdId)))
    .all();
  const byId = new Map(expected.map((e) => [e.locationId, e.balanceCents]));
  const balances = input.counts.map((c) => {
    const expectedCents = byId.get(c.locationId);
    if (expectedCents === undefined) throw new RepoError(`Unknown location ${c.locationId}`);
    if (!Number.isSafeInteger(c.actualCents)) throw new RepoError('Counts must be whole cents');
    return { ...c, expectedCents, differenceCents: c.actualCents - expectedCents };
  });
  const status = balances.every((b) => b.differenceCents === 0) ? 'matched' : 'gap_open';
  const id = newId();
  await transaction([
    db.insert(reconciliation).values({ id, householdId: ctx.householdId, asOf: input.asOf, status }),
    db
      .insert(reconciliationBalance)
      .values(balances.map((b) => ({ id: newId(), householdId: ctx.householdId, reconciliationId: id, ...b }))),
  ]);
  return { id, status, balances };
}

/**
 * Confirms a count's gaps as untracked spending: one `adjustment` entry per location with a
 * difference (only `locationIds`, when given; the rest stay open). The reconciliation becomes
 * `gap_adjusted` once every gap has its adjustment. All in one transaction.
 */
export async function adjustReconciliationGaps(
  id: string,
  occurredOn?: IsoDate,
  locationIds?: readonly string[],
): Promise<string[]> {
  const ctx = await requireContext();
  const header = await db.select().from(reconciliation).where(eq(reconciliation.id, id)).get();
  if (!header || header.householdId !== ctx.householdId) throw new RepoError(`Unknown reconciliation ${id}`);
  if (header.status !== 'gap_open') throw new RepoError('This count has no open gap');
  const allGaps = await db
    .select({
      locationId: reconciliationBalance.locationId,
      differenceCents: reconciliationBalance.differenceCents,
      currency: location.currency,
    })
    .from(reconciliationBalance)
    .innerJoin(location, eq(location.id, reconciliationBalance.locationId))
    .where(and(eq(reconciliationBalance.reconciliationId, id), ne(reconciliationBalance.differenceCents, 0)))
    .all();
  // Gaps already turned into adjustments (an earlier partial confirmation) are not adjusted twice.
  const done = new Set(
    (
      await db
        .select({ locationId: location.id })
        .from(entry)
        .innerJoin(entryLine, eq(entryLine.entryId, entry.id))
        .innerJoin(location, eq(location.id, entryLine.locationId))
        .where(and(eq(entry.reconciliationId, id), isNotNull(entryLine.locationId)))
        .all()
    ).map((r) => r.locationId),
  );
  const open = allGaps.filter((g) => !done.has(g.locationId));
  const gaps = locationIds ? open.filter((g) => locationIds.includes(g.locationId)) : open;
  const drafts: EntryDraft[] = [];
  for (const gap of gaps) {
    const pools = await ensureCurrencyPools(gap.currency, ctx.householdId);
    drafts.push(
      buildAdjustment({
        occurredOn: occurredOn ?? header.asOf ?? today(),
        pools,
        locationId: gap.locationId,
        differenceCents: gap.differenceCents,
        reconciliationId: id,
        note: 'Untracked',
      }),
    );
  }
  const entryIds: string[] = [];
  const queries: Query[] = [];
  for (const draft of drafts) {
    await checkLineTargets(ctx, draft);
    const entryId = newId();
    entryIds.push(entryId);
    queries.push(...entryInserts(ctx, draft, entryId));
  }
  if (gaps.length === open.length) {
    queries.push(db.update(reconciliation).set({ status: 'gap_adjusted' }).where(eq(reconciliation.id, id)));
  }
  if (queries.length > 0) await transaction(queries);
  return entryIds;
}

/**
 * Count your accounts: records the count and, in the same sitting, turns the gaps the user
 * marked as untracked spending into adjustments.
 */
export async function countAccounts(input: {
  asOf: IsoDate;
  counts: Count[];
  untrackedLocationIds: readonly string[];
}): Promise<{ id: string; status: 'matched' | 'gap_open' | 'gap_adjusted' }> {
  const result = await recordReconciliation({ asOf: input.asOf, counts: input.counts });
  if (result.status === 'matched' || input.untrackedLocationIds.length === 0) return result;
  await adjustReconciliationGaps(result.id, input.asOf, input.untrackedLocationIds);
  const after = await db.select().from(reconciliation).where(eq(reconciliation.id, result.id)).get();
  return { id: result.id, status: after?.status ?? result.status };
}

/** When the accounts were last counted, or null. */
export async function getLastCountDate(): Promise<IsoDate | null> {
  const ctx = await requireContext();
  const row = await db
    .select({ asOf: reconciliation.asOf })
    .from(reconciliation)
    .where(eq(reconciliation.householdId, ctx.householdId))
    .orderBy(desc(reconciliation.asOf), desc(reconciliation.id))
    .limit(1)
    .get();
  return row?.asOf ?? null;
}
