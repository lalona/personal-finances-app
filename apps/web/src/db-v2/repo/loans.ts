/**
 * A loan is a real movement taken today plus planned repayments, tied together so the app can show
 * what's still owed. The money is gone from the lending bucket until it's repaid.
 */
import { newId } from '@sfa/core';
import { loanRemaining } from '@sfa/core-v2';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { db } from '@/db-v2/client';
import { loan } from '@/db-v2/schema';
import { assertName, RepoError, requireContext, transaction } from './context';
import { buildMovement, loadChecker, loadLinkedMovements, type MovementInput, movementInsert } from './movements';
import { type PlannedInput, plannedInsert } from './planned';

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
  /** Still owed, in the currency of the location the money was taken from. */
  remaining: number;
  currency: string;
}

/** Open loans (anything still owed) and what's left on each. */
export async function getLoans(options: { includeRepaid?: boolean } = {}): Promise<LoanSummary[]> {
  const ctx = await requireContext();
  const loans = await db
    .select()
    .from(loan)
    .where(and(eq(loan.householdId, ctx.householdId), isNull(loan.archivedAt)))
    .orderBy(asc(loan.id))
    .all();
  if (loans.length === 0) return [];
  const movements = await loadLinkedMovements({ loanIds: loans.map((l) => l.id) });
  const checker = await loadChecker();
  const result: LoanSummary[] = [];
  for (const l of loans) {
    const taken = movements.find((m) => m.loanId === l.id && m.loanRole === 'taken' && !m.reversesId);
    const currency = taken ? (checker.locations.get(taken.from.locationId)?.currency ?? '') : '';
    const remaining = loanRemaining(l.id, movements);
    if (remaining > 0 || options.includeRepaid) result.push({ id: l.id, name: l.name, remaining, currency });
  }
  return result;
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
