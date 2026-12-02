/**
 * Exchange rates are integers scaled by 10^8 ("rate_e8"): 1 USD = 18.10 MXN → 1_810_000_000.
 * A rate always means "units of `to` per one unit of `from`".
 */
import { type Cents, type CurrencyCode, cents, minorDigits } from './money';

export type RateE8 = number & { readonly __brand: 'RateE8' };

const SCALE = 100_000_000n;

export function rateE8(value: number): RateE8 {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`rate_e8 must be a positive safe integer, got ${value}`);
  }
  return value as RateE8;
}

/** Parses "18.10" into a RateE8. Up to 8 decimal places. */
export function parseRate(text: string): RateE8 | null {
  const match = /^(\d+)(?:\.(\d{0,8}))?$/.exec(text.trim());
  if (!match) return null;
  const value = Number(match[1]) * 1e8 + Number((match[2] ?? '').padEnd(8, '0'));
  return Number.isSafeInteger(value) && value > 0 ? rateE8(value) : null;
}

export function formatRate(rate: RateE8, maxDigits = 4): string {
  return (rate / 1e8).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: maxDigits });
}

/** Rounds a / b to the nearest integer, halves away from zero. */
function divRound(a: bigint, b: bigint): bigint {
  const negative = a < 0n !== b < 0n;
  const absA = a < 0n ? -a : a;
  const absB = b < 0n ? -b : b;
  const q = (absA * 2n + absB) / (absB * 2n);
  return negative ? -q : q;
}

/**
 * Converts an amount from one currency to another at a rate (units of `to` per 1 `from`),
 * accounting for each currency's number of decimal places. Rounded half away from zero.
 */
export function convert(amount: number, from: CurrencyCode, to: CurrencyCode, rate: RateE8): Cents {
  const shift = minorDigits(to) - minorDigits(from);
  let numerator = BigInt(amount) * BigInt(rate);
  let denominator = SCALE;
  if (shift > 0) numerator *= 10n ** BigInt(shift);
  if (shift < 0) denominator *= 10n ** BigInt(-shift);
  return cents(Number(divRound(numerator, denominator)));
}

/**
 * Converts against a quoted rate: `amount` is in `to`, and the result is its value in `from`.
 * For a quote of 17.25 MXN per USD (`from` USD, `to` MXN), MXN 10,000.00 → $579.71.
 * Rounded half away from zero.
 */
export function convertInverse(amount: number, from: CurrencyCode, to: CurrencyCode, rate: RateE8): Cents {
  const shift = minorDigits(from) - minorDigits(to);
  let numerator = BigInt(amount) * SCALE;
  let denominator = BigInt(rate);
  if (shift > 0) numerator *= 10n ** BigInt(shift);
  if (shift < 0) denominator *= 10n ** BigInt(-shift);
  return cents(Number(divRound(numerator, denominator)));
}

/**
 * The rate implied by two amounts the user typed from a statement
 * (e.g. MXN 349.00 charged as USD 19.34 → 1 USD = 18.0455 MXN).
 */
export function impliedRate(fromAmount: number, from: CurrencyCode, toAmount: number, to: CurrencyCode): RateE8 {
  if (fromAmount === 0) throw new RangeError('fromAmount must not be zero');
  const shift = minorDigits(from) - minorDigits(to);
  let numerator = BigInt(toAmount) * SCALE;
  let denominator = BigInt(fromAmount);
  if (shift > 0) numerator *= 10n ** BigInt(shift);
  if (shift < 0) denominator *= 10n ** BigInt(-shift);
  return rateE8(Math.abs(Number(divRound(numerator, denominator))));
}
