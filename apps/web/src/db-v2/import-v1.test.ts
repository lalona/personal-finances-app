/** The v1 → v2 converter, on a small made-up v1 household, read back through v2's repositories. */
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { runMigrations } from '@/db/migrate';
import { migrations as v1Migrations } from '@/db/migrations';
import { convertV1ToV2 } from './import-v1';
import { migrations } from './migrations';
import {
  getBucketBalances,
  getComingUp,
  getLoans,
  getLocationBalances,
  getLocationDetail,
  getSpendingCard,
  listBuckets,
  listLocations,
} from './repo';
import { loadTestDb } from './test-db';

vi.mock('@/db-v2/client', async () => ({ db: (await import('./test-db')).testDb }));

let sqlite3: Awaited<ReturnType<typeof sqlite3InitModule>>;
beforeAll(async () => {
  sqlite3 = await sqlite3InitModule();
});

const T = '2026-12-01T00:00:00.000Z';

/** A placed v1 household: three accounts, a goal, bills, a weekly save, a loan half repaid and a group. */
function v1Household(options: { placed?: boolean } = {}) {
  const db = new sqlite3.oo1.DB(':memory:', 'c');
  runMigrations({ exec: (sql) => db.exec(sql), selectValue: (sql) => db.selectValue(sql) }, v1Migrations);
  let n = 0;
  const id = () => `00000000-0000-7000-8000-${String(++n).padStart(12, '0')}`;
  const insert = (table: string, values: Record<string, unknown>) => {
    const cols = Object.keys(values);
    db.exec({
      sql: `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
      bind: Object.values(values) as never,
    });
  };
  const h = id();
  const base = { household_id: h, created_at: T, updated_at: T };
  insert('household', {
    id: h,
    name: 'Test home',
    home_currency: 'USD',
    created_at: T,
    updated_at: T,
    placed_at: options.placed === false ? null : T,
  });
  insert('income_source', {
    id: id(),
    ...base,
    name: 'Paycheck',
    currency: 'USD',
    cadence: 'weekly',
    anchor_date: '2026-12-04', // a Friday
    is_spending_period_source: 1,
  });
  const loc = (name: string, kind: string) => {
    const l = id();
    insert('location', { id: l, ...base, name, currency: 'USD', kind });
    return l;
  };
  const checking = loc('Checking', 'bank');
  const savings = loc('Savings', 'bank');
  const card = loc('Card', 'credit_card');
  const sub = (name: string, role: string, plan: Record<string, unknown> = {}) => {
    const s = id();
    insert('subsection', { id: s, ...base, name, currency: 'USD', role, payment_currency: 'USD', ...plan });
    return s;
  };
  const spending = sub('Spending money', 'remainder');
  const unassigned = sub('Unassigned', 'unassigned');
  const trip = sub('Trip', 'goal', { plan_kind: 'dated', target_cents: 100000, target_date: '2027-06-30' });
  const mortgage = sub('Mortgage', 'goal', { plan_kind: 'recurring', amount_cents: 15000, cadence: 'weekly' });
  const bills = sub('Bills', 'obligatory', { plan_kind: 'line_items' });
  const car = sub('Car', 'obligatory');
  insert('line_item', {
    id: id(),
    ...base,
    subsection_id: bills,
    name: 'Phone',
    estimate_cents: 6000,
    payment_currency: 'USD',
    cadence: 'monthly',
    next_due_date: '2026-12-20',
    share_bp: 10000,
  });

  const entry = (kind: string, lines: [string | null, string | null, string | null, number][], loanId?: string) => {
    const e = id();
    insert('entry', {
      id: e,
      household_id: h,
      kind,
      occurred_on: '2026-12-05',
      created_at: T,
      loan_id: loanId ?? null,
    });
    for (const [subsection, location, held, cents] of lines) {
      insert('entry_line', {
        id: id(),
        household_id: h,
        entry_id: e,
        subsection_id: subsection,
        location_id: location,
        held_location_id: held,
        currency: 'USD',
        amount_cents: cents,
        created_at: T,
      });
    }
  };
  entry('opening_balance', [
    [null, checking, null, 60000],
    [null, savings, null, 100000],
    [null, card, null, -5000],
    [unassigned, null, checking, 40000],
    [spending, null, checking, 20000],
    [trip, null, savings, 50000],
    [mortgage, null, savings, 50000],
    [spending, null, card, -5000],
  ]);
  const loanId = id();
  insert('loan', {
    id: loanId,
    ...base,
    name: 'Car repair',
    borrower_subsection_id: car,
    lender_currency: 'USD',
    repay_amount_cents: 5000,
    repay_cadence: 'weekly',
    repay_start_date: '2026-12-04',
  });
  insert('loan_lender', { id: id(), ...base, loan_id: loanId, subsection_id: mortgage, principal_cents: 20000 });
  entry(
    'loan_draw',
    [
      [mortgage, null, savings, -20000],
      [car, null, savings, 20000],
    ],
    loanId,
  );
  entry(
    'loan_repayment',
    [
      [car, null, savings, -5000],
      [mortgage, null, savings, 5000],
    ],
    loanId,
  );
  const group = id();
  insert('location_group', { id: group, ...base, location_id: savings, name: 'Long term', position: 0 });
  for (const s of [trip, mortgage]) {
    insert('location_group_member', { id: id(), ...base, group_id: group, location_id: savings, subsection_id: s });
  }
  return sqlite3.capi.sqlite3_js_db_export(db);
}

const convert = (bytes: Uint8Array) => convertV1ToV2(sqlite3, bytes, { migrations, today: '2026-12-15' });

describe('convertV1ToV2', () => {
  it('brings every account, bucket, plan, group and open loan over with the same balances', async () => {
    const { bytes, summary } = convert(v1Household());
    expect(summary.weekStartsOn).toBe(5);
    expect(summary.movedOn).toBe('2026-12-10');
    await loadTestDb(bytes);

    const locations = await listLocations();
    const balances = await getLocationBalances();
    const byName = (name: string) => locations.find((l) => l.name === name);
    expect([...locations.filter((l) => l.owner === 'mine')].map((l) => [l.name, l.kind, balances.get(l.id)])).toEqual([
      ['Checking', 'checking', 60000],
      ['Savings', 'savings', 100000],
      ['Card', 'credit_card', -5000],
    ]);
    // From v1 is archived: out of lists, still in history.
    expect(byName('From v1')).toBeUndefined();

    const buckets = await listBuckets();
    const bucketBalances = await getBucketBalances();
    const bucket = (name: string) => buckets.find((b) => b.name === name);
    const usd = (name: string) => bucketBalances.get(bucket(name)?.id ?? '')?.get('USD') ?? 0;
    expect(usd('Unassigned')).toBe(40000);
    expect(usd('Weekly spending')).toBe(15000);
    expect(usd('Trip')).toBe(50000);
    expect(usd('Mortgage')).toBe(35000);
    expect(usd('Car')).toBe(15000);
    expect(bucket('Migration')).toBeUndefined();
    expect(bucket('Trip')).toMatchObject({ kind: 'goal', targetType: 'by_date', targetAmount: 100000 });
    expect(bucket('Bills')).toMatchObject({ kind: 'bill', targetType: 'items' });
    expect(bucket('Mortgage')).toMatchObject({ targetType: 'none' });
    expect(summary.notes.join('\n')).toMatch(/Mortgage: v1 saved USD 150\.00 weekly/);

    // The balances arrive before this week, so they aren't this week's spending.
    expect(await getSpendingCard('2026-12-15')).toMatchObject({ left: 15000, spent: 0 });

    const [loan] = await getLoans({ today: '2026-12-15' });
    expect(loan).toMatchObject({ name: 'Car repair', remaining: 15000 });
    expect((await getComingUp('2026-12-25')).map((o) => [o.showOn, o.expectedAmount, o.plan.note])).toEqual([
      ['2026-12-18', 5000, 'Pay back Car repair'],
      ['2026-12-25', 5000, 'Pay back Car repair'],
    ]);

    const detail = await getLocationDetail(byName('Savings')?.id ?? '');
    expect(detail.groups.map((g) => [g.name, g.total])).toEqual([['Long term', 85000]]);
  });

  it('refuses a household whose money isn’t placed, and a file that isn’t v1', () => {
    expect(() => convert(v1Household({ placed: false }))).toThrow(/doesn’t say where the money is/);
    const other = new sqlite3.oo1.DB(':memory:', 'c');
    other.exec('CREATE TABLE notes (id INTEGER)');
    expect(() => convert(sqlite3.capi.sqlite3_js_db_export(other))).toThrow(/isn't a backup from the current version/);
  });
});
