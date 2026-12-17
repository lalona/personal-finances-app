import { expect, type Page, test } from '@playwright/test';
import { pickBucket } from './v2-helpers';

async function download(page: Page, name: RegExp): Promise<string> {
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name }).click()]);
  expect(file.suggestedFilename()).toMatch(/\.sqlite$/);
  const path = test.info().outputPath(file.suggestedFilename());
  await file.saveAs(path);
  return path;
}

async function spend(page: Page, amount: string) {
  await page.goto('/#/v2/move');
  await page.getByLabel(/^Amount ·/).fill(amount);
  await page.locator('#from-location').selectOption({ label: 'Checking' });
  await pickBucket(page.locator('#from-bucket'), 'Weekly spending');
  await page.locator('#to-location').selectOption({ label: 'Spent' });
  await pickBucket(page.locator('#to-bucket'), 'Weekly spending');
  await page.getByRole('button', { name: 'Save movement' }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
}

test('backs up v2, restores it, and refuses a v1 backup', async ({ page }) => {
  // A v1 backup, from v1's Settings.
  await page.goto('/#/settings');
  const v1File = await download(page, /^Download a backup/);
  expect(v1File).toMatch(/[/\\]simple-financial-app-\d{4}-\d{2}-\d{2}\.sqlite$/);

  await page.getByRole('button', { name: 'Use the new version' }).click();
  await page.getByLabel('Your first account').fill('Checking');
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
  await spend(page, '12');

  await page.goto('/#/v2/settings');
  const v2File = await download(page, /^Download a backup/);
  expect(v2File).toMatch(/simple-financial-app-v2-\d{4}-\d{2}-\d{2}\.sqlite$/);

  // Something after the backup, then restore: it's gone.
  await spend(page, '30');
  await expect(page.getByRole('list', { name: 'Latest movements' }).getByRole('listitem')).toHaveCount(2);
  await page.goto('/#/v2/settings');
  await page.getByRole('button', { name: /^Restore from backup/ }).click();
  await page.getByLabel('Backup file').setInputFiles(v2File);
  await page.getByRole('button', { name: 'Replace everything' }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Latest movements' }).getByRole('listitem')).toHaveCount(1);
  await expect(page.getByRole('region', { name: 'Weekly spending' })).toContainText('$12.00 spent');

  // A v1 backup is refused, and v2's data stays as it was.
  await page.goto('/#/v2/settings');
  await page.getByRole('button', { name: /^Restore from backup/ }).click();
  await page.getByLabel('Backup file').setInputFiles(v1File);
  await page.getByRole('button', { name: 'Replace everything' }).click();
  await expect(page.getByText(/from the previous version \(v1\)/)).toBeVisible();
  await page.goto('/#/v2');
  await expect(page.getByRole('list', { name: 'Latest movements' }).getByRole('listitem')).toHaveCount(1);
});
