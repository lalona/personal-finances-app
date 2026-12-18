/** Messages between the main thread (client.ts) and the database worker (worker.ts). */

export type QueryMethod = 'run' | 'all' | 'values' | 'get';

export type Request =
  | { type: 'open' }
  | { type: 'query'; sql: string; params: unknown[]; method: QueryMethod }
  | { type: 'batch'; queries: { sql: string; params: unknown[]; method: QueryMethod }[] }
  | { type: 'export' }
  /** Replaces the whole database with a .sqlite file (restore, or a copy from Google Drive). */
  | { type: 'replace'; bytes: Uint8Array };

export interface OpenResult {
  /** false when OPFS is unavailable and the database lives in memory only (private windows, old browsers). */
  persistent: boolean;
  /** Why it isn't saved: `locked` = the app is open in another tab or window; `unavailable` = no storage here. */
  unsaved?: 'locked' | 'unavailable';
  schemaVersion: number;
  appliedMigrations: string[];
  sqliteVersion: string;
}

export type WorkerMessage = { id: number; request: Request };

export type WorkerReply = { id: number; ok: true; result: unknown } | { id: number; ok: false; error: string };
