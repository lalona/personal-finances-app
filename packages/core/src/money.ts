/**
 * Money is always an integer number of minor units (cents) plus its currency.
 * Never use floats for amounts. Safe up to Number.MAX_SAFE_INTEGER cents (~90 trillion).
 */

/** ISO 4217 code, e.g. "USD", "MXN". */
export type CurrencyCode = string;

/** Integer minor units. A plain number at runtime; the brand stops raw numbers slipping in. */
export type Cents = number & { readonly __brand: 'Cents' };

export interface Money {
  readonly cents: Cents;
  readonly currency: CurrencyCode;
}

export function cents(value: number): Cents {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`Cents must be a safe integer, got ${value}`);
  }
  return value as Cents;
}

export function money(value: number, currency: CurrencyCode): Money {
  return { cents: cents(value), currency };
}

/** Number of decimal places the currency uses (USD 2, JPY 0). */
export function minorDigits(currency: CurrencyCode): number {
  return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
}

export function addMoney(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return money(a.cents + b.cents, a.currency);
}

export function subtractMoney(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return money(a.cents - b.cents, a.currency);
}

export function sumCents(values: readonly number[]): Cents {
  return cents(values.reduce((total, v) => total + v, 0));
}

export function assertSameCurrency(a: Money, b: Money): void {
  if (a.currency !== b.currency) {
    throw new Error(`Currency mismatch: ${a.currency} vs ${b.currency}`);
  }
}

/**
 * Parses what a person typed ("1,250.50", "$1250.5", "-20") into cents.
 * Accepts "," as a thousands separator and "." as the decimal point.
 * Returns null when the text is not a valid amount for the currency.
 */
export function parseMoney(text: string, currency: CurrencyCode): Cents | null {
  const digits = minorDigits(currency);
  const cleaned = text
    .trim()
    .replace(/[\s,]/g, '')
    .replace(/^[^\d.+-]+/, '');
  const match = /^([+-])?(\d*)(?:\.(\d*))?$/.exec(cleaned);
  if (!match || (match[2] === '' && (match[3] ?? '') === '')) return null;
  const [, sign, whole = '', frac = ''] = match;
  if (frac.length > digits) return null;
  const minor = Number(whole || '0') * 10 ** digits + Number(frac.padEnd(digits, '0') || '0');
  if (!Number.isSafeInteger(minor)) return null;
  return cents(sign === '-' ? -minor : minor);
}

/** Formats for display, e.g. formatMoney(money(125050, 'USD')) → "$1,250.50". */
export function formatMoney(value: Money, locale = 'en-US', options: { signed?: boolean } = {}): string {
  const digits = minorDigits(value.currency);
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: value.currency,
    currencyDisplay: 'narrowSymbol',
    signDisplay: options.signed ? 'exceptZero' : 'auto',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value.cents / 10 ** digits);
}

/**
 * Splits an amount into parts proportional to weights, so the parts always add up exactly
 * (largest-remainder method). Used for pre-filling a loan repayment by each lender's share.
 */
export function splitByWeights(total: number, weights: readonly number[]): Cents[] {
  if (!Number.isSafeInteger(total)) throw new RangeError('total must be an integer');
  if (weights.length === 0) return [];
  if (weights.some((w) => !Number.isSafeInteger(w) || w < 0)) {
    throw new RangeError('weights must be non-negative integers');
  }
  const weightSum = weights.reduce((a, b) => a + b, 0);
  if (weightSum === 0) throw new RangeError('weights must not all be zero');
  const sign = total < 0 ? -1 : 1;
  const abs = BigInt(Math.abs(total));
  const sumBig = BigInt(weightSum);
  const floors = weights.map((w) => (abs * BigInt(w)) / sumBig);
  const remainders = weights.map((w, i) => abs * BigInt(w) - (floors[i] as bigint) * sumBig);
  let leftover = abs - floors.reduce((a, b) => a + b, 0n);
  const order = remainders.map((r, i) => ({ r, i })).sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));
  const result = floors.slice();
  for (const { i } of order) {
    if (leftover === 0n) break;
    result[i] = (result[i] as bigint) + 1n;
    leftover -= 1n;
  }
  return result.map((v) => cents(sign * Number(v)));
}
