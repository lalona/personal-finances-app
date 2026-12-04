/**
 * Backups through the share sheet (decisions.md): the .sqlite file goes wherever the user picks
 * (Google Drive, email, Files). Where sharing files isn't supported, it downloads instead.
 * "Download a backup" always saves the file to this device, skipping the share sheet.
 */
import { buildCalendar, type CalendarEvent, today } from '@sfa/core';
import { exportDatabase, replaceDatabase } from '@/db/client';
import { type DueDate, getDueDates } from '@/db/repo';
import { formatAmount } from './format';
import { queryClient } from './query-client';

export const backupFileName = (on = today()) => `simple-financial-app-${on}.sqlite`;

/** Shares a file, or downloads it where sharing files isn't possible. 'shared' | 'downloaded' | 'cancelled'. */
export async function shareOrDownload(file: File, title: string): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const data = { files: [file], title };
  if (typeof navigator.canShare === 'function' && navigator.canShare(data)) {
    try {
      await navigator.share(data);
      return 'shared';
    } catch (error) {
      // The user closed the share sheet: nothing to do.
      if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled';
      // Other failures (no share target, permission): fall back to a download.
    }
  }
  downloadFile(file);
  return 'downloaded';
}

/** Saves a file to the device's downloads, without the share sheet. */
export function downloadFile(file: File): void {
  const url = URL.createObjectURL(file);
  const link = Object.assign(document.createElement('a'), { href: url, download: file.name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function backupFile(): Promise<File> {
  const bytes = await exportDatabase();
  return new File([bytes as BlobPart], backupFileName(), { type: 'application/vnd.sqlite3' });
}

/** Saves a backup of everything on this device, through the share sheet where there is one. */
export async function saveBackup() {
  return shareOrDownload(await backupFile(), 'Simple Financial App backup');
}

/** Downloads a backup of everything on this device as a .sqlite file. */
export async function downloadBackup(): Promise<'downloaded'> {
  downloadFile(await backupFile());
  return 'downloaded';
}

/**
 * Replaces everything on this device with a backup. The file is checked first (SQLite, from
 * this app, not from a newer version); then migrations bring it up to date and every screen
 * re-reads it.
 */
export async function restoreBackup(file: File): Promise<void> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  await replaceDatabase(bytes);
  await queryClient.invalidateQueries();
}

function toEvent(d: DueDate, home: string): CalendarEvent {
  const amount =
    d.amountCents === null
      ? null
      : `${d.currency !== home ? `${d.currency} ` : ''}${formatAmount(d.amountCents, d.currency, home)}`;
  return {
    id: d.id,
    title: d.kind === 'payday' ? `Payday: ${d.name}` : `Due: ${d.name}`,
    date: d.date,
    repeat: d.repeat,
    description: amount ? (d.kind === 'payday' ? `At least ${amount}` : `Estimated ${amount}`) : undefined,
  };
}

/** Paydays and bills as an .ics file for the calendar app. */
export async function exportCalendar(home: string) {
  const dates = await getDueDates();
  const ics = buildCalendar(dates.map((d) => toEvent(d, home)));
  const file = new File([ics], 'simple-financial-app-due-dates.ics', { type: 'text/calendar' });
  return { result: await shareOrDownload(file, 'Due dates'), count: dates.length };
}
