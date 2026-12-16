/**
 * Planned movements: reminders of movements you intend to make. Plans are not part of the ledger, so
 * they can be edited and archived. Recording an occurrence writes a real movement that points back at
 * the plan (`planned_id`, `planned_on`); undoing that movement makes the occurrence due again.
 */
import { addDays, newId } from '@sfa/core';
import {
  loanRemaining,
  type Occurrence,
  occurrences,
  type Pair,
  type PlannedException,
  type PlannedMovement,
} from '@sfa/core-v2';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { db } from '@/db-v2/client';
import { plannedException, plannedMovement } from '@/db-v2/schema';
import { assertDate, type Query, RepoError, requireContext, transaction } from './context';
import {
  buildMovement,
  type Checker,
  loadChecker,
  loadLinkedMovements,
  type MovementInput,
  movementInsert,
} from './movements';

export interface PlannedInput {
  from: Pair;
  to: Pair;
  /** In the from location's currency. */
  expectedAmount: number;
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
    archivedAt: row.archivedAt,
  };
}

/** Checks a plan's two sides as if it were a movement, then returns its insert. */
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
}

/** Every occurrence of every active plan up to `until`, with its status, by the date it shows on. */
export async function getOccurrences(until: string): Promise<ComingUp[]> {
  const ctx = await requireContext();
  const plans = await db
    .select()
    .from(plannedMovement)
    .where(and(eq(plannedMovement.householdId, ctx.householdId), isNull(plannedMovement.archivedAt)))
    .orderBy(asc(plannedMovement.firstOn))
    .all();
  if (plans.length === 0) return [];
  const loanIds = [...new Set(plans.map((p) => p.loanId).filter((id): id is string => id !== null))];
  const [exceptions, movements] = await Promise.all([
    db.select().from(plannedException).where(eq(plannedException.householdId, ctx.householdId)).all(),
    loadLinkedMovements({ plannedIds: plans.map((p) => p.id), loanIds }),
  ]);
  const coreExceptions: PlannedException[] = exceptions.map((e) => ({
    plannedId: e.plannedId,
    dueOn: e.dueOn,
    action: e.action,
    newOn: e.newOn,
    newAmount: e.newAmount,
  }));
  const result: ComingUp[] = [];
  for (const plan of plans) {
    const left = plan.loanId ? loanRemaining(plan.loanId, movements) : undefined;
    for (const o of occurrences(toCorePlan(plan), until, coreExceptions, movements, left)) result.push({ ...o, plan });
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
