/**
 * The e2e build's admin backend (`VITE_E2E=1`): reads the reports the fake sender stored and
 * writes statuses where the fake sender reads them, so a reply shows in My reports. Sign-in is
 * instant. Tests make the signed-in user a non-admin by setting `FAKE_ADMIN_DENIED_KEY` to '1'.
 */
import {
  type ReportPayload,
  readReportStatus,
  type StatusUpdate,
  type TriageReport,
  validateNotes,
  validateStatusUpdate,
} from '@sfa/core';
import { FAKE_REPORTS_KEY, FAKE_STATUS_KEY } from '@/feedback/fake';
import type { AdminBackend, AdminReport, AdminUser } from './backend';

export const FAKE_ADMIN_USER_KEY = 'sfa-fake-admin-user';
export const FAKE_ADMIN_DENIED_KEY = 'sfa-fake-admin-denied';
export const FAKE_NOTES_KEY = 'sfa-fake-admin-notes';

type StoredReport = ReportPayload & { createdAt: string };

function readJson<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? 'null') as T) ?? fallback;
  } catch {
    return fallback;
  }
}

export class FakeAdminBackend implements AdminBackend {
  readonly #listeners = new Set<(user: AdminUser | null) => void>();

  #user(): AdminUser | null {
    return readJson<AdminUser | null>(FAKE_ADMIN_USER_KEY, null);
  }

  #emit() {
    for (const listener of this.#listeners) listener(this.#user());
  }

  onUserChange(callback: (user: AdminUser | null) => void): () => void {
    this.#listeners.add(callback);
    callback(this.#user());
    return () => this.#listeners.delete(callback);
  }

  async signIn(): Promise<void> {
    localStorage.setItem(FAKE_ADMIN_USER_KEY, JSON.stringify({ uid: 'fake-admin', email: 'admin@example.com' }));
    this.#emit();
  }

  async signOut(): Promise<void> {
    localStorage.removeItem(FAKE_ADMIN_USER_KEY);
    this.#emit();
  }

  async isAdmin(): Promise<boolean> {
    return localStorage.getItem(FAKE_ADMIN_DENIED_KEY) !== '1';
  }

  #statuses() {
    return readJson<Record<string, Record<string, unknown>>>(FAKE_STATUS_KEY, {});
  }

  async listReports(): Promise<TriageReport[]> {
    const statuses = this.#statuses();
    return readJson<StoredReport[]>(FAKE_REPORTS_KEY, []).map((r) => ({
      id: r.id,
      type: r.type,
      title: r.title,
      createdAt: r.createdAt,
      hasEmail: r.contactEmail !== null,
      status: readReportStatus(statuses[r.id]).status,
    }));
  }

  async getReport(id: string): Promise<AdminReport | null> {
    const report = readJson<StoredReport[]>(FAKE_REPORTS_KEY, []).find((r) => r.id === id);
    return report ? { ...report, status: readReportStatus(this.#statuses()[id]) } : null;
  }

  async setStatus(id: string, update: StatusUpdate): Promise<void> {
    const problems = validateStatusUpdate(update);
    if (problems.length > 0) throw new Error(problems.join('; '));
    localStorage.setItem(
      FAKE_STATUS_KEY,
      JSON.stringify({ ...this.#statuses(), [id]: { ...update, updatedAt: new Date().toISOString() } }),
    );
  }

  async getNotes(id: string): Promise<string> {
    return readJson<Record<string, string>>(FAKE_NOTES_KEY, {})[id] ?? '';
  }

  async setNotes(id: string, text: string): Promise<void> {
    const problems = validateNotes(text);
    if (problems.length > 0) throw new Error(problems.join('; '));
    localStorage.setItem(FAKE_NOTES_KEY, JSON.stringify({ ...readJson(FAKE_NOTES_KEY, {}), [id]: text }));
  }
}
