/** Each version finds, creates and names only its own Drive file (M30). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GoogleDriveProvider, V1_FILE, V2_FILE } from './google-drive';

function signedIn(file = V1_FILE) {
  const provider = new GoogleDriveProvider('client', file);
  (provider as unknown as { token: { value: string; expiresAt: number } }).token = {
    value: 't',
    expiresAt: Date.now() + 60_000,
  };
  return provider;
}

const calls: { url: string; init?: RequestInit }[] = [];
function fakeDrive(responses: unknown[]) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify(responses.shift() ?? {}), { status: 200 });
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  calls.length = 0;
});

describe('GoogleDriveProvider', () => {
  it('says where each file lives', () => {
    expect(new GoogleDriveProvider('c').location).toBe('My Drive / Simple Financial App / finances.sqlite');
    expect(new GoogleDriveProvider('c', V2_FILE).location).toBe('My Drive / Simple Financial App / finances-v2.sqlite');
  });

  it('looks only for its own role', async () => {
    fakeDrive([{ files: [] }, { files: [] }]);
    expect(await signedIn(V1_FILE).find()).toBeNull();
    expect(await signedIn(V2_FILE).find()).toBeNull();
    const queries = calls.map((c) => decodeURIComponent(new URL(c.url).searchParams.get('q') ?? ''));
    expect(queries[0]).toContain("value='database' }");
    expect(queries[1]).toContain("value='database-v2' }");
  });

  it('creates v2’s file next to v1’s, in the same folder, with its own name and role', async () => {
    fakeDrive([{ files: [{ id: 'folder' }] }, { id: 'f2', version: '1', modifiedTime: 't', size: '3' }]);
    const file = await signedIn(V2_FILE).create(new Uint8Array([1, 2, 3]), 'Phone · Chrome');
    expect(file).toMatchObject({ id: 'f2', version: 1 });
    const folderQuery = decodeURIComponent(new URL(calls[0]?.url ?? '').searchParams.get('q') ?? '');
    expect(folderQuery).toContain("value='folder' }");
    const body = await new Response(calls[1]?.init?.body as Blob).text();
    expect(body).toContain('"name":"finances-v2.sqlite"');
    expect(body).toContain('"parents":["folder"]');
    expect(body).toContain('"sfaRole":"database-v2"');
  });
});
