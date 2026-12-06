/**
 * The e2e build's sender (`VITE_E2E=1`): reports and statuses live in this browser's storage, so
 * Playwright never calls real Firebase. Tests set a status by writing `FAKE_STATUS_KEY`.
 */
import { type ReportPayload, type ReportStatus, readReportStatus, validateReport } from '@sfa/core';
import { FeedbackError, type FeedbackSender } from './sender';

export const FAKE_REPORTS_KEY = 'sfa-fake-feedback-reports';
export const FAKE_STATUS_KEY = 'sfa-fake-feedback-status';

function readJson<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? 'null') as T) ?? fallback;
  } catch {
    return fallback;
  }
}

export class FakeSender implements FeedbackSender {
  async submit(report: ReportPayload): Promise<void> {
    if (!navigator.onLine) throw new FeedbackError('offline', 'No connection');
    const problems = validateReport(report);
    if (problems.length > 0) throw new FeedbackError('rejected', problems.join('; '));
    const stored = readJson<(ReportPayload & { createdAt: string })[]>(FAKE_REPORTS_KEY, []);
    if (stored.some((r) => r.id === report.id)) throw new FeedbackError('rejected', 'Already exists');
    localStorage.setItem(
      FAKE_REPORTS_KEY,
      JSON.stringify([...stored, { ...report, createdAt: new Date().toISOString() }]),
    );
  }

  async getStatuses(ids: readonly string[]): Promise<Record<string, ReportStatus>> {
    if (!navigator.onLine) throw new FeedbackError('offline', 'No connection');
    const docs = readJson<Record<string, Record<string, unknown>>>(FAKE_STATUS_KEY, {});
    return Object.fromEntries(ids.map((id) => [id, readReportStatus(docs[id])]));
  }
}
