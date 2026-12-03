/** Restoring a backup: which files are accepted, and this device's app_meta survives the swap. */
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from './migrate';
import { migrations } from './migrations';
import { deserialize, inspectBackup, isSqliteFile, readDeviceMeta, writeDeviceMeta } from './replace';

let sqlite3: Awaited<ReturnType<typeof sqlite3InitModule>>;
beforeAll(async () => {
  sqlite3 = await sqlite3InitModule();
});

function appDatabase(withHousehold = true) {
  const db = new sqlite3.oo1.DB(':memory:', 'c');
  runMigrations({ exec: (sql) => db.exec(sql), selectValue: (sql) => db.selectValue(sql) }, migrations);
  if (withHousehold) {
    db.exec(
      "INSERT INTO household (id, name, home_currency, created_at, updated_at) VALUES ('h1', 'Our household', 'USD', '2026-12-01', '2026-12-01')",
    );
  }
  db.exec("INSERT INTO app_meta (key, value) VALUES ('device_id', 'other-device')");
  return db;
}

const fileOf = (db: InstanceType<typeof sqlite3.oo1.DB>) => sqlite3.capi.sqlite3_js_db_export(db);

describe('inspectBackup', () => {
  it('accepts a backup from this app and reports its data version', () => {
    const bytes = fileOf(appDatabase());
    expect(isSqliteFile(bytes)).toBe(true);
    expect(inspectBackup(sqlite3, bytes, migrations.length)).toEqual({
      schemaVersion: migrations.length,
      hasHousehold: true,
    });
    expect(inspectBackup(sqlite3, fileOf(appDatabase(false)), migrations.length).hasHousehold).toBe(false);
  });

  it('refuses a file that is not SQLite', () => {
    const bytes = new TextEncoder().encode('date,amount\n2026-12-01,12.00\n'.repeat(10));
    expect(isSqliteFile(bytes)).toBe(false);
    expect(() => inspectBackup(sqlite3, bytes, migrations.length)).toThrow(/not a \.sqlite file/);
  });

  it("refuses another app's database", () => {
    const other = new sqlite3.oo1.DB(':memory:', 'c');
    other.exec('CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT)');
    expect(() => inspectBackup(sqlite3, fileOf(other), migrations.length)).toThrow(
      "This isn't a backup from Simple Financial App.",
    );
  });

  it('refuses a backup from a newer version of the app', () => {
    const db = appDatabase();
    db.exec(`PRAGMA user_version = ${migrations.length + 1}`);
    expect(() => inspectBackup(sqlite3, fileOf(db), migrations.length)).toThrow(/newer version of the app/);
  });

  it('accepts an older backup; migrations bring it up to date after the swap', () => {
    const db = new sqlite3.oo1.DB(':memory:', 'c');
    runMigrations({ exec: (sql) => db.exec(sql), selectValue: (sql) => db.selectValue(sql) }, migrations.slice(0, 2));
    const bytes = fileOf(db);
    expect(inspectBackup(sqlite3, bytes, migrations.length).schemaVersion).toBe(2);
    const restored = deserialize(sqlite3, bytes);
    const result = runMigrations(
      { exec: (sql) => restored.exec(sql), selectValue: (sql) => restored.selectValue(sql) },
      migrations,
    );
    expect(result).toMatchObject({ from: 2, to: migrations.length });
  });
});

describe('device meta', () => {
  it("keeps this device's app_meta and drops the file's", () => {
    const here = appDatabase();
    here.exec("UPDATE app_meta SET value = 'this-device' WHERE key = 'device_id'");
    here.exec("INSERT INTO app_meta (key, value) VALUES ('drive_file_id', 'abc')");
    const meta = readDeviceMeta(here);
    const incoming = deserialize(sqlite3, fileOf(appDatabase()));
    writeDeviceMeta(incoming, meta);
    expect(incoming.selectArrays('SELECT key, value FROM app_meta ORDER BY key')).toEqual([
      ['device_id', 'this-device'],
      ['drive_file_id', 'abc'],
    ]);
    expect(incoming.selectValue('SELECT name FROM household')).toBe('Our household');
  });
});
