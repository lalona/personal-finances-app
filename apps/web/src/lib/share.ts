/**
 * Sharing a file through the share sheet, or downloading it where that isn't possible. Kept apart from
 * the backups so v2 can use it without loading v1's database.
 */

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
