/**
 * A sync controller for one database. Runs sync: on open, a few seconds after each change and when the app comes back
 * to the foreground, while the Google token is valid. Screens read the state with `useSync()`.
 * Without `VITE_GOOGLE_CLIENT_ID` sync is unavailable and Settings hides it; backups still work.
 *
 * One controller per database: v1's (`./controller.ts`) and v2's (`./v2.ts`), each with its own Drive
 * file, sign-in and state. This module loads neither database.
 */
import { useSyncExternalStore } from 'react';
import { record, recordError } from '@/lib/diagnostics';
import { queryClient } from '@/lib/query-client';
import {
  type ConflictChoice,
  hasLocalChanges,
  type LocalStore,
  resolveConflict,
  type SyncResult,
  sync,
} from './engine';
import type { GoogleDriveProvider } from './google-drive';
import type { RemoteFile } from './provider';

export const googleClientId = (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim() || null;

/** How long after a change to sync, so a burst of edits goes up once. */
const DEBOUNCE_MS = 4000;

export type SyncStatus = 'unavailable' | 'off' | 'idle' | 'syncing' | 'needs-sign-in' | 'conflict' | 'error';

export interface SyncState {
  status: SyncStatus;
  provider: { name: string; location: string } | null;
  account: string | null;
  accountName: string | null;
  lastSyncAt: string | null;
  sizeBytes: number | null;
  /** Changes on this device not yet in Drive. */
  pending: boolean;
  conflict: RemoteFile | null;
  /** "Decide later" hides the conflict dialog; the sync chip brings it back. */
  conflictHidden: boolean;
  error: string | null;
}

/** "Phone · Chrome", "Desktop · Safari": saved on the Drive file so the other device can say where it came from. */
export function deviceLabel(ua = navigator.userAgent): string {
  const kind = /iPad|Tablet/i.test(ua) ? 'Tablet' : /Mobi|Android|iPhone/i.test(ua) ? 'Phone' : 'Desktop';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox\//.test(ua)
      ? 'Firefox'
      : /Chrome\/|CriOS/.test(ua)
        ? 'Chrome'
        : /Safari\//.test(ua)
          ? 'Safari'
          : 'Browser';
  return `${kind} · ${browser}`;
}

/** What a controller needs: its Drive file (or no provider), its database's sync store and change signal. */
export interface SyncControllerConfig {
  provider: GoogleDriveProvider | null;
  store: LocalStore & { countLocalChange(): Promise<void> };
  onDataChange(listener: () => void): () => void;
  /** Told the account on connect (its email) and disconnect (null). */
  onAccount?(email: string | null): Promise<void>;
  /**
   * Whether the data is saved on this device. When it isn't (the app is open in another tab, or a
   * private window), nothing syncs: an in-memory copy must never replace the Drive file.
   */
  canSave?(): Promise<boolean>;
}

export interface SyncController {
  /** For `useSyncState`: screens read the state through it. */
  subscribe(listener: () => void): () => void;
  getState(): SyncState;
  syncNow(): Promise<void>;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  chooseCopy(choice: ConflictChoice): Promise<void>;
  postponeConflict(): void;
  showConflict(): void;
  startSync(): void;
  preloadSignIn(): void;
}

export function createSyncController({
  provider,
  store,
  onDataChange,
  onAccount,
  canSave,
}: SyncControllerConfig): SyncController {
  let state: SyncState = {
    status: provider ? 'off' : 'unavailable',
    provider: provider ? { name: provider.name, location: provider.location } : null,
    account: null,
    accountName: null,
    lastSyncAt: null,
    sizeBytes: null,
    pending: false,
    conflict: null,
    conflictHidden: false,
    error: null,
  };
  const listeners = new Set<() => void>();

  function set(patch: Partial<SyncState>) {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  }

  function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }
  const getState = () => state;

  const options = () => ({ device: deviceLabel() });

  async function refreshMeta() {
    const meta = await store.getMeta();
    set({
      account: meta.account,
      accountName: meta.accountName,
      lastSyncAt: meta.lastSyncAt,
      pending: hasLocalChanges(meta),
    });
    return meta;
  }

  /** Applies a result: after a download every screen re-reads the database. */
  async function apply(result: SyncResult) {
    record('sync', result.status);
    if (result.status === 'downloaded') await queryClient.invalidateQueries();
    await refreshMeta();
    switch (result.status) {
      case 'off':
        set({ status: 'off', conflict: null });
        break;
      case 'needs-sign-in':
        set({ status: 'needs-sign-in' });
        break;
      case 'conflict':
        set({ status: 'conflict', conflict: result.remote, conflictHidden: false });
        break;
      case 'up-to-date':
        set({ status: 'idle', conflict: null, error: null });
        break;
      default:
        set({ status: 'idle', conflict: null, error: null, sizeBytes: result.file.sizeBytes });
    }
  }

  let running: Promise<void> | null = null;
  let again = false;

  /** Syncs now (or right after the sync in progress). Never throws; errors land in the state. */
  function syncNow(): Promise<void> {
    if (!provider) return Promise.resolve();
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      try {
        if (canSave && !(await canSave())) return;
        do {
          again = false;
          // A conflict waits for the user's choice; nothing syncs until then.
          if (state.status === 'conflict') break;
          set({ status: provider.hasToken() && state.account ? 'syncing' : state.status, error: null });
          await apply(await sync(provider, store, options()));
        } while (again);
      } catch (error) {
        recordError(error, 'sync');
        set({ status: 'error', error: error instanceof Error ? error.message : String(error) });
      } finally {
        running = null;
      }
    })();
    return running;
  }

  let timer: ReturnType<typeof setTimeout> | undefined;

  function scheduleSync() {
    clearTimeout(timer);
    timer = setTimeout(() => void syncNow(), DEBOUNCE_MS);
  }

  /**
   * Signs in (from a tap) and syncs. The first time on a device this connects sync; later it
   * renews the hour-long token ("Tap to sync").
   */
  async function connect(): Promise<void> {
    if (!provider) return;
    set({ error: null });
    try {
      const account = await provider.signIn(state.account ?? undefined);
      await store.setMeta({ account: account.email, accountName: account.name });
      await onAccount?.(account.email);
    } catch (error) {
      set({ error: error instanceof Error ? error.message : String(error) });
      return;
    }
    await refreshMeta();
    set({ status: 'idle' });
    await syncNow();
  }

  /** Turns sync off on this device. The file in Drive stays; signing in again picks it up. */
  async function disconnect(): Promise<void> {
    provider?.signOut();
    clearTimeout(timer);
    await onAccount?.(null);
    await store.setMeta({ account: null, accountName: null });
    await refreshMeta();
    set({ status: provider ? 'off' : 'unavailable', conflict: null, error: null });
  }

  /** Settles a conflict (SyncConflict). For "Save a backup, then use Drive" the screen saves the backup first. */
  async function chooseCopy(choice: ConflictChoice): Promise<void> {
    if (!provider) return;
    set({ status: 'syncing', error: null });
    try {
      await apply(await resolveConflict(provider, store, choice, options()));
    } catch (error) {
      set({ status: 'conflict', error: error instanceof Error ? error.message : String(error) });
    }
  }

  /** "Decide later": the dialog closes; the conflict stays, and nothing syncs until it is settled. */
  function postponeConflict(): void {
    set({ conflictHidden: true });
  }

  /** Opens the conflict dialog again (from the sync chip). */
  function showConflict(): void {
    set({ conflictHidden: false });
  }

  let started = false;

  function startSync(): void {
    if (started) return;
    started = true;
    onDataChange(() => {
      void store.countLocalChange().then(async () => {
        await refreshMeta();
        if (provider?.hasToken() && state.account) scheduleSync();
      });
    });
    if (!provider) return;
    void refreshMeta().then((meta) => {
      if (meta.account) provider.preload();
      return syncNow();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void syncNow();
    });
  }

  /** Loads Google's sign-in script ahead of a tap (Settings calls this). */
  function preloadSignIn(): void {
    provider?.preload();
  }

  return {
    subscribe,
    getState,
    syncNow,
    connect,
    disconnect,
    chooseCopy,
    postponeConflict,
    showConflict,
    startSync,
    preloadSignIn,
  };
}

/** A controller's state, re-rendering on change. */
export function useSyncState(controller: SyncController): SyncState {
  return useSyncExternalStore(controller.subscribe, controller.getState);
}
