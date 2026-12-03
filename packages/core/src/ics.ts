/**
 * Calendar export (RFC 5545): paydays and bills as all-day events that repeat on their cadence.
 * A PWA can't schedule notifications without a server, so people import this file into their
 * calendar instead (decisions.md, "Reminders"). UIDs are stable, so importing again updates.
 */
import type { Cadence, IsoDate } from './date';

export interface CalendarEvent {
  /** Stable across exports, e.g. the income source's or bill's ID. */
  id: string;
  title: string;
  /** The first (or only) date. */
  date: IsoDate;
  repeat?: Cadence;
  description?: string;
}

/** Escapes TEXT values: backslash, semicolon, comma and newlines. */
export function escapeText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

/** How many bytes a character takes in UTF-8. */
export function utf8Length(char: string): number {
  const code = char.codePointAt(0) ?? 0;
  return code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
}

/** Folds a content line to at most 75 octets, continuing lines with a single space. */
export function foldLine(line: string): string {
  const parts: string[] = [];
  let current = '';
  let size = 0;
  for (const char of line) {
    const bytes = utf8Length(char);
    const limit = parts.length === 0 ? 75 : 74; // continuation lines start with a space
    if (size + bytes > limit) {
      parts.push(current);
      current = '';
      size = 0;
    }
    current += char;
    size += bytes;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

/**
 * The RRULE for a cadence starting on `date`. Monthly dates after the 28th fall on the last day
 * of shorter months, the way the app moves them (a bill due on the 31st is due Apr 30).
 */
export function repeatRule(cadence: Cadence, date: IsoDate): string {
  switch (cadence) {
    case 'weekly':
      return 'FREQ=WEEKLY';
    case 'biweekly':
      return 'FREQ=WEEKLY;INTERVAL=2';
    case 'yearly':
      return 'FREQ=YEARLY';
    case 'monthly': {
      const day = Number(date.slice(8, 10));
      if (day <= 28) return 'FREQ=MONTHLY';
      const days = Array.from({ length: day - 27 }, (_, i) => 28 + i).join(',');
      return `FREQ=MONTHLY;BYMONTHDAY=${days};BYSETPOS=-1`;
    }
  }
}

const basicDate = (date: IsoDate) => date.replace(/-/g, '');
const stamp = (now: Date) => `${now.toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`;

export function buildCalendar(events: readonly CalendarEvent[], now: Date = new Date()): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Simple Financial App//Due dates//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:Simple Financial App',
  ];
  for (const event of events) {
    const next = event.date.replace(/-/g, '');
    const end = new Date(`${event.date}T00:00:00Z`);
    end.setUTCDate(end.getUTCDate() + 1);
    lines.push(
      'BEGIN:VEVENT',
      `UID:${event.id}@simple-financial-app`,
      `DTSTAMP:${stamp(now)}`,
      `DTSTART;VALUE=DATE:${next}`,
      `DTEND;VALUE=DATE:${basicDate(end.toISOString().slice(0, 10))}`,
      `SUMMARY:${escapeText(event.title)}`,
      ...(event.description ? [`DESCRIPTION:${escapeText(event.description)}`] : []),
      ...(event.repeat ? [`RRULE:${repeatRule(event.repeat, event.date)}`] : []),
      'TRANSP:TRANSPARENT',
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(foldLine).join('\r\n')}\r\n`;
}
