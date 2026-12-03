/**
 * The allocation loop: closing the spending period, then logging an income and splitting it.
 * Proposals are worked out on the screen with `proposeAllocation` from core; this file reads
 * what the screen needs and writes what was confirmed, each step in one transaction.
 */
import {
  buildAllocation,
  buildIncome,
  buildLoanRepayment,
  buildTransfer,
  cardTopUp,
  type EntryDraft,
  type IsoDate,
  newId,
  type Period,
  periodContaining,
  today,
  validateEntry,
} from '@sfa/core';
import { and, asc, desc, eq, isNull, lt, sql } from 'drizzle-orm';
import { db } from '@/db/client';
import { entry, loan, location, subsection } from '@/db/schema';
import { type Query, RepoError, requireContext, transaction } from './context';
import { checkLineTargets, type EntryExtra, entryInserts, loanClosedUpdate } from './entries';
import { checkRepaymentSplit, getLoanBalances } from './loans';
import { type AccountSummary, getAccounts } from './locations';
import { getPlanOverview, type IncomePlan, type PlanOverview } from './plan';
import { ensureCurrencyPools } from './pools';
import { getSpendingPeriod, type SpendingPeriod } from './spending';

/** Writes several entries (and any extra statements) in one transaction, in order. */
export async function writeEntries(
  drafts: { draft: EntryDraft; id?: string; extra?: EntryExtra }[],
  extra: Query[] = [],
): Promise<string[]> {
  const ctx = await requireContext();
  const ids: string[] = [];
  const queries: Query[] = [];
  const loans = new Set<string>();
  for (const { draft, id = newId(), extra: header } of drafts) {
    validateEntry(draft);
    await checkLineTargets(ctx, draft);
    queries.push(...entryInserts(ctx, draft, id, header));
    if (draft.loanId) loans.add(draft.loanId);
    ids.push(id);
  }
  await transaction([...queries, ...extra, ...[...loans].map(loanClosedUpdate)]);
  return ids;
}

export interface LoanRepaymentPlan {
  loanId: string;
  name: string;
  plannedCents: number;
  /** In the lender currency. */
  balanceCents: number;
  lenderCurrency: string;
  lenders: { subsectionId: string; name: string; principalCents: number; balanceCents: number }[];
  /**
   * Lent in another currency: the planned amount is set aside in the borrower subsection (an
   * allocation line), and repaid with Repay now, which converts it.
   */
  setAsideIn: { subsectionId: string; name: string } | null;
}

export interface AllocationSetup {
  plan: PlanOverview;
  income: IncomePlan;
  /** Accounts the income can land in. */
  locations: AccountSummary[];
  /** Planned repayments of open self-loans this income pays. */
  loans: LoanRepaymentPlan[];
  /** The spending period this allocation closes, when the income sets the spending week. */
  closing: SpendingPeriod | null;
}

export async function getAllocationSetup(incomeSourceId: string, on: IsoDate = today()): Promise<AllocationSetup> {
  const plan = await getPlanOverview(on);
  const income = plan.incomes.find((i) => i.source.id === incomeSourceId);
  if (!income) throw new RepoError('This income source is archived or does not exist');
  const currency = income.source.currency;
  const [accounts, balances, loanRows, subs] = await Promise.all([
    getAccounts(),
    getLoanBalances(),
    db.select().from(loan).where(isNull(loan.closedAt)).orderBy(asc(loan.id)).all(),
    db.select().from(subsection).all(),
  ]);
  const pools = plan.pools.find((p) => p.currency === currency);
  const nameOf = new Map(subs.map((s) => [s.id, s.name]));
  const loans: LoanRepaymentPlan[] = [];
  for (const row of loanRows) {
    const balance = balances.find((b) => b.loanId === row.id);
    const borrower = subs.find((s) => s.id === row.borrowerSubsectionId);
    if (!balance || balance.balanceCents <= 0 || !row.repayAmountCents || !borrower) continue;
    if (borrower.currency !== currency) continue;
    const cross = row.lenderCurrency !== currency;
    // Across currencies the money is set aside in the borrower; spending money can't hold it apart.
    if (cross && borrower.id === pools?.remainderId) continue;
    const paysIt =
      borrower.fundedByIncomeSourceId === incomeSourceId ||
      (borrower.id === pools?.remainderId && income.source.isSpendingPeriodSource);
    if (!paysIt) continue;
    loans.push({
      loanId: row.id,
      name: row.name,
      plannedCents: cross ? row.repayAmountCents : Math.min(row.repayAmountCents, balance.balanceCents),
      balanceCents: balance.balanceCents,
      lenderCurrency: row.lenderCurrency,
      lenders: balance.lenders
        .filter((l) => l.balanceCents > 0)
        .map((l) => ({
          subsectionId: l.subsectionId,
          name: nameOf.get(l.subsectionId) ?? '',
          principalCents: l.principalCents,
          balanceCents: l.balanceCents,
        })),
      setAsideIn: cross ? { subsectionId: borrower.id, name: borrower.name } : null,
    });
  }
  let closing: SpendingPeriod | null = null;
  if (income.source.isSpendingPeriodSource) {
    // The latest period that started before this one: a week with no paycheck in between
    // (skipped or missed) doesn't close anything, so the last started week is the one to close.
    const last = await db
      .select({ planningDate: entry.planningDate })
      .from(entry)
      .where(
        and(
          eq(entry.kind, 'income'),
          eq(entry.incomeSourceId, income.source.id),
          lt(entry.planningDate, income.nextPeriod.start),
          sql`NOT EXISTS (SELECT 1 FROM ${entry} AS r WHERE r.reverses_entry_id = ${entry.id})`,
        ),
      )
      .orderBy(desc(entry.planningDate))
      .limit(1)
      .get();
    const previous = last?.planningDate ? await getSpendingPeriod(currency, last.planningDate) : null;
    closing = previous?.started ? previous : null;
  }
  return {
    plan,
    income,
    locations: accounts.filter((a) => a.currency === currency && a.kind !== 'credit_card'),
    loans,
    closing,
  };
}

// ---------------------------------------------------------------------------
// Closing the spending period

export interface CardToTopUp {
  location: AccountSummary;
  suggestedCents: number;
}

/** Cards in a currency with what the week-close payment would top them back up to. */
export async function getCardTopUps(currency: string): Promise<CardToTopUp[]> {
  const accounts = await getAccounts();
  return accounts
    .filter((a) => a.currency === currency && a.kind === 'credit_card')
    .map((a) => ({ location: a, suggestedCents: cardTopUp(a.card?.prepayCents ?? null, a.balanceCents) }));
}

export interface CloseSpendingInput {
  currency: string;
  /** Leftover moved to a subsection (allocation from spending money). */
  moveTo?: { subsectionId: string; amountCents: number } | null;
  /** An overspend covered from a subsection or Unassigned (allocation into spending money). */
  coverFrom?: { subsectionId: string; amountCents: number } | null;
  /** The card payment: a transfer from an account to the card. */
  cardPayment?: { fromLocationId: string; toLocationId: string; amountCents: number } | null;
  occurredOn?: IsoDate;
}

/**
 * Step 1 of allocating the spending-period income: whatever was chosen for last period's
 * leftover or overspend, and the card payment. Written before the new income, so it counts in
 * the period it closes. Keeping the leftover, or taking an overspend from the new week, writes nothing.
 */
export async function closeSpendingPeriod(input: CloseSpendingInput): Promise<string[]> {
  const pools = await ensureCurrencyPools(input.currency);
  const occurredOn = input.occurredOn ?? today();
  const drafts: EntryDraft[] = [];
  if (input.moveTo && input.moveTo.amountCents > 0) {
    drafts.push(
      buildAllocation({
        occurredOn,
        currency: input.currency,
        fromSubsectionId: pools.remainderId,
        to: [input.moveTo],
        note: 'Week close: leftover',
      }),
    );
  }
  if (input.coverFrom && input.coverFrom.amountCents > 0) {
    drafts.push(
      buildAllocation({
        occurredOn,
        currency: input.currency,
        fromSubsectionId: input.coverFrom.subsectionId,
        to: [{ subsectionId: pools.remainderId, amountCents: input.coverFrom.amountCents }],
        note: 'Week close: overspend covered',
      }),
    );
  }
  if (input.cardPayment && input.cardPayment.amountCents > 0) {
    drafts.push(
      buildTransfer({
        occurredOn,
        currency: input.currency,
        ...input.cardPayment,
        note: 'Card payment',
      }),
    );
  }
  if (drafts.length === 0) return [];
  return writeEntries(drafts.map((draft) => ({ draft })));
}

// ---------------------------------------------------------------------------
// Logging and splitting an income

export interface AllocateIncomeInput {
  incomeSourceId: string;
  locationId: string;
  amountCents: number;
  occurredOn: IsoDate;
  planningDate: IsoDate;
  /** What each subsection gets. Zero amounts are left out. */
  lines: { subsectionId: string; amountCents: number }[];
  /** Planned self-loan repayments, paid out of this income (same currency). */
  repayments?: { loanId: string; lenders: { subsectionId: string; amountCents: number }[] }[];
  note?: string | null;
}

/**
 * Logs the income into spending money, then in the same transaction an allocation from
 * spending money into the subsections and any loan repayments, all pointing at the income.
 * What isn't allocated stays as this period's spending money.
 */
export async function allocateIncome(input: AllocateIncomeInput): Promise<{ incomeEntryId: string }> {
  const ctx = await requireContext();
  const source = (await getPlanOverview(input.occurredOn)).incomes.find((i) => i.source.id === input.incomeSourceId);
  if (!source) throw new RepoError('This income source is archived or does not exist');
  const currency = source.source.currency;
  const landing = await db.select().from(location).where(eq(location.id, input.locationId)).get();
  if (!landing || landing.householdId !== ctx.householdId) throw new RepoError('Choose where the money landed');
  if (landing.currency !== currency) throw new RepoError(`${source.source.name} lands in a ${currency} account`);
  const period: Period = periodContaining(source.source.cadence, source.source.anchorDate, input.planningDate);
  const pools = await ensureCurrencyPools(currency, ctx.householdId);
  const lines = input.lines.filter((l) => l.amountCents !== 0);
  const repayments = (input.repayments ?? []).filter((r) => r.lenders.some((l) => l.amountCents > 0));
  const allocated =
    lines.reduce((sum, l) => sum + l.amountCents, 0) +
    repayments.reduce((sum, r) => sum + r.lenders.reduce((s, l) => s + l.amountCents, 0), 0);
  if (allocated > input.amountCents) {
    throw new RepoError('You allocated more than was received');
  }

  const incomeId = newId();
  const drafts: { draft: EntryDraft; id?: string }[] = [
    {
      id: incomeId,
      draft: buildIncome({
        occurredOn: input.occurredOn,
        pools,
        locationId: input.locationId,
        amountCents: input.amountCents,
        incomeSourceId: input.incomeSourceId,
        planningDate: period.start,
        note: input.note ?? null,
      }),
    },
  ];
  // With nothing for the subsections (all kept for spending), the income alone starts the period.
  if (lines.length > 0) {
    drafts.push({
      draft: buildAllocation({
        occurredOn: input.occurredOn,
        currency,
        fromSubsectionId: pools.remainderId,
        to: lines,
        parentEntryId: incomeId,
        planningDate: period.start,
      }),
    });
  }
  for (const r of repayments) {
    const row = await db
      .select()
      .from(loan)
      .where(and(eq(loan.id, r.loanId), eq(loan.householdId, ctx.householdId)))
      .get();
    if (!row) throw new RepoError('Unknown self-loan');
    const lenders = r.lenders.filter((l) => l.amountCents > 0);
    await checkRepaymentSplit(row.id, lenders);
    drafts.push({
      draft: buildLoanRepayment({
        occurredOn: input.occurredOn,
        loanId: row.id,
        payer: {
          subsectionId: pools.remainderId,
          currency,
          amountCents: lenders.reduce((s, l) => s + l.amountCents, 0),
        },
        lenderCurrency: row.lenderCurrency,
        lenders,
        parentEntryId: incomeId,
        planningDate: period.start,
      }),
    });
  }
  await writeEntries(drafts);
  return { incomeEntryId: incomeId };
}
