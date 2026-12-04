/**
 * Reconciliation: count locations, compare with what the ledger expects, and close gaps with
 * `adjustment` entries against that currency's spending money ("Untracked") or, since M14, its
 * Corrections pool (a correction: a difference left unexplained, never spending).
 */
import { buildAdjustment, type EntryDraft, type IsoDate, newId, today } from '@sfa/core';
import { and, desc, eq, inArray, isNull, type SQL, sql } from 'drizzle-orm';
import { db } from '@/db/client';
import { entry, entryLine, location, reconciliation, reconciliationBalance, vLocationBalance } from '@/db/schema';
import { type Query, RepoError, requireContext, transaction } from './context';
import { checkLineTargets, entryInserts } from './entries';
import { loadPlacer } from './places';
import { ensureCorrectionPool, ensureCurrencyPools } from './pools';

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
 * A count's gap on one account is adjusted while a non-reversed `adjustment` for that account
 * and that count exists. Undoing the adjustment reopens that account's gap only.
 */
const liveAdjustment = (reconciliationId: SQL | string, locationId: SQL | string) => sql`EXISTS (
  SELECT 1 FROM ${entry} AS e JOIN ${entryLine} AS l ON l.entry_id = e.id
  WHERE e.reconciliation_id = ${reconciliationId} AND e.kind = 'adjustment' AND l.location_id = ${locationId}
    AND NOT EXISTS (SELECT 1 FROM ${entry} AS r WHERE r.reverses_entry_id = e.id))`;

/** Per account: no difference, a difference with its adjustment, or a difference still open. */
export const gapStatusSql = sql<GapStatus>`CASE
  WHEN ${reconciliationBalance.differenceCents} = 0 THEN 'matched'
  WHEN ${liveAdjustment(sql`${reconciliationBalance.reconciliationId}`, sql`${reconciliationBalance.locationId}`)} THEN 'gap_adjusted'
  ELSE 'gap_open' END`;

export type GapStatus = 'matched' | 'gap_open' | 'gap_adjusted';

/**
 * Brings a count's own status in line with its accounts: `matched` with no difference,
 * `gap_adjusted` once every gap has its adjustment, `gap_open` otherwise. Run it after
 * writing or reversing an adjustment, in the same transaction.
 */
export function countStatusUpdate(reconciliationId: string): Query {
  const open = sql`EXISTS (SELECT 1 FROM ${reconciliationBalance} AS b
    WHERE b.reconciliation_id = ${reconciliationId} AND b.difference_cents <> 0
      AND NOT ${liveAdjustment(sql`b.reconciliation_id`, sql`b.location_id`)})`;
  const anyGap = sql`EXISTS (SELECT 1 FROM ${reconciliationBalance} AS b
    WHERE b.reconciliation_id = ${reconciliationId} AND b.difference_cents <> 0)`;
  return db
    .update(reconciliation)
    .set({
      status: sql`CASE WHEN NOT ${anyGap} THEN 'matched' WHEN ${open} THEN 'gap_open' ELSE 'gap_adjusted' END`,
    })
    .where(eq(reconciliation.id, reconciliationId));
}

/**
 * Confirms a count's gaps as untracked spending (or, for more money than expected, as money
 * added to spending money): one `adjustment` entry per account with an open gap (only
 * `locationIds`, when given; the rest stay open). All in one transaction.
 * M14: accounts in `correctionLocationIds` are recorded as corrections instead, against the
 * currency's Corrections pool, with `note` (default "Correction").
 */
export async function adjustReconciliationGaps(
  id: string,
  occurredOn?: IsoDate,
  locationIds?: readonly string[],
  options: { correctionLocationIds?: readonly string[]; note?: string | null } = {},
): Promise<string[]> {
  const ctx = await requireContext();
  const header = await db.select().from(reconciliation).where(eq(reconciliation.id, id)).get();
  if (!header || header.householdId !== ctx.householdId) throw new RepoError(`Unknown reconciliation ${id}`);
  const open = await db
    .select({
      locationId: reconciliationBalance.locationId,
      differenceCents: reconciliationBalance.differenceCents,
      currency: location.currency,
    })
    .from(reconciliationBalance)
    .innerJoin(location, eq(location.id, reconciliationBalance.locationId))
    .where(and(eq(reconciliationBalance.reconciliationId, id), sql`${gapStatusSql} = 'gap_open'`))
    .all();
  const gaps = locationIds ? open.filter((g) => locationIds.includes(g.locationId)) : open;
  if (gaps.length === 0) throw new RepoError('This count has no open gap');
  const drafts: EntryDraft[] = [];
  for (const gap of gaps) {
    const pools = await ensureCurrencyPools(gap.currency, ctx.householdId);
    const correction = options.correctionLocationIds?.includes(gap.locationId) ?? false;
    drafts.push(
      buildAdjustment({
        occurredOn: occurredOn ?? header.asOf ?? today(),
        pools,
        locationId: gap.locationId,
        differenceCents: gap.differenceCents,
        reconciliationId: id,
        ...(correction
          ? {
              subsectionId: await ensureCorrectionPool(gap.currency, ctx.householdId),
              note: options.note?.trim() || 'Correction',
            }
          : { note: 'Untracked' }),
      }),
    );
  }
  const entryIds: string[] = [];
  const queries: Query[] = [];
  const placer = await loadPlacer(ctx);
  for (const unplaced of drafts) {
    const draft = placer.place(unplaced);
    await checkLineTargets(ctx, draft);
    const entryId = newId();
    entryIds.push(entryId);
    queries.push(...entryInserts(ctx, draft, entryId));
  }
  queries.push(countStatusUpdate(id));
  await transaction(queries);
  return entryIds;
}

/** An account whose latest count left a gap open: what Resolve offers to settle. */
export interface OpenGap {
  reconciliationId: string;
  locationId: string;
  locationName: string;
  currency: string;
  asOf: IsoDate;
  expectedCents: number;
  actualCents: number;
  /** Counted − expected. Negative = money missing. */
  differenceCents: number;
}

/** Accounts whose most recent count still has an open gap (archived accounts left out). */
export async function getOpenGaps(): Promise<OpenGap[]> {
  const ctx = await requireContext();
  const rows = await db
    .select({
      reconciliationId: reconciliationBalance.reconciliationId,
      locationId: reconciliationBalance.locationId,
      locationName: location.name,
      currency: location.currency,
      asOf: reconciliation.asOf,
      expectedCents: reconciliationBalance.expectedCents,
      actualCents: reconciliationBalance.actualCents,
      differenceCents: reconciliationBalance.differenceCents,
      status: gapStatusSql,
    })
    .from(reconciliationBalance)
    .innerJoin(reconciliation, eq(reconciliation.id, reconciliationBalance.reconciliationId))
    .innerJoin(location, eq(location.id, reconciliationBalance.locationId))
    .where(and(eq(reconciliation.householdId, ctx.householdId), isNull(location.archivedAt)))
    .orderBy(desc(reconciliation.asOf), desc(reconciliation.id))
    .all();
  const latest = new Map<string, (typeof rows)[number]>();
  for (const row of rows) if (!latest.has(row.locationId)) latest.set(row.locationId, row);
  return [...latest.values()].filter((r) => r.status === 'gap_open').map(({ status: _, ...gap }) => gap);
}

/**
 * Count your accounts: records the count and, in the same sitting, turns the gaps the user
 * marked as untracked spending into adjustments, and (M14) those marked as corrections into
 * corrections. "Correct balance" on an account is a count of that one account as a correction.
 */
export async function countAccounts(input: {
  asOf: IsoDate;
  counts: Count[];
  untrackedLocationIds: readonly string[];
  correctionLocationIds?: readonly string[];
  /** The note on corrections, e.g. "Starting balance was rounded". */
  note?: string | null;
}): Promise<{ id: string; status: 'matched' | 'gap_open' | 'gap_adjusted' }> {
  const corrections = input.correctionLocationIds ?? [];
  const both = [...new Set([...input.untrackedLocationIds, ...corrections])];
  const result = await recordReconciliation({ asOf: input.asOf, counts: input.counts });
  if (result.status === 'matched' || both.length === 0) return result;
  await adjustReconciliationGaps(result.id, input.asOf, both, {
    correctionLocationIds: corrections,
    note: input.note ?? null,
  });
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
