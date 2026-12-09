/** Which admin backend the triage page uses (M18): the fake in the e2e build, else Firebase, else none. */
import { fake, feedbackEnabled, firebaseConfig } from '@/feedback';
import type { AdminBackend } from './backend';

let backend: Promise<AdminBackend | null> | null = null;

export function getAdminBackend(): Promise<AdminBackend | null> {
  backend ??= (async () => {
    if (fake) return new (await import('./fake')).FakeAdminBackend();
    if (!feedbackEnabled) return null;
    return new (await import('./firebase')).FirebaseAdminBackend(firebaseConfig);
  })();
  backend.catch(() => {
    backend = null;
  });
  return backend;
}
