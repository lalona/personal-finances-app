import { describe, expect, it } from 'vitest';
import { incomeDue } from './income';

// Weekly from Monday Nov 2, 2026.
const weekly = { cadence: 'weekly' as const, anchorDate: '2026-11-02' };
const starts = (r: ReturnType<typeof incomeDue>) => r.due.map((p) => p.start);

describe('incomeDue', () => {
  it('nothing is due before the anchor; the next income counts for the anchor period', () => {
    const r = incomeDue({ ...weekly, on: '2026-10-30', loggedPlanningDates: [], skippedPeriodStarts: [] });
    expect(r).toEqual({ due: [], next: { start: '2026-11-02', end: '2026-11-08' } });
  });

  it('this week is due until its paycheck is logged', () => {
    const on = '2026-11-18';
    const logged = ['2026-11-02', '2026-11-09'];
    expect(starts(incomeDue({ ...weekly, on, loggedPlanningDates: logged, skippedPeriodStarts: [] }))).toEqual([
      '2026-11-16',
    ]);
    const done = incomeDue({ ...weekly, on, loggedPlanningDates: [...logged, '2026-11-16'], skippedPeriodStarts: [] });
    expect(done).toEqual({ due: [], next: { start: '2026-11-23', end: '2026-11-29' } });
  });

  it('a missed paycheck stays due after its week ends, oldest first', () => {
    const r = incomeDue({ ...weekly, on: '2026-11-25', loggedPlanningDates: ['2026-11-02'], skippedPeriodStarts: [] });
    expect(starts(r)).toEqual(['2026-11-09', '2026-11-16', '2026-11-23']);
    expect(r.next.start).toBe('2026-11-09');
  });

  it('with nothing logged yet, every period from the anchor is due', () => {
    const r = incomeDue({ ...weekly, on: '2026-11-10', loggedPlanningDates: [], skippedPeriodStarts: [] });
    expect(starts(r)).toEqual(['2026-11-02', '2026-11-09']);
  });

  it('gaps before the latest income are not due', () => {
    const r = incomeDue({
      ...weekly,
      on: '2026-11-25',
      loggedPlanningDates: ['2026-11-02', '2026-11-23'],
      skippedPeriodStarts: [],
    });
    expect(r.due).toEqual([]);
  });

  it('"No paycheck this period" takes a period off the list', () => {
    const r = incomeDue({
      ...weekly,
      on: '2026-11-25',
      loggedPlanningDates: ['2026-11-02'],
      skippedPeriodStarts: ['2026-11-09', '2026-11-23'],
    });
    expect(starts(r)).toEqual(['2026-11-16']);
    const all = incomeDue({
      ...weekly,
      on: '2026-11-18',
      loggedPlanningDates: ['2026-11-09'],
      skippedPeriodStarts: ['2026-11-16'],
    });
    expect(all).toEqual({ due: [], next: { start: '2026-11-23', end: '2026-11-29' } });
  });

  it('an income logged ahead for next period: nothing due, next is the one after it', () => {
    const r = incomeDue({
      ...weekly,
      on: '2026-11-18',
      loggedPlanningDates: ['2026-11-16', '2026-11-23'],
      skippedPeriodStarts: [],
    });
    expect(r).toEqual({ due: [], next: { start: '2026-11-30', end: '2026-12-06' } });
  });

  it('monthly on the 31st', () => {
    const r = incomeDue({
      cadence: 'monthly',
      anchorDate: '2026-01-31',
      on: '2026-04-05',
      loggedPlanningDates: ['2026-01-31'],
      skippedPeriodStarts: [],
    });
    expect(starts(r)).toEqual(['2026-02-28', '2026-03-31']);
  });
});
