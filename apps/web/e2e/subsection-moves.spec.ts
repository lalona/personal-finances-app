/**
 * M15: move money between subsections inside one account. A correction is explained by moving the
 * money it's missing from the subsection that really spent it; the account balance never changes.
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
  for (const [name, balance] of [
    ['FCB Main', '1,655.46'],
    ['FCB Saving', '0'],
  ]) {
    await page.getByRole('button', { name: 'Add account' }).click();
    dialog = page.getByRole('dialog');
    await dialog.getByLabel('Name').fill(name as string);
    await dialog.getByLabel(/right now/).fill(balance as string);
    await dialog.getByRole('button', { name: 'Add account' }).click();
    await expect(dialog).toBeHidden();
  }
  await page.getByRole('link', { name: 'Continue to subsections' }).click();
  for (const name of ['Rent', 'Electricity', 'Night out']) {
    await page.getByRole('button', { name: 'New subsection' }).click();
    dialog = page.getByRole('dialog');
    await dialog.getByLabel('Name').fill(name);
    await dialog.getByLabel('Amount').fill('100.00');
    await dialog.getByLabel('Every').selectOption('monthly');
    await dialog.getByRole('button', { name: 'Create subsection' }).click();
    await expect(dialog).toBeHidden();
  }
  await page.getByRole('link', { name: 'Continue to balances' }).click();
  await page.getByLabel('Rent').fill('800.00');
  await page.getByLabel('Electricity').fill('100.00');
  await page.getByLabel('Night out').fill('120.00');
  await page.getByRole('button', { name: 'Save and finish' }).click();
  await expect(page.getByRole('heading', { name: 'Where is your money?' })).toBeVisible();
  await page.getByRole('button', { name: 'Confirm' }).click();
  await expect(page.getByRole('heading', { name: 'This week' })).toBeVisible();

  await page.goto('/#/accounts');
  await page.getByRole('link', { name: "What's in it FCB Main" }).click();
  await expect(page.getByRole('heading', { name: 'FCB Main' })).toBeVisible();
}

const row = (page: Page, name: string) =>
  page.getByRole('list', { name: "What's in it" }).getByRole('listitem').filter({ hasText: name });

test('explains a correction by moving money from Rent into Corrections', async ({ page }) => {
  await setUp(page);
  await page.getByRole('link', { name: 'Correct balance' }).click();
  await page.getByLabel('Real balance').fill('1,645.46');
  await page.getByRole('button', { name: 'Save correction' }).click();
  await expect(row(page, 'Corrections')).toContainText('10.00');

  // Corrections' row opens the move, ready to clear it.
  await row(page, 'Corrections').getByRole('link').click();
  await expect(page.getByRole('heading', { name: 'Add or remove money' })).toBeVisible();
  await expect(page.getByLabel('To')).toHaveValue(/.+/);
  await expect(page.getByLabel('To').locator('option:checked')).toHaveText(/^Corrections/);
  await expect(page.getByLabel(/^Amount/)).toHaveValue('10.00');
  await page.getByLabel('From').selectOption({ label: 'Rent · $800.00' });
  await page.getByLabel('Note (optional)').fill('It was a bank fee on the rent');
  await expect(page.getByTestId('move-from')).toHaveText('Rent: $800.00 → $790.00 in FCB Main');
  await expect(page.getByTestId('move-to')).toHaveText('Corrections: -$10.00 → $0.00 in FCB Main');
  await page.getByRole('button', { name: 'Move $10.00' }).click();

  await expect(page.getByRole('heading', { name: 'FCB Main' })).toBeVisible();
  await expect(row(page, 'Corrections')).toHaveCount(0);
  await expect(row(page, 'Rent')).toContainText('$790.00');
  await expect(page.getByText('$1,645.46').first()).toBeVisible();
  await expect(page.getByLabel('matches')).toBeVisible();

  await page.goto('/#/history');
  await expect(page.getByRole('link', { name: /Rent → Corrections/ })).toContainText('It was a bank fee on the rent');
});

test('adds money to spending money from a subsection, from the subsection screen', async ({ page }) => {
  await setUp(page);
  await row(page, 'Rent').getByRole('button').click();
  await page.getByRole('dialog').getByRole('link', { name: 'Open Rent' }).click();
  await page.getByRole('link', { name: 'Add or remove money' }).click();

  // Rent has money in its main account, so it starts in From.
  await expect(page.getByLabel('In account').locator('option:checked')).toHaveText(/^FCB Main/);
  await expect(page.getByLabel('From').locator('option:checked')).toHaveText('Rent · $800.00');
  await page.getByLabel('To').selectOption({ label: 'Spending money · $0.00' });
  await page.getByLabel(/^Amount/).fill('50');
  await expect(page.getByText("This week's spending money goes up by $50.00.")).toBeVisible();
  // Swap shows the other direction.
  await page.getByRole('button', { name: 'Swap' }).click();
  await expect(page.getByLabel('From').locator('option:checked')).toHaveText('Spending money · $0.00');
  await expect(page.getByText(/Spending money will be below zero in FCB Main/)).toBeVisible();
  await page.getByRole('button', { name: 'Swap' }).click();
  await page.getByRole('button', { name: 'Move $50.00' }).click();

  await expect(page.getByRole('heading', { name: 'FCB Main' })).toBeVisible();
  await expect(row(page, 'Rent')).toContainText('$750.00');
  await expect(row(page, 'Spending money')).toContainText('$50.00');
});
