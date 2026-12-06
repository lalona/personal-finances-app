/**
 * The diagnostic log (M17): the last 100 things the app did, attached to a problem report when
 * the user agrees. Kept in `localStorage`, never in SQLite, so it isn't synced, backed up or
 * counted as a change. Events are redacted when recorded (`diagnosticEvent` in @sfa/core): no
 * amounts, names, notes or emails ever reach storage.
 */
import {
  appendEvent,
  browserAndOs,
  buildDiagnostics,
  type DiagnosticEvent,
  type DiagnosticEventKind,
  describeError,
  describePlatform,
  diagnosticEvent,
  parseEvents,
} from '@sfa/core';

const KEY = 'sfa-diagnostics';

function read(): DiagnosticEvent[] {
  try {
    return parseEvents(localStorage.getItem(KEY));
  } catch {
    return [];
  }
}

/** Records one event. Never throws: logging must not break the app. */
export function record(kind: DiagnosticEventKind, text: string): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(appendEvent(read(), diagnosticEvent(kind, text))));
  } catch {
    // Storage full or blocked: the log is best effort.
  }
}

export function recordError(error: unknown, where?: string): void {
  record('error', `${where ? `${where}: ` : ''}${describeError(error)}`);
}

/** The text sent with a report, exactly as shown under "See what's included". */
export function diagnosticsText(): string {
  return buildDiagnostics(read());
}

export function clearDiagnostics(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}

/** Installed (opened from the home screen) rather than in a browser tab. */
export function isInstalled(): boolean {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/** The report's `platform`: browser and OS, installed or not, screen width, sync connected. */
export function platformText(syncConnected: boolean): string {
  return describePlatform({
    ...browserAndOs(navigator.userAgent),
    installed: isInstalled(),
    screenWidth: window.innerWidth,
    syncConnected,
  });
}

let installed = false;

/** Starts the log: app start, and uncaught errors and rejections. Call once at start-up. */
export function startDiagnostics(version: string): void {
  if (installed) return;
  installed = true;
  record('start', `app ${version}`);
  window.addEventListener('error', (event) => recordError(event.error ?? event.message));
  window.addEventListener('unhandledrejection', (event) => recordError(event.reason, 'unhandled rejection'));
}
