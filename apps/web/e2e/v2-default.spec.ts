import { expect, test } from '@playwright/test';

// A fresh device: nothing chosen yet.
test.use({ storageState: { cookies: [], origins: [] } });

test('a new device opens v2, and the previous version stays one tap away', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/#\/v2\/setup$/);
  await expect(page.getByRole('heading', { name: 'Welcome to the new version' })).toBeVisible();
  await page.getByLabel('Your first account').fill('Checking');
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();

  // Choosing the previous version sticks on this device.
  await page.goto('/#/v2/settings');
  await page.getByRole('button', { name: 'Use the previous version' }).click();
  await expect(page).not.toHaveURL(/#\/v2/);
  await page.goto('/');
  await page.reload();
  await expect(page).not.toHaveURL(/#\/v2/);

  // And back, with v2's data as it was.
  await page.goto('/#/settings');
  await page.getByRole('button', { name: 'Use the new version' }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
  await page.goto('/');
  await expect(page).toHaveURL(/#\/v2$/);
});
