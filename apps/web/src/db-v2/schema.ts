/**
 * Drizzle schema for v2 (locations, buckets, movements). The source of truth for table shapes is
 * plan/v2/data-model.md; this file implements it. After changing it, run `npm run db:generate:v2`.
 *
 * v2 has its own database file, separate from v1's (see plan/v2/data-model.md, "Its own database").
 *
 * Conventions, as in v1: TEXT UUIDv7 ids, integer minor units with their currency, `YYYY-MM-DD`
 * business dates, ISO 8601 UTC timestamps, enums as TEXT with a CHECK, and `household_id` on every
 * table except `app_meta`. `movement` is append-only: triggers in the migration refuse UPDATE and
 * DELETE, so it has `created_at` but no `updated_at` or `archived_at`.
 */
import { type SQL, sql } from 'drizzle-orm';
import {
  type AnySQLiteColumn,
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

export const LOCATION_KINDS = [
  'checking',
  'savings',
  'cash',
  'credit_card',
  'someone_else',
  'other',
  'outside',
] as const;
export const LOCATION_OWNERS = ['mine', 'outside'] as const;
export const BUCKET_KINDS = ['bill', 'goal', 'none'] as const;
export const BUCKET_SYSTEM_ROLES = ['unassigned', 'correction'] as const;
export const TARGET_TYPES = ['none', 'by_date', 'repeats', 'items'] as const;
export const EVERY = ['week', 'month', 'year'] as const;
export const REPEATS = ['once', 'week', 'month', 'year'] as const;
export const PLANNED_KINDS = ['plan', 'cover'] as const;
export const LOAN_ROLES = ['taken', 'repayment'] as const;
export const EXCEPTION_ACTIONS = ['skip', 'change'] as const;
export const THEMES = ['dark', 'light', 'system'] as const;
export const LOCATION_SYSTEM_ROLES = ['spent'] as const;
export const SHORTCUT_SHOW_ON = ['add', 'home', 'schedule'] as const;
export const SHORTCUT_REPEATS = ['day', 'week', 'month', 'year'] as const;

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

/** Device-local settings (sync account, versions). Never synced, no household. */
export const appMeta = sqliteTable('app_meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

export const household = sqliteTable(
  'household',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    /** Weeks per month in tenths: 40 = 4, 43 = 4.3. Used to spread monthly plans over weeks. */
    weeksPerMonthTenths: integer('weeks_per_month_tenths').notNull().default(43),
    /** 0 = Sunday … 6 = Saturday. */
    weekStartsOn: integer('week_starts_on').notNull().default(5),
    theme: text('theme', { enum: THEMES }).notNull().default('dark'),
    /** The currency Home shows amounts in, and new locations default to. */
    homeCurrency: text('home_currency').notNull().default('USD'),
    /** The bucket Home's weekly spending card shows. */
    spendingBucketId: text('spending_bucket_id').references((): AnySQLiteColumn => bucket.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('household_weeks_per_month', sql`${t.weeksPerMonthTenths} IN (40, 43)`),
    check('household_week_start', sql`${t.weekStartsOn} BETWEEN 0 AND 6`),
    check('household_theme', oneOf(t.theme, THEMES)),
  ],
);

export const location = sqliteTable(
  'location',
  {
    id: text('id').primaryKey(),
    householdId: householdId(),
    name: text('name').notNull(),
    kind: text('kind', { enum: LOCATION_KINDS }).notNull(),
    owner: text('owner', { enum: LOCATION_OWNERS }).notNull(),
    /** ISO 4217. Locked once a movement uses the location. */
    currency: text('currency').notNull(),
    /** `spent`: the built-in outside location everything you spend goes to. One per household and currency. */
    systemRole: text('system_role', { enum: LOCATION_SYSTEM_ROLES }),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    archivedAt: archivedAt(),
  },
  (t) => [
    check('location_kind', oneOf(t.kind, LOCATION_KINDS)),
    check(
      'location_system_role',
      sql`${t.systemRole} IS NULL OR (${t.systemRole} = 'spent' AND ${t.owner} = 'outside')`,
    ),
    uniqueIndex('location_one_spent')
      .on(t.householdId, t.systemRole, t.currency)
      .where(sql`${t.systemRole} IS NOT NULL`),
    check('location_owner', oneOf(t.owner, LOCATION_OWNERS)),
    check('location_outside_kind', sql`(${t.owner} = 'outside') = (${t.kind} = 'outside')`),
    check('location_currency', sql`length(${t.currency}) = 3`),
    index('location_household').on(t.householdId),
  ],
);

export const bucket = sqliteTable(
  'bucket',
  {
    id: text('id').primaryKey(),
    householdId: householdId(),
    name: text('name').notNull(),
    kind: text('kind', { enum: BUCKET_KINDS }).notNull().default('none'),
    /** Unassigned and Corrections are built in: never archived, never planned. */
    systemRole: text('system_role', { enum: BUCKET_SYSTEM_ROLES }),
    targetType: text('target_type', { enum: TARGET_TYPES }).notNull().default('none'),
    /** The currency the target is in; money in other currencies counts at the planning rate. */
    targetCurrency: text('target_currency'),
    /** by_date and repeats: the amount; items: unused (each item has its own). */
    targetAmount: integer('target_amount'),
    /** by_date: the date to reach the amount by. */
    targetDate: text('target_date'),
    /** repeats: every `repeat_interval` weeks, months or years, next due on `next_due`. */
    repeatEvery: text('repeat_every', { enum: EVERY }),
    repeatInterval: integer('repeat_interval'),
    nextDue: text('next_due'),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    archivedAt: archivedAt(),
  },
  (t) => [
    check('bucket_kind', oneOf(t.kind, BUCKET_KINDS)),
    check('bucket_system_role', sql`${t.systemRole} IS NULL OR ${oneOf(t.systemRole, BUCKET_SYSTEM_ROLES)}`),
    check('bucket_target_type', oneOf(t.targetType, TARGET_TYPES)),
    check('bucket_repeat_every', sql`${t.repeatEvery} IS NULL OR ${oneOf(t.repeatEvery, EVERY)}`),
    check('bucket_system_no_plan', sql`${t.systemRole} IS NULL OR ${t.targetType} = 'none'`),
    check(
      'bucket_target_fields',
      sql`CASE ${t.targetType}
        WHEN 'none' THEN 1
        WHEN 'by_date' THEN ${t.targetAmount} > 0 AND ${t.targetDate} IS NOT NULL AND ${t.targetCurrency} IS NOT NULL
        WHEN 'repeats' THEN ${t.targetAmount} > 0 AND ${t.repeatEvery} IS NOT NULL AND ${t.repeatInterval} > 0
          AND ${t.nextDue} IS NOT NULL AND ${t.targetCurrency} IS NOT NULL
        WHEN 'items' THEN ${t.targetCurrency} IS NOT NULL
      END`,
    ),
    uniqueIndex('bucket_one_system_role').on(t.householdId, t.systemRole).where(sql`${t.systemRole} IS NOT NULL`),
    index('bucket_household').on(t.householdId),
  ],
);

/** A repeating item of a bucket whose target is `items` (phone, internet, insurance). */
export const bucketPlanItem = sqliteTable(
  'bucket_plan_item',
  {
    id: text('id').primaryKey(),
    householdId: householdId(),
    bucketId: text('bucket_id')
      .notNull()
      .references(() => bucket.id),
    name: text('name').notNull(),
    /** In the bucket's target currency. */
    amount: integer('amount').notNull(),
    every: text('every', { enum: EVERY }).notNull(),
    interval: integer('interval').notNull().default(1),
    nextDue: text('next_due').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    archivedAt: archivedAt(),
  },
  (t) => [
    check('bucket_plan_item_amount', sql`${t.amount} > 0`),
    check('bucket_plan_item_every', oneOf(t.every, EVERY)),
    check('bucket_plan_item_interval', sql`${t.interval} > 0`),
    index('bucket_plan_item_bucket').on(t.bucketId),
  ],
);

/** A named set of buckets inside one location, only for display. Never part of a movement. */
export const bucketGroup = sqliteTable(
  'bucket_group',
  {
    id: text('id').primaryKey(),
    householdId: householdId(),
    locationId: text('location_id')
      .notNull()
      .references(() => location.id),
    name: text('name').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    archivedAt: archivedAt(),
  },
  (t) => [index('bucket_group_location').on(t.locationId)],
);

/** Which buckets a group shows. A bucket is in at most one group per location. */
export const bucketGroupMember = sqliteTable(
  'bucket_group_member',
  {
    householdId: householdId(),
    groupId: text('group_id')
      .notNull()
      .references(() => bucketGroup.id),
    /** The group's location, repeated so one bucket can't sit in two groups of a location. */
    locationId: text('location_id')
      .notNull()
      .references(() => location.id),
    bucketId: text('bucket_id')
      .notNull()
      .references(() => bucket.id),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.locationId, t.bucketId] }), index('bucket_group_member_group').on(t.groupId)],
);

/** Ties a loan's taken movement and its repayments together, so the app can show what's still owed. */
export const loan = sqliteTable('loan', {
  id: text('id').primaryKey(),
  householdId: householdId(),
  name: text('name').notNull(),
  note: text('note'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  archivedAt: archivedAt(),
});

/**
 * A reminder of a movement you intend to make. Plans are not part of the ledger: they never move
 * money and can be edited. Recording one writes a movement with `planned_id` and `planned_on`.
 */
export const plannedMovement = sqliteTable(
  'planned_movement',
  {
    id: text('id').primaryKey(),
    householdId: householdId(),
    fromLocationId: text('from_location_id')
      .notNull()
      .references(() => location.id),
    fromBucketId: text('from_bucket_id')
      .notNull()
      .references(() => bucket.id),
    toLocationId: text('to_location_id')
      .notNull()
      .references(() => location.id),
    toBucketId: text('to_bucket_id')
      .notNull()
      .references(() => bucket.id),
    /** In `expected_currency`. For a cover: what was to cover when it was made (see `cover_amount`). */
    expectedAmount: integer('expected_amount').notNull(),
    /** The currency of `expected_amount`: the from location's for a plan, the covered place's for a cover. */
    expectedCurrency: text('expected_currency'),
    /** `cover` puts money back into the place it left (`to`) from another source (`from`); M27b. */
    kind: text('kind', { enum: PLANNED_KINDS }).notNull().default('plan'),
    /** A cover made without a movement: the amount typed. What's to cover adds the covered movements. */
    coverAmount: integer('cover_amount'),
    firstOn: text('first_on').notNull(),
    repeat: text('repeat', { enum: REPEATS }).notNull(),
    interval: integer('interval').notNull().default(1),
    /** Stop after this many occurrences; NULL = no limit. */
    countLimit: integer('count_limit'),
    loanId: text('loan_id').references(() => loan.id),
    note: text('note'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    archivedAt: archivedAt(),
  },
  (t) => [
    check('planned_amount', sql`${t.expectedAmount} > 0`),
    check('planned_repeat', oneOf(t.repeat, REPEATS)),
    check('planned_interval', sql`${t.interval} > 0`),
    check('planned_count_limit', sql`${t.countLimit} IS NULL OR ${t.countLimit} > 0`),
    check(
      'planned_not_same_pair',
      sql`NOT (${t.fromLocationId} = ${t.toLocationId} AND ${t.fromBucketId} = ${t.toBucketId})`,
    ),
    index('planned_movement_household').on(t.householdId),
  ],
);

/** Skips one occurrence of a plan, or moves it to another date or amount. Keyed by the rule's date. */
/**
 * Which buckets are kept in which of your locations (M28): Add movement offers only those, plus
 * Unassigned and any bucket that still has money there. A movement on one of your locations keeps its
 * bucket there (trigger `movement_keeps_buckets`); stopping archives the row.
 */
export const locationBucket = sqliteTable(
  'location_bucket',
  {
    householdId: householdId(),
    locationId: text('location_id')
      .notNull()
      .references(() => location.id),
    bucketId: text('bucket_id')
      .notNull()
      .references(() => bucket.id),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
    archivedAt: archivedAt(),
  },
  (t) => [primaryKey({ columns: [t.locationId, t.bucketId] }), index('location_bucket_bucket').on(t.bucketId)],
);

/** The movements a cover puts back: what they took out is what's to cover (M27b). */
export const plannedCover = sqliteTable(
  'planned_cover',
  {
    householdId: householdId(),
    plannedId: text('planned_id')
      .notNull()
      .references(() => plannedMovement.id),
    movementId: text('movement_id')
      .notNull()
      .references(() => movement.id),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.plannedId, t.movementId] }), index('planned_cover_movement').on(t.movementId)],
);

export const plannedException = sqliteTable(
  'planned_exception',
  {
    householdId: householdId(),
    plannedId: text('planned_id')
      .notNull()
      .references(() => plannedMovement.id),
    dueOn: text('due_on').notNull(),
    action: text('action', { enum: EXCEPTION_ACTIONS }).notNull(),
    newOn: text('new_on'),
    newAmount: integer('new_amount'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.plannedId, t.dueOn] }),
    check('planned_exception_action', oneOf(t.action, EXCEPTION_ACTIONS)),
    check('planned_exception_amount', sql`${t.newAmount} IS NULL OR ${t.newAmount} > 0`),
  ],
);

/**
 * A saved movement (shortcut, M33): a movement without a date that fills Add movement in one tap. Not
 * part of the ledger. `show_on`: only in Add movement, always on Home too, or on Home on a schedule
 * (from `first_on`, every `interval` `repeat`s, for `show_days` days).
 */
export const savedMovement = sqliteTable(
  'saved_movement',
  {
    id: text('id').primaryKey(),
    householdId: householdId(),
    name: text('name').notNull(),
    fromLocationId: text('from_location_id')
      .notNull()
      .references(() => location.id),
    fromBucketId: text('from_bucket_id')
      .notNull()
      .references(() => bucket.id),
    toLocationId: text('to_location_id')
      .notNull()
      .references(() => location.id),
    toBucketId: text('to_bucket_id')
      .notNull()
      .references(() => bucket.id),
    /** Kept only when asked ("Keep this amount"); in `currency`, the from location's. NULL = typed each time. */
    amount: integer('amount'),
    currency: text('currency'),
    note: text('note'),
    /** Whether its chip is in Add movement (M33a). With `show_on` `add` (not on Home) it must be, which the repository checks. */
    inAddMovement: integer('in_add_movement', { mode: 'boolean' }).notNull().default(true),
    /** Home: `add` = not on Home (the name is from M33, when every shortcut was in Add movement), `home` = always, `schedule`. */
    showOn: text('show_on', { enum: SHORTCUT_SHOW_ON }).notNull().default('add'),
    firstOn: text('first_on'),
    repeat: text('repeat', { enum: SHORTCUT_REPEATS }),
    interval: integer('interval').notNull().default(1),
    showDays: integer('show_days').notNull().default(1),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    archivedAt: archivedAt(),
  },
  (t) => [
    check(
      'saved_movement_amount',
      sql`(${t.amount} IS NULL) = (${t.currency} IS NULL) AND (${t.amount} IS NULL OR ${t.amount} > 0)`,
    ),
    check('saved_movement_show_on', oneOf(t.showOn, SHORTCUT_SHOW_ON)),
    check(
      'saved_movement_schedule',
      sql`(${t.showOn} = 'schedule') = (${t.firstOn} IS NOT NULL AND ${t.repeat} IS NOT NULL)`,
    ),
    check('saved_movement_repeat', sql`${t.repeat} IS NULL OR ${oneOf(t.repeat, SHORTCUT_REPEATS)}`),
    check('saved_movement_interval', sql`${t.interval} > 0 AND ${t.showDays} > 0`),
    check(
      'saved_movement_not_same_pair',
      sql`NOT (${t.fromLocationId} = ${t.toLocationId} AND ${t.fromBucketId} = ${t.toBucketId})`,
    ),
    index('saved_movement_household').on(t.householdId),
  ],
);

/** A count: what a location really held on a day. Movements made to balance it carry its id. */
export const locationCount = sqliteTable(
  'location_count',
  {
    id: text('id').primaryKey(),
    householdId: householdId(),
    locationId: text('location_id')
      .notNull()
      .references(() => location.id),
    countedOn: text('counted_on').notNull(),
    /** What the app expected, before the balancing movements. */
    expectedAmount: integer('expected_amount').notNull(),
    /** What was really there. */
    actualAmount: integer('actual_amount').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('location_count_location').on(t.locationId)],
);

/**
 * The ledger. Each movement takes `amount_out` from one location/bucket pair and puts `amount_in` in
 * another; in one currency the two are equal. Append-only: a fix is a reversal plus a new movement.
 */
export const movement = sqliteTable(
  'movement',
  {
    /** UUIDv7: ledger order. */
    id: text('id').primaryKey(),
    householdId: householdId(),
    occurredOn: text('occurred_on').notNull(),
    fromLocationId: text('from_location_id')
      .notNull()
      .references(() => location.id),
    fromBucketId: text('from_bucket_id')
      .notNull()
      .references(() => bucket.id),
    toLocationId: text('to_location_id')
      .notNull()
      .references(() => location.id),
    toBucketId: text('to_bucket_id')
      .notNull()
      .references(() => bucket.id),
    amountOut: integer('amount_out').notNull(),
    amountIn: integer('amount_in').notNull(),
    note: text('note'),
    reversesId: text('reverses_id').references((): AnySQLiteColumn => movement.id),
    plannedId: text('planned_id').references(() => plannedMovement.id),
    plannedOn: text('planned_on'),
    loanId: text('loan_id').references(() => loan.id),
    loanRole: text('loan_role', { enum: LOAN_ROLES }),
    countId: text('count_id').references(() => locationCount.id),
    /** The shortcut it was saved from (M33): a scheduled shortcut leaves Home once used. */
    savedMovementId: text('saved_movement_id').references(() => savedMovement.id),
    createdAt: createdAt(),
  },
  (t) => [
    check('movement_amounts', sql`${t.amountOut} > 0 AND ${t.amountIn} > 0`),
    check(
      'movement_not_same_pair',
      sql`NOT (${t.fromLocationId} = ${t.toLocationId} AND ${t.fromBucketId} = ${t.toBucketId})`,
    ),
    check('movement_planned', sql`(${t.plannedId} IS NULL) = (${t.plannedOn} IS NULL)`),
    check('movement_loan', sql`(${t.loanId} IS NULL) = (${t.loanRole} IS NULL)`),
    check('movement_loan_role', sql`${t.loanRole} IS NULL OR ${oneOf(t.loanRole, LOAN_ROLES)}`),
    uniqueIndex('movement_reverses').on(t.reversesId),
    index('movement_from').on(t.fromLocationId, t.fromBucketId),
    index('movement_to').on(t.toLocationId, t.toBucketId),
    index('movement_planned').on(t.plannedId, t.plannedOn),
    index('movement_loan').on(t.loanId),
    index('movement_occurred').on(t.householdId, t.occurredOn),
  ],
);
