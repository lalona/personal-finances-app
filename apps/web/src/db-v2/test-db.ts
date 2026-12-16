/**
 * An in-memory v2 database for repository tests in Node, with the same driver and query semantics as
 * v2's worker.
 *
 *   vi.mock('@/db-v2/client', async () => ({ db: (await import('@/db-v2/test-db')).testDb }));
 *   beforeEach(resetTestDb);
 */
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { drizzle } from 'drizzle-orm/sqlite-proxy';
import { runMigrations } from '@/db/migrate';
import { runBatch, runQuery, type SqliteDatabase } from '@/db/sqlite-exec';
import { MARKER_SQL } from './marker';
import { migrations } from './migrations';
import * as schema from './schema';

let sqlite3: Awaited<ReturnType<typeof sqlite3InitModule>> | undefined;
let current: SqliteDatabase | undefined;

function open(): SqliteDatabase {
  if (!current) throw new Error('Call resetTestDb() before using the v2 test database');
  return current;
}

/** Replaces the test database with a fresh, fully migrated v2 one. */
export async function resetTestDb(): Promise<void> {
  sqlite3 ??= await sqlite3InitModule();
  current?.close();
  const db = new sqlite3.oo1.DB(':memory:', 'c');
  db.exec('PRAGMA foreign_keys = ON');
  runMigrations({ exec: (sql) => db.exec(sql), selectValue: (sql) => db.selectValue(sql) }, migrations);
  db.exec(MARKER_SQL);
  current = db;
}

/** Replaces the test database with a copy of a v2 file (e.g. one written by the v1 converter). */
export async function loadTestDb(bytes: Uint8Array): Promise<void> {
  sqlite3 ??= await sqlite3InitModule();
  current?.close();
  const db = new sqlite3.oo1.DB(':memory:', 'c');
  const pointer = sqlite3.wasm.allocFromTypedArray(bytes);
  sqlite3.capi.sqlite3_deserialize(
    db.pointer as never,
    'main',
    pointer,
    bytes.byteLength,
    bytes.byteLength,
    sqlite3.capi.SQLITE_DESERIALIZE_FREEONCLOSE | sqlite3.capi.SQLITE_DESERIALIZE_RESIZEABLE,
  );
  db.exec('PRAGMA foreign_keys = ON');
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
