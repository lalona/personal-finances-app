/** Display formatting shared by the screens. Amounts are always integer cents. */
import { type Cadence, formatMoney, type IsoDate, minorDigits, money } from '@sfa/core';

/**
 * The home currency shows its symbol ("$1,200.00"); other currencies show the number only
 * ("18,000.00"), next to a currency badge, as in the mockups.
 */
export function formatAmount(cents: number, currency: string, homeCurrency: string, signed = false): string {
  if (currency === homeCurrency) return formatMoney(money(cents, currency), 'en-US', { signed });
  const digits = minorDigits(currency);
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
    signDisplay: signed ? 'exceptZero' : 'auto',
  }).format(cents / 10 ** digits);
}

/** Cents as the text a money input starts with ("1,200.00"); empty for null. */
export function centsToInput(cents: number | null | undefined, currency: string): string {
  if (cents === null || cents === undefined) return '';
  const digits = minorDigits(currency);
  return new Intl.NumberFormat('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(
    cents / 10 ** digits,
  );
}

export const CADENCE_OPTIONS: { value: Cadence; label: string }[] = [
  { value: 'weekly', label: 'Week' },
  { value: 'biweekly', label: '2 weeks' },
  { value: 'monthly', label: 'Month' },
  { value: 'yearly', label: 'Year' },
];

/** "every week", "every 2 weeks", "every month", "every year". */
export function everyCadence(cadence: Cadence): string {
  return { weekly: 'every week', biweekly: 'every 2 weeks', monthly: 'every month', yearly: 'every year' }[cadence];
}

/** "weekly", "every 2 weeks", "monthly", "yearly". */
export function cadenceAdjective(cadence: Cadence): string {
  return { weekly: 'weekly', biweekly: 'every 2 weeks', monthly: 'monthly', yearly: 'yearly' }[cadence];
}

/** The short unit after a per-period amount: "/ wk", "/ 2 wks", "/ mo", "/ yr". */
export function perCadence(cadence: Cadence): string {
  return { weekly: '/ wk', biweekly: '/ 2 wks', monthly: '/ mo', yearly: '/ yr' }[cadence];
}

/** What the period is called in a sentence: "week", "2 weeks", "month", "year". */
export function periodNoun(cadence: Cadence): string {
  return { weekly: 'week', biweekly: '2 weeks', monthly: 'month', yearly: 'year' }[cadence];
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Dec 1", or "Dec 1, 2026" with the year. */
export function formatDate(date: IsoDate, withYear = false): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return `${MONTHS[m - 1]} ${d}${withYear ? `, ${y}` : ''}`;
}

export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** Currencies offered in pickers. Any ISO 4217 code works in the data; this is the short list. */
export const CURRENCIES = ['USD', 'MXN', 'EUR', 'CAD', 'GBP', 'JPY', 'BRL', 'COP', 'ARS', 'CLP', 'PEN', 'AUD', 'CHF'];

/** Basis points as a percent label: 4000 → "40%", 3333 → "33.33%". */
export function formatShare(bp: number): string {
  return `${bp % 100 === 0 ? bp / 100 : (bp / 100).toFixed(2)}%`;
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** "November" for 2026-11; with the year when it is not this year's. */
export function monthName(month: string, thisYear?: string): string {
  const [year, m] = month.split('-');
  const name = MONTH_NAMES[Number(m) - 1] ?? month;
  return thisYear && year !== thisYear ? `${name} ${year}` : name;
}

/** The YYYY-MM month `delta` months from `month`. */
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const index = y * 12 + (m - 1) + delta;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
}

/** "Wednesday, Dec 2". */
export function weekdayDate(date: IsoDate): string {
  const day = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][
    new Date(`${date}T00:00:00Z`).getUTCDay()
  ];
  return `${day}, ${formatDate(date)}`;
}

/** "Nov 2–8", or "Nov 30–Dec 6" across months. */
export function formatRange(start: IsoDate, end: IsoDate): string {
  return start.slice(0, 7) === end.slice(0, 7)
    ? `${formatDate(start)}–${Number(end.slice(8, 10))}`
    : `${formatDate(start)}–${formatDate(end)}`;
}

/** "just now", "2 min ago", "3 h ago", "Dec 2". */
export function syncedAgo(iso: string | null, now = Date.now()): string {
  if (!iso) return 'not yet';
  const minutes = Math.round((now - new Date(iso).getTime()) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.round(minutes / 60)} h ago`;
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/** "412 KB", "1.2 MB". */
export function fileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
