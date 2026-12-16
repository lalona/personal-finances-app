/**
 * Checking a .sqlite file before it replaces the database (restore from backup, or a copy from
 * Google Drive), and keeping this device's own `app_meta` across the swap. Shared by the worker
 * and the unit tests, so both check files the same way.
 */
import type sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import type { SqliteDatabase } from './sqlite-exec';

type Sqlite3 = Awaited<ReturnType<typeof sqlite3InitModule>>;

/** Every SQLite database file starts with these 16 bytes. */
const HEADER = 'SQLite format 3\0';

export class BackupError extends Error {
  override name = 'BackupError';
}

export function isSqliteFile(bytes: Uint8Array): boolean {
  if (bytes.length < 100) return false;
  for (let i = 0; i < HEADER.length; i++) if (bytes[i] !== HEADER.charCodeAt(i)) return false;
  return true;
}

/** Opens a copy of the file as an in-memory database. The caller closes it. */
export function deserialize(sqlite3: Sqlite3, bytes: Uint8Array): SqliteDatabase {
  const db = new sqlite3.oo1.DB(':memory:', 'c');
  const pointer = sqlite3.wasm.allocFromTypedArray(bytes);
  const rc = sqlite3.capi.sqlite3_deserialize(
    db.pointer as never,
    'main',
    pointer,
    bytes.byteLength,
    bytes.byteLength,
    sqlite3.capi.SQLITE_DESERIALIZE_FREEONCLOSE | sqlite3.capi.SQLITE_DESERIALIZE_RESIZEABLE,
  );
  if (rc !== 0) {
    db.close();
    throw new BackupError("This file couldn't be opened as a database.");
  }
  return db;
}

export interface BackupInfo {
  /** The file's `PRAGMA user_version`: how many migrations it has. */
  schemaVersion: number;
  /** false for a file with no household yet (a device that never finished setup). */
  hasHousehold: boolean;
}

/** Which database a file is: v1's (`entry` ledger) or v2's (`movement` ledger, marked `schema = v2`). */
export type AppVersion = 'v1' | 'v2';

const WRONG_VERSION: Record<AppVersion, string> = {
  v1: 'This is a backup from the new version (v2). Restore it there: Settings → Use the new version → Settings → Restore.',
  v2: 'This is a backup from the previous version (v1). Restore it in the previous version’s Settings.',
};

function fileVersion(db: SqliteDatabase, tables: string[]): AppVersion | null {
  if (tables.includes('movement') && tables.includes('app_meta')) {
    const marker = db.selectValue("SELECT value FROM app_meta WHERE key = 'schema'");
    if (marker === 'v2') return 'v2';
  }
  if (tables.includes('entry')) return 'v1';
  return null;
}

/**
 * Checks that the file is a database from this app that this version can open: SQLite, not
 * damaged, has the app's tables, is from the same version of the app (v1 or v2; each keeps its own
 * file), and its data version is not newer than the app's.
 */
export function inspectBackup(
  sqlite3: Sqlite3,
  bytes: Uint8Array,
  appSchemaVersion: number,
  app: AppVersion = 'v1',
): BackupInfo {
  if (!isSqliteFile(bytes))
    throw new BackupError("This isn't a backup from Simple Financial App (not a .sqlite file).");
  const db = deserialize(sqlite3, bytes);
  try {
    if (db.selectValue('PRAGMA quick_check') !== 'ok') throw new BackupError('This backup is damaged.');
    const tables = db.selectValues("SELECT name FROM sqlite_master WHERE type = 'table'") as string[];
    const version = tables.includes('household') ? fileVersion(db, tables) : null;
    if (version === null) throw new BackupError("This isn't a backup from Simple Financial App.");
    if (version !== app) throw new BackupError(WRONG_VERSION[app]);
    const schemaVersion = Number(db.selectValue('PRAGMA user_version') ?? 0);
    if (schemaVersion > appSchemaVersion) {
      throw new BackupError(
        `This backup is from a newer version of the app (data v${schemaVersion}; this one reads up to v${appSchemaVersion}). Update the app first.`,
      );
    }
    const hasHousehold = Number(db.selectValue('SELECT count(*) FROM household')) > 0;
    return { schemaVersion, hasHousehold };
  } finally {
    db.close();
  }
}

export type DeviceMeta = [key: string, value: string][];

/** This device's `app_meta` rows (device ID, sync state), to carry across a replace. */
export function readDeviceMeta(db: SqliteDatabase): DeviceMeta {
  const tables = db.selectValues("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'app_meta'");
  if (tables.length === 0) return [];
  return db.exec({ sql: 'SELECT key, value FROM app_meta', rowMode: 'array', returnValue: 'resultRows' }) as DeviceMeta;
}

/** Replaces the file's `app_meta` (another device's, or a backup's) with this device's rows. */
export function writeDeviceMeta(db: SqliteDatabase, rows: DeviceMeta): void {
  db.transaction(() => {
    db.exec('DELETE FROM app_meta');
    for (const [key, value] of rows)
      db.exec({ sql: 'INSERT INTO app_meta (key, value) VALUES (?, ?)', bind: [key, value] });
  });
}
