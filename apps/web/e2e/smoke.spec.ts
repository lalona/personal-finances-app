import { expect, test } from '@playwright/test';

test('sends a first run to setup, and Settings stays reachable', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/#\/setup\/basics$/);
  await expect(page.getByRole('heading', { name: 'Start with the basics' })).toBeVisible();

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Start with the basics' })).toBeVisible();

  await page.goto('/#/settings');
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  await expect(page.getByText(/^0\.\d+\.\d+ · data v\d+$/)).toBeVisible();
  await expect(page.getByRole('button', { name: /^Restore from backup/ })).toBeVisible();
});

test('exports the database as a .sqlite backup', async ({ page }) => {
  // No share sheet in the test browser: the backup downloads.
  await page.addInitScript(() => Object.defineProperty(navigator, 'canShare', { value: undefined }));
  await page.goto('/#/settings');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: /^Save a backup/ }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^simple-financial-app-\d{4}-\d{2}-\d{2}\.sqlite$/);
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  expect(Buffer.concat(chunks).subarray(0, 15).toString()).toBe('SQLite format 3');
});
