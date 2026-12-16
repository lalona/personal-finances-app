import { expect, test } from '@playwright/test';

test('v2 offers its own Drive sync, on Setup and in Settings', async ({ page }) => {
  await page.goto('/#/settings');
  await page.getByRole('button', { name: 'Try the new version' }).click();
  await expect(page.getByRole('button', { name: 'Get my data from Google Drive' })).toBeVisible();
  await page.getByLabel('Your first account').fill('Checking');
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();

  await page.goto('/#/v2/settings');
  const sync = page.getByRole('region', { name: 'Sync' });
  await expect(sync).toContainText('Google Drive');
  await expect(sync).toContainText('finances-v2.sqlite');
  await expect(sync.getByRole('button', { name: 'Connect Google Drive' })).toBeVisible();
});
