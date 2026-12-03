/**
 * Whole-file sync sits behind this interface (decisions.md, "Sync providers"). Google Drive is
 * the only provider in v1; OneDrive or Dropbox can be added later without touching the engine.
 */

/** The database file in the provider's storage. */
export interface RemoteFile {
  id: string;
  /** Goes up every time the file changes. Compared with the version this device last synced. */
  version: number;
  modifiedTime: string;
  sizeBytes: number | null;
  /** The device that saved it last, e.g. "Desktop · Chrome", when known. */
  savedFrom: string | null;
}

export interface SyncAccount {
  email: string;
  name: string;
}

/** The sign-in has expired (or was revoked): the user has to tap to sign in again. */
export class AuthExpiredError extends Error {
  override name = 'AuthExpiredError';
  constructor() {
    super('Sign in again to sync');
  }
}

export interface SyncProvider {
  /** "Google Drive". */
  readonly name: string;
  /** Where the file lives, for Settings: "My Drive / Simple Financial App / finances.sqlite". */
  readonly location: string;
  /** Whether a usable access token is in memory. Tokens are never stored. */
  hasToken(): boolean;
  /** Opens the provider's sign-in. Must be called from a tap (browsers block pop-ups otherwise). */
  signIn(hint?: string): Promise<SyncAccount>;
  /** Forgets the token. */
  signOut(): void;
  /** The database file this app saved before, if any (on any device). */
  find(): Promise<RemoteFile | null>;
  /** The file's current metadata, or null when it was deleted or trashed. */
  get(id: string): Promise<RemoteFile | null>;
  download(id: string): Promise<Uint8Array>;
  /** Saves a new file and returns it. */
  create(bytes: Uint8Array, savedFrom: string): Promise<RemoteFile>;
  /** Replaces the file's contents and returns the new metadata. */
  update(id: string, bytes: Uint8Array, savedFrom: string): Promise<RemoteFile>;
}
