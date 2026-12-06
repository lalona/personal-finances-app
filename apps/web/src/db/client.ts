/**
 * Main-thread side of the database: a promise-based RPC to the worker, exposed as a
 * Drizzle database (`db`). Screens never talk to the worker directly; they use
 * TanStack Query around functions that use `db`.
 */
import { drizzle } from 'drizzle-orm/sqlite-proxy';
import { record, recordError } from '@/lib/diagnostics';
import type { OpenResult, Request, WorkerReply } from './protocol';
import * as schema from './schema';

const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });

let nextId = 1;
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

worker.onerror = (event) => recordError(event.error ?? event.message, 'database worker');

worker.onmessage = (event: MessageEvent<WorkerReply>) => {
  const reply = event.data;
  const waiter = pending.get(reply.id);
  if (!waiter) return;
  pending.delete(reply.id);
  if (reply.ok) waiter.resolve(reply.result);
  else waiter.reject(new Error(reply.error));
};

function call<T>(request: Request): Promise<T> {
  const id = nextId++;
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
    worker.postMessage({ id, request });
  });
}

let opened: Promise<OpenResult> | undefined;

// Writes to the user's data (anything but the device-local app_meta), so sync knows to upload.
const listeners = new Set<() => void>();
const isDataWrite = (sql: string) => /^\s*(insert|update|delete|replace)\b/i.test(sql) && !/\bapp_meta\b/.test(sql);

/** Calls `listener` after every write to the user's data. Returns the unsubscribe function. */
export function onDataChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function changed(sqls: string[]) {
  if (sqls.some(isDataWrite)) for (const listener of listeners) listener();
}

/** Opens the database and applies pending migrations. Safe to call more than once. */
export function openDatabase(): Promise<OpenResult> {
  opened ??= call<OpenResult>({ type: 'open' }).then(
    (result) => {
      if (result.appliedMigrations.length > 0) {
        record('migration', `ran ${result.appliedMigrations.join(', ')} → version ${result.schemaVersion}`);
      }
      return result;
    },
    (error: unknown) => {
      recordError(error, 'opening the database');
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
    // For "get", Drizzle expects the single row, or undefined when there is none.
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

/**
 * Replaces the whole database with a .sqlite file (restore, or Google Drive's copy). The file is
 * checked first; this device's `app_meta` is kept. Callers invalidate every query afterwards.
 */
export async function replaceDatabase(bytes: Uint8Array): Promise<OpenResult> {
  await openDatabase();
  const result = await call<OpenResult>({ type: 'replace', bytes });
  if (result.appliedMigrations.length > 0) {
    record(
      'migration',
      `ran ${result.appliedMigrations.join(', ')} on a replaced copy → version ${result.schemaVersion}`,
    );
  }
  opened = Promise.resolve(result);
  return result;
}

/** The whole database as a .sqlite file (for backups and Google Drive sync). */
export async function exportDatabase(): Promise<Uint8Array> {
  await openDatabase();
  return call<Uint8Array>({ type: 'export' });
}
