/**
 * v2's sync (M30): its own Drive file, `finances-v2.sqlite`, next to v1's in the "Simple Financial App"
 * folder, with its own sign-in and state. The sync state lives in v2's device-local `app_meta`, under
 * the same keys as v1's, and v2's restore refuses a v1 file, so the two never mix. Started by the v2
 * layout, so people who only use v1 never load it.
 */
import { eq, sql } from 'drizzle-orm';
import { db, exportDatabase, onDataChange, openDatabase, replaceDatabase } from '@/db-v2/client';
import { appMeta, household } from '@/db-v2/schema';
import { createSyncController, googleClientId, type SyncState, useSyncState } from './create-controller';
import type { LocalStore, SyncMeta } from './engine';
import { GoogleDriveProvider, V2_FILE } from './google-drive';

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

async function getMeta(): Promise<SyncMeta> {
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

async function setMeta(patch: Partial<SyncMeta>): Promise<void> {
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

export const v2LocalStore: LocalStore & { countLocalChange(): Promise<void> } = {
  getMeta,
  setMeta,
  exportDatabase,
  replaceDatabase: async (bytes) => {
    await replaceDatabase(bytes);
  },
  hasHousehold: async () => (await db.select({ id: household.id }).from(household).limit(1).get()) !== undefined,
  countLocalChange: async () => {
    await db
      .insert(appMeta)
      .values({ key: KEYS.changes, value: '1' })
      .onConflictDoUpdate({ target: appMeta.key, set: { value: sql`CAST(${appMeta.value} AS INTEGER) + 1` } });
  },
};

export const v2Sync = createSyncController({
  provider: googleClientId ? new GoogleDriveProvider(googleClientId, V2_FILE) : null,
  store: v2LocalStore,
  onDataChange,
  canSave: async () => (await openDatabase()).persistent,
});

/** v2's sync state, re-rendering on change. */
export function useV2Sync(): SyncState {
  return useSyncState(v2Sync);
}
