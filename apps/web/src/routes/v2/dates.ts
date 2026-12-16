import { dayNumber } from '@sfa/core';
import { formatDate } from '@/lib/format';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** "Thu, Dec 17". */
export function dayLabel(date: string): string {
  // Day 0 (1970-01-01) was a Thursday.
  const weekday = WEEKDAYS[(((dayNumber(date) + 4) % 7) + 7) % 7];
  return `${weekday}, ${formatDate(date)}`;
}
