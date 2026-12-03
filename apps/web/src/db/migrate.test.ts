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
      'member',
      'reconciliation',
      'reconciliation_balance',
      'spending_category',
      'subsection',
    ]);
    expect(names('view')).toEqual([
      'v_currency_total',
      'v_loan_balance',
      'v_loan_lender_balance',
      'v_location_balance',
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

  it('splits on Drizzle statement breakpoints', () => {
    expect(splitStatements('A;\n--> statement-breakpoint\nB;\n')).toEqual(['A;', 'B;']);
  });
});
