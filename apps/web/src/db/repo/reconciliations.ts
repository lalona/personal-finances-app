/**
 * Reconciliation: count locations, compare with what the ledger expects, and close gaps with
 * `adjustment` entries against that currency's spending money ("Untracked").
 */
import { buildAdjustment, type EntryDraft, type IsoDate, newId, today } from '@sfa/core';
import { and, eq, inArray, ne } from 'drizzle-orm';
import { db } from '@/db/client';
import { location, reconciliation, reconciliationBalance, vLocationBalance } from '@/db/schema';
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
 * difference, and the reconciliation becomes `gap_adjusted`, all in one transaction.
 */
export async function adjustReconciliationGaps(id: string, occurredOn?: IsoDate): Promise<string[]> {
  const ctx = await requireContext();
  const header = await db.select().from(reconciliation).where(eq(reconciliation.id, id)).get();
  if (!header || header.householdId !== ctx.householdId) throw new RepoError(`Unknown reconciliation ${id}`);
  if (header.status !== 'gap_open') throw new RepoError('This count has no open gap');
  const gaps = await db
    .select({
      locationId: reconciliationBalance.locationId,
      differenceCents: reconciliationBalance.differenceCents,
      currency: location.currency,
    })
    .from(reconciliationBalance)
    .innerJoin(location, eq(location.id, reconciliationBalance.locationId))
    .where(and(eq(reconciliationBalance.reconciliationId, id), ne(reconciliationBalance.differenceCents, 0)))
    .all();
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
  queries.push(db.update(reconciliation).set({ status: 'gap_adjusted' }).where(eq(reconciliation.id, id)));
  await transaction(queries);
  return entryIds;
}
