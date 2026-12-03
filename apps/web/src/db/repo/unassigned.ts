/**
 * Unassigned money (plan/weekly-spending.md, "Unassigned money"): unexpected inflows and
 * opening balances wait here until the user splits them between this period's spending money,
 * subsections and self-loans.
 */
import { buildAllocation, buildLoanRepayment, type IsoDate, today } from '@sfa/core';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import { db } from '@/db/client';
import { entry, entryLine, loan, location, vSubsectionBalance } from '@/db/schema';
import { RepoError, requireContext } from './context';
import { type DraftToWrite, writeEntries } from './entries';
import { checkRepaymentSplit } from './loans';
import { ensureCurrencyPools } from './pools';

const reversal = alias(entry, 'reversal');

/** The latest unexpected inflow in a currency, to say where the money came from. */
export async function getLatestInflow(currency: string) {
  const ctx = await requireContext();
  return db
    .select({
      entryId: entry.id,
      note: entry.note,
      occurredOn: entry.occurredOn,
      amountCents: entryLine.amountCents,
      locationName: location.name,
    })
    .from(entry)
    .innerJoin(entryLine, eq(entryLine.entryId, entry.id))
    .innerJoin(location, eq(location.id, entryLine.locationId))
    .leftJoin(reversal, eq(reversal.reversesEntryId, entry.id))
    .where(
      and(
        eq(entry.householdId, ctx.householdId),
        eq(entry.kind, 'income'),
        isNull(entry.incomeSourceId),
        isNull(reversal.id),
        eq(entryLine.currency, currency),
      ),
    )
    .orderBy(desc(entry.id))
    .limit(1)
    .get();
}

export interface AssignInput {
  currency: string;
  toSpendingCents?: number;
  topUps?: { subsectionId: string; amountCents: number }[];
  repayments?: { loanId: string; lenders: { subsectionId: string; amountCents: number }[] }[];
  occurredOn?: IsoDate;
}

/**
 * Moves money out of Unassigned in one transaction: one allocation into spending money and the
 * chosen subsections, and a loan repayment per self-loan (same currency).
 */
export async function assignUnassigned(input: AssignInput): Promise<string[]> {
  const ctx = await requireContext();
  const pools = await ensureCurrencyPools(input.currency, ctx.householdId);
  const occurredOn = input.occurredOn ?? today();
  const to = [
    ...(input.toSpendingCents ? [{ subsectionId: pools.remainderId, amountCents: input.toSpendingCents }] : []),
    ...(input.topUps ?? []),
  ].filter((t) => t.amountCents > 0);
  const drafts: DraftToWrite[] = [];
  if (to.length > 0) {
    drafts.push({
      suggestMoves: true,
      draft: buildAllocation({ occurredOn, currency: input.currency, fromSubsectionId: pools.unassignedId, to }),
    });
  }
  for (const r of input.repayments ?? []) {
    const lenders = r.lenders.filter((l) => l.amountCents > 0);
    if (lenders.length === 0) continue;
    const row = await db.select().from(loan).where(eq(loan.id, r.loanId)).get();
    if (!row || row.householdId !== ctx.householdId) throw new RepoError('Unknown self-loan');
    if (row.lenderCurrency !== input.currency) {
      throw new RepoError(`${row.name} is repaid in ${row.lenderCurrency}; that comes with Move money`);
    }
    await checkRepaymentSplit(row.id, lenders);
    drafts.push({
      draft: buildLoanRepayment({
        occurredOn,
        loanId: row.id,
        payer: {
          subsectionId: pools.unassignedId,
          currency: input.currency,
          amountCents: lenders.reduce((s, l) => s + l.amountCents, 0),
        },
        lenderCurrency: row.lenderCurrency,
        lenders,
      }),
    });
  }
  if (drafts.length === 0) throw new RepoError('Enter an amount to assign');
  const assigned =
    to.reduce((s, t) => s + t.amountCents, 0) +
    (input.repayments ?? []).reduce((s, r) => s + r.lenders.reduce((x, l) => x + Math.max(0, l.amountCents), 0), 0);
  const waiting = await db
    .select({ cents: vSubsectionBalance.balanceCents })
    .from(vSubsectionBalance)
    .where(eq(vSubsectionBalance.subsectionId, pools.unassignedId))
    .get();
  if (assigned > (waiting?.cents ?? 0)) throw new RepoError('That is more than is waiting in Unassigned');
  return writeEntries(drafts);
}
