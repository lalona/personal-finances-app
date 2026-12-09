/**
 * The developer's triage page for reports (M18): the list's filters and search, and the checks on
 * what the admin writes. `firebase/firestore.rules` repeats the limits.
 */
import { REPORT_LIMITS, REPORT_STATUSES, type ReportStatusValue, type ReportType } from './report';

/** One row of the admin list. */
export interface TriageReport {
  id: string;
  type: ReportType;
  title: string;
  /** Server time as ISO text; null while the server hasn't filled it in. */
  createdAt: string | null;
  hasEmail: boolean;
  status: ReportStatusValue;
}

export interface TriageFilter {
  type?: ReportType | 'all';
  status?: ReportStatusValue | 'all';
  search?: string;
}

/** Newest first, then by type, status and words in the title. */
export function filterTriage(reports: readonly TriageReport[], filter: TriageFilter): TriageReport[] {
  const search = filter.search?.trim().toLowerCase() ?? '';
  return reports
    .filter((r) => !filter.type || filter.type === 'all' || r.type === filter.type)
    .filter((r) => !filter.status || filter.status === 'all' || r.status === filter.status)
    .filter((r) => !search || r.title.toLowerCase().includes(search))
    .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));
}

/** What the admin saves to `reportStatus/{id}`. */
export interface StatusUpdate {
  status: ReportStatusValue;
  reply: string | null;
}

export function validateStatusUpdate(update: StatusUpdate): string[] {
  const problems: string[] = [];
  if (!REPORT_STATUSES.includes(update.status)) problems.push(`unknown status ${update.status}`);
  if (update.reply !== null && update.reply.length > REPORT_LIMITS.reply) {
    problems.push(`reply is longer than ${REPORT_LIMITS.reply} characters`);
  }
  return problems;
}

/** The admin's private notes on a report (`reportNotes/{id}.text`). */
export function validateNotes(text: string): string[] {
  return text.length > REPORT_LIMITS.notes ? [`notes are longer than ${REPORT_LIMITS.notes} characters`] : [];
}

/** A `mailto:` link answering a report: "Re: {title}". */
export function replyMailto(email: string, title: string): string {
  return `mailto:${email}?subject=${encodeURIComponent(`Re: ${title}`)}`;
}
