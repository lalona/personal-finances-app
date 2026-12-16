/**
 * Main-thread side of v2's database, exposed as a Drizzle database (`db`). The worker starts on first
 * use, so people who only use v1 never load v2's database. Screens never use this directly; they use
 * the repository functions in ./repo.
 */
import { drizzle } from 'drizzle-orm/sqlite-proxy';
import type { OpenResult, Request, WorkerReply } from '@/db/protocol';
import { record, recordError } from '@/lib/diagnostics';
import * as schema from './schema';

let worker: Worker | undefined;
let nextId = 1;
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  worker.onerror = (event) => recordError(event.error ?? event.message, 'v2 database worker');
  worker.onmessage = (event: MessageEvent<WorkerReply>) => {
    const reply = event.data;
    const waiter = pending.get(reply.id);
    if (!waiter) return;
    pending.delete(reply.id);
    if (reply.ok) waiter.resolve(reply.result);
    else waiter.reject(new Error(reply.error));
  };
  return worker;
}

function call<T>(request: Request): Promise<T> {
  const id = nextId++;
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
    getWorker().postMessage({ id, request });
  });
}

let opened: Promise<OpenResult> | undefined;

// Writes to the user's data (anything but the device-local app_meta), so v2's sync knows to upload.
const listeners = new Set<() => void>();
const isDataWrite = (sql: string) => /^\s*(insert|update|delete|replace)\b/i.test(sql) && !/\bapp_meta\b/.test(sql);

/** Calls `listener` after every write to v2's data. Returns the unsubscribe function. */
export function onDataChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function changed(sqls: string[]) {
  if (sqls.some(isDataWrite)) for (const listener of listeners) listener();
}

/** Opens v2's database and applies pending v2 migrations. Safe to call more than once. */
export function openDatabase(): Promise<OpenResult> {
  opened ??= call<OpenResult>({ type: 'open' }).then(
    (result) => {
      if (result.appliedMigrations.length > 0) {
        record('migration', `v2: ran ${result.appliedMigrations.join(', ')} → version ${result.schemaVersion}`);
      }
      return result;
    },
    (error: unknown) => {
      recordError(error, 'opening the v2 database');
      throw error;
    },
  );
  return opened;
}

export const db = drizzle(
  async (sql, params, method) => {
    await openDatabase();
    const rows = await call<unknown[] | undefined>({ type: 'query', sql, params, method });
    changed([sql]);
    return { rows: method === 'get' ? (rows as unknown[]) : (rows ?? []) };
  },
  async (queries) => {
    await openDatabase();
    const results = await call<(unknown[] | undefined)[]>({ type: 'batch', queries });
    changed(queries.map((q) => q.sql));
    return results.map((rows, i) => ({
      rows: queries[i]?.method === 'get' ? (rows as unknown[]) : (rows ?? []),
    }));
  },
  { schema },
);

/** The whole v2 database as a .sqlite file. */
export async function exportDatabase(): Promise<Uint8Array> {
  await openDatabase();
  return call<Uint8Array>({ type: 'export' });
}

/**
 * Replaces v2's database with a v2 backup. The worker checks the file first and leaves the current
 * data alone if it is refused (a v1 file, another app's, damaged or from a newer version).
 */
export async function replaceDatabase(bytes: Uint8Array): Promise<OpenResult> {
  await openDatabase();
  const result = await call<OpenResult>({ type: 'replace', bytes });
  if (result.appliedMigrations.length > 0) {
    record(
      'migration',
      `v2: ran ${result.appliedMigrations.join(', ')} on a restored copy → version ${result.schemaVersion}`,
    );
  }
  opened = Promise.resolve(result);
  return result;
}
