import type { Locator } from '@playwright/test';

/**
 * Picks a bucket by name in a v2 bucket list. A location offers only the buckets kept there (M28), so
 * when the one wanted isn't offered, choose "Another bucket…" first, as a person would.
 */
export async function pickBucket(select: Locator, label: string) {
  const names = await select.locator('option').allTextContents();
  if (!names.includes(label)) await select.selectOption({ label: 'Another bucket…' });
  await select.selectOption({ label });
}
