import { describe, expect, it } from 'vitest';
import { convert, convertInverse, formatRate, impliedRate, parseRate, rateE8 } from './rate';

describe('rates', () => {
  it('parses and formats rates', () => {
    expect(parseRate('18.10')).toBe(1_810_000_000);
    expect(parseRate('17')).toBe(1_700_000_000);
    expect(parseRate('-1')).toBeNull();
    expect(formatRate(rateE8(1_810_000_000))).toBe('18.10');
  });

  it('converts USD to MXN at the actual rate (data-model worked example)', () => {
    // $300 at 18.10 → MXN 5,430.00
    expect(convert(30000, 'USD', 'MXN', rateE8(1_810_000_000))).toBe(543000);
  });

  it('converts against a quoted rate (data-model worked example 4)', () => {
    // MXN 10,000.00 at 17.25 MXN per USD → $579.71
    expect(convertInverse(1_000_000, 'USD', 'MXN', rateE8(1_725_000_000))).toBe(57971);
    // ¥1500 at 150 JPY per USD → $10.00
    expect(convertInverse(1500, 'USD', 'JPY', rateE8(15_000_000_000))).toBe(1000);
  });

  it('handles currencies with different decimal places', () => {
    // $10.00 at 150 JPY/USD → ¥1500
    expect(convert(1000, 'USD', 'JPY', rateE8(15_000_000_000))).toBe(1500);
  });

  it('rounds half away from zero', () => {
    // 1 cent at 0.5 → 0.5 cent → 1
    expect(convert(1, 'USD', 'USD', rateE8(50_000_000))).toBe(1);
    expect(convert(-1, 'USD', 'USD', rateE8(50_000_000))).toBe(-1);
  });

  it('works out the rate from two statement amounts', () => {
    // MXN 349.00 charged as $19.34 → 1 USD ≈ 18.0455 MXN
    const rate = impliedRate(1934, 'USD', 34900, 'MXN');
    expect(formatRate(rate)).toBe('18.0455');
  });
});
