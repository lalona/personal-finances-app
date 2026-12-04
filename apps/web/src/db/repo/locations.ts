/** Locations ("accounts" in the UI): where money physically sits, one currency each. */
import {
  buildAccountOpeningBalance,
  buildPlacement,
  cardStatus,
  cardTopUpCents,
  type IsoDate,
  newId,
  today,
} from '@sfa/core';
import { and, asc, desc, eq, isNull } from 'drizzle-orm';
import { db } from '@/db/client';
import {
  entryLine,
  incomeSource,
  type LOCATION_KINDS,
  location,
  reconciliation,
  reconciliationBalance,
  subsection,
  subsectionLocation,
  vLocationBalance,
} from '@/db/schema';
import { type Query, RepoError, requireContext, transaction } from './context';
import { checkLineTargets, entryInserts } from './entries';
import { archiveLocationGroups } from './groups';
import { ensureMainAccounts, loadKeptIn, loadPlacer, loadShares } from './places';
import { ensureCurrencyPools } from './pools';
import { type GapStatus, gapStatusSql } from './reconciliations';

export type LocationRow = typeof location.$inferSelect;

export interface NewLocation {
  name: string;
  currency: string;
  kind: (typeof LOCATION_KINDS)[number];
  selfCapCents?: number | null;
  payoffWeeks?: number | null;
  prepayCents?: number | null;
  /** What it holds today (or owes, negative). Written as an `opening_balance` entry into Unassigned. */
  openingBalanceCents?: number;
  openedOn?: IsoDate;
}

/** Adds an account. Money it already holds is written as an opening balance that waits in Unassigned. */
export async function createLocation(input: NewLocation): Promise<string> {
  const ctx = await requireContext();
  if (!input.name.trim()) throw new RepoError('Give the account a name');
  const isCard = input.kind === 'credit_card';
  if (isCard && input.payoffWeeks != null && (input.payoffWeeks < 1 || input.payoffWeeks > 4)) {
    throw new RepoError('Pay it off within 1 to 4 weeks');
  }
  const pools = await ensureCurrencyPools(input.currency, ctx.householdId);
  const id = newId();
  const placer = await loadPlacer(ctx);
  const opening = input.openingBalanceCents
    ? entryInserts(
        ctx,
        placer.place(
          buildAccountOpeningBalance({
            occurredOn: input.openedOn ?? today(),
            pools,
            locationId: id,
            amountCents: input.openingBalanceCents,
          }),
        ),
      )
    : [];
  await transaction([
    db.insert(location).values({
      id,
      householdId: ctx.householdId,
      name: input.name.trim(),
      currency: input.currency,
      kind: input.kind,
      selfCapCents: isCard ? (input.selfCapCents ?? null) : null,
      payoffWeeks: isCard ? (input.payoffWeeks ?? null) : null,
      prepayCents: isCard ? (input.prepayCents ?? null) : null,
    }),
    ...opening,
    // Income in this currency that has nowhere to land yet lands here (never on a card).
    ...(isCard
      ? []
      : [
          db
            .update(incomeSource)
            .set({ defaultLocationId: id })
            .where(
              and(
                eq(incomeSource.householdId, ctx.householdId),
                eq(incomeSource.currency, input.currency),
                isNull(incomeSource.defaultLocationId),
                isNull(incomeSource.archivedAt),
              ),
            ),
        ]),
  ]);
  // Subsections in this currency that had no account to keep money in get this one.
  await ensureMainAccounts(ctx.householdId);
  return id;
}

export interface LocationInput {
  name: string;
  /** Locked once the account has entries (see `isLocationLocked`). */
  kind: (typeof LOCATION_KINDS)[number];
  currency: string;
  selfCapCents?: number | null;
  payoffWeeks?: number | null;
  prepayCents?: number | null;
}

export async function getLocation(id: string): Promise<LocationRow> {
  const ctx = await requireContext();
  const row = await db.select().from(location).where(eq(location.id, id)).get();
  if (!row || row.householdId !== ctx.householdId) throw new RepoError('Unknown account');
  return row;
}

/** An account's kind and currency are locked once it has any entry line (its opening balance counts). */
export async function isLocationLocked(id: string): Promise<boolean> {
  const line = await db.select({ id: entryLine.id }).from(entryLine).where(eq(entryLine.locationId, id)).limit(1).get();
  return line !== undefined;
}

/** Edits an account: its name and, for a card, its cap, payoff weeks and prepay. */
export async function updateLocation(id: string, input: LocationInput): Promise<void> {
  const current = await getLocation(id);
  if (current.archivedAt) throw new RepoError('This account is archived');
  if (!input.name.trim()) throw new RepoError('Give the account a name');
  if ((input.kind !== current.kind || input.currency !== current.currency) && (await isLocationLocked(id))) {
    throw new RepoError("The account's type and currency can't change once it has entries");
  }
  const isCard = input.kind === 'credit_card';
  if (isCard && input.payoffWeeks != null && (input.payoffWeeks < 1 || input.payoffWeeks > 4)) {
    throw new RepoError('Pay it off within 1 to 4 weeks');
  }
  if (isCard && current.kind !== 'credit_card') {
    const landing = await db
      .select({ id: incomeSource.id })
      .from(incomeSource)
      .where(and(eq(incomeSource.defaultLocationId, id), isNull(incomeSource.archivedAt)))
      .get();
    if (landing) throw new RepoError("Income lands in this account; a card can't take income");
  }
  await db
    .update(location)
    .set({
      name: input.name.trim(),
      kind: input.kind,
      currency: input.currency,
      selfCapCents: isCard ? (input.selfCapCents ?? null) : null,
      payoffWeeks: isCard ? (input.payoffWeeks ?? null) : null,
      prepayCents: isCard ? (input.prepayCents ?? null) : null,
    })
    .where(eq(location.id, id));
}

/**
 * Archives an account, only at a zero balance. Income that lands in it must be given another
 * active account of the same currency first (`landing`: income source ID → account ID). One
 * transaction. Its past entries stay as they are.
 */
/** What archiving an account has to settle once money is placed (plan/money-locations.md). */
export interface ArchivePlan {
  /** Subsections with money (or debt) in it: moved to another account in the same step. */
  shares: { subsectionId: string; name: string; cents: number }[];
  /** Subsections whose main account it is: they get a new one. */
  mainsHere: { subsectionId: string; name: string }[];
  /** Pre-fill for both: the currency's first other bank account (or other account). */
  suggestedLocationId: string | null;
}

export async function getArchivePlan(id: string): Promise<ArchivePlan> {
  const ctx = await requireContext();
  const current = await getLocation(id);
  const [shares, kept, subs, others] = await Promise.all([
    ctx.placed ? loadShares(ctx.householdId) : Promise.resolve(new Map() as Awaited<ReturnType<typeof loadShares>>),
    loadKeptIn(ctx.householdId),
    db.select().from(subsection).where(eq(subsection.householdId, ctx.householdId)).all(),
    db
      .select()
      .from(location)
      .where(
        and(
          eq(location.householdId, ctx.householdId),
          eq(location.currency, current.currency),
          isNull(location.archivedAt),
        ),
      )
      .orderBy(asc(location.id))
      .all(),
  ]);
  const name = (s: (typeof subs)[number]) =>
    s.role === 'remainder' ? 'Spending money' : s.role === 'unassigned' ? 'Unassigned' : s.name;
  const candidates = others.filter((l) => l.id !== id);
  const suggested =
    candidates.find((l) => l.kind === 'bank') ?? candidates.find((l) => l.kind !== 'credit_card') ?? candidates[0];
  return {
    shares: subs
      .map((s) => ({ subsectionId: s.id, name: name(s), cents: shares.get(s.id)?.get(id) ?? 0 }))
      .filter((s) => s.cents !== 0),
    mainsHere: subs
      .filter((s) => !s.archivedAt && kept.get(s.id)?.mainLocationId === id)
      .map((s) => ({ subsectionId: s.id, name: name(s) })),
    suggestedLocationId: suggested?.id ?? null,
  };
}

/**
 * Archives an account. It must hold nothing, and every subsection's share in it must be zero:
 * shares that cancel out (Rent +$20, spending money −$20 on a card) are moved to `moveSharesTo`
 * with a `placement` in the same transaction. Subsections kept there get a new main account
 * (`newMains`, else `moveSharesTo`). Income that lands there must get a new landing account.
 */
export async function archiveLocation(
  id: string,
  landing: Record<string, string> = {},
  options: { moveSharesTo?: string | null; newMains?: Record<string, string> } = {},
): Promise<void> {
  const ctx = await requireContext();
  const current = await getLocation(id);
  if (current.archivedAt) throw new RepoError('This account is already archived');
  const balance = await db.select().from(vLocationBalance).where(eq(vLocationBalance.locationId, id)).get();
  if ((balance?.balanceCents ?? 0) !== 0) {
    throw new RepoError('Move its money to another account first; only an empty account can be archived');
  }
  const sources = await db
    .select()
    .from(incomeSource)
    .where(and(eq(incomeSource.defaultLocationId, id), isNull(incomeSource.archivedAt)))
    .all();
  const queries: Query[] = [];
  for (const source of sources) {
    const targetId = landing[source.id];
    if (!targetId) throw new RepoError(`Choose where ${source.name} lands from now on`);
    const target = await db.select().from(location).where(eq(location.id, targetId)).get();
    if (
      !target ||
      target.id === id ||
      target.householdId !== ctx.householdId ||
      target.archivedAt ||
      target.kind === 'credit_card' ||
      target.currency !== source.currency
    ) {
      throw new RepoError(`${source.name} can only land in another active ${source.currency} account`);
    }
    queries.push(db.update(incomeSource).set({ defaultLocationId: target.id }).where(eq(incomeSource.id, source.id)));
  }

  const plan = await getArchivePlan(id);
  const activeTarget = async (targetId: string | null | undefined, what: string) => {
    const target = targetId ? await db.select().from(location).where(eq(location.id, targetId)).get() : undefined;
    if (
      !target ||
      target.id === id ||
      target.householdId !== ctx.householdId ||
      target.archivedAt ||
      target.currency !== current.currency
    ) {
      throw new RepoError(`Choose another active ${current.currency} account ${what}`);
    }
    return target.id;
  };
  if (plan.shares.length > 0) {
    const to = await activeTarget(
      options.moveSharesTo ?? plan.suggestedLocationId,
      "to keep its subsections' money in",
    );
    const lines = plan.shares.flatMap((s) => [
      { subsectionId: s.subsectionId, heldLocationId: id, currency: current.currency, amountCents: -s.cents },
      { subsectionId: s.subsectionId, heldLocationId: to, currency: current.currency, amountCents: s.cents },
    ]);
    const draft = buildPlacement({ occurredOn: today(), lines, note: `Archived ${current.name}` });
    await checkLineTargets(ctx, draft);
    queries.push(...entryInserts(ctx, draft));
  }
  const now = new Date().toISOString();
  // Its kept-in rows are archived; subsections kept there get a new main account.
  queries.push(
    db
      .update(subsectionLocation)
      .set({ archivedAt: now })
      .where(and(eq(subsectionLocation.locationId, id), isNull(subsectionLocation.archivedAt))),
  );
  // M12: its groups go with it.
  queries.push(...archiveLocationGroups(id, now));
  for (const m of plan.mainsHere) {
    const to = await activeTarget(
      options.newMains?.[m.subsectionId] ?? options.moveSharesTo ?? plan.suggestedLocationId,
      `to keep ${m.name} in`,
    );
    queries.push(
      db
        .update(subsectionLocation)
        .set({ archivedAt: now })
        .where(
          and(
            eq(subsectionLocation.subsectionId, m.subsectionId),
            eq(subsectionLocation.locationId, to),
            isNull(subsectionLocation.archivedAt),
          ),
        ),
      db.insert(subsectionLocation).values({
        id: newId(),
        householdId: ctx.householdId,
        subsectionId: m.subsectionId,
        locationId: to,
        isMain: true,
      }),
    );
  }
  queries.push(db.update(location).set({ archivedAt: now }).where(eq(location.id, id)));
  await transaction(queries);
}

export async function listLocations() {
  const ctx = await requireContext();
  return db
    .select()
    .from(location)
    .where(and(eq(location.householdId, ctx.householdId), isNull(location.archivedAt)))
    .orderBy(asc(location.id))
    .all();
}

export interface AccountSummary {
  id: string;
  name: string;
  currency: string;
  kind: LocationRow['kind'];
  balanceCents: number;
  /** Income sources that usually land here. */
  landingFor: string[];
  /** The most recent count of this account, if any. */
  lastCount: { reconciliationId: string; asOf: IsoDate; differenceCents: number; status: GapStatus } | null;
  card:
    | (ReturnType<typeof cardStatus> & {
        selfCapCents: number | null;
        payoffWeeks: number | null;
        prepayCents: number | null;
        /** Subsections other than spending money that owe on the card: debt from before (M9). */
        debtsBefore: { subsectionId: string; name: string; owedCents: number }[];
        /** What the week-close payment would pay to refill spending money's prepay (M9). */
        topUpCents: number;
      })
    | null;
}

/** Every active account with its balance, last count and card status, grouped by the caller. */
export async function getAccounts(): Promise<AccountSummary[]> {
  const ctx = await requireContext();
  const rows = await db
    .select({ location, balanceCents: vLocationBalance.balanceCents })
    .from(location)
    .innerJoin(vLocationBalance, eq(vLocationBalance.locationId, location.id))
    .where(and(eq(location.householdId, ctx.householdId), isNull(location.archivedAt)))
    .orderBy(asc(location.id))
    .all();
  const sources = await db
    .select({ name: incomeSource.name, locationId: incomeSource.defaultLocationId })
    .from(incomeSource)
    .where(and(eq(incomeSource.householdId, ctx.householdId), isNull(incomeSource.archivedAt)))
    .all();
  const counts = await db
    .select({
      locationId: reconciliationBalance.locationId,
      asOf: reconciliation.asOf,
      differenceCents: reconciliationBalance.differenceCents,
      reconciliationId: reconciliation.id,
      // This account's gap in that count, not the whole count's status.
      status: gapStatusSql,
    })
    .from(reconciliationBalance)
    .innerJoin(reconciliation, eq(reconciliation.id, reconciliationBalance.reconciliationId))
    .where(eq(reconciliation.householdId, ctx.householdId))
    .orderBy(desc(reconciliation.asOf), desc(reconciliation.id))
    .all();
  // Card status reads spending money's share on each card once money is placed (M9).
  const hasCard = rows.some((r) => r.location.kind === 'credit_card');
  const shares = hasCard && ctx.placed ? await loadShares(ctx.householdId) : null;
  const subs =
    shares !== null
      ? await db
          .select({ id: subsection.id, name: subsection.name, role: subsection.role, currency: subsection.currency })
          .from(subsection)
          .where(eq(subsection.householdId, ctx.householdId))
          .all()
      : [];
  const remainderOf = (currency: string) => subs.find((s) => s.role === 'remainder' && s.currency === currency)?.id;
  const cardShares = (loc: LocationRow) => {
    if (shares === null) return { spending: null, debts: [] };
    const remainderId = remainderOf(loc.currency);
    const debts = subs
      .filter((s) => s.id !== remainderId && (shares.get(s.id)?.get(loc.id) ?? 0) < 0)
      .map((s) => ({ subsectionId: s.id, name: s.name, owedCents: -(shares.get(s.id)?.get(loc.id) ?? 0) }))
      .sort((a, b) => b.owedCents - a.owedCents);
    return { spending: remainderId ? (shares.get(remainderId)?.get(loc.id) ?? 0) : 0, debts };
  };
  return rows.map(({ location: loc, balanceCents }) => {
    const count = counts.find((c) => c.locationId === loc.id);
    const onCard = loc.kind === 'credit_card' ? cardShares(loc) : null;
    return {
      id: loc.id,
      name: loc.name,
      currency: loc.currency,
      kind: loc.kind,
      balanceCents,
      landingFor: sources.filter((s) => s.locationId === loc.id).map((s) => s.name),
      lastCount: count
        ? {
            reconciliationId: count.reconciliationId,
            asOf: count.asOf,
            differenceCents: count.differenceCents,
            status: count.status,
          }
        : null,
      card:
        loc.kind === 'credit_card'
          ? {
              ...cardStatus(balanceCents, loc.selfCapCents, loc.payoffWeeks, onCard?.spending ?? null),
              selfCapCents: loc.selfCapCents,
              payoffWeeks: loc.payoffWeeks,
              prepayCents: loc.prepayCents,
              debtsBefore: onCard?.debts ?? [],
              topUpCents: cardTopUpCents(loc.prepayCents, balanceCents, onCard?.spending ?? null),
            }
          : null,
    };
  });
}
