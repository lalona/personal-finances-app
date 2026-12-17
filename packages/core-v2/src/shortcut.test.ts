import type { IsoDate } from '@sfa/core';
import { describe, expect, it } from 'vitest';
import { type ShortcutSchedule, shortcutDueOn, shortcutOnHome } from './shortcut';

const d = (s: string) => s as IsoDate;
const monthly: ShortcutSchedule = { firstOn: d('2026-01-15'), repeat: 'month', interval: 1, showDays: 1 };

describe('shortcutDueOn', () => {
  it('is the latest date on or before today, or null before the first', () => {
    expect(shortcutDueOn(monthly, d('2026-01-14'))).toBeNull();
    expect(shortcutDueOn(monthly, d('2026-01-15'))).toEqual({ dueOn: '2026-01-15', nextOn: '2026-02-15' });
    expect(shortcutDueOn(monthly, d('2026-03-20'))).toEqual({ dueOn: '2026-03-15', nextOn: '2026-04-15' });
  });

  it('counts days, weeks and years, with an interval', () => {
    const daily = { firstOn: d('2026-01-01'), repeat: 'day', interval: 3, showDays: 1 } as const;
    expect(shortcutDueOn(daily, d('2026-01-08'))?.dueOn).toBe('2026-01-07');
    const fridays = { firstOn: d('2026-12-04'), repeat: 'week', interval: 2, showDays: 1 } as const;
    expect(shortcutDueOn(fridays, d('2026-12-17'))).toEqual({ dueOn: '2026-12-04', nextOn: '2026-12-18' });
    const yearly = { firstOn: d('2024-02-29'), repeat: 'year', interval: 1, showDays: 1 } as const;
    expect(shortcutDueOn(yearly, d('2026-03-01'))?.dueOn).toBe('2026-02-28');
  });

  it('keeps the month day after a short month', () => {
    const end = { firstOn: d('2026-01-31'), repeat: 'month', interval: 1, showDays: 1 } as const;
    expect(shortcutDueOn(end, d('2026-03-31'))?.dueOn).toBe('2026-03-31');
  });
});

describe('shortcutOnHome', () => {
  it('shows from its day for showDays days', () => {
    expect(shortcutOnHome(monthly, d('2026-01-14'), [], null)).toBeNull();
    expect(shortcutOnHome(monthly, d('2026-01-15'), [], null)).toBe('2026-01-15');
    expect(shortcutOnHome(monthly, d('2026-01-16'), [], null)).toBeNull();
    const three = { ...monthly, showDays: 3 };
    expect(shortcutOnHome(three, d('2026-01-17'), [], null)).toBe('2026-01-15');
    expect(shortcutOnHome(three, d('2026-01-18'), [], null)).toBeNull();
  });

  it('stops when the next one comes round', () => {
    const weekly = { firstOn: d('2026-12-04'), repeat: 'week', interval: 1, showDays: 30 } as const;
    expect(shortcutOnHome(weekly, d('2026-12-17'), [], null)).toBe('2026-12-11');
  });

  it('hides once used on or after its day, or after Not now', () => {
    expect(shortcutOnHome(monthly, d('2026-01-15'), [d('2026-01-14')], null)).toBe('2026-01-15');
    expect(shortcutOnHome(monthly, d('2026-01-15'), [d('2026-01-15')], null)).toBeNull();
    expect(shortcutOnHome(monthly, d('2026-01-15'), [], d('2026-01-15'))).toBeNull();
    expect(shortcutOnHome(monthly, d('2026-02-15'), [d('2026-01-15')], d('2026-01-15'))).toBe('2026-02-15');
  });
});
