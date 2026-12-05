import { afterEach, describe, expect, it, vi } from 'vitest';
import { newId } from './id';

describe('newId', () => {
  it('returns sortable UUIDv7 strings', () => {
    const a = newId();
    const b = newId();
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(a < b).toBe(true);
  });

  afterEach(() => vi.useRealTimers());

  // M16: e2e tests freeze the clock, so every ID shares one millisecond. Ledger order then rests on
  // the counter that UUIDv7 keeps within a millisecond, and must still follow creation order.
  it('stays in creation order within one millisecond', () => {
    vi.useFakeTimers({ now: new Date('2026-11-30T12:00:00Z'), toFake: ['Date'] });
    const ids = Array.from({ length: 1000 }, () => newId());
    expect([...ids].sort()).toEqual(ids);
  });
});
