/**
 * Drizzle schema. The source of truth for table shapes is plan/data-model.md;
 * this file implements it. After changing it, run `npm run db:generate`.
 *
 * Conventions: TEXT UUIDv7 ids, integer cents with their currency, rates × 10⁸ (`rate_e8`),
 * `YYYY-MM-DD` business dates, ISO 8601 UTC timestamps, enums as TEXT with a CHECK, and
 * `household_id` on every table except `app_meta`.
 *
 * `entry` and `entry_line` are append-only (triggers in the migration refuse UPDATE and
 * DELETE), so they have `created_at` but no `updated_at` or `archived_at`.
 */
import { ENTRY_KINDS } from '@sfa/core';
import { type SQL, sql } from 'drizzle-orm';
import {
  type AnySQLiteColumn,
  check,
  index,
  integer,
  sqliteTable,
  sqliteView,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

export const CADENCES = ['weekly', 'biweekly', 'monthly', 'yearly'] as const;
export const MEMBER_ROLES = ['owner', 'viewer'] as const;
export const ARRIVALS = ['fixed', 'irregular'] as const;
export const LOCATION_KINDS = ['bank', 'cash', 'credit_card', 'other'] as const;
export const SUBSECTION_ROLES = ['obligatory', 'goal', 'remainder', 'unassigned', 'correction'] as const;
/** Built-in pools: spending money, Unassigned and (M14) Corrections. Never archived or grouped. */
export const SYSTEM_ROLES = ['remainder', 'unassigned', 'correction'] as const;
export const BEHAVIORS = ['accumulating', 'pass_through'] as const;
export const PLAN_KINDS = ['recurring', 'dated', 'line_items', 'none'] as const;
export const RATE_KINDS = ['planning', 'observed'] as const;
export const RECONCILIATION_STATUSES = ['matched', 'gap_open', 'gap_adjusted'] as const;
export const WEEKS_PER_MONTH = ['4', '4.3'] as const;
export const PENDING_MOVE_STATUSES = ['pending', 'done', 'skipped'] as const;

const nowIso = () => new Date().toISOString();

/** `column IN ('a', 'b')` for CHECK constraints. */
function oneOf(column: AnySQLiteColumn, values: readonly string[]): SQL {
  return sql`${column} IN (${sql.raw(values.map((v) => `'${v}'`).join(', '))})`;
}

const createdAt = () => text('created_at').notNull().$defaultFn(nowIso);
const updatedAt = () => text('updated_at').notNull().$defaultFn(nowIso).$onUpdateFn(nowIso);
const archivedAt = () => text('archived_at');
const householdId = () =>
  text('household_id')
    .notNull()
    .references(() => household.id);

/** id, household_id, created_at, updated_at, archived_at. */
const common = () => ({
  id: text('id').primaryKey(),
  householdId: householdId(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  archivedAt: archivedAt(),
});

/** Device-local key/value pairs (device ID, sync ETag, last sync time). Never synced. */
export const appMeta = sqliteTable('app_meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

// ---------------------------------------------------------------------------
// Ownership and settings

export const household = sqliteTable(
  'household',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    homeCurrency: text('home_currency').notNull(),
    weeksPerMonth: text('weeks_per_month', { enum: WEEKS_PER_MONTH }).notNull().default('4'),
    /** 1 = Monday … 7 = Sunday. */
    weekStartsOn: integer('week_starts_on').notNull().default(1),
    /**
     * When each subsection's money was first placed in accounts (plan/money-locations.md).
     * NULL = a household from before M8 that hasn't confirmed "Where is your money?" yet; until
     * then subsection lines are not held anywhere.
     */
    placedAt: text('placed_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('household_weeks_per_month', oneOf(t.weeksPerMonth, WEEKS_PER_MONTH)),
    check('household_week_starts_on', sql`${t.weekStartsOn} BETWEEN 1 AND 7`),
  ],
);

export const member = sqliteTable(
  'member',
  {
    ...common(),
    displayName: text('display_name').notNull(),
    role: text('role', { enum: MEMBER_ROLES }).notNull(),
    /** The account the member signed in with for sync: the Google account's email in v1. */
    syncAccountId: text('sync_account_id'),
  },
  (t) => [check('member_role', oneOf(t.role, MEMBER_ROLES)), index('member_household').on(t.householdId)],
);

// ---------------------------------------------------------------------------
// Planning structure

export const incomeSource = sqliteTable(
  'income_source',
  {
    ...common(),
    name: text('name').notNull(),
    currency: text('currency').notNull(),
    isSpendingPeriodSource: integer('is_spending_period_source', { mode: 'boolean' }).notNull().default(false),
    defaultLocationId: text('default_location_id').references(() => location.id),
    cadence: text('cadence', { enum: CADENCES }).notNull(),
    anchorDate: text('anchor_date').notNull(),
    arrival: text('arrival', { enum: ARRIVALS }).notNull().default('fixed'),
    minExpectedCents: integer('min_expected_cents').notNull().default(0),
  },
  (t) => [
    check('income_source_cadence', oneOf(t.cadence, CADENCES)),
    check('income_source_arrival', oneOf(t.arrival, ARRIVALS)),
    check('income_source_min_expected', sql`${t.minExpectedCents} >= 0`),
    // At most one spending-period source per currency.
    uniqueIndex('income_source_spending_period')
      .on(t.householdId, t.currency)
      .where(sql`${t.isSpendingPeriodSource} = 1 AND ${t.archivedAt} IS NULL`),
  ],
);

export const location = sqliteTable(
  'location',
  {
    ...common(),
    name: text('name').notNull(),
    currency: text('currency').notNull(),
    kind: text('kind', { enum: LOCATION_KINDS }).notNull(),
    /** Credit cards only: the self-imposed limit. */
    selfCapCents: integer('self_cap_cents'),
    /** Credit cards only: 1–4 weeks to clear the cap. */
    payoffWeeks: integer('payoff_weeks'),
    /** Credit cards only: spending money prepaid onto the card each period. */
    prepayCents: integer('prepay_cents'),
  },
  (t) => [
    check('location_kind', oneOf(t.kind, LOCATION_KINDS)),
    check('location_payoff_weeks', sql`${t.payoffWeeks} IS NULL OR ${t.payoffWeeks} BETWEEN 1 AND 4`),
    check(
      'location_card_fields',
      sql`${t.kind} = 'credit_card' OR (${t.selfCapCents} IS NULL AND ${t.payoffWeeks} IS NULL AND ${t.prepayCents} IS NULL)`,
    ),
    index('location_household').on(t.householdId),
  ],
);

export const subsection = sqliteTable(
  'subsection',
  {
    ...common(),
    name: text('name').notNull(),
    currency: text('currency').notNull(),
    role: text('role', { enum: SUBSECTION_ROLES }).notNull(),
    behavior: text('behavior', { enum: BEHAVIORS }).notNull().default('accumulating'),
    /** NULL = funded only by hand. */
    fundedByIncomeSourceId: text('funded_by_income_source_id').references(() => incomeSource.id),
    /** Order within its income source's loop; 1 = funded first. */
    priority: integer('priority'),
    planKind: text('plan_kind', { enum: PLAN_KINDS }).notNull().default('none'),
    amountCents: integer('amount_cents'),
    cadence: text('cadence', { enum: CADENCES }),
    /** `recurring`: when the next payment is due. Advances by cadence after each payment. */
    nextDueDate: text('next_due_date'),
    targetCents: integer('target_cents'),
    targetDate: text('target_date'),
    startDate: text('start_date'),
    paymentCurrency: text('payment_currency').notNull(),
  },
  (t) => [
    check('subsection_role', oneOf(t.role, SUBSECTION_ROLES)),
    check('subsection_behavior', oneOf(t.behavior, BEHAVIORS)),
    check('subsection_plan_kind', oneOf(t.planKind, PLAN_KINDS)),
    check('subsection_cadence', sql`${t.cadence} IS NULL OR ${oneOf(t.cadence, CADENCES)}`),
    // Exactly one spending-money, one Unassigned and (M14) one Corrections pool per currency.
    uniqueIndex('subsection_system_pool')
      .on(t.householdId, t.currency, t.role)
      .where(sql`${t.role} IN ('remainder', 'unassigned', 'correction')`),
    index('subsection_funded_by').on(t.fundedByIncomeSourceId),
  ],
);

export const lineItem = sqliteTable(
  'line_item',
  {
    ...common(),
    subsectionId: text('subsection_id')
      .notNull()
      .references(() => subsection.id),
    name: text('name').notNull(),
    /** In `payment_currency`. */
    estimateCents: integer('estimate_cents').notNull(),
    paymentCurrency: text('payment_currency').notNull(),
    cadence: text('cadence', { enum: CADENCES }).notNull(),
    nextDueDate: text('next_due_date'),
    /** Basis points of the bill this line item covers; 10000 = 100%. */
    shareBp: integer('share_bp').notNull().default(10000),
  },
  (t) => [
    check('line_item_cadence', oneOf(t.cadence, CADENCES)),
    check('line_item_share_bp', sql`${t.shareBp} BETWEEN 1 AND 10000`),
    index('line_item_subsection').on(t.subsectionId),
  ],
);

export const exchangeRate = sqliteTable(
  'exchange_rate',
  {
    ...common(),
    fromCurrency: text('from_currency').notNull(),
    toCurrency: text('to_currency').notNull(),
    /** Units of `to` per one `from`, × 10⁸. */
    rateE8: integer('rate_e8').notNull(),
    kind: text('kind', { enum: RATE_KINDS }).notNull(),
    effectiveDate: text('effective_date').notNull(),
  },
  (t) => [
    check('exchange_rate_kind', oneOf(t.kind, RATE_KINDS)),
    check('exchange_rate_positive', sql`${t.rateE8} > 0`),
    check('exchange_rate_pair', sql`${t.fromCurrency} <> ${t.toCurrency}`),
    index('exchange_rate_pair_date').on(t.householdId, t.fromCurrency, t.toCurrency, t.effectiveDate),
  ],
);

export const spendingCategory = sqliteTable('spending_category', {
  ...common(),
  name: text('name').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
});

// ---------------------------------------------------------------------------
// The ledger

export const entry = sqliteTable(
  'entry',
  {
    id: text('id').primaryKey(),
    householdId: householdId(),
    kind: text('kind', { enum: ENTRY_KINDS }).notNull(),
    /** When it happened. For income, the received date. */
    occurredOn: text('occurred_on').notNull(),
    /** Income and allocations: the planning period the cadence assigns it to. */
    planningDate: text('planning_date'),
    /** Income: NULL = an unexpected inflow. */
    incomeSourceId: text('income_source_id').references(() => incomeSource.id),
    parentEntryId: text('parent_entry_id').references((): AnySQLiteColumn => entry.id),
    lineItemId: text('line_item_id').references(() => lineItem.id),
    loanId: text('loan_id').references(() => loan.id),
    reconciliationId: text('reconciliation_id').references(() => reconciliation.id),
    reversesEntryId: text('reverses_entry_id').references((): AnySQLiteColumn => entry.id),
    spendingCategoryId: text('spending_category_id').references(() => spendingCategory.id),
    /** An edit: the entry this one corrects (it is reversed in the same transaction). */
    replacesEntryId: text('replaces_entry_id'),
    /** A bill payment: the estimate when it was paid, in the subsection's currency. */
    estimateCents: integer('estimate_cents'),
    /**
     * A bill payment's side effects, so undo can put them back: the bill's `next_due_date`
     * before this payment moved it on, and the estimate before and after a raise.
     */
    previousDueDate: text('previous_due_date'),
    previousEstimateCents: integer('previous_estimate_cents'),
    raisedEstimateCents: integer('raised_estimate_cents'),
    note: text('note'),
    createdBy: text('created_by').references(() => member.id),
    createdAt: createdAt(),
  },
  (t) => [
    check('entry_kind', oneOf(t.kind, ENTRY_KINDS)),
    check('entry_reversal', sql`(${t.kind} = 'reversal') = (${t.reversesEntryId} IS NOT NULL)`),
    // An entry is reversed at most once.
    uniqueIndex('entry_reverses').on(t.reversesEntryId),
    index('entry_household_occurred').on(t.householdId, t.occurredOn),
    index('entry_parent').on(t.parentEntryId),
    index('entry_income_source').on(t.incomeSourceId, t.planningDate),
    index('entry_loan').on(t.loanId),
  ],
);

/**
 * "No paycheck this period": the period stops being due. Undoing a skip archives the row.
 * Not a ledger table, so it has `archived_at` (but no `updated_at`).
 */
export const incomeSkip = sqliteTable(
  'income_skip',
  {
    id: text('id').primaryKey(),
    householdId: householdId(),
    incomeSourceId: text('income_source_id')
      .notNull()
      .references(() => incomeSource.id),
    /** The first day of the skipped planning period. */
    periodStart: text('period_start').notNull(),
    createdAt: createdAt(),
    archivedAt: archivedAt(),
  },
  (t) => [uniqueIndex('income_skip_period').on(t.incomeSourceId, t.periodStart).where(sql`${t.archivedAt} IS NULL`)],
);

export const entryLine = sqliteTable(
  'entry_line',
  {
    id: text('id').primaryKey(),
    householdId: householdId(),
    entryId: text('entry_id')
      .notNull()
      .references(() => entry.id),
    subsectionId: text('subsection_id').references(() => subsection.id),
    locationId: text('location_id').references(() => location.id),
    /** The subsection's or location's currency, copied for the balancing check. */
    currency: text('currency').notNull(),
    /** Signed: + money in, − money out. */
    amountCents: integer('amount_cents').notNull(),
    origAmountCents: integer('orig_amount_cents'),
    origCurrency: text('orig_currency'),
    /** Units of `currency` per one `orig_currency`, × 10⁸. */
    rateE8: integer('rate_e8'),
    /** Subsection lines: the account this money is in (same currency). NULL = not placed. */
    heldLocationId: text('held_location_id').references(() => location.id),
    createdAt: createdAt(),
  },
  (t) => [
    check('entry_line_target', sql`(${t.subsectionId} IS NULL) <> (${t.locationId} IS NULL)`),
    check('entry_line_amount', sql`${t.amountCents} <> 0`),
    check(
      'entry_line_orig',
      sql`(${t.origAmountCents} IS NULL) = (${t.origCurrency} IS NULL) AND (${t.origCurrency} IS NULL) = (${t.rateE8} IS NULL)`,
    ),
    index('entry_line_entry').on(t.entryId),
    index('entry_line_subsection').on(t.subsectionId),
    index('entry_line_location').on(t.locationId),
    index('entry_line_held').on(t.subsectionId, t.heldLocationId),
  ],
);

// ---------------------------------------------------------------------------
// Where the money sits

/**
 * The accounts a subsection keeps its money in: exactly one main account (`is_main`) and any
 * others. Archived, never deleted.
 */
export const subsectionLocation = sqliteTable(
  'subsection_location',
  {
    ...common(),
    subsectionId: text('subsection_id')
      .notNull()
      .references(() => subsection.id),
    locationId: text('location_id')
      .notNull()
      .references(() => location.id),
    isMain: integer('is_main', { mode: 'boolean' }).notNull().default(false),
    /** Display order of the other accounts. */
    position: integer('position').notNull().default(0),
  },
  (t) => [
    uniqueIndex('subsection_location_main').on(t.subsectionId).where(sql`${t.isMain} = 1 AND ${t.archivedAt} IS NULL`),
    uniqueIndex('subsection_location_unique').on(t.subsectionId, t.locationId).where(sql`${t.archivedAt} IS NULL`),
  ],
);

/**
 * M12: a named group of subsections inside one account, only to see their total on the
 * account's screen. Configuration: archived, never deleted.
 */
export const locationGroup = sqliteTable(
  'location_group',
  {
    ...common(),
    locationId: text('location_id')
      .notNull()
      .references(() => location.id),
    name: text('name').notNull(),
    /** Display order on the account screen. */
    position: integer('position').notNull().default(0),
  },
  (t) => [
    uniqueIndex('location_group_name').on(t.locationId, t.name).where(sql`${t.archivedAt} IS NULL`),
    index('location_group_location').on(t.locationId),
  ],
);

/**
 * M12: a subsection's group in one account. At most one active group per subsection per account
 * (`location_id` is copied from the group so the unique index can say so).
 */
export const locationGroupMember = sqliteTable(
  'location_group_member',
  {
    ...common(),
    groupId: text('group_id')
      .notNull()
      .references(() => locationGroup.id),
    locationId: text('location_id')
      .notNull()
      .references(() => location.id),
    subsectionId: text('subsection_id')
      .notNull()
      .references(() => subsection.id),
  },
  (t) => [
    uniqueIndex('location_group_member_unique').on(t.locationId, t.subsectionId).where(sql`${t.archivedAt} IS NULL`),
    index('location_group_member_group').on(t.groupId),
  ],
);

/**
 * A suggested move of one subsection's money to another account, from an allocation or an
 * expense swap. Shown on Home until marked Done (a transfer) or Skip.
 */
export const pendingMove = sqliteTable(
  'pending_move',
  {
    id: text('id').primaryKey(),
    householdId: householdId(),
    sourceEntryId: text('source_entry_id')
      .notNull()
      .references(() => entry.id),
    subsectionId: text('subsection_id')
      .notNull()
      .references(() => subsection.id),
    fromLocationId: text('from_location_id')
      .notNull()
      .references(() => location.id),
    toLocationId: text('to_location_id')
      .notNull()
      .references(() => location.id),
    amountCents: integer('amount_cents').notNull(),
    status: text('status', { enum: PENDING_MOVE_STATUSES }).notNull().default('pending'),
    /** The transfer written when it was marked Done. */
    resolvedEntryId: text('resolved_entry_id').references(() => entry.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('pending_move_status', oneOf(t.status, PENDING_MOVE_STATUSES)),
    check('pending_move_amount', sql`${t.amountCents} > 0`),
    index('pending_move_status_idx').on(t.householdId, t.status),
    index('pending_move_source').on(t.sourceEntryId),
  ],
);

// ---------------------------------------------------------------------------
// Self-loans

export const loan = sqliteTable('loan', {
  ...common(),
  name: text('name').notNull(),
  borrowerSubsectionId: text('borrower_subsection_id')
    .notNull()
    .references(() => subsection.id),
  /** All lenders share this currency; the balance is in it. */
  lenderCurrency: text('lender_currency').notNull(),
  /** Planned repayment per period, in the borrower's currency. */
  repayAmountCents: integer('repay_amount_cents'),
  repayCadence: text('repay_cadence', { enum: CADENCES }),
  repayStartDate: text('repay_start_date'),
  /** Set when the balance reaches zero. */
  closedAt: text('closed_at'),
});

export const loanLender = sqliteTable(
  'loan_lender',
  {
    ...common(),
    loanId: text('loan_id')
      .notNull()
      .references(() => loan.id),
    subsectionId: text('subsection_id')
      .notNull()
      .references(() => subsection.id),
    /** Amount lent, in the lender currency. */
    principalCents: integer('principal_cents').notNull(),
  },
  (t) => [
    check('loan_lender_principal', sql`${t.principalCents} > 0`),
    uniqueIndex('loan_lender_unique').on(t.loanId, t.subsectionId),
  ],
);

// ---------------------------------------------------------------------------
// Reconciliation

export const reconciliation = sqliteTable(
  'reconciliation',
  {
    ...common(),
    asOf: text('as_of').notNull(),
    status: text('status', { enum: RECONCILIATION_STATUSES }).notNull(),
  },
  (t) => [check('reconciliation_status', oneOf(t.status, RECONCILIATION_STATUSES))],
);

export const reconciliationBalance = sqliteTable(
  'reconciliation_balance',
  {
    ...common(),
    reconciliationId: text('reconciliation_id')
      .notNull()
      .references(() => reconciliation.id),
    locationId: text('location_id')
      .notNull()
      .references(() => location.id),
    actualCents: integer('actual_cents').notNull(),
    /** What the ledger said at that moment, frozen for history. */
    expectedCents: integer('expected_cents').notNull(),
    differenceCents: integer('difference_cents').notNull(),
  },
  (t) => [uniqueIndex('reconciliation_balance_unique').on(t.reconciliationId, t.locationId)],
);

// ---------------------------------------------------------------------------
// Computed values. Balances are never stored; these views sum the ledger.

export const vSubsectionBalance = sqliteView('v_subsection_balance', {
  subsectionId: text('subsection_id').notNull(),
  householdId: text('household_id').notNull(),
  currency: text('currency').notNull(),
  balanceCents: integer('balance_cents').notNull(),
}).as(sql`
  SELECT s.id AS subsection_id, s.household_id, s.currency, COALESCE(SUM(l.amount_cents), 0) AS balance_cents
  FROM subsection s
  LEFT JOIN entry_line l ON l.subsection_id = s.id
  GROUP BY s.id
`);

export const vLocationBalance = sqliteView('v_location_balance', {
  locationId: text('location_id').notNull(),
  householdId: text('household_id').notNull(),
  currency: text('currency').notNull(),
  balanceCents: integer('balance_cents').notNull(),
}).as(sql`
  SELECT loc.id AS location_id, loc.household_id, loc.currency, COALESCE(SUM(l.amount_cents), 0) AS balance_cents
  FROM location loc
  LEFT JOIN entry_line l ON l.location_id = loc.id
  GROUP BY loc.id
`);

/**
 * A share: one subsection's money in one account. `location_id` NULL = money from before M8 not
 * placed yet. Every account balance is the sum of the shares in it, once money is placed.
 */
export const vShareBalance = sqliteView('v_share_balance', {
  householdId: text('household_id').notNull(),
  subsectionId: text('subsection_id').notNull(),
  locationId: text('location_id'),
  currency: text('currency').notNull(),
  balanceCents: integer('balance_cents').notNull(),
}).as(sql`
  SELECT l.household_id, l.subsection_id, l.held_location_id AS location_id, l.currency,
    SUM(l.amount_cents) AS balance_cents
  FROM entry_line l
  WHERE l.subsection_id IS NOT NULL
  GROUP BY l.household_id, l.subsection_id, l.held_location_id
`);

/** Sum of location balances per currency (equals the subsection total, by the balancing rule). */
export const vCurrencyTotal = sqliteView('v_currency_total', {
  householdId: text('household_id').notNull(),
  currency: text('currency').notNull(),
  totalCents: integer('total_cents').notNull(),
}).as(sql`
  SELECT l.household_id, l.currency, SUM(l.amount_cents) AS total_cents
  FROM entry_line l
  WHERE l.location_id IS NOT NULL
  GROUP BY l.household_id, l.currency
`);

/**
 * Per lender: principal − what has come back to it. Repayment lines on the lender's
 * subsection count, and so do reversals of loan entries (reversing a draw gives the money
 * back; reversing a repayment takes it away again).
 */
export const vLoanLenderBalance = sqliteView('v_loan_lender_balance', {
  loanLenderId: text('loan_lender_id').notNull(),
  loanId: text('loan_id').notNull(),
  householdId: text('household_id').notNull(),
  subsectionId: text('subsection_id').notNull(),
  principalCents: integer('principal_cents').notNull(),
  repaidCents: integer('repaid_cents').notNull(),
  balanceCents: integer('balance_cents').notNull(),
}).as(sql`
  SELECT ll.id AS loan_lender_id, ll.loan_id, ll.household_id, ll.subsection_id, ll.principal_cents,
    COALESCE(r.repaid, 0) AS repaid_cents,
    ll.principal_cents - COALESCE(r.repaid, 0) AS balance_cents
  FROM loan_lender ll
  LEFT JOIN (
    SELECT COALESCE(o.loan_id, e.loan_id) AS loan_id, l.subsection_id, SUM(l.amount_cents) AS repaid
    FROM entry_line l
    JOIN entry e ON e.id = l.entry_id
    LEFT JOIN entry o ON o.id = e.reverses_entry_id
    WHERE l.subsection_id IS NOT NULL
      AND ((e.kind = 'loan_repayment' AND e.loan_id IS NOT NULL) OR (e.kind = 'reversal' AND o.loan_id IS NOT NULL))
    GROUP BY 1, 2
  ) r ON r.loan_id = ll.loan_id AND r.subsection_id = ll.subsection_id
`);

export const vLoanBalance = sqliteView('v_loan_balance', {
  loanId: text('loan_id').notNull(),
  householdId: text('household_id').notNull(),
  lenderCurrency: text('lender_currency').notNull(),
  principalCents: integer('principal_cents').notNull(),
  balanceCents: integer('balance_cents').notNull(),
}).as(sql`
  SELECT ln.id AS loan_id, ln.household_id, ln.lender_currency,
    COALESCE(SUM(b.principal_cents), 0) AS principal_cents,
    COALESCE(SUM(b.balance_cents), 0) AS balance_cents
  FROM loan ln
  LEFT JOIN v_loan_lender_balance b ON b.loan_id = ln.id
  GROUP BY ln.id
`);
