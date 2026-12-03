/**
 * M7: a gap left open is resolved later from Home, a missed paycheck stays due until it is
 * logged or marked "No paycheck", and accounts can be edited and archived.
 * The clock is fixed: Monday, Nov 30 2026, then two weeks later.
 */
import { expect, type Page, test } from '@playwright/test';

const WEEK_1 = new Date('2026-11-30T12:00:00');
const WEEK_3 = new Date('2026-12-14T12:00:00');

/** Weekly paycheck $1,200; Checking $2,400; Rent $1,600 a month ($400 a week). */
async function setUp(page: Page) {
  await page.clock.setFixedTime(WEEK_1);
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
  await page.getByRole('button', { name: 'New subsection' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name').fill('Rent');
  await dialog.getByLabel('Amount').fill('1,600.00');
  await dialog.getByLabel('Every').selectOption('monthly');
  await dialog.getByRole('button', { name: 'Create subsection' }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole('link', { name: 'Continue to balances' }).click();
  await page.getByRole('button', { name: 'Save and finish' }).click();
  await expect(page.getByRole('heading', { name: 'This week' })).toBeVisible();
}

async function allocatePaycheck(page: Page) {
  await page.getByRole('link', { name: /Log & allocate paycheck/ }).click();
  await page.getByRole('button', { name: 'Confirm allocation' }).click();
  await expect(page.getByRole('heading', { name: 'Spending' })).toBeVisible();
  await page.goto('/');
}

test('a gap left open is resolved later from Home', async ({ page }) => {
  await setUp(page);
  await allocatePaycheck(page);
  await page.getByRole('link', { name: /Count your accounts/ }).click();
  await page.getByLabel('Checking').fill('3,550.00');
  await page.getByRole('radio', { name: /Leave it open/ }).click();
  await page.getByRole('button', { name: 'Save count' }).click();

  const resolve = page.getByRole('link', { name: /Resolve Checking's gap/ });
  await expect(resolve).toContainText('$50.00 short');
  await resolve.click();
  await expect(page.getByRole('heading', { name: /Checking was \$50\.00 short/ })).toBeVisible();
  await expect(page.getByRole('radio', { name: /Untracked spending/ })).toBeChecked();
  await page.getByRole('button', { name: 'Record it' }).click();
  await expect(page.getByRole('heading', { name: 'Accounts' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Resolve/ })).toHaveCount(0);
  await page.goto('/');
  await expect(page.getByRole('link', { name: /Resolve Checking's gap/ })).toHaveCount(0);
  await expect(page.getByTestId('home-spending-left')).toHaveText('$750.00');
});

test('a missed paycheck stays due; "No paycheck this week" takes it off', async ({ page }) => {
  await setUp(page);
  await allocatePaycheck(page);

  await page.clock.setFixedTime(WEEK_3);
  await page.goto('/');
  const due = page.getByRole('link', { name: /Log & allocate paycheck/ });
  await expect(due).toContainText('2 not logged yet, oldest the week of Dec 7');
  await due.click();
  await expect(page.getByRole('heading', { name: /Close last week/ })).toBeVisible();
  await page.getByRole('button', { name: 'No paycheck this week' }).click();

  await expect(page.getByRole('heading', { name: 'This week' })).toBeVisible();
  await expect(due).not.toContainText('not logged yet');
  await due.click();
  // Still closing the week of Nov 30: the week with no paycheck didn't close it.
  await expect(page.getByRole('heading', { name: /Close last week/ })).toBeVisible();
  await page.getByRole('radio', { name: /Keep for next week/ }).click();
  await page.getByRole('button', { name: 'Continue to allocation' }).click();
  await expect(page.getByLabel(/Counts for week of/)).toHaveValue('2026-12-14');

  await page.goto('/#/income');
  await page.getByRole('link', { name: /Weekly paycheck/ }).click();
  await expect(page.getByText('The week of Dec 7', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /Undo no paycheck/ }).click();
  await expect(page.getByText('The week of Dec 7', { exact: true })).toHaveCount(0);
});

test('edits an account, and archives it once it is empty', async ({ page }) => {
  await setUp(page);
  await page.goto('/#/accounts/new');
  await page.getByRole('radio', { name: 'Cash' }).click();
  await page.getByLabel('Name').fill('Wallet');
  await page.getByLabel(/right now/).fill('20');
  await page.getByRole('button', { name: 'Add account' }).click();

  await page.getByRole('link', { name: 'Edit Wallet' }).click();
  await expect(page.getByLabel('Currency')).toHaveAttribute('readonly', '');
  await page.getByLabel('Name').fill('Pocket');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('link', { name: 'Edit Pocket' })).toBeVisible();

  await page.getByRole('link', { name: 'Edit Pocket' }).click();
  await expect(page.getByRole('button', { name: 'Archive account' })).toBeDisabled();
  await expect(page.getByText(/It holds \$20\.00/)).toBeVisible();
  await page.goto('/#/move');
  await page.getByLabel('From').selectOption({ label: 'Pocket · USD · $20.00' });
  await page.getByLabel('To', { exact: true }).selectOption({ label: 'Checking · USD · $2,400.00' });
  await page.getByLabel('Amount (USD)').fill('20');
  await page.getByRole('button', { name: /^Move/ }).click();
  await expect(page.getByRole('heading', { name: 'Move money' })).toBeHidden();

  await page.goto('/#/accounts');
  await page.getByRole('link', { name: 'Edit Pocket' }).click();
  await page.getByRole('button', { name: 'Archive account' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Archive account' }).click();
  await expect(page.getByRole('heading', { name: 'Accounts' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Edit Pocket' })).toHaveCount(0);
});
