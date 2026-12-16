/**
 * v2's backups, kept apart from v1's: their own file name, and a restore that only accepts a v2 file
 * (the worker refuses a v1 backup with a message saying so). See "Backups" in plan/v2/spec.md.
 */
import { today } from '@sfa/core';
import { exportDatabase, replaceDatabase } from '@/db-v2/client';
import { queryClient } from './query-client';
import { downloadFile, shareOrDownload } from './share';

export const v2BackupFileName = (on = today()) => `simple-financial-app-v2-${on}.sqlite`;

async function backupFile(): Promise<File> {
  const bytes = await exportDatabase();
  return new File([bytes as BlobPart], v2BackupFileName(), { type: 'application/vnd.sqlite3' });
}

/** Saves a backup of v2's data, through the share sheet where there is one. */
export async function saveV2Backup() {
  return shareOrDownload(await backupFile(), 'Simple Financial App v2 backup');
}

/** Downloads a backup of v2's data as a .sqlite file. */
export async function downloadV2Backup(): Promise<'downloaded'> {
  downloadFile(await backupFile());
  return 'downloaded';
}

/** Replaces v2's data on this device with a v2 backup, then every screen re-reads it. */
export async function restoreV2Backup(file: File): Promise<void> {
  await replaceDatabase(new Uint8Array(await file.arrayBuffer()));
  await queryClient.invalidateQueries();
}
