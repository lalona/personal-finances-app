/**
 * Which version of the app opens: v2 (the default since M31) or v1, the previous version, for someone who
 * chose it (plan/v2/spec.md). Kept on this device only, in localStorage, outside both databases, so
 * switching never touches either one's data.
 */
export type AppVersion = 'v1' | 'v2';

const KEY = 'sfa2:app-version';

export function getAppVersion(): AppVersion {
  try {
    return localStorage.getItem(KEY) === 'v1' ? 'v1' : 'v2';
  } catch {
    return 'v2';
  }
}

export function setAppVersion(version: AppVersion): void {
  try {
    localStorage.setItem(KEY, version);
  } catch {
    // Storage blocked (private window): the choice lasts until the page closes.
  }
}
