/**
 * The sync engine against a fake Drive: first sync on a new device, uploads and downloads, the
 * conflict path and an expired token. Database files are stand-in byte strings.
 */
import { describe, expect, it } from 'vitest';
import { hasLocalChanges, type LocalStore, resolveConflict, type SyncMeta, sync } from './engine';
import { AuthExpiredError, type RemoteFile, type SyncProvider } from './provider';

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
/** What Drive holds now, as text. */
const stored = (drive: FakeDrive) => (drive.file ? text(drive.file.bytes) : null);
const bytesOf = (s: string) => new TextEncoder().encode(s);

/** One Drive shared by every device in a test. */
class FakeDrive {
  file: { id: string; version: number; bytes: Uint8Array; savedFrom: string } | null = null;
  uploads = 0;
  write(contents: string, savedFrom = 'Desktop · Chrome') {
    this.file = {
      id: this.file?.id ?? 'file-1',
      version: (this.file?.version ?? 0) + 1,
      bytes: bytesOf(contents),
      savedFrom,
    };
    return this.meta();
  }
  meta(): RemoteFile | null {
    if (!this.file) return null;
    const { id, version, savedFrom, bytes } = this.file;
    return { id, version, savedFrom, sizeBytes: bytes.length, modifiedTime: '2026-12-03T09:40:00Z' };
  }
}

class FakeProvider implements SyncProvider {
  readonly name = 'Google Drive';
  readonly location = 'My Drive / Simple Financial App / finances.sqlite';
  token = true;
  /** The next call fails as if the token had expired. */
  expireOnNextCall = false;
  constructor(private drive: FakeDrive) {}
  private check() {
    if (this.expireOnNextCall) {
      this.expireOnNextCall = false;
      throw new AuthExpiredError();
    }
    if (!this.token) throw new AuthExpiredError();
  }
  hasToken() {
    return this.token;
  }
  async signIn() {
    this.token = true;
    return { email: 'me@example.com', name: 'Me' };
  }
  signOut() {
    this.token = false;
  }
  async find() {
    this.check();
    return this.drive.meta();
  }
  async get(id: string) {
    this.check();
    return this.drive.file?.id === id ? this.drive.meta() : null;
  }
  async download(id: string) {
    this.check();
    if (this.drive.file?.id !== id) throw new Error('not found');
    return this.drive.file.bytes;
  }
  async create(bytes: Uint8Array, savedFrom: string) {
    this.check();
    this.drive.uploads++;
    return this.drive.write(text(bytes), savedFrom) as RemoteFile;
  }
  async update(id: string, bytes: Uint8Array, savedFrom: string) {
    this.check();
    if (this.drive.file?.id !== id) throw new Error('not found');
    this.drive.uploads++;
    return this.drive.write(text(bytes), savedFrom) as RemoteFile;
  }
}

/** A device: its database (as a string) and its app_meta. */
class FakeDevice implements LocalStore {
  meta: SyncMeta = {
    account: 'me@example.com',
    accountName: 'Me',
    fileId: null,
    syncedVersion: null,
    lastSyncAt: null,
    changes: 0,
    syncedChanges: 0,
  };
  /** Runs during the next export, as if the user saved something while the upload was going. */
  duringExport: (() => void) | null = null;
  constructor(public data: string) {}
  edit(data: string) {
    this.data = data;
    this.meta.changes++;
  }
  async getMeta() {
    return { ...this.meta };
  }
  async setMeta(patch: Partial<SyncMeta>) {
    this.meta = { ...this.meta, ...patch };
  }
  async exportDatabase() {
    const bytes = bytesOf(this.data);
    this.duringExport?.();
    this.duringExport = null;
    return bytes;
  }
  async replaceDatabase(bytes: Uint8Array) {
    this.data = text(bytes);
  }
  async hasHousehold() {
    return this.data !== '';
  }
}

const options = { device: 'Phone · Chrome', now: () => new Date('2026-12-03T09:14:00Z') };

describe('sync', () => {
  it('first sync with nothing in Drive saves this device’s copy', async () => {
    const drive = new FakeDrive();
    const phone = new FakeDevice('phone v1');
    const result = await sync(new FakeProvider(drive), phone, options);
    expect(result.status).toBe('created');
    expect(stored(drive)).toBe('phone v1');
    expect(drive.file?.savedFrom).toBe('Phone · Chrome');
    expect(phone.meta).toMatchObject({ fileId: 'file-1', syncedVersion: 1, lastSyncAt: '2026-12-03T09:14:00.000Z' });
  });

  it('first sync on a new device with nothing set up takes Drive’s copy', async () => {
    const drive = new FakeDrive();
    drive.write('desktop v1');
    const phone = new FakeDevice('');
    phone.meta.changes = 2; // setup screens visited, nothing kept
    const result = await sync(new FakeProvider(drive), phone, options);
    expect(result.status).toBe('downloaded');
    expect(phone.data).toBe('desktop v1');
    expect(phone.meta).toMatchObject({ fileId: 'file-1', syncedVersion: 1 });
    expect(hasLocalChanges(phone.meta)).toBe(false);
    expect(drive.uploads).toBe(0);
  });

  it('first sync on a device that already has its own data asks which copy to keep', async () => {
    const drive = new FakeDrive();
    drive.write('desktop v1');
    const phone = new FakeDevice('phone v1');
    const result = await sync(new FakeProvider(drive), phone, options);
    expect(result).toMatchObject({ status: 'conflict', remote: { id: 'file-1', savedFrom: 'Desktop · Chrome' } });
    expect(phone.data).toBe('phone v1');
    expect(stored(drive)).toBe('desktop v1');
  });

  it('uploads local changes, then has nothing to do', async () => {
    const drive = new FakeDrive();
    const provider = new FakeProvider(drive);
    const phone = new FakeDevice('v1');
    await sync(provider, phone, options);
    phone.edit('v2');
    expect(await sync(provider, phone, options)).toMatchObject({ status: 'uploaded' });
    expect(drive.file?.version).toBe(2);
    expect(phone.meta.syncedVersion).toBe(2);
    expect(await sync(provider, phone, options)).toEqual({ status: 'up-to-date' });
    expect(drive.uploads).toBe(2);
  });

  it('a change saved during an upload goes up next time', async () => {
    const drive = new FakeDrive();
    const provider = new FakeProvider(drive);
    const phone = new FakeDevice('v1');
    await sync(provider, phone, options);
    phone.edit('v2');
    phone.duringExport = () => phone.edit('v3');
    await sync(provider, phone, options);
    expect(stored(drive)).toBe('v2');
    expect(hasLocalChanges(phone.meta)).toBe(true);
    await sync(provider, phone, options);
    expect(stored(drive)).toBe('v3');
  });

  it('downloads a newer copy when this device has no changes', async () => {
    const drive = new FakeDrive();
    const phone = new FakeDevice('v1');
    const desktop = new FakeDevice('');
    await sync(new FakeProvider(drive), phone, options);
    await sync(new FakeProvider(drive), desktop, options);
    desktop.edit('v2 from desktop');
    await sync(new FakeProvider(drive), desktop, options);
    expect(await sync(new FakeProvider(drive), phone, options)).toMatchObject({ status: 'downloaded' });
    expect(phone.data).toBe('v2 from desktop');
  });

  it('never overwrites a newer copy: both changed is a conflict', async () => {
    const drive = new FakeDrive();
    const provider = new FakeProvider(drive);
    const phone = new FakeDevice('v1');
    await sync(provider, phone, options);
    drive.write('v2 from desktop');
    phone.edit('v2 from phone');
    const result = await sync(provider, phone, options);
    expect(result).toMatchObject({ status: 'conflict', remote: { version: 2 } });
    expect(stored(drive)).toBe('v2 from desktop');
    expect(phone.data).toBe('v2 from phone');
    expect(drive.uploads).toBe(1);
  });

  it('a conflict settled with Drive’s copy replaces this device’s data', async () => {
    const drive = new FakeDrive();
    const provider = new FakeProvider(drive);
    const phone = new FakeDevice('v1');
    await sync(provider, phone, options);
    drive.write('v2 from desktop');
    phone.edit('v2 from phone');
    expect(await resolveConflict(provider, phone, 'use-remote', options)).toMatchObject({ status: 'downloaded' });
    expect(phone.data).toBe('v2 from desktop');
    expect(phone.meta.syncedVersion).toBe(2);
    expect(await sync(provider, phone, options)).toEqual({ status: 'up-to-date' });
  });

  it('a conflict settled with this device’s copy replaces Drive’s', async () => {
    const drive = new FakeDrive();
    const provider = new FakeProvider(drive);
    const phone = new FakeDevice('v1');
    await sync(provider, phone, options);
    drive.write('v2 from desktop');
    phone.edit('v2 from phone');
    expect(await resolveConflict(provider, phone, 'keep-local', options)).toMatchObject({ status: 'uploaded' });
    expect(stored(drive)).toBe('v2 from phone');
    expect(phone.meta.syncedVersion).toBe(3);
    expect(hasLocalChanges(phone.meta)).toBe(false);
  });

  it('a deleted Drive file is saved again', async () => {
    const drive = new FakeDrive();
    const provider = new FakeProvider(drive);
    const phone = new FakeDevice('v1');
    await sync(provider, phone, options);
    drive.file = null;
    expect(await sync(provider, phone, options)).toMatchObject({ status: 'created' });
    expect(stored(drive)).toBe('v1');
  });

  it('an expired token stops sync until the user taps to sign in', async () => {
    const drive = new FakeDrive();
    const provider = new FakeProvider(drive);
    const phone = new FakeDevice('v1');
    await sync(provider, phone, options);
    phone.edit('v2');
    provider.expireOnNextCall = true;
    expect(await sync(provider, phone, options)).toEqual({ status: 'needs-sign-in' });
    expect(provider.hasToken()).toBe(false);
    expect(await sync(provider, phone, options)).toEqual({ status: 'needs-sign-in' });
    expect(hasLocalChanges(phone.meta)).toBe(true);
    await provider.signIn();
    expect(await sync(provider, phone, options)).toMatchObject({ status: 'uploaded' });
    expect(stored(drive)).toBe('v2');
  });

  it('does nothing while sync is off', async () => {
    const phone = new FakeDevice('v1');
    phone.meta.account = null;
    expect(await sync(new FakeProvider(new FakeDrive()), phone, options)).toEqual({ status: 'off' });
  });
});
