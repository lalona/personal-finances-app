/// <reference lib="webworker" />
/**
 * Runs SQLite (WebAssembly) off the main thread. The database file lives in the
 * Origin Private File System through the `opfs-sahpool` VFS, which needs no special
 * server headers, so it works on GitHub Pages.
 */
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { runMigrations } from './migrate';
import { migrations } from './migrations';
import { installPool, type Pool } from './opfs';
import type { OpenResult, Request, WorkerMessage, WorkerReply } from './protocol';
import { deserialize, inspectBackup, readDeviceMeta, writeDeviceMeta } from './replace';
import { runBatch, runQuery } from './sqlite-exec';

type Sqlite3 = Awaited<ReturnType<typeof sqlite3InitModule>>;
type Database = InstanceType<Sqlite3['oo1']['DB']>;

const DB_FILE = '/simple-financial-app.sqlite3';

let sqlite3: Sqlite3 | undefined;
let db: Database | undefined;
let poolUtil: Pool | undefined;
let opened: OpenResult | undefined;

async function open(): Promise<OpenResult> {
  sqlite3 = await sqlite3InitModule();
  const installed = await installPool(sqlite3, 'sfa-pool');
  if ('pool' in installed) {
    poolUtil = installed.pool;
    db = new poolUtil.OpfsSAHPoolDb(DB_FILE);
    return prepare(true);
  }
  console.warn(`Using an in-memory database (${installed.unsaved}). Nothing will be saved.`, installed.error);
  db = new sqlite3.oo1.DB(':memory:', 'c');
  return { ...prepare(false), unsaved: installed.unsaved };
}

/** Turns on foreign keys and applies pending migrations to the open database. */
function prepare(persistent: boolean): OpenResult {
  if (!sqlite3 || !db) throw new Error('Database is not open');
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

/**
 * Swaps in another database file: checks it, keeps this device's `app_meta`, then migrates it.
 * The file is checked before anything is closed, so a bad file leaves the current data alone.
 */
async function replace(bytes: Uint8Array): Promise<OpenResult> {
  if (!sqlite3 || !db || !opened) throw new Error('Database is not open');
  inspectBackup(sqlite3, bytes, migrations.length);
  const meta = readDeviceMeta(db);
  db.close();
  if (poolUtil && opened.persistent) {
    await poolUtil.importDb(DB_FILE, bytes);
    db = new poolUtil.OpfsSAHPoolDb(DB_FILE);
  } else {
    db = deserialize(sqlite3, bytes);
  }
  const result = { ...prepare(opened.persistent), unsaved: opened.unsaved };
  writeDeviceMeta(db, meta);
  return result;
}

function handle(request: Request): unknown {
  switch (request.type) {
    case 'query':
      if (!db) throw new Error('Database is not open');
      return runQuery(db, request.sql, request.params, request.method);
    case 'batch':
      if (!db) throw new Error('Database is not open');
      return runBatch(db, request.queries);
    case 'export': {
      if (!sqlite3 || !db) throw new Error('Database is not open');
      return sqlite3.capi.sqlite3_js_db_export(db);
    }
    case 'open':
    case 'replace':
      throw new Error('unreachable');
  }
}

async function run(request: Request): Promise<unknown> {
  if (request.type === 'open') {
    opened ??= await open();
    return opened;
  }
  if (request.type === 'replace') {
    opened = await replace(request.bytes);
    return opened;
  }
  return handle(request);
}

// One request at a time: a replace awaits the file system, and nothing may run in the middle of it.
let queue: Promise<unknown> = Promise.resolve();

self.onmessage = (event: MessageEvent<WorkerMessage>) => {
  const { id, request } = event.data;
  queue = queue.then(async () => {
    let reply: WorkerReply;
    try {
      reply = { id, ok: true, result: await run(request) };
    } catch (error) {
      reply = { id, ok: false, error: error instanceof Error ? error.message : String(error) };
    }
    self.postMessage(reply);
  });
};
