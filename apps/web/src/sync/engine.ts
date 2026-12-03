/**
 * Whole-file sync (decisions.md): pull before editing, and before every upload read the remote
 * file's version and refuse to overwrite a copy newer than the one this device last synced.
 *
 * Local changes are counted, not flagged: every write bumps `changes`, and a sync records how
 * many it covered in `syncedChanges`. A write that lands while an upload is in flight stays
 * unsynced, so it goes up next time.
 */
import { AuthExpiredError, type RemoteFile, type SyncProvider } from './provider';

/** This device's sync state, kept in `app_meta` (never synced). */
export interface SyncMeta {
  /** The signed-in account's email; null when sync is off. */
  account: string | null;
  accountName: string | null;
  fileId: string | null;
  /** The remote version this device last downloaded or uploaded. */
  syncedVersion: number | null;
  lastSyncAt: string | null;
  changes: number;
  syncedChanges: number;
}

/** The device side: its database and its sync state. */
export interface LocalStore {
  getMeta(): Promise<SyncMeta>;
  setMeta(patch: Partial<SyncMeta>): Promise<void>;
  exportDatabase(): Promise<Uint8Array>;
  replaceDatabase(bytes: Uint8Array): Promise<void>;
  hasHousehold(): Promise<boolean>;
}

export type SyncResult =
  | { status: 'off' }
  | { status: 'needs-sign-in' }
  | { status: 'up-to-date' }
  | { status: 'created' | 'uploaded' | 'downloaded'; file: RemoteFile }
  /** Both copies changed since they last matched; the user picks one (SyncConflict). */
  | { status: 'conflict'; remote: RemoteFile };

export const hasLocalChanges = (meta: SyncMeta) => meta.changes > meta.syncedChanges;

export interface SyncOptions {
  /** "Phone · Chrome": saved on the remote file so the other device can say where it came from. */
  device: string;
  now?: () => Date;
}

export async function sync(provider: SyncProvider, store: LocalStore, options: SyncOptions): Promise<SyncResult> {
  const meta = await store.getMeta();
  if (!meta.account) return { status: 'off' };
  if (!provider.hasToken()) return { status: 'needs-sign-in' };
  try {
    return await syncSignedIn(provider, store, meta, options);
  } catch (error) {
    if (error instanceof AuthExpiredError) {
      provider.signOut();
      return { status: 'needs-sign-in' };
    }
    throw error;
  }
}

async function syncSignedIn(
  provider: SyncProvider,
  store: LocalStore,
  meta: SyncMeta,
  options: SyncOptions,
): Promise<SyncResult> {
  // The file this device synced with, or (first sync, or it was deleted) the one another device saved.
  let remote = meta.fileId ? await provider.get(meta.fileId) : null;
  const linked = remote !== null;
  remote ??= await provider.find();

  if (!remote) {
    const bytes = await store.exportDatabase();
    const file = await provider.create(bytes, options.device);
    await synced(store, file, meta.changes, options);
    return { status: 'created', file };
  }

  if (!linked) {
    // First sync on this device. A device with nothing set up takes Drive's copy; one that
    // already has its own data must not silently replace either copy.
    if (!(await store.hasHousehold())) return download(provider, store, remote, options);
    return { status: 'conflict', remote };
  }

  if (meta.syncedVersion === null || remote.version > meta.syncedVersion) {
    if (hasLocalChanges(meta)) return { status: 'conflict', remote };
    return download(provider, store, remote, options);
  }

  if (!hasLocalChanges(meta)) {
    await store.setMeta({ lastSyncAt: (options.now?.() ?? new Date()).toISOString() });
    return { status: 'up-to-date' };
  }
  return upload(provider, store, remote, meta.changes, options);
}

async function download(
  provider: SyncProvider,
  store: LocalStore,
  remote: RemoteFile,
  options: SyncOptions,
): Promise<SyncResult> {
  const bytes = await provider.download(remote.id);
  await store.replaceDatabase(bytes);
  // The database now matches Drive: every change counted so far is in it.
  const { changes } = await store.getMeta();
  await synced(store, remote, changes, options);
  return { status: 'downloaded', file: remote };
}

async function upload(
  provider: SyncProvider,
  store: LocalStore,
  remote: RemoteFile,
  changes: number,
  options: SyncOptions,
): Promise<SyncResult> {
  const bytes = await store.exportDatabase();
  const file = await provider.update(remote.id, bytes, options.device);
  await synced(store, file, changes, options);
  return { status: 'uploaded', file };
}

async function synced(store: LocalStore, file: RemoteFile, changes: number, options: SyncOptions) {
  await store.setMeta({
    fileId: file.id,
    syncedVersion: file.version,
    syncedChanges: changes,
    lastSyncAt: (options.now?.() ?? new Date()).toISOString(),
  });
}

export type ConflictChoice = 'use-remote' | 'keep-local';

/**
 * Settles a conflict. `use-remote` replaces this device's data with the remote copy (the screen
 * offers to save a backup first); `keep-local` overwrites the remote copy with this device's.
 */
export async function resolveConflict(
  provider: SyncProvider,
  store: LocalStore,
  choice: ConflictChoice,
  options: SyncOptions,
): Promise<SyncResult> {
  try {
    const meta = await store.getMeta();
    const remote = (meta.fileId ? await provider.get(meta.fileId) : null) ?? (await provider.find());
    if (!remote) return await sync(provider, store, options);
    if (choice === 'use-remote') return await download(provider, store, remote, options);
    return await upload(provider, store, remote, meta.changes, options);
  } catch (error) {
    if (error instanceof AuthExpiredError) {
      provider.signOut();
      return { status: 'needs-sign-in' };
    }
    throw error;
  }
}
