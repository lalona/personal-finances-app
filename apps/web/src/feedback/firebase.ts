/**
 * Sends reports to Firestore (`reports/{id}`) and reads the developer's answers
 * (`reportStatus/{id}`). Loaded with `import()` only when sending or checking a status, never at
 * launch. App Check (reCAPTCHA Enterprise) proves the requests come from the app; in development
 * the debug provider prints a token to add in the Firebase console (firebase-setup.md, step 4).
 */
import { type ReportPayload, type ReportStatus, readReportStatus } from '@sfa/core';
import {
  doc,
  type Firestore,
  FirestoreError,
  getDoc,
  getFirestore,
  serverTimestamp,
  setDoc,
  Timestamp,
} from 'firebase/firestore/lite';
import { type FirebaseFeedbackConfig, firebaseApp } from './firebase-app';
import { FeedbackError, type FeedbackSender } from './sender';

export type { FirebaseFeedbackConfig };

// The rules refuse writes they don't allow: sending again won't help.
const REJECTED = new Set(['permission-denied', 'invalid-argument', 'already-exists', 'failed-precondition']);

function toFeedbackError(error: unknown): FeedbackError {
  if (error instanceof FirestoreError && REJECTED.has(error.code)) return new FeedbackError('rejected', error.code);
  return new FeedbackError('offline', error instanceof Error ? error.message : String(error));
}

export class FirebaseSender implements FeedbackSender {
  readonly #firestore: Firestore;

  constructor(config: FirebaseFeedbackConfig) {
    this.#firestore = getFirestore(firebaseApp(config));
  }

  async submit(report: ReportPayload): Promise<void> {
    const { id, ...fields } = report;
    try {
      // A new document: the rules allow create only, with `createdAt` set to the server's time.
      await setDoc(doc(this.#firestore, 'reports', id), { ...fields, createdAt: serverTimestamp() });
    } catch (error) {
      throw toFeedbackError(error);
    }
  }

  async getStatuses(ids: readonly string[]): Promise<Record<string, ReportStatus>> {
    try {
      // One get per report: listing the collection is refused.
      const docs = await Promise.all(ids.map((id) => getDoc(doc(this.#firestore, 'reportStatus', id))));
      return Object.fromEntries(
        docs.map((snapshot, i) => {
          const data = snapshot.exists() ? snapshot.data() : null;
          const updatedAt = data?.updatedAt instanceof Timestamp ? data.updatedAt.toDate().toISOString() : null;
          return [ids[i] as string, readReportStatus(data ? { ...data, updatedAt } : null)];
        }),
      );
    } catch (error) {
      throw toFeedbackError(error);
    }
  }
}
