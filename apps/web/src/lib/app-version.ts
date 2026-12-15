/**
 * Which version of the app opens: v1 (default) or v2 (plan/v2/spec.md). Kept on this device only, in
 * localStorage, outside both databases, so switching never touches either one's data.
 */
export type AppVersion = 'v1' | 'v2';

const KEY = 'sfa2:app-version';

export function getAppVersion(): AppVersion {
  try {
    return localStorage.getItem(KEY) === 'v2' ? 'v2' : 'v1';
  } catch {
    return 'v1';
  }
}

export function setAppVersion(version: AppVersion): void {
  try {
    localStorage.setItem(KEY, version);
  } catch {
    // Storage blocked (private window): the choice lasts until the page closes.
  }
}
