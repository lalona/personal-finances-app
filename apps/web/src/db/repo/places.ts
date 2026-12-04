/**
 * Where the money sits (plan/money-locations.md): each subsection's main account and other
 * accounts, its shares (its money per account), and the placer that decides which account each
 * line of a new entry is held in.
 */
import {
  type EntryDraft,
  type KeptIn,
  newId,
  placeEntry,
  type ShareStatus,
  type Shares,
  shareStatus,
  validateEntry,
} from '@sfa/core';
import { and, asc, eq, isNotNull, isNull } from 'drizzle-orm';
import { db } from '@/db/client';
import { incomeSource, location, subsection, subsectionLocation, vLocationBalance, vShareBalance } from '@/db/schema';
import { type HouseholdContext, type Query, RepoError, requireContext, transaction } from './context';

// ---------------------------------------------------------------------------
// Main accounts

type SubsectionRow = typeof subsection.$inferSelect;
type LocationRow = typeof location.$inferSelect;
type SourceRow = typeof incomeSource.$inferSelect;

/**
 * The default main account: the landing account of the income source that funds it (for
 * spending money and Unassigned, the currency's spending-period source); otherwise the
 * currency's first bank account, then its first account that isn't a card, then any account.
 */
export function defaultMain(sub: SubsectionRow, locations: readonly LocationRow[], sources: readonly SourceRow[]) {
  const usable = locations.filter((l) => l.currency === sub.currency && !l.archivedAt);
  const source =
    sub.role === 'remainder' || sub.role === 'unassigned'
      ? sources.find((s) => s.currency === sub.currency && s.isSpendingPeriodSource && !s.archivedAt)
      : sources.find((s) => s.id === sub.fundedByIncomeSourceId && !s.archivedAt);
  const landing = usable.find((l) => l.id === source?.defaultLocationId);
  return (
    landing ??
    usable.find((l) => l.kind === 'bank') ??
    usable.find((l) => l.kind !== 'credit_card') ??
    usable[0] ??
    null
  );
}

/**
 * Gives every active subsection without a main account its default one. Safe to call any time:
 * it only fills gaps (a subsection created before any account in its currency gets one later).
 */
export async function ensureMainAccounts(householdId?: string): Promise<void> {
  const household = householdId ?? (await requireContext()).householdId;
  const [subs, locations, sources, mains] = await Promise.all([
    db
      .select()
      .from(subsection)
      .where(and(eq(subsection.householdId, household), isNull(subsection.archivedAt)))
      .all(),
    db.select().from(location).where(eq(location.householdId, household)).orderBy(asc(location.id)).all(),
    db.select().from(incomeSource).where(eq(incomeSource.householdId, household)).all(),
    db
      .select({ subsectionId: subsectionLocation.subsectionId })
      .from(subsectionLocation)
      .where(
        and(
          eq(subsectionLocation.householdId, household),
          eq(subsectionLocation.isMain, true),
          isNull(subsectionLocation.archivedAt),
        ),
      )
      .all(),
  ]);
  const has = new Set(mains.map((m) => m.subsectionId));
  const inserts: Query[] = [];
  for (const sub of subs) {
    if (has.has(sub.id)) continue;
    const main = defaultMain(sub, locations, sources);
    if (!main) continue;
    inserts.push(
      db
        .insert(subsectionLocation)
        .values({ id: newId(), householdId: household, subsectionId: sub.id, locationId: main.id, isMain: true })
        .onConflictDoNothing(),
    );
  }
  await transaction(inserts);
}

/** The default main account for a subsection about to be created, or null when its currency has no account. */
export async function mainForNew(
  householdId: string,
  sub: { role: SubsectionRow['role']; currency: string; fundedByIncomeSourceId?: string | null },
): Promise<string | null> {
  const [locations, sources] = await Promise.all([
    db.select().from(location).where(eq(location.householdId, householdId)).orderBy(asc(location.id)).all(),
    db.select().from(incomeSource).where(eq(incomeSource.householdId, householdId)).all(),
  ]);
  const row = { ...sub, fundedByIncomeSourceId: sub.fundedByIncomeSourceId ?? null } as SubsectionRow;
  return defaultMain(row, locations, sources)?.id ?? null;
}

/** Every subsection's main and other accounts, by subsection ID. */
export async function loadKeptIn(householdId: string): Promise<Map<string, KeptIn>> {
  const rows = await db
    .select()
    .from(subsectionLocation)
    .where(and(eq(subsectionLocation.householdId, householdId), isNull(subsectionLocation.archivedAt)))
    .orderBy(asc(subsectionLocation.position), asc(subsectionLocation.id))
    .all();
  const kept = new Map<string, { mainLocationId: string | null; otherLocationIds: string[] }>();
  for (const row of rows) {
    const k = kept.get(row.subsectionId) ?? { mainLocationId: null, otherLocationIds: [] };
    if (row.isMain) k.mainLocationId = row.locationId;
    else k.otherLocationIds.push(row.locationId);
    kept.set(row.subsectionId, k);
  }
  return kept;
}

const NOWHERE: KeptIn = { mainLocationId: null, otherLocationIds: [] };

/** Where a subsection keeps its money. */
export async function getKeptIn(subsectionId: string): Promise<KeptIn> {
  const ctx = await requireContext();
  await ensureMainAccounts(ctx.householdId);
  return (await loadKeptIn(ctx.householdId)).get(subsectionId) ?? NOWHERE;
}

/**
 * Sets a subsection's main account and other accounts. Changing the main account doesn't move
 * money; money in other accounts then shows as out of place. Rows no longer used are archived.
 */
export async function setKeptIn(
  subsectionId: string,
  input: { mainLocationId: string; otherLocationIds: readonly string[] },
): Promise<void> {
  const ctx = await requireContext();
  const sub = await db.select().from(subsection).where(eq(subsection.id, subsectionId)).get();
  if (!sub || sub.householdId !== ctx.householdId) throw new RepoError('Unknown subsection');
  const others = [...new Set(input.otherLocationIds)].filter((id) => id !== input.mainLocationId);
  const wanted = [input.mainLocationId, ...others];
  const locs = await db.select().from(location).where(eq(location.householdId, ctx.householdId)).all();
  for (const id of wanted) {
    const loc = locs.find((l) => l.id === id);
    if (!loc || loc.archivedAt) throw new RepoError('Choose an account that is in use');
    if (loc.currency !== sub.currency) throw new RepoError(`Choose a ${sub.currency} account`);
  }
  const current = await db
    .select()
    .from(subsectionLocation)
    .where(and(eq(subsectionLocation.subsectionId, subsectionId), isNull(subsectionLocation.archivedAt)))
    .all();
  const now = new Date().toISOString();
  const queries: Query[] = [];
  // Archive first, so the unique indexes allow the new rows.
  for (const row of current) {
    const position = wanted.indexOf(row.locationId);
    const isMain = row.locationId === input.mainLocationId;
    if (position === -1)
      queries.push(db.update(subsectionLocation).set({ archivedAt: now }).where(eq(subsectionLocation.id, row.id)));
    else if (row.isMain && !isMain)
      queries.push(db.update(subsectionLocation).set({ isMain: false }).where(eq(subsectionLocation.id, row.id)));
  }
  for (const [position, locationId] of wanted.entries()) {
    const isMain = position === 0;
    const row = current.find((r) => r.locationId === locationId);
    if (row) {
      queries.push(db.update(subsectionLocation).set({ isMain, position }).where(eq(subsectionLocation.id, row.id)));
    } else {
      queries.push(
        db
          .insert(subsectionLocation)
          .values({ id: newId(), householdId: ctx.householdId, subsectionId, locationId, isMain, position }),
      );
    }
  }
  await transaction(queries);
}

// ---------------------------------------------------------------------------
// Shares and the placer

/** Every placed share in the household: subsection → account → cents. */
export async function loadShares(householdId: string): Promise<Shares> {
  const rows = await db
    .select()
    .from(vShareBalance)
    .where(and(eq(vShareBalance.householdId, householdId), isNotNull(vShareBalance.locationId)))
    .all();
  const shares: Shares = new Map();
  for (const row of rows) {
    if (row.balanceCents === 0) continue;
    const bySub = shares.get(row.subsectionId) ?? new Map<string, number>();
    bySub.set(row.locationId as string, row.balanceCents);
    shares.set(row.subsectionId, bySub);
  }
  return shares;
}

/** Decides which account each subsection line of new entries is held in. */
export interface Placer {
  /** False until a household from before M8 confirms "Where is your money?": lines stay unplaced. */
  placed: boolean;
  /** The shares as they stand after every entry placed so far. */
  shares: Shares;
  keptIn: (subsectionId: string) => KeptIn;
  /** Fills in the held accounts (when placed), validates and applies the entry to `shares`. */
  place: (draft: EntryDraft, prefer?: string | null) => EntryDraft;
}

export async function loadPlacer(ctx: HouseholdContext): Promise<Placer> {
  if (!ctx.placed) {
    return { placed: false, shares: new Map(), keptIn: () => NOWHERE, place: (draft) => draft };
  }
  await ensureMainAccounts(ctx.householdId);
  const [shares, kept, locs, pools] = await Promise.all([
    loadShares(ctx.householdId),
    loadKeptIn(ctx.householdId),
    db
      .select({ id: location.id, currency: location.currency })
      .from(location)
      .where(eq(location.householdId, ctx.householdId))
      .all(),
    db
      .select({ id: subsection.id, currency: subsection.currency })
      .from(subsection)
      .where(and(eq(subsection.householdId, ctx.householdId), eq(subsection.role, 'remainder')))
      .all(),
  ]);
  const currency = new Map(locs.map((l) => [l.id, l.currency]));
  const remainder = new Map(pools.map((p) => [p.currency, p.id]));
  const keptIn = (id: string) => kept.get(id) ?? NOWHERE;
  return {
    placed: true,
    shares,
    keptIn,
    place(draft, prefer) {
      try {
        const placed = placeEntry(draft, shares, {
          mainOf: (id) => keptIn(id).mainLocationId,
          currencyOf: (id) => currency.get(id),
          remainderOf: (c) => remainder.get(c),
          prefer: prefer ?? null,
        });
        validateEntry(placed);
        return placed;
      } catch (error) {
        const message = (error as Error).message;
        const missing = /There is no (\w{3}) account/.exec(message);
        if (missing) throw new RepoError(`Add a ${missing[1]} account first: money needs an account to be in`);
        throw error;
      }
    },
  };
}

/** Whether this household's money has been placed in accounts. */
export async function isPlaced(): Promise<boolean> {
  return (await requireContext()).placed;
}

// ---------------------------------------------------------------------------
// What the screens show

export interface ShareRow {
  subsectionId: string;
  subsectionName: string;
  role: string;
  locationId: string;
  locationName: string;
  locationKind: string;
  currency: string;
  cents: number;
  status: ShareStatus;
  /** The subsection's main account. */
  mainLocationId: string | null;
  mainLocationName: string | null;
}

/** Placed shares that aren't zero, with names and where each stands. */
export async function getShareRows(filter: { subsectionId?: string; locationId?: string; currency?: string } = {}) {
  const ctx = await requireContext();
  await ensureMainAccounts(ctx.householdId);
  const [rows, kept, subs, locs] = await Promise.all([
    db
      .select()
      .from(vShareBalance)
      .where(
        and(
          eq(vShareBalance.householdId, ctx.householdId),
          isNotNull(vShareBalance.locationId),
          filter.subsectionId ? eq(vShareBalance.subsectionId, filter.subsectionId) : undefined,
          filter.locationId ? eq(vShareBalance.locationId, filter.locationId) : undefined,
          filter.currency ? eq(vShareBalance.currency, filter.currency) : undefined,
        ),
      )
      .all(),
    loadKeptIn(ctx.householdId),
    db.select().from(subsection).where(eq(subsection.householdId, ctx.householdId)).all(),
    db.select().from(location).where(eq(location.householdId, ctx.householdId)).all(),
  ]);
  const subById = new Map(subs.map((s) => [s.id, s]));
  const locById = new Map(locs.map((l) => [l.id, l]));
  const out: ShareRow[] = [];
  for (const row of rows) {
    if (row.balanceCents === 0) continue;
    const sub = subById.get(row.subsectionId);
    const loc = locById.get(row.locationId as string);
    if (!sub || !loc) continue;
    const k = kept.get(sub.id) ?? NOWHERE;
    out.push({
      subsectionId: sub.id,
      subsectionName: sub.name,
      role: sub.role,
      locationId: loc.id,
      locationName: loc.name,
      locationKind: loc.kind,
      currency: row.currency,
      cents: row.balanceCents,
      status: shareStatus(loc.id, k),
      mainLocationId: k.mainLocationId,
      mainLocationName: k.mainLocationId ? (locById.get(k.mainLocationId)?.name ?? null) : null,
    });
  }
  return out.sort((a, b) => b.cents - a.cents || a.subsectionName.localeCompare(b.subsectionName));
}

export interface KeptInChoice {
  locationId: string;
  name: string;
  kind: string;
  balanceCents: number;
  /** An income lands here. */
  isLanding: boolean;
  /** What this subsection has there now. */
  shareCents: number;
}

/** The accounts a subsection can keep money in (its currency, in use), for New / Edit subsection. */
export async function getKeptInChoices(currency: string, subsectionId?: string | null): Promise<KeptInChoice[]> {
  const ctx = await requireContext();
  const [locs, balances, sources, shares] = await Promise.all([
    db
      .select()
      .from(location)
      .where(
        and(eq(location.householdId, ctx.householdId), eq(location.currency, currency), isNull(location.archivedAt)),
      )
      .orderBy(asc(location.id))
      .all(),
    db.select().from(vLocationBalance).where(eq(vLocationBalance.householdId, ctx.householdId)).all(),
    db
      .select()
      .from(incomeSource)
      .where(and(eq(incomeSource.householdId, ctx.householdId), isNull(incomeSource.archivedAt)))
      .all(),
    subsectionId ? loadShares(ctx.householdId) : Promise.resolve(new Map() as Shares),
  ]);
  return locs.map((l) => ({
    locationId: l.id,
    name: l.name,
    kind: l.kind,
    balanceCents: balances.find((b) => b.locationId === l.id)?.balanceCents ?? 0,
    isLanding: sources.some((s) => s.defaultLocationId === l.id),
    shareCents: subsectionId ? (shares.get(subsectionId)?.get(l.id) ?? 0) : 0,
  }));
}

/** Spending money's and Unassigned's main accounts, per currency, for Settings. */
export async function getPoolMains() {
  const ctx = await requireContext();
  await ensureMainAccounts(ctx.householdId);
  const [pools, kept] = await Promise.all([
    db
      .select()
      .from(subsection)
      .where(and(eq(subsection.householdId, ctx.householdId), isNull(subsection.archivedAt)))
      .orderBy(asc(subsection.currency))
      .all(),
    loadKeptIn(ctx.householdId),
  ]);
  return pools
    .filter((s) => s.role === 'remainder' || s.role === 'unassigned')
    .map((s) => ({
      subsectionId: s.id,
      role: s.role as 'remainder' | 'unassigned',
      currency: s.currency,
      mainLocationId: kept.get(s.id)?.mainLocationId ?? null,
      otherLocationIds: kept.get(s.id)?.otherLocationIds ?? [],
    }));
}

/** Every subsection's main account, by subsection ID (for pre-filling "Paid from"). */
export async function getMainAccounts(): Promise<Record<string, string>> {
  const ctx = await requireContext();
  await ensureMainAccounts(ctx.householdId);
  const kept = await loadKeptIn(ctx.householdId);
  return Object.fromEntries(
    [...kept].flatMap(([id, k]) => (k.mainLocationId ? [[id, k.mainLocationId] as const] : [])),
  );
}
