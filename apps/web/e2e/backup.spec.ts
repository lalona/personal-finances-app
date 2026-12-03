/**
 * M6: saving a backup and restoring it, on this device and on a fresh one; a file that isn't a
 * backup is refused and changes nothing. Sharing is turned off so the backup downloads.
 */
import { readFile } from 'node:fs/promises';
import { type Browser, expect, type Page, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'canShare', { value: undefined }));
});

async function setUp(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Add income source' }).click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name').fill('Weekly paycheck');
  await dialog.getByLabel(/Least you expect/).fill('1,200');
  await dialog.getByRole('button', { name: 'Save income source' }).click();
  await page.getByRole('button', { name: 'Continue to accounts' }).click();
  await page.getByRole('button', { name: 'Add account' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name').fill('Checking');
  await dialog.getByLabel(/right now/).fill('2,400');
  await dialog.getByRole('button', { name: 'Add account' }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole('link', { name: 'Continue to subsections' }).click();
  await page.getByRole('link', { name: 'Continue to balances' }).click();
  await page.getByRole('button', { name: 'Save and finish' }).click();
  await expect(page.getByRole('heading', { name: 'This week' })).toBeVisible();
}

async function addAccount(page: Page, name: string, balance: string) {
  await page.goto('/#/accounts/new');
  await page.getByLabel('Name').fill(name);
  await page.getByLabel(/right now/).fill(balance);
  await page.getByRole('button', { name: 'Add account' }).click();
  await expect(page.getByRole('heading', { name: 'Accounts' })).toBeVisible();
}

async function saveBackup(page: Page): Promise<string> {
  await page.goto('/#/settings');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /^Save a backup/ }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^simple-financial-app-\d{4}-\d{2}-\d{2}\.sqlite$/);
  await expect(page.getByText('Backup saved to your downloads.')).toBeVisible();
  return file.path();
}

async function restore(page: Page, path: string) {
  await page.goto('/#/settings');
  await page.getByRole('button', { name: /^Restore from backup/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Backup file').setInputFiles(path);
  await dialog.getByRole('button', { name: 'Replace everything' }).click();
}

async function freshDevice(browser: Browser, baseURL: string | undefined) {
  const context = await browser.newContext({ ...test.info().project.use, baseURL });
  const page = await context.newPage();
  await page.addInitScript(() => Object.defineProperty(navigator, 'canShare', { value: undefined }));
  return page;
}

test('restores a saved backup: what came after it is gone', async ({ page }) => {
  await setUp(page);
  const backup = await saveBackup(page);
  expect((await readFile(backup)).subarray(0, 15).toString()).toBe('SQLite format 3');

  // After the backup: a second account
  await addAccount(page, 'Cash', '200');
  await expect(page.getByRole('listitem').filter({ hasText: /^Cash/ })).toBeVisible();

  await restore(page, backup);
  await expect(page.getByRole('heading', { name: 'This week' })).toBeVisible();
  await page.getByRole('link', { name: /^Accounts/ }).click();
  await expect(page.getByRole('listitem').filter({ hasText: /^Checking/ })).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: /^Cash/ })).toHaveCount(0);
});

test('restores a backup on a fresh device, from first-run Settings', async ({ page, browser, baseURL }) => {
  await setUp(page);
  const backup = await saveBackup(page);

  const other = await freshDevice(browser, baseURL);
  await other.goto('/');
  await expect(other.getByRole('heading', { name: 'Start with the basics' })).toBeVisible();
  await restore(other, backup);
  await expect(other.getByRole('heading', { name: 'This week' })).toBeVisible();
  await other.getByRole('link', { name: /^Accounts/ }).click();
  await expect(other.getByRole('listitem').filter({ hasText: /^Checking/ })).toBeVisible();
  // The restored data is kept after a reload
  await other.reload();
  await expect(other.getByRole('listitem').filter({ hasText: /^Checking/ })).toBeVisible();
  await other.context().close();
});

test('refuses a file that is not a backup and keeps the data', async ({ page }, testInfo) => {
  await setUp(page);
  const notBackup = testInfo.outputPath('notes.sqlite');
  await (await import('node:fs/promises')).writeFile(notBackup, 'date,amount\n2026-12-01,12.00\n'.repeat(20));
  await restore(page, notBackup);
  await expect(page.getByRole('dialog').getByRole('alert')).toHaveText(
    "This isn't a backup from Simple Financial App (not a .sqlite file).",
  );
  await page.goto('/#/accounts');
  await expect(page.getByRole('listitem').filter({ hasText: /^Checking/ })).toBeVisible();
});
