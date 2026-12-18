import { describe, expect, it, vi } from 'vitest';
import { createSyncController, type SyncControllerConfig } from './create-controller';

function controller(canSave: boolean) {
  const provider = { name: 'Google Drive', location: 'Drive', hasToken: vi.fn(() => false), preload: vi.fn() };
  const store = {
    getMeta: vi.fn(async () => ({ account: null, changes: 0, syncedChanges: 0 })),
    setMeta: vi.fn(async () => {}),
    exportDatabase: vi.fn(async () => new Uint8Array()),
    replaceDatabase: vi.fn(async () => {}),
    hasHousehold: vi.fn(async () => true),
    countLocalChange: vi.fn(async () => {}),
  };
  const sync = createSyncController({
    provider: provider as unknown as SyncControllerConfig['provider'],
    store: store as unknown as SyncControllerConfig['store'],
    onDataChange: () => () => {},
    canSave: async () => canSave,
  });
  return { sync, provider, store };
}

describe('sync controller', () => {
  it("doesn't sync data that isn't saved on this device (open in another tab)", async () => {
    const { sync, provider, store } = controller(false);
    await sync.syncNow();
    expect(provider.hasToken).not.toHaveBeenCalled();
    expect(store.exportDatabase).not.toHaveBeenCalled();
    expect(store.replaceDatabase).not.toHaveBeenCalled();
  });

  it('syncs when it is saved', async () => {
    const { sync, provider } = controller(true);
    await sync.syncNow();
    expect(provider.hasToken).toHaveBeenCalled();
  });
});
