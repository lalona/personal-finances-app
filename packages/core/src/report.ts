/**
 * Problem reports and ideas sent to the developer (M17). The shape here is shared by the app's
 * form, the senders and the Firestore security rules tests; `firebase/firestore.rules` repeats
 * these limits and must be kept in step.
 */

/** `sync_access` (M19): asks to be added as a Google Drive sync test user. */
export const REPORT_TYPES = ['problem', 'idea', 'sync_access'] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

/** `reportStatus/{id}.status`. No status document means `received`. `added` (M19): a sync access request was granted. */
export const REPORT_STATUSES = ['received', 'in_progress', 'resolved', 'wont_do', 'added'] as const;
export type ReportStatusValue = (typeof REPORT_STATUSES)[number];

/** Maximum lengths, in characters. */
export const REPORT_LIMITS = {
  title: 120,
  body: 5000,
  contactEmail: 254,
  appVersion: 40,
  platform: 300,
  /** The diagnostic text is capped in bytes by `buildDiagnostics`; bytes ≥ characters. */
  diagnostics: 16_384,
  reply: 2000,
  /** The admin's private notes on a report (M18). */
  notes: 10_000,
} as const;

/** What the app sends. The sender adds `createdAt` (server time). */
export interface ReportPayload {
  /** A UUIDv7 from `newId()`; also the document ID. */
  id: string;
  type: ReportType;
  title: string;
  body: string;
  contactEmail: string | null;
  appVersion: string;
  /** The database's `PRAGMA user_version`, or null when it couldn't be opened. */
  dbVersion: number | null;
  /** Browser and OS, installed or in a tab, screen width, whether sync is connected. */
  platform: string;
  diagnostics: string | null;
}

/** The developer's answer, read by ID from `reportStatus`. */
export interface ReportStatus {
  status: ReportStatusValue;
  /** A message to the user, or null. */
  reply: string | null;
  updatedAt: string | null;
}

export const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Problems with a payload, in plain words; empty when it can be sent. */
export function validateReport(report: ReportPayload): string[] {
  const problems: string[] = [];
  const text = (value: string, field: Exclude<keyof typeof REPORT_LIMITS, 'reply' | 'notes'>, required: boolean) => {
    if (required && !value.trim()) problems.push(`${field} is required`);
    if (value.length > REPORT_LIMITS[field])
      problems.push(`${field} is longer than ${REPORT_LIMITS[field]} characters`);
  };
  if (!UUID_PATTERN.test(report.id)) problems.push('id must be a UUID');
  if (!REPORT_TYPES.includes(report.type)) problems.push(`unknown type ${report.type}`);
  const access = report.type === 'sync_access';
  text(report.title, 'title', true);
  // A sync access request's note is optional.
  text(report.body, 'body', !access);
  if (access && report.contactEmail === null) problems.push('a sync access request needs the Google email');
  if (access && report.diagnostics !== null) problems.push('a sync access request has no diagnostic info');
  if (report.contactEmail !== null) {
    text(report.contactEmail, 'contactEmail', true);
    if (!EMAIL_PATTERN.test(report.contactEmail)) problems.push('contactEmail is not an email address');
  }
  text(report.appVersion, 'appVersion', true);
  text(report.platform, 'platform', true);
  if (report.dbVersion !== null && (!Number.isInteger(report.dbVersion) || report.dbVersion < 0)) {
    problems.push('dbVersion must be a whole number');
  }
  if (report.diagnostics !== null) text(report.diagnostics, 'diagnostics', false);
  return problems;
}

/** A status document as stored, read defensively: anything unknown counts as received. */
export function readReportStatus(data: Record<string, unknown> | null | undefined): ReportStatus {
  const status = REPORT_STATUSES.find((s) => s === data?.status) ?? 'received';
  const reply = typeof data?.reply === 'string' && data.reply.trim() ? data.reply : null;
  const updatedAt = typeof data?.updatedAt === 'string' ? data.updatedAt : null;
  return { status, reply, updatedAt };
}
