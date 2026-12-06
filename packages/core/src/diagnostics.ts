/**
 * The diagnostic log attached to problem reports (M17): what the app did recently, never what
 * the user's money is. Events are kept by the app in browser storage; formatting and redaction
 * live here so they are tested.
 *
 * Never logged: amounts, names, notes, emails, account or subsection names, file contents. Routes
 * are logged as patterns (`/subsections/:id`), saves as the screen they were made on and whether
 * they worked, errors as a redacted message and the first stack lines.
 */

import { utf8Length } from './ics';

export const DIAGNOSTIC_EVENT_KINDS = ['start', 'route', 'save', 'sync', 'migration', 'error'] as const;
export type DiagnosticEventKind = (typeof DIAGNOSTIC_EVENT_KINDS)[number];

export interface DiagnosticEvent {
  /** ISO time. */
  at: string;
  kind: DiagnosticEventKind;
  /** Already redacted (see `diagnosticEvent`). */
  text: string;
}

/** How many events the log keeps; older ones fall off. */
export const MAX_DIAGNOSTIC_EVENTS = 100;
/** The most the sent text may weigh, in UTF-8 bytes. */
export const MAX_DIAGNOSTICS_BYTES = 16_384;
const STACK_LINES = 3;

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const EMAIL = /[^\s@'"<>(){}[\],;:]+@[^\s@'"<>(){}[\],;:]+\.[a-z]{2,}/gi;
// Quoted text, but not apostrophes inside words ("couldn't").
const QUOTED = /(?<!\w)(["'`‘“])(?:(?!\1).){1,200}?(["'`’”])(?!\w)/g;
const URL_QUERY = /(https?:\/\/[^\s?#]+)[?#][^\s)]*/gi;
// Money and other figures: a currency sign or code next to a number, or any number with a
// decimal part or thousands separators, or of four digits or more. Small integers (line and
// column numbers, status codes, counts) and dotted versions (0.1.0) stay readable.
const AMOUNT =
  /(?:[$€£¥₱]|\b[A-Z]{3}\s?)-?\d[\d,.]*|-?\b\d{1,3}(?:,\d{3})+(?:\.\d+)?\b|(?<![\d.])-?\b\d+\.\d+\b(?!\.\d)|\b\d{4,}\b/g;

/**
 * Removes what could identify the user or their money from free text (error messages, stacks):
 * emails, quoted text, IDs, amounts and URL queries.
 */
export function redact(text: string): string {
  return text
    .replace(URL_QUERY, '$1?…')
    .replace(EMAIL, '[email]')
    .replace(QUOTED, '$1…$2')
    .replace(UUID, ':id')
    .replace(AMOUNT, '[n]');
}

/** A route as a pattern: IDs become `:id`, and the query and hash are dropped. */
export function routePattern(path: string): string {
  const bare = path.split(/[?#]/)[0] || '/';
  return bare
    .split('/')
    .map((part) => (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(part) ? ':id' : part))
    .join('/');
}

/** An error as a log line: its kind, a redacted message and the first stack lines (redacted). */
export function describeError(error: unknown): string {
  if (error instanceof Error) {
    const name = error.name || 'Error';
    const stack = (error.stack ?? '')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.startsWith('at ') || /@/.test(line))
      .slice(0, STACK_LINES);
    return [`${name}: ${redact(error.message)}`, ...stack.map((line) => `  ${redactStackLine(line)}`)].join('\n');
  }
  return `Thrown: ${redact(String(error))}`;
}

/** A stack line keeps its `:line:column` (needed to read a minified stack); the rest is redacted. */
function redactStackLine(line: string): string {
  const match = line.match(/^(.*?)((?::\d+){1,2}\)?)$/);
  return match ? `${redact(match[1] ?? '')}${match[2]}` : redact(line);
}

/** Builds an event. Free text is redacted here, so nothing unredacted reaches storage. */
export function diagnosticEvent(kind: DiagnosticEventKind, text: string, at: Date = new Date()): DiagnosticEvent {
  return { at: at.toISOString(), kind, text: kind === 'route' ? routePattern(text) : redact(text) };
}

/** Adds an event to the ring buffer, keeping the newest `max`. */
export function appendEvent(
  events: readonly DiagnosticEvent[],
  event: DiagnosticEvent,
  max = MAX_DIAGNOSTIC_EVENTS,
): DiagnosticEvent[] {
  const next = [...events, event];
  return next.length > max ? next.slice(next.length - max) : next;
}

/** Parses stored events, dropping anything malformed. */
export function parseEvents(raw: string | null): DiagnosticEvent[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value.filter(
      (e): e is DiagnosticEvent =>
        typeof e === 'object' &&
        e !== null &&
        typeof (e as DiagnosticEvent).at === 'string' &&
        DIAGNOSTIC_EVENT_KINDS.includes((e as DiagnosticEvent).kind) &&
        typeof (e as DiagnosticEvent).text === 'string',
    );
  } catch {
    return [];
  }
}

/** One event as a line: `2026-12-06 14:03:12 route  /subsections/:id`. */
export function formatEvent(event: DiagnosticEvent): string {
  const time = event.at.replace('T', ' ').slice(0, 19);
  const [first = '', ...rest] = event.text.split('\n');
  return [`${time} ${event.kind.padEnd(9)} ${first}`, ...rest.map((line) => `${' '.repeat(30)}${line}`)].join('\n');
}

/** The text's size in UTF-8 bytes (what the 16 KB cap counts). Core has no `TextEncoder`. */
export function utf8ByteLength(text: string): number {
  let length = 0;
  for (const char of text) length += utf8Length(char);
  return length;
}

const bytes = utf8ByteLength;

/**
 * The diagnostic text sent with a report: a header and the events, oldest first. When it would
 * weigh more than `maxBytes`, the oldest events are dropped first, and the header says how many.
 */
export function buildDiagnostics(
  events: readonly DiagnosticEvent[],
  options: { maxBytes?: number; now?: Date } = {},
): string {
  const maxBytes = options.maxBytes ?? MAX_DIAGNOSTICS_BYTES;
  const lines = events.map((e) => formatEvent({ ...e, text: e.kind === 'route' ? routePattern(e.text) : e.text }));
  const header = (dropped: number) =>
    [
      `Diagnostic log · ${lines.length - dropped} event${lines.length - dropped === 1 ? '' : 's'}${
        dropped ? ` (${dropped} older dropped to fit)` : ''
      }${options.now ? ` · built ${options.now.toISOString().replace('T', ' ').slice(0, 19)}` : ''}`,
    ].join('\n');
  let dropped = 0;
  const sizes = lines.map((line) => bytes(line) + 1);
  let total = sizes.reduce((a, b) => a + b, 0);
  while (dropped < lines.length && bytes(header(dropped)) + total > maxBytes) {
    total -= sizes[dropped] ?? 0;
    dropped++;
  }
  const text = [header(dropped), ...lines.slice(dropped)].join('\n');
  // A single event larger than the cap: cut the text itself.
  return bytes(text) <= maxBytes ? text : truncateBytes(text, maxBytes);
}

function truncateBytes(text: string, maxBytes: number): string {
  let out = text;
  while (bytes(out) > maxBytes)
    out = out.slice(0, Math.max(0, out.length - Math.ceil((bytes(out) - maxBytes) / 2) - 1));
  return out;
}

/** What is always sent with a report, as one line (the report's `platform`). */
export interface PlatformInfo {
  browser: string;
  os: string;
  installed: boolean;
  screenWidth: number;
  syncConnected: boolean;
}

export function describePlatform(info: PlatformInfo): string {
  return [
    `${info.browser} on ${info.os}`,
    info.installed ? 'installed' : 'in a browser tab',
    `${info.screenWidth} px wide`,
    info.syncConnected ? 'sync connected' : 'sync off',
  ].join(' · ');
}

/** Browser and OS from a user agent, without the version details that fingerprint a device. */
export function browserAndOs(ua: string): { browser: string; os: string } {
  const major = (re: RegExp) => ua.match(re)?.[1];
  const browser = /Edg\//.test(ua)
    ? `Edge ${major(/Edg\/(\d+)/) ?? ''}`
    : /Firefox\//.test(ua)
      ? `Firefox ${major(/Firefox\/(\d+)/) ?? ''}`
      : /Chrome\/|CriOS\//.test(ua)
        ? `Chrome ${major(/(?:Chrome|CriOS)\/(\d+)/) ?? ''}`
        : /Safari\//.test(ua)
          ? `Safari ${major(/Version\/(\d+)/) ?? ''}`
          : 'Unknown browser';
  const os = /Android/.test(ua)
    ? 'Android'
    : /iPhone|iPad|iPod/.test(ua)
      ? 'iOS'
      : /Windows/.test(ua)
        ? 'Windows'
        : /Mac OS X|Macintosh/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : 'Unknown OS';
  return { browser: browser.trim(), os };
}
