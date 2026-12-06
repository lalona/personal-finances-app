/** The app's version from package.json, set at build time (vite.config.ts). */
declare const __APP_VERSION__: string;

interface ImportMetaEnv {
  /** The OAuth client ID for Google Drive sync. Without it, Settings hides sync. */
  readonly VITE_GOOGLE_CLIENT_ID?: string;
  /** Firebase web config and the reCAPTCHA Enterprise site key for feedback (M17). Without them, the report buttons are hidden. */
  readonly VITE_FIREBASE_API_KEY?: string;
  readonly VITE_FIREBASE_AUTH_DOMAIN?: string;
  readonly VITE_FIREBASE_PROJECT_ID?: string;
  readonly VITE_FIREBASE_APP_ID?: string;
  readonly VITE_RECAPTCHA_SITE_KEY?: string;
  /** "1" in the e2e build: the fake feedback sender and the crash test route. */
  readonly VITE_E2E?: string;
}
