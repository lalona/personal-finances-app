/**
 * The reports sent from this device (My reports), and the ones still waiting to send. Kept in
 * browser storage, not SQLite: they belong to this device, not to the household's data. A report
 * that can't be sent stays queued and is sent when the app is next online.
 */
import {
  type ReportPayload,
  type ReportStatus,
  type ReportStatusValue,
  type ReportType,
  validateReport,
} from '@sfa/core';
import { recordError } from '@/lib/diagnostics';
import { FeedbackError, type FeedbackSender } from './sender';

export const MY_REPORTS_KEY = 'sfa-my-reports';

/** One report as this device remembers it. */
export interface MyReport {
  id: string;
  type: ReportType;
  title: string;
  /** When the user pressed Send. */
  createdAt: string;
  /** When it reached the server; null while waiting. */
  sentAt: string | null;
  /** The whole report while it waits; dropped once sent. */
  payload: ReportPayload | null;
  /** Sends that may have reached the server without an answer (network errors). */
  attempts: number;
  /** The server refused it; it won't be sent again. */
  refused: boolean;
}

export interface ReportStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export type ReportState = 'waiting' | 'not_sent' | ReportStatusValue;

/** A report as My reports shows it. */
export interface MyReportView {
  id: string;
  type: ReportType;
  title: string;
  createdAt: string;
  state: ReportState;
  reply: string | null;
}

/** Adds the developer's answers to the device's list, newest first. Missing answers read as received. */
export function mergeStatuses(reports: readonly MyReport[], statuses: Record<string, ReportStatus>): MyReportView[] {
  return [...reports]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((r) => {
      const status = statuses[r.id];
      const state: ReportState = r.refused
        ? 'not_sent'
        : r.sentAt === null
          ? 'waiting'
          : (status?.status ?? 'received');
      return {
        id: r.id,
        type: r.type,
        title: r.title,
        createdAt: r.createdAt,
        state,
        reply: r.sentAt !== null ? (status?.reply ?? null) : null,
      };
    });
}

export function createReportQueue(
  storage: ReportStorage,
  getSender: () => Promise<FeedbackSender | null>,
  now: () => Date = () => new Date(),
) {
  const load = (): MyReport[] => {
    try {
      const value: unknown = JSON.parse(storage.getItem(MY_REPORTS_KEY) ?? '[]');
      return Array.isArray(value) ? (value as MyReport[]) : [];
    } catch {
      return [];
    }
  };
  const save = (reports: MyReport[]) => storage.setItem(MY_REPORTS_KEY, JSON.stringify(reports));
  const update = (id: string, patch: Partial<MyReport>) =>
    save(load().map((r) => (r.id === id ? { ...r, ...patch } : r)));

  let flushing: Promise<void> | null = null;

  async function sendOne(sender: FeedbackSender, report: MyReport): Promise<void> {
    if (!report.payload) return;
    try {
      await sender.submit(report.payload);
      update(report.id, { sentAt: now().toISOString(), payload: null });
    } catch (error) {
      if (error instanceof FeedbackError && error.kind === 'rejected') {
        // Refused after an attempt that may have reached the server: the report already exists
        // (the rules allow create only), so the earlier attempt landed.
        if (report.attempts > 0) update(report.id, { sentAt: now().toISOString(), payload: null });
        else update(report.id, { refused: true, payload: null });
        recordError(error, 'sending a report');
        return;
      }
      update(report.id, { attempts: report.attempts + 1 });
      throw error;
    }
  }

  /** Sends every waiting report, oldest first. Stops at the first network failure. */
  async function flush(): Promise<void> {
    if (flushing) return flushing;
    const run = async () => {
      try {
        const waiting = load()
          .filter((r) => r.sentAt === null && !r.refused && r.payload)
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        if (waiting.length === 0) return;
        const sender = await getSender();
        if (!sender) return;
        for (const report of waiting) await sendOne(sender, report);
      } catch (error) {
        recordError(error, 'sending a report');
      }
    };
    // Cleared in `.finally` (always a later tick), not inside `run`: with nothing to send, `run`
    // finishes before the assignment and would leave a settled promise blocking every later flush.
    flushing = run().finally(() => {
      flushing = null;
    });
    return flushing;
  }

  return {
    list: load,

    /** Saves the report on this device, then tries to send it. Resolves to whether it went out. */
    async submit(payload: ReportPayload): Promise<'sent' | 'waiting'> {
      const problems = validateReport(payload);
      if (problems.length > 0) throw new Error(`This report can't be sent: ${problems.join('; ')}`);
      save([
        ...load(),
        {
          id: payload.id,
          type: payload.type,
          title: payload.title,
          createdAt: now().toISOString(),
          sentAt: null,
          payload,
          attempts: 0,
          refused: false,
        },
      ]);
      await flush();
      return load().find((r) => r.id === payload.id)?.sentAt ? 'sent' : 'waiting';
    },

    flush,

    /** Sends what's waiting, then reads the developer's answers for the sent ones. */
    async view(): Promise<{ reports: MyReportView[]; checked: boolean }> {
      await flush();
      const reports = load();
      const sent = reports.filter((r) => r.sentAt !== null).map((r) => r.id);
      let statuses: Record<string, ReportStatus> = {};
      let checked = true;
      if (sent.length > 0) {
        try {
          const sender = await getSender();
          statuses = sender ? await sender.getStatuses(sent) : {};
        } catch (error) {
          checked = false;
          recordError(error, 'checking report statuses');
        }
      }
      return { reports: mergeStatuses(reports, statuses), checked };
    },
  };
}

export type ReportQueue = ReturnType<typeof createReportQueue>;
