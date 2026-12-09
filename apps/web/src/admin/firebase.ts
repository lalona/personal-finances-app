/**
 * The triage page's Firebase backend (M18): Google sign-in with Firebase Auth, and Firestore Lite
 * for reports (read), statuses and notes (write). The security rules admit only users with an
 * `admins/{uid}` document. Loaded only when `/admin` opens.
 */
import {
  type ReportStatus,
  readReportStatus,
  type StatusUpdate,
  type TriageReport,
  validateNotes,
  validateStatusUpdate,
} from '@sfa/core';
import { type Auth, GoogleAuthProvider, getAuth, onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import {
  collection,
  type DocumentData,
  doc,
  type Firestore,
  getDoc,
  getDocs,
  getFirestore,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
} from 'firebase/firestore/lite';
import { type FirebaseFeedbackConfig, firebaseApp } from '@/feedback/firebase-app';
import type { AdminBackend, AdminReport, AdminUser } from './backend';

const iso = (value: unknown) => (value instanceof Timestamp ? value.toDate().toISOString() : null);

function statusOf(data: DocumentData | undefined): ReportStatus {
  return readReportStatus(data ? { ...data, updatedAt: iso(data.updatedAt) } : null);
}

export class FirebaseAdminBackend implements AdminBackend {
  readonly #auth: Auth;
  readonly #firestore: Firestore;

  constructor(config: FirebaseFeedbackConfig) {
    const app = firebaseApp(config);
    this.#auth = getAuth(app);
    this.#firestore = getFirestore(app);
  }

  onUserChange(callback: (user: AdminUser | null) => void): () => void {
    return onAuthStateChanged(this.#auth, (user) => callback(user ? { uid: user.uid, email: user.email } : null));
  }

  async signIn(): Promise<void> {
    await signInWithPopup(this.#auth, new GoogleAuthProvider());
  }

  async signOut(): Promise<void> {
    await signOut(this.#auth);
  }

  async isAdmin(uid: string): Promise<boolean> {
    return (await getDoc(doc(this.#firestore, 'admins', uid))).exists();
  }

  async listReports(): Promise<TriageReport[]> {
    const [reports, statuses] = await Promise.all([
      getDocs(query(collection(this.#firestore, 'reports'), orderBy('createdAt', 'desc'))),
      getDocs(collection(this.#firestore, 'reportStatus')),
    ]);
    const byId = new Map(statuses.docs.map((d) => [d.id, statusOf(d.data())]));
    return reports.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        type: data.type,
        title: String(data.title ?? ''),
        createdAt: iso(data.createdAt),
        hasEmail: typeof data.contactEmail === 'string',
        status: byId.get(d.id)?.status ?? 'received',
      };
    });
  }

  async getReport(id: string): Promise<AdminReport | null> {
    const [report, status] = await Promise.all([
      getDoc(doc(this.#firestore, 'reports', id)),
      getDoc(doc(this.#firestore, 'reportStatus', id)),
    ]);
    if (!report.exists()) return null;
    const data = report.data();
    return {
      id,
      type: data.type,
      title: data.title,
      body: data.body,
      contactEmail: data.contactEmail ?? null,
      appVersion: data.appVersion,
      dbVersion: data.dbVersion ?? null,
      platform: data.platform,
      diagnostics: data.diagnostics ?? null,
      createdAt: iso(data.createdAt),
      status: statusOf(status.exists() ? status.data() : undefined),
    };
  }

  async setStatus(id: string, update: StatusUpdate): Promise<void> {
    const problems = validateStatusUpdate(update);
    if (problems.length > 0) throw new Error(problems.join('; '));
    await setDoc(doc(this.#firestore, 'reportStatus', id), { ...update, updatedAt: serverTimestamp() });
  }

  async getNotes(id: string): Promise<string> {
    const notes = await getDoc(doc(this.#firestore, 'reportNotes', id));
    return notes.exists() ? String(notes.data().text ?? '') : '';
  }

  async setNotes(id: string, text: string): Promise<void> {
    const problems = validateNotes(text);
    if (problems.length > 0) throw new Error(problems.join('; '));
    await setDoc(doc(this.#firestore, 'reportNotes', id), { text, updatedAt: serverTimestamp() });
  }
}
