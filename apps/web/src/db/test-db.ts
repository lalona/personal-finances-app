/**
 * An in-memory database for repository tests in Node, with the same Drizzle driver and
 * query semantics as the app's worker.
 *
 *   vi.mock('../client', async () => ({ db: (await import('../test-db')).testDb }));
 *   beforeEach(resetTestDb);
 */
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { drizzle } from 'drizzle-orm/sqlite-proxy';
import { runMigrations } from './migrate';
import { migrations } from './migrations';
import * as schema from './schema';
import { runBatch, runQuery, type SqliteDatabase } from './sqlite-exec';

let sqlite3: Awaited<ReturnType<typeof sqlite3InitModule>> | undefined;
let current: SqliteDatabase | undefined;

function open(): SqliteDatabase {
  if (!current) throw new Error('Call resetTestDb() before using the test database');
  return current;
}

/** Replaces the test database with a fresh, fully migrated one. */
export async function resetTestDb(): Promise<void> {
  sqlite3 ??= await sqlite3InitModule();
  current?.close();
  const db = new sqlite3.oo1.DB(':memory:', 'c');
  db.exec('PRAGMA foreign_keys = ON');
  runMigrations({ exec: (sql) => db.exec(sql), selectValue: (sql) => db.selectValue(sql) }, migrations);
  current = db;
}

/** Raw access for assertions that go around the repositories (e.g. trying an UPDATE). */
export function rawTestDb(): SqliteDatabase {
  return open();
}

export const testDb = drizzle(
  async (sql, params, method) => {
    const rows = runQuery(open(), sql, params, method);
    return { rows: method === 'get' ? (rows as unknown[]) : ((rows as unknown[]) ?? []) };
  },
  async (queries) => {
    const results = runBatch(open(), queries) as (unknown[] | undefined)[];
    return results.map((rows, i) => ({
      rows: queries[i]?.method === 'get' ? (rows as unknown[]) : (rows ?? []),
    }));
  },
  { schema },
);
