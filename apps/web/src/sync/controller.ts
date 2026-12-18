/** v1's sync: its Drive file, finances.sqlite, and its database (see ./create-controller.ts). */
import { onDataChange, openDatabase } from '@/db/client';
import { setSyncAccountId } from '@/db/repo';
import { createSyncController, googleClientId, type SyncState, useSyncState } from './create-controller';
import { GoogleDriveProvider, V1_FILE } from './google-drive';
import { countLocalChange, localStore } from './local-store';

export { deviceLabel, googleClientId, type SyncController, type SyncState, type SyncStatus } from './create-controller';

const v1 = createSyncController({
  provider: googleClientId ? new GoogleDriveProvider(googleClientId, V1_FILE) : null,
  store: { ...localStore, countLocalChange },
  onDataChange,
  onAccount: setSyncAccountId,
  canSave: async () => (await openDatabase()).persistent,
});

/** v1's sync state. */
export function useSync(): SyncState {
  return useSyncState(v1);
}

export const { syncNow, connect, disconnect, chooseCopy, postponeConflict, showConflict, startSync, preloadSignIn } =
  v1;
