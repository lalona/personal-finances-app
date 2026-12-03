import { describe, expect, it } from 'vitest';
import {
  addDays,
  addMonths,
  isInPeriod,
  isIsoDate,
  monthRange,
  periodContaining,
  periodIndex,
  periodsStartingIn,
} from './date';

describe('dates', () => {
  it('validates YYYY-MM-DD', () => {
    expect(isIsoDate('2026-11-30')).toBe(true);
    expect(isIsoDate('2026-02-30')).toBe(false);
    expect(isIsoDate('2026-1-3')).toBe(false);
  });

  it('adds days across months and years', () => {
    expect(addDays('2026-11-30', 1)).toBe('2026-12-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('adds months, clamping to the end of short months', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2026-02-28', 1, 31)).toBe('2026-03-31');
    expect(addMonths('2026-01-15', -2)).toBe('2025-11-15');
  });
});

describe('planning periods', () => {
  it('finds the weekly period containing a date', () => {
    // Paycheck anchored on Monday Nov 30, 2026.
    expect(periodContaining('weekly', '2026-11-30', '2026-12-03')).toEqual({ start: '2026-11-30', end: '2026-12-06' });
    expect(periodContaining('weekly', '2026-11-30', '2026-12-07')).toEqual({ start: '2026-12-07', end: '2026-12-13' });
    expect(periodContaining('weekly', '2026-11-30', '2026-11-29')).toEqual({ start: '2026-11-23', end: '2026-11-29' });
  });

  it('finds biweekly periods', () => {
    expect(periodContaining('biweekly', '2026-11-30', '2026-12-13')).toEqual({
      start: '2026-11-30',
      end: '2026-12-13',
    });
    expect(periodContaining('biweekly', '2026-11-30', '2026-12-14')).toEqual({
      start: '2026-12-14',
      end: '2026-12-27',
    });
  });

  it('finds monthly periods anchored on the 31st', () => {
    expect(periodContaining('monthly', '2026-01-31', '2026-02-27')).toEqual({ start: '2026-01-31', end: '2026-02-27' });
    expect(periodContaining('monthly', '2026-01-31', '2026-02-28')).toEqual({ start: '2026-02-28', end: '2026-03-30' });
    expect(periodContaining('monthly', '2026-01-31', '2026-03-31')).toEqual({ start: '2026-03-31', end: '2026-04-29' });
    expect(periodIndex('monthly', '2026-01-31', '2025-12-31')).toBe(-1);
  });

  it('finds yearly periods', () => {
    expect(periodContaining('yearly', '2026-12-01', '2027-11-30')).toEqual({ start: '2026-12-01', end: '2027-11-30' });
  });

  it('checks membership inclusively', () => {
    const period = { start: '2026-11-30', end: '2026-12-06' };
    expect(isInPeriod('2026-11-30', period)).toBe(true);
    expect(isInPeriod('2026-12-06', period)).toBe(true);
    expect(isInPeriod('2026-12-07', period)).toBe(false);
  });
});

describe('periodsStartingIn', () => {
  it('November 2026 has four paycheck weeks starting on a Monday', () => {
    const weeks = periodsStartingIn('weekly', '2026-11-30', '2026-11-01', '2026-11-30');
    expect(weeks.map((w) => w.start)).toEqual(['2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30']);
    expect(weeks[0]?.end).toBe('2026-11-08');
  });

  it('a monthly source has one period a month', () => {
    expect(periodsStartingIn('monthly', '2026-01-15', '2026-11-01', '2026-11-30')).toEqual([
      { start: '2026-11-15', end: '2026-12-14' },
    ]);
  });
});

describe('monthRange', () => {
  it('knows the length of each month', () => {
    expect(monthRange('2026-11')).toEqual({ start: '2026-11-01', end: '2026-11-30' });
    expect(monthRange('2028-02')).toEqual({ start: '2028-02-01', end: '2028-02-29' });
  });
});
