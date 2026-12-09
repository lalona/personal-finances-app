/** The words for report types and statuses, shared by My reports and the triage page. */
import type { ReportStatusValue, ReportType } from '@sfa/core';

export const TYPE_LABELS: Record<ReportType, string> = { problem: 'Problem', idea: 'Idea' };

export const STATUS_LABELS: Record<ReportStatusValue, string> = {
  received: 'Received',
  in_progress: 'In progress',
  resolved: 'Resolved',
  wont_do: "Won't do",
};

export const STATUS_TONES: Record<ReportStatusValue, 'neutral' | 'primary'> = {
  received: 'neutral',
  in_progress: 'primary',
  resolved: 'primary',
  wont_do: 'neutral',
};

export const dateFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
