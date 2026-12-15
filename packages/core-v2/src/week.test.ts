import { describe, expect, it } from 'vitest';
import { daysLeftInWeek, weekContaining } from './week';

describe('weekContaining', () => {
  it('finds the Friday-to-Thursday week of a Tuesday (the mockup: Dec 11 – 17)', () => {
    expect(weekContaining('2026-12-15', 5)).toEqual({ start: '2026-12-11', end: '2026-12-17' });
  });

  it('starts on the day itself when it is the first day of the week', () => {
    expect(weekContaining('2026-12-11', 5)).toEqual({ start: '2026-12-11', end: '2026-12-17' });
    expect(weekContaining('2026-12-13', 0)).toEqual({ start: '2026-12-13', end: '2026-12-19' });
  });

  it('crosses months and years', () => {
    expect(weekContaining('2027-01-01', 1)).toEqual({ start: '2026-12-28', end: '2027-01-03' });
  });
});

describe('daysLeftInWeek', () => {
  it('counts today: Tuesday in a Friday week has Tuesday, Wednesday and Thursday left', () => {
    expect(daysLeftInWeek('2026-12-15', 5)).toBe(3);
    expect(daysLeftInWeek('2026-12-17', 5)).toBe(1);
  });
});
