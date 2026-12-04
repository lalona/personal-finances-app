/**
 * M9: a card payment says what it's for. A card that already owed $415.53 gets $259: $100 prepays
 * this week's spending and $159 pays down the debt from before. Spending then shows the prepay,
 * not "borrowed from next week".
 */
import { expect, type Page, test } from '@playwright/test';

async function setUp(page: Page) {
  await page.clock.setFixedTime(new Date('2026-11-30T12:00:00'));
  await page.goto('/');
  await page.getByRole('button', { name: 'Add income source' }).click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name').fill('Weekly paycheck');
  await dialog.getByLabel(/Least you expect/).fill('1,200');
  await dialog.getByRole('button', { name: 'Save income source' }).click();
  await page.getByRole('button', { name: 'Continue to accounts' }).click();

  await page.getByRole('button', { name: 'Add account' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name').fill('FCB Main');
  await dialog.getByLabel(/right now/).fill('2,000');
  await dialog.getByRole('button', { name: 'Add account' }).click();
  await expect(dialog).toBeHidden();

  await page.getByRole('button', { name: 'Add account' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByRole('radio', { name: 'Card', exact: true }).click();
  await dialog.getByLabel('Name').fill('BOF Credit');
  await dialog.getByLabel(/right now/).fill('415.53');
  await dialog.getByLabel(/Prepay/).fill('100');
  await dialog.getByRole('button', { name: 'Add account' }).click();
  await expect(dialog).toBeHidden();

  await page.getByRole('link', { name: 'Continue to subsections' }).click();
  await page.getByRole('link', { name: 'Continue to balances' }).click();
  await page.getByRole('button', { name: 'Save and finish' }).click();
  await expect(page.getByRole('heading', { name: 'Where is your money?' })).toBeVisible();
  await page.getByRole('button', { name: 'Confirm' }).click();
  await expect(page.getByRole('heading', { name: 'This week' })).toBeVisible();

  // Start the week so Spending shows the card.
  await page.getByRole('link', { name: /Log & allocate paycheck/ }).click();
  await page.getByRole('button', { name: 'Confirm allocation' }).click();
  await expect(page.getByRole('heading', { name: 'This week' })).toBeVisible();
}

async function selectAccount(page: Page, label: string, name: string) {
  const select = page.getByLabel(label, { exact: true });
  const value = await select.locator('option', { hasText: new RegExp(`^${name}`) }).getAttribute('value');
  await select.selectOption(value ?? '');
}

test('debt from before is not borrowed from next week', async ({ page }) => {
  await setUp(page);
  await page.goto('/#/spending');
  await expect(page.getByText('Nothing prepaid on BOF Credit')).toBeVisible();
  await expect(page.getByText(/\$415\.53 card debt from before, already set aside/)).toBeVisible();
  await expect(page.getByText(/\$[\d,.]+ borrowed from next week/)).toHaveCount(0);
});

test('pays $100 as prepay and $159 toward the debt from before', async ({ page }) => {
  await setUp(page);
  await page.goto('/#/move');
  await selectAccount(page, 'From', 'FCB Main');
  await selectAccount(page, 'To', 'BOF Credit');
  await page.getByLabel(/^Amount/).fill('259');

  await expect(page.getByRole('heading', { name: 'What is this payment for?' })).toBeVisible();
  await expect(page.getByLabel("This week's spending")).toHaveValue('100.00');
  await expect(page.getByText('Prepay · suggested $100.00')).toBeVisible();
  await expect(page.getByTestId('debt-parts')).toHaveText('Unassigned $159.00');
  await page.getByRole('button', { name: 'Pay $259.00 to BOF Credit' }).click();
  await expect(page.getByRole('heading', { name: 'Accounts' })).toBeVisible();

  await page.goto('/#/spending');
  await expect(page.getByText('$100.00 of $100.00 prepaid left')).toBeVisible();
  await expect(page.getByText(/\$256\.53 card debt from before, already set aside/)).toBeVisible();
  await expect(page.getByText(/\$[\d,.]+ borrowed from next week/)).toHaveCount(0);
});

test('"Choose whose money instead" opens the full rows', async ({ page }) => {
  await setUp(page);
  await page.goto('/#/move');
  await selectAccount(page, 'From', 'FCB Main');
  await selectAccount(page, 'To', 'BOF Credit');
  await page.getByLabel(/^Amount/).fill('50');
  await page.getByRole('button', { name: 'Choose whose money instead' }).click();
  await expect(page.getByRole('heading', { name: 'Whose money pays it' })).toBeVisible();
});

test('M11: paying the old debt with this week’s spending money lowers the week', async ({ page }) => {
  await setUp(page);
  await page.goto('/#/spending');
  await expect(page.getByText('$1,200.00').first()).toBeVisible();

  await page.goto('/#/move');
  await selectAccount(page, 'From', 'FCB Main');
  await selectAccount(page, 'To', 'BOF Credit');
  await page.getByLabel(/^Amount/).fill('259');
  await expect(page.getByTestId('debt-parts')).toHaveText('Unassigned $159.00');
  // Unassigned has money in FCB Main, so "Money set aside for it" is the default here.
  await expect(page.getByRole('radio', { name: /^Money set aside for it/ })).toBeChecked();
  await page.getByRole('radio', { name: /^This week's spending money/ }).click();
  await expect(page.getByText('Spending money goes down by $159.00.', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Pay $259.00 to BOF Credit' }).click();
  await expect(page.getByRole('heading', { name: 'Accounts' })).toBeVisible();

  await page.goto('/#/spending');
  await expect(page.getByText('$1,041.00').first()).toBeVisible();
  await expect(page.getByText('$100.00 of $100.00 prepaid left')).toBeVisible();
  await expect(page.getByText(/\$256\.53 card debt from before, already set aside/)).toBeVisible();
});
