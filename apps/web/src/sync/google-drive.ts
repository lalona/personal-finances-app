/**
 * Google Drive as a sync provider: Google Identity Services for the access token (kept in memory
 * only; it lasts about an hour), Drive REST v3 through `fetch`. Scope `drive.file`: the app sees
 * only the files it created. v1's database is `finances.sqlite` and v2's `finances-v2.sqlite`, in one
 * "Simple Financial App" folder in My Drive; each is tagged with its own `appProperties` role so a
 * device finds its version's file and never the other's.
 */
import { AuthExpiredError, type RemoteFile, type SyncAccount, type SyncProvider } from './provider';

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_NAME = 'Simple Financial App';
const ROLE = 'sfaRole';

/** Which database file a provider syncs: its name and its `sfaRole` tag. */
export interface DriveFileKind {
  name: string;
  role: string;
}
export const V1_FILE: DriveFileKind = { name: 'finances.sqlite', role: 'database' };
export const V2_FILE: DriveFileKind = { name: 'finances-v2.sqlite', role: 'database-v2' };
const FILE_FIELDS = 'id,version,modifiedTime,size,trashed,appProperties';

// The parts of Google Identity Services this file uses.
interface TokenResponse {
  access_token?: string;
  expires_in?: number | string;
  error?: string;
  error_description?: string;
}
interface TokenClient {
  requestAccessToken(overrides?: { prompt?: string; login_hint?: string }): void;
}
interface GoogleAccounts {
  oauth2: {
    initTokenClient(config: {
      client_id: string;
      scope: string;
      callback: (response: TokenResponse) => void;
      error_callback?: (error: { type: string; message?: string }) => void;
    }): TokenClient;
    revoke(token: string, done?: () => void): void;
  };
}
declare global {
  interface Window {
    google?: { accounts: GoogleAccounts };
  }
}

let gisLoading: Promise<GoogleAccounts> | undefined;

function loadIdentityServices(): Promise<GoogleAccounts> {
  gisLoading ??= new Promise<GoogleAccounts>((resolve, reject) => {
    if (window.google?.accounts) return resolve(window.google.accounts);
    const script = Object.assign(document.createElement('script'), {
      src: 'https://accounts.google.com/gsi/client',
      async: true,
    });
    script.onload = () =>
      window.google?.accounts ? resolve(window.google.accounts) : reject(new Error("Google sign-in didn't load"));
    script.onerror = () => {
      gisLoading = undefined;
      reject(new Error("Google sign-in couldn't load. Check the connection and try again."));
    };
    document.head.append(script);
  });
  return gisLoading;
}

interface DriveFile {
  id: string;
  version?: string;
  modifiedTime?: string;
  size?: string;
  trashed?: boolean;
  appProperties?: Record<string, string>;
}

const toRemote = (f: DriveFile): RemoteFile => ({
  id: f.id,
  version: Number(f.version ?? 0),
  modifiedTime: f.modifiedTime ?? '',
  sizeBytes: f.size ? Number(f.size) : null,
  savedFrom: f.appProperties?.savedFrom ?? null,
});

export class GoogleDriveProvider implements SyncProvider {
  readonly name = 'Google Drive';
  readonly location: string;
  private token: { value: string; expiresAt: number } | null = null;

  constructor(
    private clientId: string,
    private file: DriveFileKind = V1_FILE,
  ) {
    this.location = `My Drive / ${FOLDER_NAME} / ${file.name}`;
  }

  hasToken(): boolean {
    return this.token !== null && Date.now() < this.token.expiresAt;
  }

  async signIn(hint?: string): Promise<SyncAccount> {
    // Load before the tap when possible (see preload); a slow load can lose the user gesture.
    const accounts = await loadIdentityServices();
    const response = await new Promise<TokenResponse>((resolve, reject) => {
      const client = accounts.oauth2.initTokenClient({
        client_id: this.clientId,
        scope: SCOPE,
        callback: resolve,
        error_callback: (error) =>
          reject(
            new Error(
              error.type === 'popup_closed'
                ? 'Sign-in was closed before it finished'
                : error.type === 'popup_failed_to_open'
                  ? 'The browser blocked the Google sign-in window. Allow pop-ups for this site and try again.'
                  : (error.message ?? 'Google sign-in failed'),
            ),
          ),
      });
      client.requestAccessToken(hint ? { prompt: '', login_hint: hint } : { prompt: 'consent' });
    });
    if (!response.access_token) {
      throw new Error(response.error_description ?? response.error ?? 'Google sign-in failed');
    }
    // A minute early, so a request never starts with a token about to lapse.
    const seconds = Number(response.expires_in ?? 3600);
    this.token = { value: response.access_token, expiresAt: Date.now() + (seconds - 60) * 1000 };
    const about = await this.json<{ user?: { displayName?: string; emailAddress?: string } }>(
      `${API}/about?fields=user(displayName,emailAddress)`,
    );
    const email = about.user?.emailAddress ?? '';
    return { email, name: about.user?.displayName || email };
  }

  signOut(): void {
    const token = this.token?.value;
    this.token = null;
    if (token) window.google?.accounts.oauth2.revoke(token);
  }

  /** Loads Google's script early, so the sign-in tap opens the window straight away. */
  preload(): void {
    void loadIdentityServices().catch(() => {});
  }

  async find(): Promise<RemoteFile | null> {
    const file = await this.findTagged(this.file.role);
    return file ? toRemote(file) : null;
  }

  async get(id: string): Promise<RemoteFile | null> {
    const response = await this.request(`${API}/files/${id}?fields=${FILE_FIELDS}`);
    if (response.status === 404) return null;
    const file = (await this.check(response).json()) as DriveFile;
    return file.trashed ? null : toRemote(file);
  }

  async download(id: string): Promise<Uint8Array> {
    const response = this.check(await this.request(`${API}/files/${id}?alt=media`));
    return new Uint8Array(await response.arrayBuffer());
  }

  async create(bytes: Uint8Array, savedFrom: string): Promise<RemoteFile> {
    const folder = (await this.findTagged('folder')) ?? (await this.createFolder());
    return this.upload(
      `${UPLOAD}/files?uploadType=multipart&fields=${FILE_FIELDS}`,
      'POST',
      {
        name: this.file.name,
        parents: [folder.id],
        mimeType: 'application/x-sqlite3',
        appProperties: { [ROLE]: this.file.role, savedFrom },
      },
      bytes,
    );
  }

  async update(id: string, bytes: Uint8Array, savedFrom: string): Promise<RemoteFile> {
    // Multipart, so the device name is saved with the contents in one request.
    return this.upload(
      `${UPLOAD}/files/${id}?uploadType=multipart&fields=${FILE_FIELDS}`,
      'PATCH',
      { appProperties: { savedFrom } },
      bytes,
    );
  }

  private async findTagged(role: string): Promise<DriveFile | null> {
    const q = encodeURIComponent(`appProperties has { key='${ROLE}' and value='${role}' } and trashed = false`);
    const result = await this.json<{ files?: DriveFile[] }>(
      `${API}/files?q=${q}&spaces=drive&orderBy=modifiedTime desc&pageSize=1&fields=files(${FILE_FIELDS})`,
    );
    return result.files?.[0] ?? null;
  }

  private async createFolder(): Promise<DriveFile> {
    return this.json<DriveFile>(`${API}/files?fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: FOLDER_NAME,
        mimeType: 'application/vnd.google-apps.folder',
        appProperties: { [ROLE]: 'folder' },
      }),
    });
  }

  private async upload(url: string, method: string, metadata: object, bytes: Uint8Array): Promise<RemoteFile> {
    const boundary = `sfa-${crypto.randomUUID()}`;
    const body = new Blob([
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`,
      `--${boundary}\r\nContent-Type: application/x-sqlite3\r\n\r\n`,
      bytes as BlobPart,
      `\r\n--${boundary}--`,
    ]);
    const file = await this.json<DriveFile>(url, {
      method,
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
    });
    return toRemote(file);
  }

  private async request(url: string, init: RequestInit = {}): Promise<Response> {
    if (!this.hasToken() || !this.token) throw new AuthExpiredError();
    const response = await fetch(url, {
      ...init,
      headers: { ...init.headers, Authorization: `Bearer ${this.token.value}` },
    });
    if (response.status === 401) {
      this.token = null;
      throw new AuthExpiredError();
    }
    return response;
  }

  private check(response: Response): Response {
    if (!response.ok) throw new Error(`Google Drive said no (${response.status}). Try again in a moment.`);
    return response;
  }

  private async json<T>(url: string, init?: RequestInit): Promise<T> {
    return (await this.check(await this.request(url, init)).json()) as T;
  }
}
