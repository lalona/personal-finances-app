import { expect, test } from '@playwright/test';

test('opens the database on the device and keeps data across reloads', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'This week' })).toBeVisible();

  const deviceId = page.getByTestId('device-id');
  await expect(deviceId).toHaveText(/Device [0-9a-f-]{36}/);
  const first = await deviceId.textContent();

  await page.reload();
  await expect(deviceId).toHaveText(first ?? '');

  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page).toHaveURL(/#\/settings$/);
  await expect(page.getByText('Saved on this device')).toBeVisible();
  await expect(page.getByText(/Data version/)).toBeVisible();
});

test('exports the database as a .sqlite backup', async ({ page }) => {
  await page.goto('/#/settings');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export backup' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^simple-financial-app-\d{4}-\d{2}-\d{2}\.sqlite$/);
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  expect(Buffer.concat(chunks).subarray(0, 15).toString()).toBe('SQLite format 3');
});
