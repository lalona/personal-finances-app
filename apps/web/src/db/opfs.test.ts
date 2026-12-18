import { afterEach, describe, expect, it, vi } from 'vitest';
import { installPool, POOL_TRIES } from './opfs';

type Sqlite = Parameters<typeof installPool>[0];

function fakeSqlite(failures: number) {
  let calls = 0;
  const install = vi.fn(async () => {
    calls++;
    if (calls <= failures) throw new Error('NoModificationAllowedError: Access Handles cannot be created');
    return { pool: true };
  });
  return { sqlite: { installOpfsSAHPoolVfs: install } as unknown as Sqlite, install };
}

const noWait = async () => {};

function withOpfs() {
  vi.stubGlobal(
    'FileSystemFileHandle',
    class {
      createSyncAccessHandle() {}
    },
  );
  vi.stubGlobal('navigator', { storage: { getDirectory: async () => ({}) } });
}

afterEach(() => vi.unstubAllGlobals());

describe('installPool', () => {
  it('opens the pool', async () => {
    const { sqlite } = fakeSqlite(0);
    expect(await installPool(sqlite, 'p', noWait)).toEqual({ pool: { pool: true } });
  });

  it('retries while another page lets go of the file, then opens it', async () => {
    withOpfs();
    const { sqlite, install } = fakeSqlite(2);
    expect(await installPool(sqlite, 'p', noWait)).toEqual({ pool: { pool: true } });
    expect(install).toHaveBeenCalledTimes(3);
    expect(install).toHaveBeenCalledWith({ name: 'p', forceReinitIfPreviouslyFailed: true });
  });

  it('reports the file as locked when it stays in use (open in another tab)', async () => {
    withOpfs();
    const { sqlite, install } = fakeSqlite(99);
    expect(await installPool(sqlite, 'p', noWait)).toMatchObject({ unsaved: 'locked' });
    expect(install).toHaveBeenCalledTimes(POOL_TRIES);
  });

  it('reports no storage at once when the browser has no OPFS (a private window)', async () => {
    vi.stubGlobal('FileSystemFileHandle', undefined);
    const { sqlite, install } = fakeSqlite(99);
    expect(await installPool(sqlite, 'p', noWait)).toMatchObject({ unsaved: 'unavailable' });
    expect(install).toHaveBeenCalledTimes(1);
  });
});
