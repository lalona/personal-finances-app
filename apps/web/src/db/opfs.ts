/**
 * Opens a database's OPFS pool, used by both database workers. The pool needs the file to itself, so it
 * fails while another tab or window of the app has it open, and for a moment after a reload or an
 * update, while the old page lets go. That case is retried for a few seconds, then reported as
 * `locked`; a browser with no OPFS at all (a private window) is `unavailable`, with no retry.
 */
import type sqlite3InitModule from '@sqlite.org/sqlite-wasm';

type Sqlite3 = Awaited<ReturnType<typeof sqlite3InitModule>>;
export type Pool = Awaited<ReturnType<Sqlite3['installOpfsSAHPoolVfs']>>;

/** Why a database lives only in memory: open elsewhere, or no storage in this browser. */
export type Unsaved = 'locked' | 'unavailable';

export const POOL_TRIES = 6;
export const POOL_WAIT_MS = 500;

/** Whether this browser has OPFS with sync access handles, so a failure means the file is in use. */
async function hasOpfs(): Promise<boolean> {
  if (typeof FileSystemFileHandle === 'undefined' || !('createSyncAccessHandle' in FileSystemFileHandle.prototype)) {
    return false;
  }
  try {
    await navigator.storage.getDirectory();
    return true;
  } catch {
    return false;
  }
}

export async function installPool(
  sqlite3: Sqlite3,
  name: string,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((done) => setTimeout(done, ms)),
): Promise<{ pool: Pool } | { unsaved: Unsaved; error: unknown }> {
  let error: unknown;
  for (let attempt = 0; attempt < POOL_TRIES; attempt++) {
    try {
      // forceReinitIfPreviouslyFailed: SQLite otherwise hands back the earlier failure. It's in SQLite's
      // code but not its types.
      const options = { name, forceReinitIfPreviouslyFailed: true } as { name: string };
      return { pool: await sqlite3.installOpfsSAHPoolVfs(options) };
    } catch (e) {
      error = e;
      if (!(await hasOpfs())) return { unsaved: 'unavailable', error };
      if (attempt < POOL_TRIES - 1) await wait(POOL_WAIT_MS);
    }
  }
  return { unsaved: 'locked', error };
}
