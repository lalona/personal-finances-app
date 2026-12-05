/** M16: Log expense from a subsection's screen, and Pay on one of its bills; both come back to it. */
import { expect, type Page, test } from '@playwright/test';

/** One paycheck, Checking $2,400, and Rent ($1,600 a month) with $800 already saved. */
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
  await page.getByRole('link', { name: 'Close setup' }).click();

  await page.getByRole('link', { name: /^Subsections/ }).click();
  await page.getByRole('link', { name: '+ New subsection' }).click();
  await page.getByLabel('Name').fill('Rent');
  await page.getByLabel('Amount').fill('1,600');
  await page.getByLabel('Already saved for this').fill('800');
  await page.getByRole('button', { name: 'Create subsection' }).click();
  await expect(page.getByRole('heading', { name: 'Rent', level: 1 })).toBeVisible();
}

test('logs a payment from Rent’s screen and comes back to it', async ({ page }) => {
  await setUp(page);
  await page.getByRole('link', { name: 'Log expense' }).click();

  await expect(page.getByRole('heading', { name: 'Log expense' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Rent/ })).toHaveAttribute('aria-pressed', 'true');
  await page.getByLabel('Amount paid').fill('400');
  await page.getByRole('button', { name: 'Log $400.00' }).click();

  await expect(page.getByRole('heading', { name: 'Rent', level: 1 })).toBeVisible();
  const activity = page.getByRole('list', { name: 'Activity' });
  await expect(activity.getByRole('listitem').filter({ hasText: 'Payment' })).toContainText('$400.00');
  await expect(page.getByText('$400.00', { exact: true }).first()).toBeVisible();

  // Back from Expense also returns to the subsection
  await page.getByRole('link', { name: 'Log expense' }).click();
  await page.getByRole('link', { name: 'Back' }).click();
  await expect(page.getByRole('heading', { name: 'Rent', level: 1 })).toBeVisible();
});

test('Pay on a bill picks that bill; Log expense picks the one due soonest', async ({ page }) => {
  await setUp(page);
  await page.getByRole('link', { name: 'Back' }).click();
  await page.getByRole('link', { name: '+ New subsection' }).click();
  await page.getByLabel('Name').fill('Subscriptions');
  await page.getByRole('radio', { name: 'From bills' }).click();
  await page.getByRole('button', { name: 'Create subsection' }).click();
  for (const [name, estimate, due] of [
    ['Netflix', '15.49', null],
    ['Music', '11.99', '2026-12-28'],
  ] as const) {
    await page.getByRole('link', { name: 'Add bill' }).first().click();
    await page.getByLabel('Name').fill(name);
    await page.getByLabel('Estimate').fill(estimate);
    if (due) await page.getByLabel(/Next due/).fill(due);
    await page.getByRole('button', { name: 'Add bill' }).click();
    await expect(page.getByRole('link', { name: new RegExp(`^${name}`) })).toBeVisible();
  }

  await page.getByRole('link', { name: 'Pay Netflix' }).click();
  await expect(page.getByRole('button', { name: /Netflix/ })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('link', { name: 'Back' }).click();
  await expect(page.getByRole('heading', { name: 'Subscriptions', level: 1 })).toBeVisible();

  // Music has a due date and Netflix doesn't, so Music is the one due soonest
  await page.getByRole('link', { name: 'Log expense' }).click();
  await expect(page.getByRole('button', { name: /Music/ })).toHaveAttribute('aria-pressed', 'true');
});
