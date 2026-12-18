/// <reference lib="webworker" />
/**
 * Runs v2's SQLite database (WebAssembly) off the main thread. It is a separate worker with its own
 * OPFS pool (`sfa2-pool`) and file, so it never opens, locks or migrates v1's database. It is only
 * started when something first uses v2 (see client.ts).
 */
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { runMigrations } from '@/db/migrate';
import { installPool, type Pool } from '@/db/opfs';
import type { OpenResult, Request, WorkerMessage, WorkerReply } from '@/db/protocol';
import { deserialize, inspectBackup, readDeviceMeta, writeDeviceMeta } from '@/db/replace';
import { runBatch, runQuery } from '@/db/sqlite-exec';
import { MARKER_SQL } from './marker';
import { migrations } from './migrations';

type Sqlite3 = Awaited<ReturnType<typeof sqlite3InitModule>>;
type Database = InstanceType<Sqlite3['oo1']['DB']>;

export const V2_POOL = 'sfa2-pool';
export const V2_FILE = '/sfa-v2.sqlite3';

let sqlite3: Sqlite3 | undefined;
let db: Database | undefined;
let poolUtil: Pool | undefined;
let opened: OpenResult | undefined;

async function open(): Promise<OpenResult> {
  sqlite3 = await sqlite3InitModule();
  const installed = await installPool(sqlite3, V2_POOL);
  if ('pool' in installed) {
    poolUtil = installed.pool;
    db = new poolUtil.OpfsSAHPoolDb(V2_FILE);
    return prepare(true);
  }
  console.warn(`Using an in-memory v2 database (${installed.unsaved}). Nothing will be saved.`, installed.error);
  db = new sqlite3.oo1.DB(':memory:', 'c');
  return { ...prepare(false), unsaved: installed.unsaved };
}

/** Turns on foreign keys, applies pending v2 migrations and makes sure the file is marked as v2. */
function prepare(persistent: boolean): OpenResult {
  if (!sqlite3 || !db) throw new Error('The v2 database is not open');
  db.exec('PRAGMA foreign_keys = ON');
  const database = db;
  const result = runMigrations(
    { exec: (sql) => database.exec(sql), selectValue: (sql) => database.selectValue(sql) },
    migrations,
  );
  database.exec(MARKER_SQL);
  return {
    persistent,
    schemaVersion: result.to,
    appliedMigrations: result.applied,
    sqliteVersion: sqlite3.version.libVersion,
  };
}

/**
 * Swaps in a v2 backup: checks it first (a v1 file, another app's or a newer one is refused and the
 * current data is left alone), keeps this device's `app_meta`, then migrates it.
 */
async function replace(bytes: Uint8Array): Promise<OpenResult> {
  if (!sqlite3 || !db || !opened) throw new Error('The v2 database is not open');
  inspectBackup(sqlite3, bytes, migrations.length, 'v2');
  const meta = readDeviceMeta(db);
  db.close();
  if (poolUtil && opened.persistent) {
    await poolUtil.importDb(V2_FILE, bytes);
    db = new poolUtil.OpfsSAHPoolDb(V2_FILE);
  } else {
    db = deserialize(sqlite3, bytes);
  }
  const result = { ...prepare(opened.persistent), unsaved: opened.unsaved };
  writeDeviceMeta(db, meta);
  db.exec(MARKER_SQL);
  return result;
}

async function run(request: Request): Promise<unknown> {
  if (request.type === 'open') {
    opened ??= await open();
    return opened;
  }
  if (!db || !sqlite3) throw new Error('The v2 database is not open');
  switch (request.type) {
    case 'query':
      return runQuery(db, request.sql, request.params, request.method);
    case 'batch':
      return runBatch(db, request.queries);
    case 'export':
      return sqlite3.capi.sqlite3_js_db_export(db);
    case 'replace':
      opened = await replace(request.bytes);
      return opened;
  }
}

// One request at a time, as in v1's worker.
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
