/**
 * Feedback (M17): which sender the app uses, and the queue of this device's reports.
 * - The e2e build (`VITE_E2E=1`) uses the fake sender, whatever else is configured.
 * - Otherwise Firebase, when the `VITE_FIREBASE_*` variables and the reCAPTCHA key are set.
 * - Otherwise feedback is off: the report buttons are hidden.
 */
import { createReportQueue, type ReportStorage } from './queue';
import { FeedbackError, type FeedbackSender } from './sender';

const env = import.meta.env;
/** The e2e build: fake sender and fake admin backend, never real Firebase. */
export const fake = env.VITE_E2E === '1';
export const firebaseConfig = {
  apiKey: (env.VITE_FIREBASE_API_KEY as string | undefined)?.trim() ?? '',
  authDomain: (env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined)?.trim() ?? '',
  projectId: (env.VITE_FIREBASE_PROJECT_ID as string | undefined)?.trim() ?? '',
  appId: (env.VITE_FIREBASE_APP_ID as string | undefined)?.trim() ?? '',
  recaptchaSiteKey: (env.VITE_RECAPTCHA_SITE_KEY as string | undefined)?.trim() ?? '',
};

/** Whether reports can be sent from this build. */
export const feedbackEnabled = fake || Object.values(firebaseConfig).every(Boolean);

let sender: Promise<FeedbackSender | null> | null = null;

const LOAD_TIMEOUT_MS = 10_000;

/**
 * The sender, loaded on first use (the Firebase SDK is never part of the launch bundle). Not
 * loaded while offline (it would fail), and given up after 10 seconds on a network that doesn't
 * answer, so a report shows as waiting instead of sending forever.
 */
export function getSender(): Promise<FeedbackSender | null> {
  if (!navigator.onLine) return Promise.reject(new FeedbackError('offline', 'No connection'));
  sender ??= Promise.race([
    (async () => {
      if (fake) return new (await import('./fake')).FakeSender();
      if (!feedbackEnabled) return null;
      return new (await import('./firebase')).FirebaseSender(firebaseConfig);
    })(),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new FeedbackError('offline', 'Loading the sender timed out')), LOAD_TIMEOUT_MS),
    ),
  ]);
  // A failed load (offline before the chunk was cached) is retried next time.
  sender.catch(() => {
    sender = null;
  });
  return sender;
}

const storage: ReportStorage = {
  getItem: (key) => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value),
};

export const reportQueue = createReportQueue(storage, getSender);

/** Sends waiting reports now and whenever the device comes back online. */
export function startFeedbackQueue(): void {
  if (!feedbackEnabled) return;
  void reportQueue.flush();
  window.addEventListener('online', () => void reportQueue.flush());
}
