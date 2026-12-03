/** The sync engine's view of this device: the database and the sync state in `app_meta`. */
import { eq, sql } from 'drizzle-orm';
import { db, exportDatabase, replaceDatabase } from '@/db/client';
import { appMeta, household } from '@/db/schema';
import type { LocalStore, SyncMeta } from './engine';

/** `app_meta` keys. Device-local: a downloaded copy keeps this device's values (see replace.ts). */
const KEYS = {
  account: 'sync_account',
  accountName: 'sync_account_name',
  fileId: 'drive_file_id',
  syncedVersion: 'drive_synced_version',
  lastSyncAt: 'last_sync_at',
  changes: 'local_changes',
  syncedChanges: 'synced_changes',
} as const satisfies Record<keyof SyncMeta, string>;

const NUMBERS = new Set<keyof SyncMeta>(['syncedVersion', 'changes', 'syncedChanges']);

export async function getSyncMeta(): Promise<SyncMeta> {
  const rows = await db.select().from(appMeta).all();
  const value = (key: keyof SyncMeta) => rows.find((r) => r.key === KEYS[key])?.value ?? null;
  const number = (key: keyof SyncMeta) => {
    const v = value(key);
    return v === null ? null : Number(v);
  };
  return {
    account: value('account'),
    accountName: value('accountName'),
    fileId: value('fileId'),
    syncedVersion: number('syncedVersion'),
    lastSyncAt: value('lastSyncAt'),
    changes: number('changes') ?? 0,
    syncedChanges: number('syncedChanges') ?? 0,
  };
}

export async function setSyncMeta(patch: Partial<SyncMeta>): Promise<void> {
  for (const [field, v] of Object.entries(patch) as [keyof SyncMeta, string | number | null][]) {
    const key = KEYS[field];
    if (v === null || v === undefined) {
      await db.delete(appMeta).where(eq(appMeta.key, key));
    } else {
      const value = NUMBERS.has(field) ? String(Number(v)) : String(v);
      await db.insert(appMeta).values({ key, value }).onConflictDoUpdate({ target: appMeta.key, set: { value } });
    }
  }
}

/** Counts one local change (called after every write to the user's data). */
export async function countLocalChange(): Promise<void> {
  await db
    .insert(appMeta)
    .values({ key: KEYS.changes, value: '1' })
    .onConflictDoUpdate({ target: appMeta.key, set: { value: sql`CAST(${appMeta.value} AS INTEGER) + 1` } });
}

export const localStore: LocalStore = {
  getMeta: getSyncMeta,
  setMeta: setSyncMeta,
  exportDatabase,
  replaceDatabase: async (bytes) => {
    await replaceDatabase(bytes);
  },
  hasHousehold: async () => (await db.select({ id: household.id }).from(household).limit(1).get()) !== undefined,
};
