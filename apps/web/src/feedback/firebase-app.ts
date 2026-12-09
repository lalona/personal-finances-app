/**
 * The one Firebase app the report sender and the admin page share (M17, M18), with App Check
 * (reCAPTCHA Enterprise) set up once. Loaded only through `import()`, never at launch.
 */
import { type FirebaseApp, initializeApp } from 'firebase/app';
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check';

export interface FirebaseFeedbackConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
  recaptchaSiteKey: string;
}

let app: FirebaseApp | null = null;

export function firebaseApp(config: FirebaseFeedbackConfig): FirebaseApp {
  if (app) return app;
  app = initializeApp({
    apiKey: config.apiKey,
    authDomain: config.authDomain,
    projectId: config.projectId,
    appId: config.appId,
  });
  if (import.meta.env.DEV) {
    // Prints a debug token in the console the first time; add it under App Check → Manage debug tokens.
    (self as unknown as { FIREBASE_APPCHECK_DEBUG_TOKEN?: boolean }).FIREBASE_APPCHECK_DEBUG_TOKEN = true;
  }
  initializeAppCheck(app, {
    provider: new ReCaptchaEnterpriseProvider(config.recaptchaSiteKey),
    isTokenAutoRefreshEnabled: true,
  });
  return app;
}
