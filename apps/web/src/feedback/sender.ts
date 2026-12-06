/**
 * Where problem reports and ideas go (M17), behind an interface like sync's `SyncProvider`:
 * Firebase in the app, a fake in the e2e build. There is still no server of our own.
 */
import type { ReportPayload, ReportStatus } from '@sfa/core';

export interface FeedbackSender {
  /** Stores the report. Throws `FeedbackError`. */
  submit(report: ReportPayload): Promise<void>;
  /** The developer's status and reply per report ID; a report with no status document is received. */
  getStatuses(ids: readonly string[]): Promise<Record<string, ReportStatus>>;
}

/**
 * `offline`: it didn't get through (no network, timeout, server busy); try again later.
 * `rejected`: the server refused it (security rules); sending it again won't help.
 */
export class FeedbackError extends Error {
  override name = 'FeedbackError';
  constructor(
    readonly kind: 'offline' | 'rejected',
    message: string,
  ) {
    super(message);
  }
}
