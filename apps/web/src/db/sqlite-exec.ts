/**
 * Runs one query from Drizzle's sqlite-proxy driver against a SQLite WASM database. Shared by
 * the worker and the in-memory test database, so both behave the same.
 */
import type sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import type { QueryMethod } from './protocol';

type Sqlite3 = Awaited<ReturnType<typeof sqlite3InitModule>>;
export type SqliteDatabase = InstanceType<Sqlite3['oo1']['DB']>;

export function runQuery(db: SqliteDatabase, sql: string, params: unknown[], method: QueryMethod): unknown {
  const bind = params as never;
  if (method === 'run') {
    db.exec({ sql, bind });
    return [];
  }
  const rows = db.exec({ sql, bind, rowMode: 'array', returnValue: 'resultRows' }) as unknown[][];
  // Drizzle's proxy driver expects the first row (or undefined) for "get".
  return method === 'get' ? rows[0] : rows;
}

/** Runs several queries in one transaction: all of them are written, or none. */
export function runBatch(
  db: SqliteDatabase,
  queries: { sql: string; params: unknown[]; method: QueryMethod }[],
): unknown[] {
  return db.transaction(() => queries.map((q) => runQuery(db, q.sql, q.params, q.method)));
}
