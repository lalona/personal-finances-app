/**
 * Planned movements: reminders of movements you intend to make. Plans are not part of the ledger, so
 * they can be edited and archived. Recording an occurrence writes a real movement that points back at
 * the plan (`planned_id`, `planned_on`); undoing that movement makes the occurrence due again.
 */
import { addDays, newId } from '@sfa/core';
import {
  type CoverProgress,
  coverOccurrence,
  coverProgress,
  loanRemaining,
  type Movement,
  type Occurrence,
  occurrences,
  type Pair,
  type PlannedException,
  type PlannedMovement,
  repeatingCoverOccurrences,
} from '@sfa/core-v2';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { db } from '@/db-v2/client';
import { movement, plannedCover, plannedException, plannedMovement } from '@/db-v2/schema';
import { assertDate, type Query, RepoError, requireContext, transaction } from './context';
import {
  buildMovement,
  type Checker,
  loadChecker,
  loadLinkedMovements,
  type MovementInput,
  movementInsert,
  toCore,
} from './movements';

export interface PlannedInput {
  from: Pair;
  to: Pair;
  /** In `expectedCurrency`. */
  expectedAmount: number;
  /**
   * The currency of the amount: the from location's (the default) or the to location's. Recording fills
   * in the side in this currency and leaves the other to type (M29).
   */
  expectedCurrency?: string;
  firstOn: string;
  repeat: PlannedMovement['repeat'];
  interval?: number;
  countLimit?: number | null;
  note?: string | null;
}

type PlanRow = typeof plannedMovement.$inferSelect;

function toCorePlan(row: PlanRow): PlannedMovement {
  return {
    id: row.id,
    from: { locationId: row.fromLocationId, bucketId: row.fromBucketId },
    to: { locationId: row.toLocationId, bucketId: row.toBucketId },
    expectedAmount: row.expectedAmount,
    firstOn: row.firstOn,
    repeat: row.repeat,
    interval: row.interval,
    count: row.countLimit,
    loanId: row.loanId,
    kind: row.kind,
    archivedAt: row.archivedAt,
  };
}

/** Checks a plan's two sides as if it were a movement, then returns its insert. */
/** A plan's currency: the one asked for, which must be the from or to location's; else the from one's. */
function planCurrency(checker: Checker, input: PlannedInput): string {
  const from = checker.locations.get(input.from.locationId)?.currency;
  const to = checker.locations.get(input.to.locationId)?.currency;
  if (!from) throw new RepoError('Unknown location');
  if (input.expectedCurrency === undefined) return from;
  if (input.expectedCurrency !== from && input.expectedCurrency !== to) {
    throw new RepoError('Plan the amount in the currency of where it comes from or where it goes');
  }
  return input.expectedCurrency;
}

export function plannedInsert(
  checker: Checker,
  input: PlannedInput,
  loanId: string | null = null,
  id = newId(),
): Query {
  assertDate(input.firstOn, 'The first date');
  const interval = input.interval ?? 1;
  if (!Number.isInteger(interval) || interval < 1) throw new RepoError('Repeat every must be 1 or more');
  // Same checks as a real movement; across currencies the arriving amount isn't known yet.
  buildMovement(checker, {
    occurredOn: input.firstOn,
    from: input.from,
    to: input.to,
    amountOut: input.expectedAmount,
  });
  return db.insert(plannedMovement).values({
    id,
    householdId: checker.ctx.householdId,
    expectedCurrency: planCurrency(checker, input),
    fromLocationId: input.from.locationId,
    fromBucketId: input.from.bucketId,
    toLocationId: input.to.locationId,
    toBucketId: input.to.bucketId,
    expectedAmount: input.expectedAmount,
    firstOn: input.firstOn,
    repeat: input.repeat,
    interval,
    countLimit: input.countLimit ?? null,
    loanId,
    note: input.note?.trim() || null,
  });
}

export async function createPlanned(input: PlannedInput): Promise<string> {
  const checker = await loadChecker();
  const id = newId();
  await transaction([plannedInsert(checker, input, null, id)]);
  return id;
}

/** Changes a plan. Occurrences already recorded stay as they were. */
export async function updatePlanned(id: string, input: PlannedInput): Promise<void> {
  const checker = await loadChecker();
  const row = await getPlan(id, checker.ctx.householdId);
  buildMovement(checker, {
    occurredOn: input.firstOn,
    from: input.from,
    to: input.to,
    amountOut: input.expectedAmount,
  });
  await db
    .update(plannedMovement)
    .set({
      fromLocationId: input.from.locationId,
      fromBucketId: input.from.bucketId,
      toLocationId: input.to.locationId,
      toBucketId: input.to.bucketId,
      expectedAmount: input.expectedAmount,
      firstOn: input.firstOn,
      repeat: input.repeat,
      interval: input.interval ?? 1,
      countLimit: input.countLimit ?? null,
      note: input.note?.trim() || null,
      expectedCurrency: planCurrency(checker, input),
    })
    .where(eq(plannedMovement.id, row.id));
}

export async function archivePlanned(id: string): Promise<void> {
  const ctx = await requireContext();
  await getPlan(id, ctx.householdId);
  await db.update(plannedMovement).set({ archivedAt: new Date().toISOString() }).where(eq(plannedMovement.id, id));
}

async function getPlan(id: string, householdId: string): Promise<PlanRow> {
  const row = await db.select().from(plannedMovement).where(eq(plannedMovement.id, id)).get();
  if (!row || row.householdId !== householdId) throw new RepoError('Unknown planned movement');
  return row;
}

/** Skips one occurrence (by the date the plan gives it). */
export async function skipOccurrence(plannedId: string, dueOn: string): Promise<void> {
  await setException(plannedId, dueOn, { action: 'skip', newOn: null, newAmount: null });
}

/** Moves one occurrence to another date, or expects another amount. */
export async function changeOccurrence(
  plannedId: string,
  dueOn: string,
  change: { newOn?: string | null; newAmount?: number | null },
): Promise<void> {
  if (change.newOn) assertDate(change.newOn, 'The new date');
  if (change.newAmount !== undefined && change.newAmount !== null && change.newAmount <= 0) {
    throw new RepoError('The amount must be more than zero');
  }
  await setException(plannedId, dueOn, {
    action: 'change',
    newOn: change.newOn ?? null,
    newAmount: change.newAmount ?? null,
  });
}

async function setException(
  plannedId: string,
  dueOn: string,
  values: { action: 'skip' | 'change'; newOn: string | null; newAmount: number | null },
): Promise<void> {
  const ctx = await requireContext();
  await getPlan(plannedId, ctx.householdId);
  assertDate(dueOn, 'The occurrence date');
  await db
    .insert(plannedException)
    .values({ householdId: ctx.householdId, plannedId, dueOn, ...values })
    .onConflictDoUpdate({ target: [plannedException.plannedId, plannedException.dueOn], set: values });
}

/** Puts a skipped or changed occurrence back as the plan gives it. */
export async function clearException(plannedId: string, dueOn: string): Promise<void> {
  await db
    .delete(plannedException)
    .where(and(eq(plannedException.plannedId, plannedId), eq(plannedException.dueOn, dueOn)));
}

export interface ComingUp extends Occurrence {
  plan: PlanRow;
  /** The currency of `expectedAmount`. */
  currency: string;
  /** A cover's progress and the movements it covers; a repeating cover's period start instead. */
  cover?: CoverProgress & { movementIds: string[]; periodStart?: string };
}

/** Every occurrence of every active plan up to `until`, with its status, by the date it shows on. */
export async function getOccurrences(until: string, options: { oneOffCoversOnly?: boolean } = {}): Promise<ComingUp[]> {
  const ctx = await requireContext();
  const plans = await db
    .select()
    .from(plannedMovement)
    .where(
      and(
        eq(plannedMovement.householdId, ctx.householdId),
        isNull(plannedMovement.archivedAt),
        options.oneOffCoversOnly
          ? and(eq(plannedMovement.kind, 'cover'), eq(plannedMovement.repeat, 'once'))
          : undefined,
      ),
    )
    .orderBy(asc(plannedMovement.firstOn))
    .all();
  if (plans.length === 0) return [];
  const loanIds = [...new Set(plans.map((p) => p.loanId).filter((id): id is string => id !== null))];
  const covers = plans.filter((p) => p.kind === 'cover');
  // Every cover link: a repeating cover leaves out what a one-off cover already covers.
  const links =
    covers.length === 0
      ? []
      : await db.select().from(plannedCover).where(eq(plannedCover.householdId, ctx.householdId)).all();
  const places = covers
    .filter((p) => p.repeat !== 'once')
    .map((p) => ({ locationId: p.toLocationId, bucketId: p.toBucketId }));
  const [exceptions, movements, checker] = await Promise.all([
    db.select().from(plannedException).where(eq(plannedException.householdId, ctx.householdId)).all(),
    loadLinkedMovements({
      plannedIds: plans.map((p) => p.id),
      loanIds,
      movementIds: links.map((l) => l.movementId),
      places,
    }),
    loadChecker(),
  ]);
  const coveredOnce = new Set(links.map((l) => l.movementId));
  const coreExceptions: PlannedException[] = exceptions.map((e) => ({
    plannedId: e.plannedId,
    dueOn: e.dueOn,
    action: e.action,
    newOn: e.newOn,
    newAmount: e.newAmount,
  }));
  const result: ComingUp[] = [];
  for (const plan of plans) {
    const currency =
      plan.expectedCurrency ??
      checker.locations.get(plan.kind === 'cover' ? plan.toLocationId : plan.fromLocationId)?.currency ??
      '';
    if (plan.kind === 'cover' && plan.repeat !== 'once') {
      for (const p of repeatingCoverOccurrences(toCorePlan(plan), until, coreExceptions, movements, coveredOnce)) {
        const { periodStart, total, recovered, ...o } = p;
        result.push({
          ...o,
          plan,
          currency,
          cover: { total, recovered, left: o.expectedAmount, movementIds: [], periodStart },
        });
      }
      continue;
    }
    if (plan.kind === 'cover') {
      if (plan.firstOn > until) continue;
      const movementIds = links.filter((l) => l.plannedId === plan.id).map((l) => l.movementId);
      const progress = coverProgress(toCorePlan(plan), new Set(movementIds), plan.coverAmount ?? 0, movements);
      const o = coverOccurrence(toCorePlan(plan), progress, coreExceptions);
      result.push({ ...o, plan, currency, cover: { ...progress, movementIds } });
      continue;
    }
    const left = plan.loanId ? loanRemaining(plan.loanId, movements) : undefined;
    // What's left on a loan is in the currency it was taken from; reminders in it expect no more than that.
    const taken = plan.loanId ? movements.find((m) => m.loanId === plan.loanId && m.loanRole === 'taken') : undefined;
    const loanCurrency = taken ? checker.locations.get(taken.from.locationId)?.currency : undefined;
    const inLoanCurrency = loanCurrency === undefined || loanCurrency === currency;
    for (const o of occurrences(toCorePlan(plan), until, coreExceptions, movements, left, inLoanCurrency)) {
      result.push({ ...o, plan, currency });
    }
  }
  return result.sort((a, b) => a.showOn.localeCompare(b.showOn) || a.plan.id.localeCompare(b.plan.id));
}

/** What's still due up to `until` (overdue ones included): Home's Coming up. */
export async function getComingUp(until: string): Promise<ComingUp[]> {
  return (await getOccurrences(until)).filter((o) => o.status === 'due' && o.showOn <= until);
}

/**
 * Records one occurrence with the real amounts. A plan that belongs to a loan writes a repayment.
 * Returns the movement's id.
 */
export async function recordOccurrence(plannedId: string, dueOn: string, input: MovementInput): Promise<string> {
  const checker = await loadChecker();
  const plan = await getPlan(plannedId, checker.ctx.householdId);
  const occurrence = (await getOccurrences(dueOn > input.occurredOn ? dueOn : input.occurredOn)).find(
    (o) => o.plannedId === plannedId && o.dueOn === dueOn,
  );
  if (!occurrence) throw new RepoError('That date isn’t an occurrence of this plan');
  if (occurrence.status === 'done') throw new RepoError('This occurrence is already recorded');
  const links = {
    plannedId,
    plannedOn: dueOn,
    loanId: plan.loanId,
    loanRole: plan.loanId ? ('repayment' as const) : null,
  };
  const m = buildMovement(checker, input, links);
  await transaction([movementInsert(checker.ctx, m, links)]);
  return m.id;
}

export interface CoverInput {
  /** Where the money goes back: the place it left. One of your locations. */
  place: Pair;
  /** Where it will come from. */
  source: Pair;
  dueOn: string;
  note?: string | null;
  /** The movements it covers (they must have left `place`). */
  movementIds?: string[];
  /** For a one-off cover with no movement: how much, in the place's currency. */
  amount?: number;
  /**
   * A repeating cover (M32): every week, month or year, what left the place in the period is put back by
   * its due date (`dueOn` is the first). Takes no movements or amount.
   */
  repeat?: 'once' | 'week' | 'month' | 'year';
  interval?: number;
}

/** Checks a cover, then returns its inserts: the plan and its links. */
async function coverInserts(checker: Checker, input: CoverInput, id: string, extra: Movement[] = []): Promise<Query[]> {
  assertDate(input.dueOn, 'The due date');
  const place = checker.locations.get(input.place.locationId);
  if (place?.owner !== 'mine') throw new RepoError('A cover puts money back into one of your locations');
  const repeating = input.repeat !== undefined && input.repeat !== 'once';
  if (repeating && (input.movementIds?.length || input.amount)) {
    throw new RepoError('A repeating cover covers everything that leaves the place; it takes no amount');
  }
  const ids = input.movementIds ?? [];
  const covered = await coveredMovements(checker.ctx.householdId, ids, extra);
  for (const m of covered) {
    if (m.from.locationId !== input.place.locationId || m.from.bucketId !== input.place.bucketId) {
      throw new RepoError('A cover puts money back where it left: pick movements from the same place');
    }
  }
  const total = covered.reduce((sum, m) => sum + m.amountOut, 0) + (input.amount ?? 0);
  if (!repeating && ids.length === 0 && !(input.amount && input.amount > 0))
    throw new RepoError('Enter how much to cover');
  // Same checks as a real movement from the source into the place; the source's amount isn't known yet.
  buildMovement(checker, {
    occurredOn: input.dueOn,
    from: input.source,
    to: input.place,
    amountOut: Math.max(total, 1),
  });
  return [
    db.insert(plannedMovement).values({
      id,
      householdId: checker.ctx.householdId,
      kind: 'cover',
      fromLocationId: input.source.locationId,
      fromBucketId: input.source.bucketId,
      toLocationId: input.place.locationId,
      toBucketId: input.place.bucketId,
      // A repeating cover's amount comes from each period; 1 only fills the column (it must be above 0).
      expectedAmount: repeating ? 1 : total,
      expectedCurrency: place.currency,
      coverAmount: !repeating && ids.length === 0 ? (input.amount ?? null) : null,
      firstOn: input.dueOn,
      repeat: input.repeat ?? 'once',
      interval: repeating ? (input.interval ?? 1) : 1,
      note: input.note?.trim() || null,
    }),
    ...ids.map((movementId) =>
      db.insert(plannedCover).values({ householdId: checker.ctx.householdId, plannedId: id, movementId }),
    ),
  ];
}

async function coveredMovements(householdId: string, ids: string[], extra: Movement[]): Promise<Movement[]> {
  const known = new Map(extra.map((m) => [m.id, m]));
  const missing = ids.filter((id) => !known.has(id));
  if (missing.length > 0) {
    const rows = await db.select().from(movement).where(inArray(movement.id, missing)).all();
    for (const r of rows) if (r.householdId === householdId) known.set(r.id, toCore(r));
  }
  return ids.map((id) => {
    const m = known.get(id);
    if (!m) throw new RepoError('Unknown movement');
    if (m.reversesId) throw new RepoError('An undo can’t be covered');
    return m;
  });
}

/** Makes a cover. Returns its id. */
export async function createCover(input: CoverInput): Promise<string> {
  const checker = await loadChecker();
  const id = newId();
  await transaction(await coverInserts(checker, input, id));
  return id;
}

/** Adds a movement to an open cover of the place it left. */
export async function addToCover(coverId: string, movementId: string): Promise<void> {
  const checker = await loadChecker();
  const plan = await getPlan(coverId, checker.ctx.householdId);
  if (plan.kind !== 'cover' || plan.archivedAt) throw new RepoError('That isn’t an open cover');
  const [m] = await coveredMovements(checker.ctx.householdId, [movementId], []);
  if (m?.from.locationId !== plan.toLocationId || m.from.bucketId !== plan.toBucketId) {
    throw new RepoError('A cover puts money back where it left: pick movements from the same place');
  }
  await db.insert(plannedCover).values({ householdId: checker.ctx.householdId, plannedId: coverId, movementId });
}

/**
 * Records a movement and covers it in one go: a new cover from `cover.source`, or added to `cover.addTo`.
 * Returns the movement's id.
 */
export async function recordMovementWithCover(
  input: MovementInput,
  cover: { addTo: string } | { source: Pair; dueOn: string; note?: string | null },
): Promise<string> {
  const checker = await loadChecker();
  const m = buildMovement(checker, input);
  const place = m.from;
  let rest: Query[];
  if ('addTo' in cover) {
    const plan = await getPlan(cover.addTo, checker.ctx.householdId);
    if (plan.kind !== 'cover' || plan.archivedAt) throw new RepoError('That isn’t an open cover');
    if (plan.toLocationId !== place.locationId || plan.toBucketId !== place.bucketId) {
      throw new RepoError('A cover puts money back where it left: pick movements from the same place');
    }
    rest = [
      db.insert(plannedCover).values({ householdId: checker.ctx.householdId, plannedId: plan.id, movementId: m.id }),
    ];
  } else {
    rest = await coverInserts(
      checker,
      { place, source: cover.source, dueOn: cover.dueOn, note: cover.note, movementIds: [m.id] },
      newId(),
      [m],
    );
  }
  await transaction([movementInsert(checker.ctx, m, { shortcutId: input.shortcutId }), ...rest]);
  return m.id;
}

/** The open covers of a place (still something left), soonest first: what a new movement can join. */
export async function getOpenCovers(place: Pair): Promise<ComingUp[]> {
  const all = await getOccurrences('9999-12-31', { oneOffCoversOnly: true });
  return all.filter(
    (o) =>
      o.plan.kind === 'cover' &&
      o.status !== 'done' &&
      o.plan.toLocationId === place.locationId &&
      o.plan.toBucketId === place.bucketId,
  );
}

/** The repeating cover of a place, if it has one: new movements from it are covered by themselves. */
export async function getRepeatingCover(place: Pair): Promise<PlanRow | null> {
  const ctx = await requireContext();
  const row = await db
    .select()
    .from(plannedMovement)
    .where(
      and(
        eq(plannedMovement.householdId, ctx.householdId),
        eq(plannedMovement.kind, 'cover'),
        isNull(plannedMovement.archivedAt),
        eq(plannedMovement.toLocationId, place.locationId),
        eq(plannedMovement.toBucketId, place.bucketId),
      ),
    )
    .all();
  return row.find((p) => p.repeat !== 'once') ?? null;
}

/** One plan, for its screens. */
export async function getPlanned(id: string): Promise<PlanRow> {
  const ctx = await requireContext();
  return getPlan(id, ctx.householdId);
}

/** One occurrence of a plan, with its status; null when the plan gives no such date. */
export async function getOccurrence(plannedId: string, dueOn: string): Promise<ComingUp | null> {
  assertDate(dueOn, 'The occurrence date');
  // Far enough ahead to include an occurrence moved to a later date.
  const all = await getOccurrences(addDays(dueOn, 400));
  return all.find((o) => o.plannedId === plannedId && o.dueOn === dueOn) ?? null;
}
