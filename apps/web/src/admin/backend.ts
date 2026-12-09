/**
 * What the triage page (M18) needs from where the reports are: sign-in, the reports, and writing
 * statuses and notes. Firebase in the app, a fake in the e2e build, like `FeedbackSender`.
 */
import type { ReportPayload, ReportStatus, StatusUpdate, TriageReport } from '@sfa/core';

export interface AdminUser {
  uid: string;
  email: string | null;
}

/** A report as the admin sees it: everything sent, the server's time and its status. */
export interface AdminReport extends ReportPayload {
  createdAt: string | null;
  status: ReportStatus;
}

export interface AdminBackend {
  /** Calls back with the signed-in user (or null) now and on every change; returns an unsubscribe. */
  onUserChange(callback: (user: AdminUser | null) => void): () => void;
  signIn(): Promise<void>;
  signOut(): Promise<void>;
  /** Whether this user has an `admins/{uid}` entry. */
  isAdmin(uid: string): Promise<boolean>;
  listReports(): Promise<TriageReport[]>;
  getReport(id: string): Promise<AdminReport | null>;
  setStatus(id: string, update: StatusUpdate): Promise<void>;
  getNotes(id: string): Promise<string>;
  setNotes(id: string, text: string): Promise<void>;
}
