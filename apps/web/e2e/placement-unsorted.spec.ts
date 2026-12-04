/**
 * M10: "Where is your money?" and Fix the split don't have to match to the cent. Here the
 * emergency fund's $400 is said to be in Savings, which holds nothing: confirming keeps the
 * difference as "Not sorted yet" in each account, to fix later from the account's screen.
 */
import { expect, type Page, test } from '@playwright/test';

async function setUpToPlacement(page: Page) {
  await page.clock.setFixedTime(new Date('2026-11-30T12:00:00'));
  await page.goto('/');
  await page.getByRole('button', { name: 'Add income source' }).click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name').fill('Weekly paycheck');
  await dialog.getByLabel(/Least you expect/).fill('1,200');
  await dialog.getByRole('button', { name: 'Save income source' }).click();
  await page.getByRole('button', { name: 'Continue to accounts' }).click();
  for (const [name, balance] of [
    ['Checking', '2,400.00'],
    ['Savings', '0'],
  ]) {
    await page.getByRole('button', { name: 'Add account' }).click();
    dialog = page.getByRole('dialog');
    await dialog.getByLabel('Name').fill(name as string);
    await dialog.getByLabel(/right now/).fill(balance as string);
    await dialog.getByRole('button', { name: 'Add account' }).click();
    await expect(dialog).toBeHidden();
  }
  await page.getByRole('link', { name: 'Continue to subsections' }).click();
  await page.getByRole('button', { name: 'New subsection' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name').fill('Emergency fund');
  await dialog.getByLabel('Amount').fill('400.00');
  await dialog.getByLabel('Every').selectOption('monthly');
  await dialog.getByRole('radio', { name: /^Savings/ }).click();
  await dialog.getByRole('button', { name: 'Create subsection' }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole('link', { name: 'Continue to balances' }).click();
  await page.getByLabel('Emergency fund').fill('400.00');
  await page.getByRole('button', { name: 'Save and finish' }).click();
  await expect(page.getByRole('heading', { name: 'Where is your money?' })).toBeVisible();
}

test('confirms with accounts that don’t match; the difference is Not sorted yet', async ({ page }) => {
  await setUpToPlacement(page);
  await page.getByRole('button', { name: 'Confirm' }).click();
  await expect(page.getByRole('heading', { name: 'This week' })).toBeVisible();

  // Say the emergency fund is in Savings, which holds nothing.
  await page.goto('/#/placement?currency=USD');
  await page.getByRole('button', { name: 'Split Emergency fund' }).click();
  await page.getByLabel('Emergency fund in Checking').fill('0');
  await page.getByLabel('Emergency fund in Savings').fill('400.00');
  const confirm = page.getByRole('button', { name: 'Confirm, leave the rest unsorted' });
  await expect(confirm).toBeEnabled();
  await expect(page.getByText(/2 accounts don't match\. The difference stays as Not sorted yet/)).toBeVisible();
  await confirm.click();
  await expect(page.getByRole('heading', { name: 'Accounts' })).toBeVisible();

  await page.getByRole('link', { name: "What's in it Savings" }).click();
  await expect(page.getByText('Not sorted yet')).toBeVisible();
  await expect(page.getByText('Subsections count $400.00 more here than it holds · Fix the split')).toBeVisible();
  await expect(page.getByLabel('matches')).toBeVisible();

  await page.goto('/#/accounts');
  await page.getByRole('link', { name: "What's in it Checking" }).click();
  await expect(page.getByText('Not tied to a subsection yet')).toBeVisible();
});
