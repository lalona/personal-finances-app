/**
 * Main-thread side of the database: a promise-based RPC to the worker, exposed as a
 * Drizzle database (`db`). Screens never talk to the worker directly; they use
 * TanStack Query around functions that use `db`.
 */
import { drizzle } from 'drizzle-orm/sqlite-proxy';
import type { OpenResult, Request, WorkerReply } from './protocol';
import * as schema from './schema';

const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });

let nextId = 1;
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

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

/** Opens the database and applies pending migrations. Safe to call more than once. */
export function openDatabase(): Promise<OpenResult> {
  opened ??= call<OpenResult>({ type: 'open' });
  return opened;
}

export const db = drizzle(
  async (sql, params, method) => {
    await openDatabase();
    const rows = await call<unknown[] | undefined>({ type: 'query', sql, params, method });
    // For "get", Drizzle expects the single row, or undefined when there is none.
    return { rows: method === 'get' ? (rows as unknown[]) : (rows ?? []) };
  },
  async (queries) => {
    await openDatabase();
    const results = await call<(unknown[] | undefined)[]>({ type: 'batch', queries });
    return results.map((rows, i) => ({
      rows: queries[i]?.method === 'get' ? (rows as unknown[]) : (rows ?? []),
    }));
  },
  { schema },
);

/** The whole database as a .sqlite file (for backups and Google Drive sync). */
export async function exportDatabase(): Promise<Uint8Array> {
  await openDatabase();
  return call<Uint8Array>({ type: 'export' });
}
