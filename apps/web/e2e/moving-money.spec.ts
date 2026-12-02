/** M4: converting money between currencies, and a self-loan from two lenders repaid by share lent. */
import { expect, type Page, test } from '@playwright/test';

async function setUp(
  page: Page,
  opts: {
    accounts: { name: string; currency?: string; balance: string }[];
    subsections?: string[];
    balances?: Record<string, string>;
  },
) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Add income source' }).click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name').fill('Weekly paycheck');
  await dialog.getByLabel(/Least you expect/).fill('1,200');
  await dialog.getByRole('button', { name: 'Save income source' }).click();
  await page.getByRole('button', { name: 'Continue to accounts' }).click();
  for (const account of opts.accounts) {
    await page.getByRole('button', { name: 'Add account' }).click();
    dialog = page.getByRole('dialog');
    await dialog.getByLabel('Name').fill(account.name);
    if (account.currency) await dialog.getByLabel('Currency').selectOption(account.currency);
    await dialog.getByLabel(/right now/).fill(account.balance);
    await dialog.getByRole('button', { name: 'Add account' }).click();
    await expect(dialog).toBeHidden();
  }
  await page.getByRole('link', { name: 'Continue to subsections' }).click();
  for (const name of opts.subsections ?? []) {
    await page.getByRole('button', { name: 'New subsection' }).click();
    dialog = page.getByRole('dialog');
    await dialog.getByLabel('Name').fill(name);
    await dialog.getByLabel('Amount').fill('100.00');
    await dialog.getByLabel('Every').selectOption('monthly');
    await dialog.getByRole('button', { name: 'Create subsection' }).click();
    await expect(dialog).toBeHidden();
  }
  await page.getByRole('link', { name: 'Continue to balances' }).click();
  await expect(page.getByRole('heading', { name: 'What have you already set aside?' })).toBeVisible();
  for (const [name, amount] of Object.entries(opts.balances ?? {})) await page.getByLabel(name).fill(amount);
  if (opts.accounts.some((a) => a.currency === 'MXN')) {
    await page.getByRole('button', { name: 'Save and continue to MXN' }).click();
  }
  await page.getByRole('button', { name: 'Save and finish' }).click();
  await expect(page.getByRole('heading', { name: 'This week' })).toBeVisible();
}

test('converts dollars to pesos; the planned money moves too', async ({ page }) => {
  await setUp(page, {
    accounts: [
      { name: 'Checking', balance: '2,400.00' },
      { name: 'MXN bank account', currency: 'MXN', balance: '24,300.00' },
    ],
  });
  await page.getByRole('link', { name: /^Accounts/ }).click();
  await page.getByRole('link', { name: 'Move money' }).click();
  await page.getByRole('radio', { name: 'Change currency' }).click();
  await page.getByLabel('From', { exact: true }).selectOption({ label: 'Checking · USD · $2,400.00' });
  await page.getByLabel('Amount (USD)').fill('300');
  await expect(page.getByLabel('To', { exact: true })).toHaveValue(/.+/);
  await page.getByLabel('Arrived (MXN)').fill('5,430');
  await expect(page.getByText('1 USD = 18.10 MXN')).toBeVisible();
  await expect(page.getByLabel('Take from (USD)')).toHaveValue(/.+/);
  await expect(page.getByLabel('Take from (USD)').locator('option:checked')).toHaveText(/^Unassigned/);
  await expect(page.getByLabel('Put into (MXN)').locator('option:checked')).toHaveText(/^Unassigned/);
  await page.getByRole('button', { name: 'Convert $300.00' }).click();
  await expect(page.getByRole('heading', { name: 'Accounts' })).toBeVisible();
  await expect(page.getByText('$2,100.00', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('29,730.00', { exact: true }).first()).toBeVisible();

  // Between accounts of one currency is refused when there is no second account
  await page.getByRole('link', { name: 'Move money' }).click();
  await expect(page.getByText('Add another USD account to move money between them.')).toBeVisible();
});

test('borrows from two subsections and repays them by share lent', async ({ page }) => {
  await setUp(page, {
    accounts: [{ name: 'Checking', balance: '2,400.00' }],
    subsections: ['Emergency fund', 'Summer vacation', 'Health insurance'],
    balances: { 'Emergency fund': '1,000.00', 'Summer vacation': '500.00' },
  });
  await page.getByRole('link', { name: /^Self-loans/ }).click();
  await page.getByRole('link', { name: 'New self-loan' }).click();
  await page.getByLabel('Borrowing for').selectOption({ label: 'Health insurance · USD' });
  await page.getByLabel('Amount needed (USD)').fill('1,000');
  await page.getByLabel('Name · optional').fill('Dental bill');
  await page.getByRole('checkbox', { name: /Emergency fund/ }).check();
  await page.getByLabel('Emergency fund lends').fill('600');
  await page.getByRole('checkbox', { name: /Summer vacation/ }).check();
  await expect(page.getByLabel('Summer vacation lends')).toHaveValue('400.00');
  await expect(page.getByText(/Covered\s*\$1,000\.00 of \$1,000\.00/)).toBeVisible();
  await page.getByRole('button', { name: 'Borrow $1,000.00' }).click();

  await expect(page.getByRole('heading', { name: 'Dental bill' })).toBeVisible();
  await expect(page.getByText('Emergency fund + Summer vacation → Health insurance')).toBeVisible();
  await expect(page.getByText(/Still owed\s*\$1,000\.00/)).toBeVisible();

  await page.getByRole('link', { name: 'Repay Dental bill now' }).click();
  await expect(page.getByLabel('Take from').locator('option:checked')).toHaveText(/^Health insurance/);
  await page.getByLabel('Repay (USD)').fill('100');
  await expect(page.getByRole('textbox', { name: /^Emergency fund Lent/ })).toHaveValue('60.00');
  await expect(page.getByRole('textbox', { name: /^Summer vacation Lent/ })).toHaveValue('40.00');
  await expect(page.getByText(/Emergency fund \$540\.00 · Summer vacation \$360\.00/)).toBeVisible();
  await page.getByRole('radio', { name: 'Biggest first' }).click();
  await expect(page.getByRole('textbox', { name: /^Emergency fund Lent/ })).toHaveValue('100.00');
  await page.getByRole('radio', { name: 'By share lent' }).click();
  await page.getByRole('button', { name: 'Repay $100.00' }).click();

  await expect(page.getByText(/Still owed\s*\$900\.00/)).toBeVisible();
  await expect(page.getByText('Repayment', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Back' }).click();
  await page.getByRole('link', { name: /^Subsections/ }).click();
  await expect(page.getByRole('link', { name: /Emergency fund.*\$460\.00/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /Summer vacation.*\$140\.00/ })).toBeVisible();
});
