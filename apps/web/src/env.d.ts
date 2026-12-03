/** The app's version from package.json, set at build time (vite.config.ts). */
declare const __APP_VERSION__: string;

interface ImportMetaEnv {
  /** The OAuth client ID for Google Drive sync. Without it, Settings hides sync. */
  readonly VITE_GOOGLE_CLIENT_ID?: string;
}
