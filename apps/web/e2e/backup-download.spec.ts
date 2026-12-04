/**
 * "Download a backup" saves the .sqlite file even where a share sheet exists (Chrome on Windows,
 * Android), so there's always a way to get the file straight into Downloads.
 */
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

type Spy = { shared?: number };

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'canShare', { value: () => true });
    Object.defineProperty(navigator, 'share', {
      value: async () => {
        const spy = window as unknown as { shared?: number };
        spy.shared = (spy.shared ?? 0) + 1;
      },
    });
  });
});

test('Download a backup saves the file without opening the share sheet', async ({ page }) => {
  await page.goto('/#/settings');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /^Download a backup/ }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^simple-financial-app-\d{4}-\d{2}-\d{2}\.sqlite$/);
  expect((await readFile(await file.path())).subarray(0, 15).toString()).toBe('SQLite format 3');
  await expect(page.getByText('Backup saved to your downloads.')).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as Spy).shared ?? 0)).toBe(0);
});

test('Save a backup still uses the share sheet when there is one', async ({ page }) => {
  await page.goto('/#/settings');
  await page.getByRole('button', { name: /^Save a backup/ }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as Spy).shared ?? 0)).toBe(1);
});
