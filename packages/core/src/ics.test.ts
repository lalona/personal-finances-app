import { describe, expect, it } from 'vitest';
import { buildCalendar, escapeText, foldLine, repeatRule, utf8Length } from './ics';

const NOW = new Date('2026-12-03T09:14:05Z');

describe('buildCalendar', () => {
  it('writes all-day events that repeat on their cadence', () => {
    const ics = buildCalendar(
      [
        { id: 'p1', title: 'Payday: Weekly paycheck', date: '2026-11-30', repeat: 'weekly' },
        { id: 'b1', title: 'Due: Electricity', date: '2026-12-02', repeat: 'monthly', description: '~$150.00' },
      ],
      NOW,
    );
    expect(ics.split('\r\n')).toEqual([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Simple Financial App//Due dates//EN',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'X-WR-CALNAME:Simple Financial App',
      'BEGIN:VEVENT',
      'UID:p1@simple-financial-app',
      'DTSTAMP:20261203T091405Z',
      'DTSTART;VALUE=DATE:20261130',
      'DTEND;VALUE=DATE:20261201',
      'SUMMARY:Payday: Weekly paycheck',
      'RRULE:FREQ=WEEKLY',
      'TRANSP:TRANSPARENT',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:b1@simple-financial-app',
      'DTSTAMP:20261203T091405Z',
      'DTSTART;VALUE=DATE:20261202',
      'DTEND;VALUE=DATE:20261203',
      'SUMMARY:Due: Electricity',
      'DESCRIPTION:~$150.00',
      'RRULE:FREQ=MONTHLY',
      'TRANSP:TRANSPARENT',
      'END:VEVENT',
      'END:VCALENDAR',
      '',
    ]);
  });

  it('ends an event on the next day across a month end', () => {
    expect(buildCalendar([{ id: 'x', title: 'Rent', date: '2026-12-31' }], NOW)).toContain('DTEND;VALUE=DATE:20270101');
  });
});

describe('repeatRule', () => {
  it('maps each cadence', () => {
    expect(repeatRule('weekly', '2026-12-01')).toBe('FREQ=WEEKLY');
    expect(repeatRule('biweekly', '2026-12-01')).toBe('FREQ=WEEKLY;INTERVAL=2');
    expect(repeatRule('yearly', '2026-12-01')).toBe('FREQ=YEARLY');
    expect(repeatRule('monthly', '2026-12-28')).toBe('FREQ=MONTHLY');
  });

  it('moves late monthly dates to the last day of shorter months', () => {
    expect(repeatRule('monthly', '2026-12-31')).toBe('FREQ=MONTHLY;BYMONTHDAY=28,29,30,31;BYSETPOS=-1');
    expect(repeatRule('monthly', '2026-11-30')).toBe('FREQ=MONTHLY;BYMONTHDAY=28,29,30;BYSETPOS=-1');
  });
});

describe('text', () => {
  it('escapes commas, semicolons, backslashes and newlines', () => {
    expect(escapeText('Rent; gas, water\\\nnext')).toBe('Rent\\; gas\\, water\\\\\\nnext');
  });

  it('counts UTF-8 bytes', () => {
    expect(['a', 'é', '€', '😀'].map(utf8Length)).toEqual([1, 2, 3, 4]);
  });

  it('folds long lines at 75 octets, counting multi-byte characters', () => {
    const line = `SUMMARY:${'é'.repeat(60)}`;
    const folded = foldLine(line).split('\r\n');
    expect(folded.length).toBeGreaterThan(1);
    expect(folded.every((l) => [...l].reduce((n, c) => n + utf8Length(c), 0) <= 75)).toBe(true);
    expect(folded.slice(1).every((l) => l.startsWith(' '))).toBe(true);
    expect(folded.map((l, i) => (i === 0 ? l : l.slice(1))).join('')).toBe(line);
  });
});
