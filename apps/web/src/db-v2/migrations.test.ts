/** v2 migrations that change existing data. */
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { expect, it } from 'vitest';
import { runMigrations } from '@/db/migrate';
import { migrations } from './migrations';

it('0004 keeps each bucket in the locations of yours its movements used', async () => {
  const sqlite3 = await sqlite3InitModule();
  const db = new sqlite3.oo1.DB(':memory:', 'c');
  const runner = { exec: (sql: string) => db.exec(sql), selectValue: (sql: string) => db.selectValue(sql) };
  const before = migrations.findIndex((m) => m.name.startsWith('0004'));
  runMigrations(runner, migrations.slice(0, before));
  const t = '2026-12-01T00:00:00Z';
  db.exec(`
    INSERT INTO household (id, name, home_currency, created_at, updated_at) VALUES ('h', 'Home', 'USD', '${t}', '${t}');
    INSERT INTO location (id, household_id, name, kind, owner, currency, created_at, updated_at) VALUES
      ('checking', 'h', 'Checking', 'checking', 'mine', 'USD', '${t}', '${t}'),
      ('work', 'h', 'Work', 'outside', 'outside', 'USD', '${t}', '${t}');
    INSERT INTO bucket (id, household_id, name, created_at, updated_at) VALUES
      ('trip', 'h', 'Trip', '${t}', '${t}'), ('tithe', 'h', 'Tithe', '${t}', '${t}');
    INSERT INTO movement (id, household_id, occurred_on, from_location_id, from_bucket_id, to_location_id, to_bucket_id, amount_out, amount_in, created_at)
      VALUES ('m', 'h', '2026-12-05', 'work', 'tithe', 'checking', 'trip', 100, 100, '${t}');
  `);
  runMigrations(runner, migrations);
  const rows = db.exec({
    sql: 'SELECT location_id, bucket_id FROM location_bucket WHERE archived_at IS NULL',
    rowMode: 'array',
    returnValue: 'resultRows',
  });
  expect(rows).toEqual([['checking', 'trip']]);
});
