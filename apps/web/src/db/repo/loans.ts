/**
 * Self-loans. A loan's balance is in the lender currency and equals what was lent minus what
 * has actually come back to the lenders (view `v_loan_balance`).
 */
import { buildLoanDraw, buildLoanRepayment, type Cadence, type IsoDate, type LoanConversion, newId } from '@sfa/core';
import { and, asc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { db } from '@/db/client';
import {
  entry,
  entryLine,
  incomeSource,
  loan,
  loanLender,
  subsection,
  vLoanBalance,
  vLoanLenderBalance,
  vSubsectionBalance,
} from '@/db/schema';
import { RepoError, requireContext, transaction } from './context';
import { checkLineTargets, entryInserts, loanClosedUpdate, writeEntry } from './entries';
import { loadPlacer } from './places';

async function subsectionsById(ids: string[]) {
  const rows = await db.select().from(subsection).where(inArray(subsection.id, ids)).all();
  return new Map(rows.map((r) => [r.id, r]));
}

export interface NewLoan {
  name: string;
  borrowerSubsectionId: string;
  lenders: { subsectionId: string; principalCents: number }[];
  occurredOn: IsoDate;
  /** Across currencies: where the money leaves from and arrives, and how much arrived. */
  conversion?: (LoanConversion & { receivedCents: number }) | null;
  repayAmountCents?: number | null;
  repayCadence?: Cadence | null;
  repayStartDate?: IsoDate | null;
  note?: string | null;
}

/** Creates a loan, its lenders and the `loan_draw` entry in one transaction. */
export async function createLoan(input: NewLoan): Promise<{ loanId: string; entryId: string }> {
  const ctx = await requireContext();
  const subs = await subsectionsById([input.borrowerSubsectionId, ...input.lenders.map((l) => l.subsectionId)]);
  const borrower = subs.get(input.borrowerSubsectionId);
  if (!borrower) throw new RepoError('Unknown borrower subsection');
  const lenderCurrencies = new Set(input.lenders.map((l) => subs.get(l.subsectionId)?.currency));
  const [lenderCurrency] = lenderCurrencies;
  if (lenderCurrencies.size !== 1 || !lenderCurrency) {
    throw new RepoError('All lenders must be known subsections in the same currency');
  }
  if (input.lenders.some((l) => l.subsectionId === borrower.id)) {
    throw new RepoError(`${borrower.name} can't lend to itself`);
  }
  if (new Set(input.lenders.map((l) => l.subsectionId)).size !== input.lenders.length) {
    throw new RepoError('Each subsection lends once per loan');
  }
  // Each lender must hold what it lends.
  const held = await db
    .select({ subsectionId: vSubsectionBalance.subsectionId, balanceCents: vSubsectionBalance.balanceCents })
    .from(vSubsectionBalance)
    .where(
      inArray(
        vSubsectionBalance.subsectionId,
        input.lenders.map((l) => l.subsectionId),
      ),
    )
    .all();
  for (const l of input.lenders) {
    const balance = held.find((h) => h.subsectionId === l.subsectionId)?.balanceCents ?? 0;
    if (!Number.isSafeInteger(l.principalCents) || l.principalCents <= 0) throw new RepoError('Enter what each lends');
    if (l.principalCents > balance) {
      const name = subs.get(l.subsectionId)?.name ?? 'A lender';
      throw new RepoError(`${name} holds less than it would lend`);
    }
  }
  const loanId = newId();
  const entryId = newId();
  const draft = (await loadPlacer(ctx)).place(
    buildLoanDraw({
      occurredOn: input.occurredOn,
      loanId,
      lenderCurrency,
      lenders: input.lenders.map((l) => ({ subsectionId: l.subsectionId, amountCents: l.principalCents })),
      borrower: { subsectionId: borrower.id, currency: borrower.currency },
      conversion: input.conversion ?? null,
      note: input.note ?? null,
    }),
  );
  await checkLineTargets(ctx, draft);
  await transaction([
    db.insert(loan).values({
      id: loanId,
      householdId: ctx.householdId,
      name: input.name,
      borrowerSubsectionId: borrower.id,
      lenderCurrency,
      repayAmountCents: input.repayAmountCents ?? null,
      repayCadence: input.repayCadence ?? null,
      repayStartDate: input.repayStartDate ?? null,
    }),
    db.insert(loanLender).values(
      input.lenders.map((l) => ({
        id: newId(),
        householdId: ctx.householdId,
        loanId,
        subsectionId: l.subsectionId,
        principalCents: l.principalCents,
      })),
    ),
    ...entryInserts(ctx, draft, entryId),
  ]);
  return { loanId, entryId };
}

export interface LoanRepayment {
  loanId: string;
  /** What was set aside, in the payer's currency. */
  amountCents: number;
  /** What each lender gets back, in the lender currency (after conversion, if any). */
  lenders: { subsectionId: string; amountCents: number }[];
  occurredOn: IsoDate;
  /** Defaults to the loan's borrower subsection. */
  payerSubsectionId?: string;
  conversion?: LoanConversion | null;
  parentEntryId?: string | null;
  planningDate?: IsoDate | null;
  note?: string | null;
}

/**
 * Checks a repayment's split: it goes only to the loan's lenders, and no lender gets back more
 * than it is still owed (lender currency). Used by every writer of `loan_repayment` entries.
 */
export async function checkRepaymentSplit(
  loanId: string,
  lenders: readonly { subsectionId: string; amountCents: number }[],
): Promise<void> {
  const owed = await db.select().from(vLoanLenderBalance).where(eq(vLoanLenderBalance.loanId, loanId)).all();
  for (const l of lenders) {
    const lender = owed.find((o) => o.subsectionId === l.subsectionId);
    if (!lender) throw new RepoError("A repayment can only go to the loan's lenders");
    if (!Number.isSafeInteger(l.amountCents) || l.amountCents < 0)
      throw new RepoError('Enter what each lender gets back');
    if (l.amountCents > lender.balanceCents) throw new RepoError('No lender gets back more than it is owed');
  }
}

/** Writes a `loan_repayment` entry and closes the loan when its balance reaches zero. */
export async function repayLoan(input: LoanRepayment): Promise<string> {
  const row = await db.select().from(loan).where(eq(loan.id, input.loanId)).get();
  if (!row) throw new RepoError(`Unknown loan ${input.loanId}`);
  await checkRepaymentSplit(row.id, input.lenders);
  const payerId = input.payerSubsectionId ?? row.borrowerSubsectionId;
  const payer = (await subsectionsById([payerId])).get(payerId);
  if (!payer) throw new RepoError('Unknown payer subsection');
  return writeEntry(
    buildLoanRepayment({
      occurredOn: input.occurredOn,
      loanId: row.id,
      payer: { subsectionId: payer.id, currency: payer.currency, amountCents: input.amountCents },
      lenderCurrency: row.lenderCurrency,
      lenders: input.lenders,
      conversion: input.conversion ?? null,
      parentEntryId: input.parentEntryId ?? null,
      planningDate: input.planningDate ?? null,
      note: input.note ?? null,
    }),
  );
}

export interface LoanBalance {
  loanId: string;
  name: string;
  lenderCurrency: string;
  principalCents: number;
  balanceCents: number;
  closedAt: string | null;
  lenders: { subsectionId: string; principalCents: number; repaidCents: number; balanceCents: number }[];
}

/** Every loan with its balance per lender and in total (lender currency). */
export async function getLoanBalances(filter: { includeClosed?: boolean } = {}): Promise<LoanBalance[]> {
  const ctx = await requireContext();
  const loans = await db
    .select({
      loanId: loan.id,
      name: loan.name,
      closedAt: loan.closedAt,
      lenderCurrency: vLoanBalance.lenderCurrency,
      principalCents: vLoanBalance.principalCents,
      balanceCents: vLoanBalance.balanceCents,
    })
    .from(loan)
    .innerJoin(vLoanBalance, eq(vLoanBalance.loanId, loan.id))
    .where(eq(loan.householdId, ctx.householdId))
    .orderBy(asc(loan.id))
    .all();
  const lenders = await db
    .select()
    .from(vLoanLenderBalance)
    .where(eq(vLoanLenderBalance.householdId, ctx.householdId))
    .orderBy(asc(vLoanLenderBalance.loanLenderId))
    .all();
  return loans
    .filter((l) => filter.includeClosed || l.closedAt === null)
    .map((l) => ({
      ...l,
      lenders: lenders
        .filter((x) => x.loanId === l.loanId)
        .map(({ subsectionId, principalCents, repaidCents, balanceCents }) => ({
          subsectionId,
          principalCents,
          repaidCents,
          balanceCents,
        })),
    }));
}

/** Re-checks `closed_at` against the balance (e.g. after a correction). */
export async function refreshLoanClosed(loanId: string): Promise<void> {
  await transaction([loanClosedUpdate(loanId)]);
}

export interface LoanEvent {
  entryId: string;
  kind: 'loan_draw' | 'loan_repayment';
  occurredOn: IsoDate;
  /** Lent (draw) or received back (repayment), in the lender currency. */
  lenderCents: number;
  /** What the borrower got (draw) or what was set aside to pay (repayment), in its currency. */
  otherCents: number;
  otherCurrency: string;
  otherName: string;
}

export interface LoanDetail extends LoanBalance {
  borrower: { id: string; name: string; currency: string; role: string };
  lenders: (LoanBalance['lenders'][number] & { name: string })[];
  repayAmountCents: number | null;
  repayCadence: Cadence | null;
  repayStartDate: IsoDate | null;
  /** The income source that funds the borrower, which proposes the repayments. */
  fundedBy: { id: string; name: string } | null;
  /** Draws and repayments, newest first; undone ones are left out. */
  history: LoanEvent[];
}

const notReversed = sql`NOT EXISTS (SELECT 1 FROM ${entry} AS r WHERE r.reverses_entry_id = ${entry.id})`;

/** Every loan with its people, plan and history, for the Self-loans screens. */
export async function getLoanDetails(
  filter: { includeClosed?: boolean } = { includeClosed: true },
): Promise<LoanDetail[]> {
  const ctx = await requireContext();
  const balances = await getLoanBalances(filter);
  if (balances.length === 0) return [];
  const ids = balances.map((b) => b.loanId);
  const [rows, subs, sources, lines] = await Promise.all([
    db.select().from(loan).where(inArray(loan.id, ids)).all(),
    db.select().from(subsection).where(eq(subsection.householdId, ctx.householdId)).all(),
    db.select().from(incomeSource).where(eq(incomeSource.householdId, ctx.householdId)).all(),
    db
      .select({
        entryId: entry.id,
        kind: entry.kind,
        loanId: entry.loanId,
        occurredOn: entry.occurredOn,
        subsectionId: entryLine.subsectionId,
        currency: entryLine.currency,
        amountCents: entryLine.amountCents,
      })
      .from(entry)
      .innerJoin(entryLine, eq(entryLine.entryId, entry.id))
      .where(and(inArray(entry.loanId, ids), isNotNull(entryLine.subsectionId), notReversed))
      .orderBy(asc(entry.id))
      .all(),
  ]);
  const subOf = new Map(subs.map((s) => [s.id, s]));
  return balances.map((b) => {
    const row = rows.find((r) => r.id === b.loanId);
    const borrower = subOf.get(row?.borrowerSubsectionId ?? '');
    const lenderIds = new Set(b.lenders.map((l) => l.subsectionId));
    const events = new Map<string, LoanEvent>();
    for (const line of lines.filter((l) => l.loanId === b.loanId)) {
      if (line.kind !== 'loan_draw' && line.kind !== 'loan_repayment') continue;
      const event = events.get(line.entryId) ?? {
        entryId: line.entryId,
        kind: line.kind,
        occurredOn: line.occurredOn,
        lenderCents: 0,
        otherCents: 0,
        otherCurrency: '',
        otherName: '',
      };
      if (lenderIds.has(line.subsectionId as string)) event.lenderCents += Math.abs(line.amountCents);
      else {
        event.otherCents += Math.abs(line.amountCents);
        event.otherCurrency = line.currency;
        event.otherName = subOf.get(line.subsectionId as string)?.name ?? '';
      }
      events.set(line.entryId, event);
    }
    const source = borrower?.fundedByIncomeSourceId
      ? sources.find((s) => s.id === borrower.fundedByIncomeSourceId)
      : undefined;
    return {
      ...b,
      borrower: {
        id: borrower?.id ?? '',
        name: borrower?.name ?? '',
        currency: borrower?.currency ?? b.lenderCurrency,
        role: borrower?.role ?? '',
      },
      lenders: b.lenders.map((l) => ({ ...l, name: subOf.get(l.subsectionId)?.name ?? '' })),
      repayAmountCents: row?.repayAmountCents ?? null,
      repayCadence: row?.repayCadence ?? null,
      repayStartDate: row?.repayStartDate ?? null,
      fundedBy: source ? { id: source.id, name: source.name } : null,
      history: [...events.values()].reverse(),
    };
  });
}

/** Changes how a loan is paid back. A null amount means "repay when you can". */
export async function updateLoanPlan(
  loanId: string,
  plan: { repayAmountCents: number | null; repayCadence?: Cadence | null; repayStartDate?: IsoDate | null },
): Promise<void> {
  const ctx = await requireContext();
  const row = await db.select().from(loan).where(eq(loan.id, loanId)).get();
  if (!row || row.householdId !== ctx.householdId) throw new RepoError('Unknown self-loan');
  if (plan.repayAmountCents !== null && (!Number.isSafeInteger(plan.repayAmountCents) || plan.repayAmountCents <= 0)) {
    throw new RepoError('Enter a repayment, like 50.00');
  }
  await transaction([
    db
      .update(loan)
      .set({
        repayAmountCents: plan.repayAmountCents,
        repayCadence: plan.repayAmountCents === null ? null : (plan.repayCadence ?? row.repayCadence ?? 'weekly'),
        repayStartDate: plan.repayAmountCents === null ? null : (plan.repayStartDate ?? row.repayStartDate),
      })
      .where(eq(loan.id, loanId)),
  ]);
}
