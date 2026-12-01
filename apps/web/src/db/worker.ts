/// <reference lib="webworker" />
/**
 * Runs SQLite (WebAssembly) off the main thread. The database file lives in the
 * Origin Private File System through the `opfs-sahpool` VFS, which needs no special
 * server headers, so it works on GitHub Pages.
 */
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { runMigrations } from './migrate';
import { migrations } from './migrations';
import type { OpenResult, QueryMethod, Request, WorkerMessage, WorkerReply } from './protocol';

type Sqlite3 = Awaited<ReturnType<typeof sqlite3InitModule>>;
type Database = InstanceType<Sqlite3['oo1']['DB']>;

const DB_FILE = '/simple-financial-app.sqlite3';

let sqlite3: Sqlite3 | undefined;
let db: Database | undefined;
let poolUtil: Awaited<ReturnType<Sqlite3['installOpfsSAHPoolVfs']>> | undefined;
let opening: Promise<OpenResult> | undefined;

async function open(): Promise<OpenResult> {
  sqlite3 = await sqlite3InitModule();
  let persistent = false;
  try {
    poolUtil = await sqlite3.installOpfsSAHPoolVfs({ name: 'sfa-pool' });
    db = new poolUtil.OpfsSAHPoolDb(DB_FILE);
    persistent = true;
  } catch (error) {
    console.warn('OPFS unavailable; using an in-memory database. Nothing will be saved.', error);
    db = new sqlite3.oo1.DB(':memory:', 'c');
  }
  db.exec('PRAGMA foreign_keys = ON');
  const database = db;
  const result = runMigrations(
    {
      exec: (sql) => database.exec(sql),
      selectValue: (sql) => database.selectValue(sql),
    },
    migrations,
  );
  return {
    persistent,
    schemaVersion: result.to,
    appliedMigrations: result.applied,
    sqliteVersion: sqlite3.version.libVersion,
  };
}

function query(sql: string, params: unknown[], method: QueryMethod): unknown {
  if (!db) throw new Error('Database is not open');
  const bind = params as never;
  if (method === 'run') {
    db.exec({ sql, bind });
    return [];
  }
  const rows = db.exec({ sql, bind, rowMode: 'array', returnValue: 'resultRows' }) as unknown[][];
  // Drizzle's proxy driver expects the first row (or undefined) for "get".
  return method === 'get' ? rows[0] : rows;
}

function handle(request: Request): unknown {
  switch (request.type) {
    case 'query':
      return query(request.sql, request.params, request.method);
    case 'batch': {
      if (!db) throw new Error('Database is not open');
      const database = db;
      return database.transaction(() => request.queries.map((q) => query(q.sql, q.params, q.method)));
    }
    case 'export': {
      if (!sqlite3 || !db) throw new Error('Database is not open');
      return sqlite3.capi.sqlite3_js_db_export(db);
    }
    case 'open':
      throw new Error('unreachable');
  }
}

self.onmessage = async (event: MessageEvent<WorkerMessage>) => {
  const { id, request } = event.data;
  let reply: WorkerReply;
  try {
    if (request.type === 'open') opening ??= open();
    const result = request.type === 'open' ? await opening : handle(request);
    reply = { id, ok: true, result };
  } catch (error) {
    reply = { id, ok: false, error: error instanceof Error ? error.message : String(error) };
  }
  self.postMessage(reply);
};
