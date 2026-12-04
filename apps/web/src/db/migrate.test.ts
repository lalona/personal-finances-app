import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { describe, expect, it } from 'vitest';
import { type MigrationTarget, runMigrations, splitStatements } from './migrate';
import { migrations } from './migrations';

async function memoryDb() {
  const sqlite3 = await sqlite3InitModule();
  const db = new sqlite3.oo1.DB(':memory:', 'c');
  const target: MigrationTarget = { exec: (sql) => db.exec(sql), selectValue: (sql) => db.selectValue(sql) };
  return { db, target };
}

describe('migrations', () => {
  it('applies every generated migration to an empty database', async () => {
    const { db, target } = await memoryDb();
    const result = runMigrations(target, migrations);
    expect(result.from).toBe(0);
    expect(result.to).toBe(migrations.length);
    expect(db.selectValue('PRAGMA user_version')).toBe(migrations.length);
    expect(db.selectValue("SELECT count(*) FROM sqlite_master WHERE name = 'app_meta'")).toBe(1);
  });

  it('creates every table and view in data-model.md', async () => {
    const { db, target } = await memoryDb();
    runMigrations(target, migrations);
    const names = (type: string) =>
      db.selectValues(
        `SELECT name FROM sqlite_master WHERE type = '${type}' AND name NOT LIKE 'sqlite_%' ORDER BY name`,
      );
    expect(names('table')).toEqual([
      'app_meta',
      'entry',
      'entry_line',
      'exchange_rate',
      'household',
      'income_skip',
      'income_source',
      'line_item',
      'loan',
      'loan_lender',
      'location',
      'location_group',
      'location_group_member',
      'member',
      'pending_move',
      'reconciliation',
      'reconciliation_balance',
      'spending_category',
      'subsection',
      'subsection_location',
    ]);
    expect(names('view')).toEqual([
      'v_currency_total',
      'v_loan_balance',
      'v_loan_lender_balance',
      'v_location_balance',
      'v_share_balance',
      'v_subsection_balance',
    ]);
    expect(names('trigger')).toEqual([
      'entry_line_no_delete',
      'entry_line_no_update',
      'entry_no_delete',
      'entry_no_update',
    ]);
  });

  it('does nothing the second time', async () => {
    const { target } = await memoryDb();
    runMigrations(target, migrations);
    expect(runMigrations(target, migrations).applied).toEqual([]);
  });

  it('rolls back a failing migration and leaves the version unchanged', async () => {
    const { db, target } = await memoryDb();
    const broken = [
      { name: '0000_ok.sql', sql: 'CREATE TABLE a (x)' },
      { name: '0001_bad.sql', sql: 'CREATE TABLE b (x);\n--> statement-breakpoint\nNOT SQL' },
    ];
    expect(() => runMigrations(target, broken)).toThrow(/0001_bad.sql/);
    expect(db.selectValue('PRAGMA user_version')).toBe(1);
    expect(db.selectValue("SELECT count(*) FROM sqlite_master WHERE name = 'b'")).toBe(0);
  });

  it('refuses a database from a newer app version', async () => {
    const { db, target } = await memoryDb();
    db.exec('PRAGMA user_version = 99');
    expect(() => runMigrations(target, migrations)).toThrow(/newer version/);
  });

  it('keeps the ledger, its triggers and foreign keys when M8 rebuilds the entry table', async () => {
    const { db, target } = await memoryDb();
    db.exec('PRAGMA foreign_keys = ON');
    const beforeM8 = migrations.filter((m) => m.name < '0006');
    runMigrations(target, beforeM8);
    db.exec(`
      INSERT INTO household (id, name, home_currency, created_at, updated_at) VALUES ('h', 'Home', 'USD', 'x', 'x');
      INSERT INTO location (id, household_id, name, currency, kind, created_at, updated_at)
        VALUES ('loc', 'h', 'Checking', 'USD', 'bank', 'x', 'x');
      INSERT INTO subsection (id, household_id, name, currency, role, payment_currency, created_at, updated_at)
        VALUES ('sub', 'h', 'Unassigned', 'USD', 'unassigned', 'USD', 'x', 'x');
      INSERT INTO entry (id, household_id, kind, occurred_on, created_at) VALUES ('e1', 'h', 'opening_balance', '2026-11-01', 'x');
      INSERT INTO entry (id, household_id, kind, occurred_on, reverses_entry_id, created_at)
        VALUES ('e2', 'h', 'reversal', '2026-11-01', 'e1', 'x');
      INSERT INTO entry_line (id, household_id, entry_id, subsection_id, currency, amount_cents, created_at)
        VALUES ('l1', 'h', 'e1', 'sub', 'USD', 100, 'x');
      INSERT INTO entry_line (id, household_id, entry_id, location_id, currency, amount_cents, created_at)
        VALUES ('l2', 'h', 'e1', 'loc', 'USD', 100, 'x');
    `);
    runMigrations(target, migrations);
    expect(db.selectValue('SELECT count(*) FROM entry')).toBe(2);
    expect(db.selectValue('PRAGMA foreign_keys')).toBe(1);
    expect(db.selectValue('SELECT balance_cents FROM v_share_balance WHERE location_id IS NULL')).toBe(100);
    expect(db.selectValue('SELECT count(*) FROM v_loan_balance')).toBe(0);
    expect(() => db.exec("UPDATE entry SET note = 'x'")).toThrow(/append-only/);
    expect(() =>
      db.exec(
        "INSERT INTO entry (id, household_id, kind, occurred_on, created_at) VALUES ('e3', 'nope', 'placement', '2026-12-01', 'x')",
      ),
    ).toThrow(/FOREIGN KEY/);
    db.exec(
      "INSERT INTO entry (id, household_id, kind, occurred_on, created_at) VALUES ('e3', 'h', 'placement', '2026-12-01', 'x')",
    );
  });

  it('splits on Drizzle statement breakpoints', () => {
    expect(splitStatements('A;\n--> statement-breakpoint\nB;\n')).toEqual(['A;', 'B;']);
  });
});
