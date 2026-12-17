/**
 * "Not now" on a scheduled shortcut (M33): hides it from Home until it next comes round. Kept on this
 * device only (localStorage), as a map of shortcut id → the date of the time that was put off.
 */
import { useState } from 'react';

const KEY = 'sfa2:shortcut-not-now';

function read(): Record<string, string> {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return value && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
}

/** The "Not now" map, and a function to put one shortcut off for the time dated `dueOn`. */
export function useShortcutNotNow(): [Record<string, string>, (id: string, dueOn: string) => void] {
  const [notNow, setNotNow] = useState(read);
  const putOff = (id: string, dueOn: string) => {
    const next = { ...read(), [id]: dueOn };
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      // Storage can be unavailable (private mode): it's then hidden until the page reloads.
    }
    setNotNow(next);
  };
  return [notNow, putOff];
}
