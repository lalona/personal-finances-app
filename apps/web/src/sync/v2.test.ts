/** v2's sync state lives in v2's own device-local app_meta; writes to v2's data are counted. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetTestDb } from '@/db-v2/test-db';

vi.mock('@/db-v2/client', async () => ({
  db: (await import('@/db-v2/test-db')).testDb,
  exportDatabase: vi.fn(),
  replaceDatabase: vi.fn(),
  onDataChange: vi.fn(() => () => {}),
}));

const { v2LocalStore } = await import('./v2');
const { setUp } = await import('@/db-v2/repo');

beforeEach(resetTestDb);

describe('v2 sync store', () => {
  it('keeps the sync state and counts changes', async () => {
    expect(await v2LocalStore.hasHousehold()).toBe(false);
    expect(await v2LocalStore.getMeta()).toMatchObject({ account: null, changes: 0, syncedChanges: 0 });
    await v2LocalStore.setMeta({ account: 'me@example.com', fileId: 'f2', syncedVersion: 4 });
    await v2LocalStore.countLocalChange();
    await v2LocalStore.countLocalChange();
    expect(await v2LocalStore.getMeta()).toMatchObject({
      account: 'me@example.com',
      fileId: 'f2',
      syncedVersion: 4,
      changes: 2,
    });
    await setUp({ name: 'Home', homeCurrency: 'USD', firstLocation: { name: 'Checking', kind: 'checking' } });
    expect(await v2LocalStore.hasHousehold()).toBe(true);
    await v2LocalStore.setMeta({ account: null });
    expect((await v2LocalStore.getMeta()).account).toBeNull();
  });
});
