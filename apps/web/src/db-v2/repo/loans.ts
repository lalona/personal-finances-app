/**
 * A loan is a real movement taken today plus planned repayments, tied together so the app can show
 * what's still owed. The money is gone from the lending bucket until it's repaid.
 */
import { addDays, newId, today as todayOn } from '@sfa/core';
import { liveMovements, loanRemaining, type Movement } from '@sfa/core-v2';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { db } from '@/db-v2/client';
import { loan } from '@/db-v2/schema';
import { assertName, RepoError, requireContext, transaction } from './context';
import { buildMovement, loadChecker, loadLinkedMovements, type MovementInput, movementInsert } from './movements';
import { type ComingUp, getOccurrences, type PlannedInput, plannedInsert } from './planned';

export interface LoanInput {
  name: string;
  note?: string | null;
  /** The money taken today. */
  taken: MovementInput;
  /** How it will be paid back; leave out to plan it later. */
  repayment?: PlannedInput;
}

/** Writes the loan, the taken movement and the repayment plan in one transaction. */
export async function createLoan(
  input: LoanInput,
): Promise<{ loanId: string; movementId: string; plannedId: string | null }> {
  const checker = await loadChecker();
  const loanId = newId();
  const links = { loanId, loanRole: 'taken' as const };
  const taken = buildMovement(checker, input.taken, links);
  const plannedId = input.repayment ? newId() : null;
  await transaction([
    db.insert(loan).values({
      id: loanId,
      householdId: checker.ctx.householdId,
      name: assertName(input.name, 'The loan'),
      note: input.note?.trim() || null,
    }),
    movementInsert(checker.ctx, taken, links),
    ...(input.repayment && plannedId ? [plannedInsert(checker, input.repayment, loanId, plannedId)] : []),
  ]);
  return { loanId, movementId: taken.id, plannedId };
}

export interface LoanSummary {
  id: string;
  name: string;
  note: string | null;
  /** Still owed, in the currency of the location the money was taken from. */
  remaining: number;
  currency: string;
  /** The movement that took the money (null only if it was undone). */
  taken: Movement | null;
  /** The next repayment still due, if one is planned. */
  next: ComingUp | null;
}

/**
 * Loans and what's left on each, oldest first: open ones only unless `includeRepaid`. A loan whose taken
 * movement was undone owes nothing and is left out too.
 */
export async function getLoans(options: { includeRepaid?: boolean; today?: string } = {}): Promise<LoanSummary[]> {
  const ctx = await requireContext();
  const loans = await db
    .select()
    .from(loan)
    .where(and(eq(loan.householdId, ctx.householdId), isNull(loan.archivedAt)))
    .orderBy(asc(loan.id))
    .all();
  if (loans.length === 0) return [];
  const today = options.today ?? todayOn();
  const [movements, checker, occurrences] = await Promise.all([
    loadLinkedMovements({ loanIds: loans.map((l) => l.id) }),
    loadChecker(),
    getOccurrences(addDays(today, 800)),
  ]);
  const live = liveMovements(movements);
  const result: LoanSummary[] = [];
  for (const l of loans) {
    const taken = live.find((m) => m.loanId === l.id && m.loanRole === 'taken') ?? null;
    const currency = taken ? (checker.locations.get(taken.from.locationId)?.currency ?? '') : '';
    const remaining = loanRemaining(l.id, movements);
    const next = occurrences.find((o) => o.plan.loanId === l.id && o.status === 'due') ?? null;
    if (remaining > 0 || options.includeRepaid) {
      result.push({ id: l.id, name: l.name, note: l.note, remaining, currency, taken, next });
    }
  }
  return result;
}

export interface LoanDetail extends LoanSummary {
  /** Repayments recorded so far (live ones), oldest first. */
  repayments: Movement[];
  /** Repayments still due, as Coming up shows them. */
  upcoming: ComingUp[];
}

/** One loan: what was taken, what's left, what was repaid and what's still planned. */
export async function getLoanDetail(id: string, today: string = todayOn()): Promise<LoanDetail> {
  const ctx = await requireContext();
  const row = await db.select().from(loan).where(eq(loan.id, id)).get();
  if (!row || row.householdId !== ctx.householdId) throw new RepoError('Unknown loan');
  const [summary] = (await getLoans({ includeRepaid: true, today })).filter((l) => l.id === id);
  const movements = await loadLinkedMovements({ loanIds: [id] });
  const occurrences = await getOccurrences(addDays(today, 800));
  return {
    ...(summary ?? {
      id,
      name: row.name,
      note: row.note,
      remaining: 0,
      currency: '',
      taken: null,
      next: null,
    }),
    repayments: liveMovements(movements)
      .filter((m) => m.loanRole === 'repayment')
      .sort((a, b) => a.occurredOn.localeCompare(b.occurredOn) || a.id.localeCompare(b.id)),
    upcoming: occurrences.filter((o) => o.plan.loanId === id && o.status === 'due'),
  };
}

/** What's still owed on one loan. */
export async function getLoanRemaining(loanId: string): Promise<number> {
  const ctx = await requireContext();
  const row = await db.select().from(loan).where(eq(loan.id, loanId)).get();
  if (!row || row.householdId !== ctx.householdId) throw new RepoError('Unknown loan');
  return loanRemaining(loanId, await loadLinkedMovements({ loanIds: [loanId] }));
}

/** A repayment made outside the plan (an extra payment). */
export async function repayLoan(loanId: string, input: MovementInput): Promise<string> {
  const checker = await loadChecker();
  const row = await db.select().from(loan).where(eq(loan.id, loanId)).get();
  if (!row || row.householdId !== checker.ctx.householdId) throw new RepoError('Unknown loan');
  const links = { loanId, loanRole: 'repayment' as const };
  const m = buildMovement(checker, input, links);
  await transaction([movementInsert(checker.ctx, m, links)]);
  return m.id;
}
