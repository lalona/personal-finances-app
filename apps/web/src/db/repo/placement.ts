/**
 * Placing money by hand (plan/money-locations.md): the one-time "Where is your money?" after the
 * M8 update (and in setup), and Fix the split later. Both edit each subsection's split across
 * accounts until every account's placed total matches its balance, then write a `placement`.
 */
import { buildPlacement, type IsoDate, LedgerError, newId, placementLines, today, validateEntry } from '@sfa/core';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { db } from '@/db/client';
import { household, location, subsection, vLocationBalance, vShareBalance } from '@/db/schema';
import { type Query, RepoError, requireContext, transaction } from './context';
import { checkLineTargets, entryInserts } from './entries';
import { ensureMainAccounts, loadKeptIn } from './places';
import { ensureCurrencyPools } from './pools';

export interface PlacementAccount {
  locationId: string;
  name: string;
  kind: string;
  balanceCents: number;
}

export interface PlacementSubsection {
  subsectionId: string;
  name: string;
  role: string;
  balanceCents: number;
  mainLocationId: string | null;
  /** Pre-filled split: the placed shares, plus money not placed yet in the main account. */
  split: Record<string, number>;
}

export interface PlacementCurrency {
  currency: string;
  accounts: PlacementAccount[];
  subsections: PlacementSubsection[];
}

export interface PlacementState {
  /** Money has been placed (always true for households created since M8). */
  placed: boolean;
  currencies: PlacementCurrency[];
}

/** Each account's placed total for a set of splits. */
export function placedTotals(c: PlacementCurrency, splits: Record<string, Record<string, number>>) {
  const totals = new Map(c.accounts.map((a) => [a.locationId, 0]));
  for (const s of c.subsections) {
    for (const [loc, cents] of Object.entries(splits[s.subsectionId] ?? s.split)) {
      totals.set(loc, (totals.get(loc) ?? 0) + cents);
    }
  }
  return totals;
}

export async function getPlacementState(filter: { currency?: string } = {}): Promise<PlacementState> {
  const ctx = await requireContext();
  await ensureMainAccounts(ctx.householdId);
  const [locs, balances, subs, shares, kept] = await Promise.all([
    db
      .select()
      .from(location)
      .where(and(eq(location.householdId, ctx.householdId), isNull(location.archivedAt)))
      .orderBy(asc(location.id))
      .all(),
    db.select().from(vLocationBalance).where(eq(vLocationBalance.householdId, ctx.householdId)).all(),
    db
      .select()
      .from(subsection)
      .where(eq(subsection.householdId, ctx.householdId))
      .orderBy(asc(subsection.priority), asc(subsection.id))
      .all(),
    db.select().from(vShareBalance).where(eq(vShareBalance.householdId, ctx.householdId)).all(),
    loadKeptIn(ctx.householdId),
  ]);
  const currencies = [...new Set([...locs.map((l) => l.currency), ...subs.map((s) => s.currency)])]
    .filter((c) => !filter.currency || c === filter.currency)
    .sort();
  const out: PlacementCurrency[] = [];
  for (const currency of currencies) {
    const accounts = locs
      .filter((l) => l.currency === currency)
      .map((l) => ({
        locationId: l.id,
        name: l.name,
        kind: l.kind,
        balanceCents: balances.find((b) => b.locationId === l.id)?.balanceCents ?? 0,
      }));
    const rows: PlacementSubsection[] = [];
    for (const s of subs.filter((x) => x.currency === currency)) {
      const own = shares.filter((x) => x.subsectionId === s.id && x.balanceCents !== 0);
      const balance = own.reduce((sum, x) => sum + x.balanceCents, 0);
      if (s.archivedAt && own.length === 0) continue;
      const main = kept.get(s.id)?.mainLocationId ?? null;
      const split: Record<string, number> = {};
      for (const x of own) {
        const loc = x.locationId ?? main ?? accounts[0]?.locationId;
        if (loc) split[loc] = (split[loc] ?? 0) + x.balanceCents;
      }
      rows.push({
        subsectionId: s.id,
        name: s.role === 'remainder' ? 'Spending money' : s.role === 'unassigned' ? 'Unassigned' : s.name,
        role: s.role,
        balanceCents: balance,
        mainLocationId: main,
        split,
      });
    }
    out.push({
      currency,
      accounts,
      subsections: rows.filter((r) => r.balanceCents !== 0 || Object.keys(r.split).length > 0),
    });
  }
  return { placed: ctx.placed, currencies: out };
}

/**
 * Writes the splits: one `placement` entry per currency (an entry holds at most two currencies),
 * in one transaction. Every account in each currency touched must then match its balance, unless
 * `leaveUnsorted` (M10): then each account's difference becomes Unassigned's money there, shown as
 * "Not sorted yet" (money in the account that no subsection claims, or below zero: subsection money
 * said to be there that isn't). Unassigned's total doesn't change, because the differences of a
 * currency always add up to zero. The first time (a household from before M8), every currency is
 * placed and `household.placed_at` is set.
 */
export async function confirmPlacement(input: {
  /** subsection → account → cents. Subsections left out keep their split. */
  splits: Record<string, Record<string, number>>;
  /** Keep whatever doesn't match as "Not sorted yet" instead of refusing (M10). */
  leaveUnsorted?: boolean;
  occurredOn?: IsoDate;
  note?: string;
}): Promise<string[]> {
  const ctx = await requireContext();
  const state = await getPlacementState();
  const occurredOn = input.occurredOn ?? today();
  const queries: Query[] = [];
  const ids: string[] = [];
  const mismatched: string[] = [];
  for (const c of state.currencies) {
    const touched = c.subsections.some((s) => input.splits[s.subsectionId]);
    const unplaced = !ctx.placed;
    if (!touched && !unplaced) continue;
    let totals = placedTotals(c, input.splits);
    if (input.leaveUnsorted) {
      const differences = c.accounts
        .map((a) => [a.locationId, a.balanceCents - (totals.get(a.locationId) ?? 0)] as const)
        .filter(([, cents]) => cents !== 0);
      if (differences.length > 0) {
        const unassignedId = (await ensureCurrencyPools(c.currency, ctx.householdId)).unassignedId;
        const row = c.subsections.find((s) => s.subsectionId === unassignedId);
        const split = { ...(input.splits[unassignedId] ?? row?.split ?? {}) };
        for (const [loc, cents] of differences) split[loc] = (split[loc] ?? 0) + cents;
        input.splits = { ...input.splits, [unassignedId]: split };
        if (!row) {
          c.subsections.push({
            subsectionId: unassignedId,
            name: 'Unassigned',
            role: 'unassigned',
            balanceCents: 0,
            mainLocationId: null,
            split: {},
          });
        }
        totals = placedTotals(c, input.splits);
      }
    }
    for (const a of c.accounts) {
      if ((totals.get(a.locationId) ?? 0) !== a.balanceCents) mismatched.push(a.name);
    }
    if (mismatched.length > 0) {
      const n = mismatched.length;
      throw new RepoError(`${n} account${n === 1 ? " doesn't" : "s don't"} match yet: ${mismatched.join(', ')}`);
    }
    for (const loc of totals.keys()) {
      if (!c.accounts.some((a) => a.locationId === loc) && totals.get(loc) !== 0) {
        throw new RepoError('Money can only be placed in accounts that are in use');
      }
    }
    const current = new Map<string, Map<string | null, number>>();
    const target = new Map<string, Map<string, number>>();
    const shareRows = await db
      .select()
      .from(vShareBalance)
      .where(and(eq(vShareBalance.householdId, ctx.householdId), eq(vShareBalance.currency, c.currency)))
      .all();
    for (const row of shareRows) {
      const m = current.get(row.subsectionId) ?? new Map<string | null, number>();
      m.set(row.locationId, row.balanceCents);
      current.set(row.subsectionId, m);
    }
    for (const s of c.subsections) {
      const split = input.splits[s.subsectionId] ?? (unplaced ? s.split : null);
      if (!split) continue;
      target.set(s.subsectionId, new Map(Object.entries(split).filter(([, cents]) => cents !== 0)));
    }
    let lines: ReturnType<typeof placementLines>;
    try {
      lines = placementLines({ currency: c.currency, current, target });
    } catch (error) {
      if (error instanceof LedgerError) throw new RepoError(error.message);
      throw error;
    }
    if (lines.length === 0) continue;
    const draft = buildPlacement({
      occurredOn,
      lines,
      note: input.note ?? (unplaced ? 'Where your money is' : 'Fixed the split'),
    });
    validateEntry(draft);
    await checkLineTargets(ctx, draft);
    const entryId = newId();
    ids.push(entryId);
    queries.push(...entryInserts(ctx, draft, entryId));
  }
  if (!ctx.placed) {
    queries.push(
      db.update(household).set({ placedAt: new Date().toISOString() }).where(eq(household.id, ctx.householdId)),
    );
  }
  await transaction(queries);
  return ids;
}
