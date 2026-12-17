/**
 * Writes movements, the v2 ledger. Every movement is checked by `@sfa/core-v2` before it is written.
 * Movements are never updated or deleted: `reverseMovement` cancels one and `replaceMovement` is how an
 * edit is saved (a reversal plus a new movement, in one transaction).
 */
import { cents, newId } from '@sfa/core';
import {
  reverseMovement as buildReversal,
  type LoanRole,
  type Location,
  type Movement,
  type MovementError,
  type Pair,
  validateMovement,
} from '@sfa/core-v2';
import { and, desc, eq, inArray, or } from 'drizzle-orm';
import { db } from '@/db-v2/client';
import { bucket, movement } from '@/db-v2/schema';
import { assertDate, type HouseholdContext, type Query, RepoError, requireContext, transaction } from './context';
import { loadLocationMap } from './locations';

export interface MovementInput {
  occurredOn: string;
  from: Pair;
  to: Pair;
  /** What leaves the origin, in the from location's currency. */
  amountOut: number;
  /** What arrives, in the to location's currency. Leave out in one currency (it equals amountOut). */
  amountIn?: number;
  note?: string | null;
  /** The shortcut it was filled in from (M33). */
  shortcutId?: string | null;
}

/** Links a movement may carry; set by the planned, loan and count repositories. */
export interface MovementLinks {
  plannedId?: string | null;
  plannedOn?: string | null;
  loanId?: string | null;
  loanRole?: LoanRole | null;
  countId?: string | null;
  reversesId?: string | null;
  shortcutId?: string | null;
}

const MESSAGES: Record<MovementError, string> = {
  amount_not_positive: 'Amounts must be more than zero',
  same_pair: 'From and to are the same location and bucket',
  unknown_location: 'Unknown location',
  archived_location: 'That location is archived',
  outside_to_outside: 'Money can’t go from one outside location to another',
  amounts_differ_in_one_currency: 'In one currency, the amount out and the amount in must be equal',
};

type Row = typeof movement.$inferSelect;

/** A stored movement as `@sfa/core-v2` sees it. */
export function toCore(row: Row): Movement {
  return {
    id: row.id,
    occurredOn: row.occurredOn,
    from: { locationId: row.fromLocationId, bucketId: row.fromBucketId },
    to: { locationId: row.toLocationId, bucketId: row.toBucketId },
    amountOut: cents(row.amountOut),
    amountIn: cents(row.amountIn),
    note: row.note,
    reversesId: row.reversesId,
    plannedId: row.plannedId,
    plannedOn: row.plannedOn,
    loanId: row.loanId,
    loanRole: row.loanRole,
  };
}

/** Everything needed to check movements against the household's locations and buckets. */
export interface Checker {
  ctx: HouseholdContext;
  locations: Map<string, Location>;
  buckets: Map<string, { archived: boolean }>;
}

export async function loadChecker(): Promise<Checker> {
  const ctx = await requireContext();
  const [locations, buckets] = await Promise.all([
    loadLocationMap({ includeArchived: true }),
    db
      .select({ id: bucket.id, archivedAt: bucket.archivedAt })
      .from(bucket)
      .where(eq(bucket.householdId, ctx.householdId))
      .all(),
  ]);
  return { ctx, locations, buckets: new Map(buckets.map((b) => [b.id, { archived: b.archivedAt !== null }])) };
}

/** Builds a checked movement from input. Throws a RepoError with every problem found. */
export function buildMovement(
  checker: Checker,
  input: MovementInput,
  links: MovementLinks = {},
  id = newId(),
): Movement {
  assertDate(input.occurredOn, 'The date');
  const m: Movement = {
    id,
    occurredOn: input.occurredOn,
    from: input.from,
    to: input.to,
    amountOut: input.amountOut as Movement['amountOut'],
    amountIn: (input.amountIn ?? input.amountOut) as Movement['amountIn'],
    note: input.note?.trim() || null,
    ...links,
  };
  const problems = validateMovement(m, checker.locations).map((e) => MESSAGES[e]);
  for (const side of [m.from, m.to]) {
    const b = checker.buckets.get(side.bucketId);
    if (!b) problems.push('Unknown bucket');
    else if (b.archived && !m.reversesId) problems.push('That bucket is archived');
  }
  if (problems.length > 0) throw new RepoError([...new Set(problems)].join('. '));
  return m;
}

/** The insert for a checked movement, with its links. */
export function movementInsert(ctx: HouseholdContext, m: Movement, links: MovementLinks = {}): Query {
  return db.insert(movement).values({
    id: m.id,
    householdId: ctx.householdId,
    occurredOn: m.occurredOn,
    fromLocationId: m.from.locationId,
    fromBucketId: m.from.bucketId,
    toLocationId: m.to.locationId,
    toBucketId: m.to.bucketId,
    amountOut: m.amountOut,
    amountIn: m.amountIn,
    note: m.note ?? null,
    reversesId: m.reversesId ?? null,
    plannedId: links.plannedId ?? m.plannedId ?? null,
    plannedOn: links.plannedOn ?? m.plannedOn ?? null,
    loanId: links.loanId ?? m.loanId ?? null,
    loanRole: links.loanRole ?? m.loanRole ?? null,
    countId: links.countId ?? null,
    savedMovementId: links.shortcutId ?? null,
  });
}

/** Records one movement. Returns its id. */
export async function recordMovement(input: MovementInput): Promise<string> {
  const checker = await loadChecker();
  const m = buildMovement(checker, input);
  await transaction([movementInsert(checker.ctx, m, { shortcutId: input.shortcutId })]);
  return m.id;
}

async function reversalFor(checker: Checker, id: string, occurredOn: string): Promise<Movement> {
  const row = await db
    .select()
    .from(movement)
    .where(and(eq(movement.id, id), eq(movement.householdId, checker.ctx.householdId)))
    .get();
  if (!row) throw new RepoError('Unknown movement');
  if (row.reversesId) throw new RepoError('This movement already undoes another one');
  const already = await db.select({ id: movement.id }).from(movement).where(eq(movement.reversesId, id)).get();
  if (already) throw new RepoError('This movement has already been undone');
  const reversal = buildReversal(toCore(row), newId(), occurredOn);
  return buildMovement(
    checker,
    {
      occurredOn,
      from: reversal.from,
      to: reversal.to,
      amountOut: reversal.amountOut,
      amountIn: reversal.amountIn,
      note: reversal.note,
    },
    { reversesId: id, loanId: reversal.loanId, loanRole: reversal.loanRole },
    reversal.id,
  );
}

/** Undoes a movement by writing the same amounts going back. Returns the reversal's id. */
export async function reverseMovement(id: string, occurredOn: string): Promise<string> {
  const checker = await loadChecker();
  const reversal = await reversalFor(checker, id, occurredOn);
  await transaction([movementInsert(checker.ctx, reversal)]);
  return reversal.id;
}

/**
 * Saves an edit: a reversal of the old movement plus the new one, in one transaction. The new movement
 * keeps the old one's plan, loan and count links. Returns the new movement's id.
 */
export async function replaceMovement(id: string, input: MovementInput, occurredOn: string): Promise<string> {
  const checker = await loadChecker();
  const reversal = await reversalFor(checker, id, occurredOn);
  const old = await db.select().from(movement).where(eq(movement.id, id)).get();
  const links: MovementLinks = {
    plannedId: old?.plannedId,
    plannedOn: old?.plannedOn,
    loanId: old?.loanId,
    loanRole: old?.loanRole,
    countId: old?.countId,
  };
  const next = buildMovement(checker, input, links);
  await transaction([movementInsert(checker.ctx, reversal), movementInsert(checker.ctx, next, links)]);
  return next.id;
}

/** Movements, newest first, optionally only those touching one location or bucket. */
export async function listMovements(
  filter: { locationId?: string; bucketId?: string; limit?: number; offset?: number } = {},
) {
  const ctx = await requireContext();
  const conditions = [eq(movement.householdId, ctx.householdId)];
  if (filter.locationId) {
    conditions.push(
      or(eq(movement.fromLocationId, filter.locationId), eq(movement.toLocationId, filter.locationId)) as never,
    );
  }
  if (filter.bucketId) {
    conditions.push(or(eq(movement.fromBucketId, filter.bucketId), eq(movement.toBucketId, filter.bucketId)) as never);
  }
  return db
    .select()
    .from(movement)
    .where(and(...conditions))
    .orderBy(desc(movement.occurredOn), desc(movement.id))
    .limit(filter.limit ?? 200)
    .offset(filter.offset ?? 0)
    .all();
}

/** Movements tied to the given plans or loans, as `@sfa/core-v2` sees them. */
export async function loadLinkedMovements(ids: {
  plannedIds?: string[];
  loanIds?: string[];
  /** Movements by id, such as the ones a cover covers. */
  movementIds?: string[];
  /** Every movement into or out of these places (location and bucket), as a repeating cover needs. */
  places?: Pair[];
}): Promise<Movement[]> {
  const ctx = await requireContext();
  const parts = [];
  if (ids.plannedIds?.length) parts.push(inArray(movement.plannedId, ids.plannedIds));
  if (ids.loanIds?.length) parts.push(inArray(movement.loanId, ids.loanIds));
  if (ids.movementIds?.length) parts.push(inArray(movement.id, ids.movementIds));
  for (const p of ids.places ?? []) {
    parts.push(and(eq(movement.fromLocationId, p.locationId), eq(movement.fromBucketId, p.bucketId)));
    parts.push(and(eq(movement.toLocationId, p.locationId), eq(movement.toBucketId, p.bucketId)));
  }
  if (parts.length === 0) return [];
  // A reversal carries the loan id but not the plan id, so it is found through what it reverses.
  const rows = await db
    .select()
    .from(movement)
    .where(and(eq(movement.householdId, ctx.householdId), or(...parts)))
    .all();
  const reversals =
    rows.length === 0
      ? []
      : await db
          .select()
          .from(movement)
          .where(
            inArray(
              movement.reversesId,
              rows.map((r) => r.id),
            ),
          )
          .all();
  const seen = new Set<string>();
  return [...rows, ...reversals].filter((r) => !seen.has(r.id) && seen.add(r.id)).map(toCore);
}

export interface MovementDetail {
  movement: Row;
  /** The movement that undid this one, if any. */
  undoneBy: Row | null;
  /** The movement this one undoes, when it is a reversal. */
  undoes: Row | null;
  /** Whether it can still be undone or edited: an original movement that hasn't been undone. */
  canChange: boolean;
}

/** One movement, with what undid it or what it undoes. Only a live, original movement can be undone or edited. */
export async function getMovementDetail(id: string): Promise<MovementDetail> {
  const ctx = await requireContext();
  const row = await db.select().from(movement).where(eq(movement.id, id)).get();
  if (!row || row.householdId !== ctx.householdId) throw new RepoError('Unknown movement');
  const [undoneBy, undoes] = await Promise.all([
    db.select().from(movement).where(eq(movement.reversesId, id)).get(),
    row.reversesId
      ? db.select().from(movement).where(eq(movement.id, row.reversesId)).get()
      : Promise.resolve(undefined),
  ]);
  return { movement: row, undoneBy: undoneBy ?? null, undoes: undoes ?? null, canChange: !row.reversesId && !undoneBy };
}
