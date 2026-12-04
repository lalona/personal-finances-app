/**
 * The ledger: every movement of money is one entry with two or more lines. Each line moves
 * money in (+) or out (−) of either a subsection (where money is planned) or a location (where
 * it physically sits). See plan/data-model.md, "The ledger".
 *
 * These functions build entries for each kind and validate them. They never touch a database:
 * the caller (apps/web/src/db/repo) assigns IDs and writes the result in one transaction.
 *
 * Builders take positive amounts and apply the signs themselves.
 */
import { type IsoDate, isIsoDate } from './date';
import { type CurrencyCode, splitByWeights } from './money';
import { impliedRate } from './rate';

export const ENTRY_KINDS = [
  'income',
  'allocation',
  'expense',
  'transfer',
  'conversion',
  'loan_draw',
  'loan_repayment',
  'adjustment',
  'opening_balance',
  'reversal',
  'placement',
] as const;

export type EntryKind = (typeof ENTRY_KINDS)[number];

/**
 * One movement. Exactly one of `subsectionId` or `locationId` is set.
 *
 * A subsection line also says which account its money is in (`heldLocationId`, see
 * plan/money-locations.md). Builders leave it unset; the repository fills it in with
 * `placeEntry` once the household's money has been placed. Location lines never have it.
 *
 * When the money was paid or converted from another currency, `origAmountCents` and
 * `origCurrency` hold the amount in that currency and `rateE8` the rate actually used, as
 * units of the line's `currency` per one unit of `origCurrency`.
 */
export interface LineDraft {
  subsectionId: string | null;
  locationId: string | null;
  currency: CurrencyCode;
  amountCents: number;
  origAmountCents: number | null;
  origCurrency: CurrencyCode | null;
  rateE8: number | null;
  /** Subsection lines: the account the money is in. Unset or null = not placed. */
  heldLocationId?: string | null;
}

/** An entry ready to be written, without IDs, household or timestamps. */
export interface EntryDraft {
  kind: EntryKind;
  /** When it happened. For income, the received date. */
  occurredOn: IsoDate;
  /** Income and allocations only: the planning period the cadence assigns it to. */
  planningDate: IsoDate | null;
  incomeSourceId: string | null;
  parentEntryId: string | null;
  lineItemId: string | null;
  loanId: string | null;
  reconciliationId: string | null;
  reversesEntryId: string | null;
  spendingCategoryId: string | null;
  note: string | null;
  lines: LineDraft[];
}

/** The two system subsections every currency has: spending money and Unassigned. */
export interface CurrencyPools {
  currency: CurrencyCode;
  /** The `remainder` subsection ("spending money" in the UI). */
  remainderId: string;
  /** The `unassigned` subsection. */
  unassignedId: string;
}

export class LedgerError extends Error {
  override name = 'LedgerError';
}

// ---------------------------------------------------------------------------
// Line helpers

type Orig = Pick<LineDraft, 'origAmountCents' | 'origCurrency' | 'rateE8'>;
const NO_ORIG: Orig = { origAmountCents: null, origCurrency: null, rateE8: null };

export function subsectionLine(
  subsectionId: string,
  currency: CurrencyCode,
  amountCents: number,
  orig = NO_ORIG,
): LineDraft {
  return { subsectionId, locationId: null, currency, amountCents, ...orig };
}

export function locationLine(
  locationId: string,
  currency: CurrencyCode,
  amountCents: number,
  orig = NO_ORIG,
): LineDraft {
  return { subsectionId: null, locationId, currency, amountCents, ...orig };
}

function draft(kind: EntryKind, occurredOn: IsoDate, lines: LineDraft[], extra: Partial<EntryDraft> = {}): EntryDraft {
  const entry: EntryDraft = {
    kind,
    occurredOn,
    planningDate: null,
    incomeSourceId: null,
    parentEntryId: null,
    lineItemId: null,
    loanId: null,
    reconciliationId: null,
    reversesEntryId: null,
    spendingCategoryId: null,
    note: null,
    ...extra,
    lines,
  };
  validateEntry(entry);
  return entry;
}

function positive(amount: number, what: string): number {
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new LedgerError(`${what} must be a positive whole number of cents, got ${amount}`);
  }
  return amount;
}

function nonZero(amount: number, what: string): number {
  if (!Number.isSafeInteger(amount) || amount === 0) {
    throw new LedgerError(`${what} must be a non-zero whole number of cents, got ${amount}`);
  }
  return amount;
}

function total(amounts: readonly { amountCents: number }[]): number {
  return amounts.reduce((sum, a) => sum + a.amountCents, 0);
}

/** Drops zero amounts and rejects negative ones and duplicate targets. */
function parts<T extends { amountCents: number }>(items: readonly T[], key: (item: T) => string, what: string): T[] {
  const seen = new Set<string>();
  const kept: T[] = [];
  for (const item of items) {
    if (!Number.isSafeInteger(item.amountCents) || item.amountCents < 0) {
      throw new LedgerError(`${what} amounts must be zero or more whole cents, got ${item.amountCents}`);
    }
    if (seen.has(key(item))) throw new LedgerError(`${what} lists ${key(item)} more than once`);
    seen.add(key(item));
    if (item.amountCents > 0) kept.push(item);
  }
  if (kept.length === 0) throw new LedgerError(`${what} needs at least one non-zero amount`);
  return kept;
}

interface Common {
  occurredOn: IsoDate;
  note?: string | null;
}

// ---------------------------------------------------------------------------
// Builders, one per entry kind

/**
 * Money received. With an income source it lands in that currency's spending money
 * (remainder); without one it is an unexpected inflow and lands in Unassigned.
 */
export function buildIncome(
  input: Common & {
    pools: CurrencyPools;
    locationId: string;
    amountCents: number;
    /** NULL or omitted = an unexpected inflow. */
    incomeSourceId?: string | null;
    /** The period the cadence assigns it to. Defaults to the received date for an income source. */
    planningDate?: IsoDate | null;
  },
): EntryDraft {
  const amount = positive(input.amountCents, 'Income');
  const { pools } = input;
  const sourceId = input.incomeSourceId ?? null;
  const pool = sourceId ? pools.remainderId : pools.unassignedId;
  return draft(
    'income',
    input.occurredOn,
    [subsectionLine(pool, pools.currency, amount), locationLine(input.locationId, pools.currency, amount)],
    {
      incomeSourceId: sourceId,
      planningDate: input.planningDate ?? (sourceId ? input.occurredOn : null),
      note: input.note ?? null,
    },
  );
}

/**
 * Moves planned money between subsections of one currency: from spending money (or
 * Unassigned) into the subsections an income funds, closing a week (leftover to a goal), or
 * covering an overspent subsection. Zero amounts are left out.
 */
export function buildAllocation(
  input: Common & {
    currency: CurrencyCode;
    fromSubsectionId: string;
    to: readonly { subsectionId: string; amountCents: number }[];
    /** The income this allocation splits up. */
    parentEntryId?: string | null;
    planningDate?: IsoDate | null;
  },
): EntryDraft {
  const to = parts(input.to, (t) => t.subsectionId, 'Allocation');
  if (to.some((t) => t.subsectionId === input.fromSubsectionId)) {
    throw new LedgerError('An allocation cannot move money into the subsection it comes from');
  }
  return draft(
    'allocation',
    input.occurredOn,
    [
      subsectionLine(input.fromSubsectionId, input.currency, -total(to)),
      ...to.map((t) => subsectionLine(t.subsectionId, input.currency, t.amountCents)),
    ],
    {
      parentEntryId: input.parentEntryId ?? null,
      planningDate: input.planningDate ?? null,
      note: input.note ?? null,
    },
  );
}

/**
 * M15: moves money from one subsection (or pool) to another inside one account: an `allocation`
 * whose two lines are both held in that account, so the account's balance can't change. Before
 * the household is placed `heldLocationId` is null and the lines stay unplaced.
 */
export function buildSubsectionMove(
  input: Common & {
    currency: CurrencyCode;
    fromSubsectionId: string;
    toSubsectionId: string;
    amountCents: number;
    heldLocationId: string | null;
  },
): EntryDraft {
  if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0) {
    throw new LedgerError('Move an amount above zero');
  }
  const moved = buildAllocation({
    occurredOn: input.occurredOn,
    currency: input.currency,
    fromSubsectionId: input.fromSubsectionId,
    to: [{ subsectionId: input.toSubsectionId, amountCents: input.amountCents }],
    note: input.note ?? null,
  });
  return input.heldLocationId === null
    ? moved
    : { ...moved, lines: moved.lines.map((l) => ({ ...l, heldLocationId: input.heldLocationId })) };
}

/** What a bill or spend cost in the currency it was charged in, when that differs. */
export interface OriginalAmount {
  amountCents: number;
  currency: CurrencyCode;
}

/** Spreads an original amount over lines in proportion to their amounts, with the implied rate. */
function originals(lineAmounts: readonly number[], currency: CurrencyCode, original: OriginalAmount): Orig[] {
  positive(original.amountCents, 'Original amount');
  if (original.currency === currency) {
    throw new LedgerError('The original amount must be in a different currency than the payment');
  }
  const sum = lineAmounts.reduce((a, b) => a + b, 0);
  const rate = impliedRate(original.amountCents, original.currency, sum, currency);
  const split = splitByWeights(original.amountCents, lineAmounts);
  return split.map((amount) => ({ origAmountCents: amount, origCurrency: original.currency, rateE8: rate }));
}

/**
 * Money paid out: the paying subsection(s) and the paying location(s) both go down. Split
 * funding is several subsections or locations in one entry. A bill charged in another
 * currency keeps that original amount and the implied rate on its lines.
 */
export function buildExpense(
  input: Common & {
    currency: CurrencyCode;
    from: readonly { subsectionId: string; amountCents: number }[];
    paidWith: readonly { locationId: string; amountCents: number }[];
    /** Which bill was paid, for estimate vs. actual. */
    lineItemId?: string | null;
    /** A spend from spending money can carry a label (Gas, Groceries…). */
    spendingCategoryId?: string | null;
    original?: OriginalAmount | null;
  },
): EntryDraft {
  const from = parts(input.from, (f) => f.subsectionId, 'Expense');
  const paidWith = parts(input.paidWith, (p) => p.locationId, 'Expense payment');
  if (total(from) !== total(paidWith)) {
    throw new LedgerError(`Expense does not balance: subsections ${total(from)} vs locations ${total(paidWith)}`);
  }
  const fromOrig = input.original
    ? originals(
        from.map((f) => f.amountCents),
        input.currency,
        input.original,
      )
    : [];
  const paidOrig = input.original
    ? originals(
        paidWith.map((p) => p.amountCents),
        input.currency,
        input.original,
      )
    : [];
  return draft(
    'expense',
    input.occurredOn,
    [
      ...from.map((f, i) => subsectionLine(f.subsectionId, input.currency, -f.amountCents, negateOrig(fromOrig[i]))),
      ...paidWith.map((p, i) => locationLine(p.locationId, input.currency, -p.amountCents, negateOrig(paidOrig[i]))),
    ],
    {
      lineItemId: input.lineItemId ?? null,
      spendingCategoryId: input.spendingCategoryId ?? null,
      note: input.note ?? null,
    },
  );
}

function negateOrig(orig: Orig | undefined): Orig {
  if (!orig || orig.origAmountCents === null) return NO_ORIG;
  return { ...orig, origAmountCents: -orig.origAmountCents };
}

/** A spend from spending money: no subsection is chosen, it comes out of the remainder. */
export function buildSpend(
  input: Common & {
    pools: CurrencyPools;
    locationId: string;
    amountCents: number;
    spendingCategoryId?: string | null;
    original?: OriginalAmount | null;
  },
): EntryDraft {
  return buildExpense({
    occurredOn: input.occurredOn,
    note: input.note ?? null,
    currency: input.pools.currency,
    from: [{ subsectionId: input.pools.remainderId, amountCents: input.amountCents }],
    paidWith: [{ locationId: input.locationId, amountCents: input.amountCents }],
    spendingCategoryId: input.spendingCategoryId ?? null,
    original: input.original ?? null,
  });
}

/** Whose money moves in a transfer: that subsection's share leaves one account and arrives in the other. */
export interface TransferPart {
  subsectionId: string;
  amountCents: number;
}

/**
 * Moves money between two locations of the same currency (paying a card, withdrawing cash).
 * Once money is placed, `parts` says whose money moves: each subsection's share in the from
 * account goes down and its share in the to account goes up by the same amount, so subsection
 * balances don't change. The parts must add up to the amount.
 */
export function buildTransfer(
  input: Common & {
    currency: CurrencyCode;
    fromLocationId: string;
    toLocationId: string;
    amountCents: number;
    parts?: readonly TransferPart[] | null;
  },
): EntryDraft {
  const amount = positive(input.amountCents, 'Transfer');
  if (input.fromLocationId === input.toLocationId) throw new LedgerError('A transfer needs two different locations');
  const lines = [
    locationLine(input.fromLocationId, input.currency, -amount),
    locationLine(input.toLocationId, input.currency, amount),
  ];
  if (input.parts && input.parts.length > 0) {
    const parts_ = parts(input.parts, (p) => p.subsectionId, 'Transfer');
    if (total(parts_) !== amount) {
      throw new LedgerError(`Whose money moves (${total(parts_)}) must add up to the amount moved (${amount})`);
    }
    for (const p of parts_) {
      lines.push(
        { ...subsectionLine(p.subsectionId, input.currency, -p.amountCents), heldLocationId: input.fromLocationId },
        { ...subsectionLine(p.subsectionId, input.currency, p.amountCents), heldLocationId: input.toLocationId },
      );
    }
  }
  return draft('transfer', input.occurredOn, lines, { note: input.note ?? null });
}

/** One side of a currency conversion: the planned money and the physical money that move. */
export interface ConversionSide {
  subsectionId: string;
  locationId: string;
  currency: CurrencyCode;
  amountCents: number;
}

/**
 * Converts money between currencies. Both the planned money (subsection or Unassigned) and the
 * physical money (location) move; the receiving lines carry the actual rate.
 */
export function buildConversion(input: Common & { from: ConversionSide; to: ConversionSide }): EntryDraft {
  const { from, to } = input;
  if (from.currency === to.currency) throw new LedgerError('A conversion needs two different currencies');
  const fromAmount = positive(from.amountCents, 'Amount converted');
  const toAmount = positive(to.amountCents, 'Amount received');
  const orig: Orig = {
    origAmountCents: fromAmount,
    origCurrency: from.currency,
    rateE8: impliedRate(fromAmount, from.currency, toAmount, to.currency),
  };
  return draft(
    'conversion',
    input.occurredOn,
    [
      subsectionLine(from.subsectionId, from.currency, -fromAmount),
      locationLine(from.locationId, from.currency, -fromAmount),
      subsectionLine(to.subsectionId, to.currency, toAmount, orig),
      locationLine(to.locationId, to.currency, toAmount, orig),
    ],
    { note: input.note ?? null },
  );
}

/** When a loan crosses currencies, the money also moves between these locations. */
export interface LoanConversion {
  /** Location in the currency the money leaves from. */
  fromLocationId: string;
  /** Location in the currency the money arrives in. */
  toLocationId: string;
}

/**
 * Borrowing from one or more lender subsections. Across currencies it is also a conversion:
 * `receivedCents` is what the borrower got, in its own currency.
 */
export function buildLoanDraw(
  input: Common & {
    loanId: string;
    lenderCurrency: CurrencyCode;
    lenders: readonly { subsectionId: string; amountCents: number }[];
    borrower: { subsectionId: string; currency: CurrencyCode };
    conversion?: (LoanConversion & { receivedCents: number }) | null;
  },
): EntryDraft {
  const lenders = parts(input.lenders, (l) => l.subsectionId, 'Loan');
  const lent = total(lenders);
  const lenderLines = lenders.map((l) => subsectionLine(l.subsectionId, input.lenderCurrency, -l.amountCents));
  const extra = { loanId: input.loanId, note: input.note ?? null };
  const { borrower, conversion } = input;

  if (borrower.currency === input.lenderCurrency) {
    if (conversion) throw new LedgerError('A loan in one currency has no conversion');
    return draft(
      'loan_draw',
      input.occurredOn,
      [...lenderLines, subsectionLine(borrower.subsectionId, borrower.currency, lent)],
      extra,
    );
  }
  if (!conversion) throw new LedgerError('A loan across currencies needs the locations and the amount received');
  const received = positive(conversion.receivedCents, 'Amount received');
  const orig: Orig = {
    origAmountCents: lent,
    origCurrency: input.lenderCurrency,
    rateE8: impliedRate(lent, input.lenderCurrency, received, borrower.currency),
  };
  return draft(
    'loan_draw',
    input.occurredOn,
    [
      ...lenderLines,
      locationLine(conversion.fromLocationId, input.lenderCurrency, -lent),
      subsectionLine(borrower.subsectionId, borrower.currency, received, orig),
      locationLine(conversion.toLocationId, borrower.currency, received, orig),
    ],
    extra,
  );
}

/**
 * Paying back a self-loan. `payer.amountCents` is what was set aside, in the payer's currency;
 * each lender's `amountCents` is what it gets back, in the lender currency. Across currencies,
 * the lender amounts are what actually arrived after the conversion, and that is what reduces
 * the loan balance.
 */
export function buildLoanRepayment(
  input: Common & {
    loanId: string;
    payer: { subsectionId: string; currency: CurrencyCode; amountCents: number };
    lenderCurrency: CurrencyCode;
    lenders: readonly { subsectionId: string; amountCents: number }[];
    conversion?: LoanConversion | null;
    /** When proposed as part of an allocation: the income it comes from. */
    parentEntryId?: string | null;
    planningDate?: IsoDate | null;
  },
): EntryDraft {
  const { payer, conversion } = input;
  const paid = positive(payer.amountCents, 'Repayment');
  const lenders = parts(input.lenders, (l) => l.subsectionId, 'Repayment');
  const received = total(lenders);
  const extra = {
    loanId: input.loanId,
    note: input.note ?? null,
    parentEntryId: input.parentEntryId ?? null,
    planningDate: input.planningDate ?? null,
  };

  if (payer.currency === input.lenderCurrency) {
    if (conversion) throw new LedgerError('A repayment in one currency has no conversion');
    if (received !== paid) {
      throw new LedgerError(`Repayment split (${received}) does not add up to the amount paid (${paid})`);
    }
    return draft(
      'loan_repayment',
      input.occurredOn,
      [
        subsectionLine(payer.subsectionId, payer.currency, -paid),
        ...lenders.map((l) => subsectionLine(l.subsectionId, input.lenderCurrency, l.amountCents)),
      ],
      extra,
    );
  }
  if (!conversion) throw new LedgerError('A repayment across currencies needs the locations');
  const lenderOrig = originals(
    lenders.map((l) => l.amountCents),
    input.lenderCurrency,
    { amountCents: paid, currency: payer.currency },
  );
  const rate = impliedRate(paid, payer.currency, received, input.lenderCurrency);
  return draft(
    'loan_repayment',
    input.occurredOn,
    [
      subsectionLine(payer.subsectionId, payer.currency, -paid),
      locationLine(conversion.fromLocationId, payer.currency, -paid),
      ...lenders.map((l, i) =>
        subsectionLine(l.subsectionId, input.lenderCurrency, l.amountCents, lenderOrig[i] as Orig),
      ),
      locationLine(conversion.toLocationId, input.lenderCurrency, received, {
        origAmountCents: paid,
        origCurrency: payer.currency,
        rateE8: rate,
      }),
    ],
    extra,
  );
}

/**
 * Closes a reconciliation gap: the location and that currency's spending money both change
 * by the difference (actual − expected). A negative gap is untracked spending.
 */
export function buildAdjustment(
  input: Common & {
    pools: CurrencyPools;
    locationId: string;
    differenceCents: number;
    reconciliationId: string;
    /** M14: the currency's Corrections pool for a correction; spending money ("Untracked") by default. */
    subsectionId?: string;
  },
): EntryDraft {
  const diff = nonZero(input.differenceCents, 'Adjustment');
  const { pools } = input;
  return draft(
    'adjustment',
    input.occurredOn,
    [
      subsectionLine(input.subsectionId ?? pools.remainderId, pools.currency, diff),
      locationLine(input.locationId, pools.currency, diff),
    ],
    { reconciliationId: input.reconciliationId, note: input.note ?? null },
  );
}

/**
 * What a location already held (positive) or owed (negative, e.g. a credit card) when it was
 * added. The money waits in Unassigned.
 */
export function buildAccountOpeningBalance(
  input: Common & {
    pools: CurrencyPools;
    locationId: string;
    amountCents: number;
  },
): EntryDraft {
  const amount = nonZero(input.amountCents, 'Opening balance');
  const { pools } = input;
  return draft(
    'opening_balance',
    input.occurredOn,
    [
      subsectionLine(pools.unassignedId, pools.currency, amount),
      locationLine(input.locationId, pools.currency, amount),
    ],
    { note: input.note ?? null },
  );
}

/** Money already set aside for a subsection when it was set up: moved from Unassigned. */
export function buildSubsectionOpeningBalance(
  input: Common & {
    pools: CurrencyPools;
    subsectionId: string;
    amountCents: number;
  },
): EntryDraft {
  const amount = positive(input.amountCents, 'Starting balance');
  const { pools } = input;
  if (input.subsectionId === pools.unassignedId) throw new LedgerError('Unassigned cannot have a starting balance');
  return draft(
    'opening_balance',
    input.occurredOn,
    [
      subsectionLine(pools.unassignedId, pools.currency, -amount),
      subsectionLine(input.subsectionId, pools.currency, amount),
    ],
    { note: input.note ?? null },
  );
}

/** One subsection's money in one account, for a placement. Signed. */
export interface PlacementLine {
  subsectionId: string;
  /** NULL only in the one-time placement of money that was never placed. */
  heldLocationId: string | null;
  currency: CurrencyCode;
  amountCents: number;
}

/**
 * Re-labels whose money is where without moving anything: subsection lines only, and each
 * subsection's and each account's lines net to zero (a swap). Zero amounts are left out.
 *
 * The one-time placement after the M8 update takes each subsection's unplaced money (held in
 * NULL) and puts it in accounts; there the accounts don't net to zero, and the repository
 * checks them against account balances instead.
 */
export function buildPlacement(input: Common & { lines: readonly PlacementLine[] }): EntryDraft {
  const lines = input.lines
    .filter((l) => l.amountCents !== 0)
    .map((l) => ({ ...subsectionLine(l.subsectionId, l.currency, l.amountCents), heldLocationId: l.heldLocationId }));
  return draft('placement', input.occurredOn, lines, { note: input.note ?? null });
}

/**
 * Cancels an entry: every line with its sign flipped. It keeps the original's date, so sums
 * by date net to zero. Editing an entry is a reversal plus a new entry.
 */
export function buildReversal(original: {
  id: string;
  kind: EntryKind;
  occurredOn: IsoDate;
  lines: readonly LineDraft[];
  note?: string | null;
}): EntryDraft {
  if (original.kind === 'reversal') throw new LedgerError('A reversal cannot be reversed; enter the entry again');
  return draft(
    'reversal',
    original.occurredOn,
    original.lines.map((line) => ({
      ...line,
      amountCents: -line.amountCents,
      origAmountCents: line.origAmountCents === null ? null : -line.origAmountCents,
    })),
    { reversesEntryId: original.id, note: original.note ?? null },
  );
}

// ---------------------------------------------------------------------------
// Validation

const CURRENCY_RE = /^[A-Z]{3}$/;
const MULTI_CURRENCY_KINDS: readonly EntryKind[] = ['conversion', 'loan_draw', 'loan_repayment', 'reversal'];

function sumBy(lines: readonly LineDraft[], key: (line: LineDraft) => string | null): Map<string | null, number> {
  const sums = new Map<string | null, number>();
  for (const line of lines) sums.set(key(line), (sums.get(key(line)) ?? 0) + line.amountCents);
  return sums;
}

/**
 * Checks the ledger rules. Throws a LedgerError when the entry breaks one:
 * - two or more lines, each on a subsection XOR a location, with a non-zero whole amount;
 * - for each currency, subsection lines and location lines change by the same total;
 * - at most two currencies, only for conversions, loans and their reversals, and then the
 *   lines in the receiving currency carry the original amount and the rate;
 * - the shape each kind requires (see "Entry kinds and the lines each one writes");
 * - the location rule, once subsection lines say which account they are held in: for each
 *   location, the subsection lines held there add up to that location's own lines. Either
 *   every subsection line is held somewhere, or none is (money not placed yet). A placement
 *   nets to zero per subsection and per account.
 */
export function validateEntry(entry: EntryDraft): void {
  const fail = (message: string): never => {
    throw new LedgerError(`${entry.kind}: ${message}`);
  };
  if (!ENTRY_KINDS.includes(entry.kind)) fail(`unknown entry kind`);
  if (!isIsoDate(entry.occurredOn)) fail(`occurred_on must be YYYY-MM-DD, got ${entry.occurredOn}`);
  if (entry.planningDate !== null && !isIsoDate(entry.planningDate)) fail(`planning_date must be YYYY-MM-DD`);
  if (entry.lines.length < 2) fail('needs at least two lines');

  for (const line of entry.lines) {
    if ((line.subsectionId === null) === (line.locationId === null)) {
      fail('each line must be on a subsection or a location, not both or neither');
    }
    if (!CURRENCY_RE.test(line.currency)) fail(`invalid currency ${line.currency}`);
    if (!Number.isSafeInteger(line.amountCents) || line.amountCents === 0) {
      fail(`line amounts must be non-zero whole cents, got ${line.amountCents}`);
    }
    const origSet = [line.origAmountCents, line.origCurrency, line.rateE8].filter((v) => v !== null).length;
    if (origSet !== 0 && origSet !== 3) fail('original amount, original currency and rate go together');
    if (origSet === 3) {
      if (line.origCurrency === line.currency) fail('the original currency must differ from the line currency');
      if (!CURRENCY_RE.test(line.origCurrency as string)) fail(`invalid currency ${line.origCurrency}`);
      if (!Number.isSafeInteger(line.origAmountCents) || line.origAmountCents === 0) fail('invalid original amount');
      if (!Number.isSafeInteger(line.rateE8) || (line.rateE8 as number) <= 0) fail('invalid rate');
      if (Math.sign(line.origAmountCents as number) !== Math.sign(line.amountCents)) {
        fail('the original amount must have the same sign as the line');
      }
    }
  }

  // Balancing rule, per currency.
  const byCurrency = new Map<string, { sub: number; loc: number }>();
  for (const line of entry.lines) {
    const sums = byCurrency.get(line.currency) ?? { sub: 0, loc: 0 };
    if (line.subsectionId !== null) sums.sub += line.amountCents;
    else sums.loc += line.amountCents;
    byCurrency.set(line.currency, sums);
  }
  for (const [currency, { sub, loc }] of byCurrency) {
    if (sub !== loc) fail(`does not balance in ${currency}: subsections ${sub} vs locations ${loc}`);
  }

  // Currency rule.
  const currencies = [...byCurrency.keys()];
  if (currencies.length > 2) fail('an entry can involve at most two currencies');
  if (currencies.length === 2) {
    if (!MULTI_CURRENCY_KINDS.includes(entry.kind)) fail('only conversions and loans can involve two currencies');
    const withRate = entry.lines.filter((l) => l.rateE8 !== null);
    const target = withRate[0]?.currency;
    if (!target) fail('cross-currency lines must carry the rate used');
    const source = currencies.find((c) => c !== target);
    for (const line of entry.lines) {
      if (line.currency === target && (line.rateE8 === null || line.origCurrency !== source)) {
        fail(`every ${target} line must carry the rate and the original amount in ${source}`);
      }
      if (line.currency === source && line.rateE8 !== null) {
        fail(`only the receiving (${target}) lines carry a rate`);
      }
    }
  }

  const subLines = entry.lines.filter((l) => l.subsectionId !== null);
  const locLines = entry.lines.filter((l) => l.locationId !== null);

  // Location rule.
  if (locLines.some((l) => l.heldLocationId != null)) fail('only subsection lines are held in an account');
  const held = subLines.filter((l) => l.heldLocationId != null);
  if (entry.kind === 'placement') {
    if (locLines.length > 0) fail('re-labels planned money only; no location lines');
    for (const [id, sum] of sumBy(subLines, (l) => l.subsectionId)) {
      if (sum !== 0) fail(`must net to zero for each subsection; ${id} changes by ${sum}`);
    }
    if (held.length === subLines.length) {
      for (const [id, sum] of sumBy(subLines, (l) => l.heldLocationId ?? null)) {
        if (sum !== 0) fail(`must net to zero in each account; ${id} changes by ${sum}`);
      }
    }
  } else if (held.length > 0) {
    if (held.length !== subLines.length) fail('every subsection line must say which account it is held in');
    const heldSums = sumBy(subLines, (l) => l.heldLocationId ?? null);
    const locSums = sumBy(locLines, (l) => l.locationId);
    for (const id of new Set([...heldSums.keys(), ...locSums.keys()])) {
      const sub = heldSums.get(id) ?? 0;
      const loc = locSums.get(id) ?? 0;
      if (sub !== loc) fail(`does not balance in account ${id}: subsections ${sub} vs location ${loc}`);
    }
  }

  const requireField = (field: keyof EntryDraft, required: boolean) => {
    if (required && entry[field] === null) fail(`${field} is required`);
    if (!required && entry[field] !== null) fail(`${field} does not apply`);
  };
  requireField('reversesEntryId', entry.kind === 'reversal');
  requireField('reconciliationId', entry.kind === 'adjustment');
  if (entry.kind === 'loan_draw' || entry.kind === 'loan_repayment') requireField('loanId', true);
  if (entry.kind !== 'expense') {
    requireField('lineItemId', false);
    requireField('spendingCategoryId', false);
  }

  switch (entry.kind) {
    case 'income':
      if (subLines.length !== 1 || locLines.length !== 1) fail('needs one subsection line and one location line');
      if (entry.lines.some((l) => l.amountCents < 0)) fail('amounts must be positive');
      break;
    case 'allocation':
      if (locLines.length > 0) fail('moves planned money only; no location lines');
      break;
    case 'expense':
      if (subLines.length === 0 || locLines.length === 0) fail('needs paying subsection(s) and location(s)');
      if (entry.lines.some((l) => l.amountCents > 0)) fail('amounts must be negative');
      break;
    case 'transfer':
      if (subLines.length > 0 && held.length === 0) fail('says whose money moves only once money is placed');
      for (const [id, sum] of sumBy(subLines, (l) => l.subsectionId)) {
        if (sum !== 0) fail(`moves money between accounts only; ${id} changes by ${sum}`);
      }
      break;
    case 'conversion':
      if (currencies.length !== 2) fail('needs two currencies');
      break;
    case 'adjustment':
      if (subLines.length !== 1 || locLines.length !== 1) fail('needs one subsection line and one location line');
      break;
    default:
      break;
  }
}
