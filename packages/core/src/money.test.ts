import { describe, expect, it } from 'vitest';
import { addMoney, formatMoney, money, parseMoney, splitByWeights } from './money';

describe('parseMoney', () => {
  it.each([
    ['1,250.50', 125050],
    ['$1250.5', 125050],
    ['-20', -2000],
    ['0.07', 7],
    ['.5', 50],
    ['  400 ', 40000],
  ])('parses %s', (text, expected) => {
    expect(parseMoney(text, 'USD')).toBe(expected);
  });

  it.each(['', 'abc', '1.234', '1.2.3', '.'])('rejects %s', (text) => {
    expect(parseMoney(text, 'USD')).toBeNull();
  });

  it('respects zero-decimal currencies', () => {
    expect(parseMoney('1500', 'JPY')).toBe(1500);
    expect(parseMoney('1500.5', 'JPY')).toBeNull();
  });
});

describe('formatMoney', () => {
  it('formats with the currency symbol', () => {
    expect(formatMoney(money(125050, 'USD'))).toBe('$1,250.50');
    expect(formatMoney(money(-8540, 'USD'))).toBe('-$85.40');
    expect(formatMoney(money(8500, 'USD'), 'en-US', { signed: true })).toBe('+$85.00');
  });
});

describe('addMoney', () => {
  it('refuses to mix currencies', () => {
    expect(() => addMoney(money(1, 'USD'), money(1, 'MXN'))).toThrow(/mismatch/);
  });
});

describe('splitByWeights', () => {
  it('splits a loan repayment by share of principal (60/40)', () => {
    expect(splitByWeights(10000, [60000, 40000])).toEqual([6000, 4000]);
  });

  it('always adds up exactly', () => {
    const parts = splitByWeights(10000, [1, 1, 1]);
    expect(parts).toEqual([3334, 3333, 3333]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(10000);
  });

  it('keeps the sign of negative totals', () => {
    expect(splitByWeights(-100, [1, 1])).toEqual([-50, -50]);
  });
});
