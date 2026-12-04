/** M2: the four setup steps with the mockups' sample household, ending on Home. */
import { expect, type Page, test } from '@playwright/test';

async function addIncome(
  page: Page,
  income: { name: string; currency?: string; cadence?: string; irregular?: boolean; least: string },
) {
  await page.getByRole('button', { name: 'Add income source' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name').fill(income.name);
  if (income.currency) await dialog.getByLabel('Currency').selectOption(income.currency);
  if (income.cadence) await dialog.getByRole('radio', { name: income.cadence, exact: true }).click();
  if (income.irregular) await dialog.getByRole('radio', { name: /Irregularly/ }).click();
  await dialog.getByLabel(/Least you expect/).fill(income.least);
  await dialog.getByRole('button', { name: 'Save income source' }).click();
  await expect(dialog).toBeHidden();
}

async function addAccount(
  page: Page,
  account: { type: string; name: string; currency?: string; balance?: string; cap?: string; prepay?: string },
) {
  await page.getByRole('button', { name: 'Add account' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('radio', { name: account.type, exact: true }).click();
  await dialog.getByLabel('Name').fill(account.name);
  if (account.currency) await dialog.getByLabel('Currency').selectOption(account.currency);
  if (account.balance) await dialog.getByLabel(/right now/).fill(account.balance);
  if (account.cap) await dialog.getByLabel(/Cap/).fill(account.cap);
  if (account.prepay) await dialog.getByLabel(/Prepay/).fill(account.prepay);
  await dialog.getByRole('button', { name: 'Add account' }).click();
  await expect(dialog).toBeHidden();
}

async function addSubsection(
  page: Page,
  sub: {
    name: string;
    goal?: boolean;
    passThrough?: boolean;
    currency?: string;
    amount?: string;
    every?: string;
    target?: string;
    by?: string;
    preview?: RegExp;
  },
) {
  await page.getByRole('button', { name: 'New subsection' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name').fill(sub.name);
  if (sub.goal) await dialog.getByRole('radio', { name: /^Goal/ }).click();
  if (sub.passThrough) await dialog.getByRole('radio', { name: /Is paid out every time/ }).click();
  if (sub.currency) await dialog.getByLabel('Currency').selectOption(sub.currency);
  if (sub.target) {
    await dialog.getByRole('radio', { name: 'By a date' }).click();
    await dialog.getByLabel('Target').fill(sub.target);
    await dialog.getByLabel('By', { exact: true }).fill(sub.by ?? '');
  } else {
    await dialog.getByLabel('Amount').fill(sub.amount ?? '');
    if (sub.every) await dialog.getByLabel('Every').selectOption(sub.every);
  }
  if (sub.preview) await expect(dialog.getByText(sub.preview)).toBeVisible();
  await dialog.getByRole('button', { name: 'Create subsection' }).click();
  await expect(dialog).toBeHidden();
}

test('sets up a household in four steps and lands on Home', async ({ page }) => {
  await page.goto('/');

  // Step 1: basics and income
  await expect(page.getByRole('heading', { name: 'Start with the basics' })).toBeVisible();
  await expect(page.getByLabel('Household name')).toHaveValue('Our household');
  await expect(page.getByText('A $1,600.00 monthly bill becomes $400.00 a week with 4.')).toBeVisible();
  await addIncome(page, { name: 'Weekly paycheck', least: '1,200.00' });
  await addIncome(page, { name: 'Rental income', currency: 'MXN', cadence: 'Month', irregular: true, least: '18,000' });
  await expect(page.getByText('Sets your USD spending week')).toBeVisible();
  await expect(page.getByText('Every month · plan on 18,000.00 · arrives irregularly')).toBeVisible();
  await page.getByRole('button', { name: 'Continue to accounts' }).click();

  // Step 2: accounts; each income lands in the first account of its currency
  await expect(page.getByRole('heading', { name: 'Where is your money?' })).toBeVisible();
  await addAccount(page, { type: 'Bank', name: 'Checking', balance: '2,400.00' });
  await addAccount(page, { type: 'Cash', name: 'Cash', balance: '200' });
  await addAccount(page, { type: 'Card', name: 'Visa', cap: '300', prepay: '100' });
  await addAccount(page, { type: 'Bank', name: 'MXN bank account', currency: 'MXN', balance: '24,300.00' });
  await expect(page.getByText('weekly paycheck lands here')).toBeVisible();
  await expect(page.getByLabel('Rental income')).toHaveValue(/.+/);
  await page.getByRole('link', { name: 'Continue to subsections' }).click();

  // Step 3: subsections, with the planned amount previewed as you type
  await expect(page.getByRole('heading', { name: 'What do you set money aside for?' })).toBeVisible();
  await addSubsection(page, {
    name: 'Rent',
    amount: '1,600.00',
    every: 'monthly',
    preview: /That's \$400\.00 a week from your weekly paycheck/,
  });
  await addSubsection(page, { name: 'Partner allowance', passThrough: true, amount: '75.00', every: 'weekly' });
  await addSubsection(page, { name: 'Summer vacation', goal: true, target: '3,000.00', by: '2027-06-01' });
  await addSubsection(page, { name: 'Rental maintenance', currency: 'MXN', amount: '1,500.00', every: 'monthly' });
  await expect(page.getByRole('button', { name: /Rent bill \$1,600\.00 monthly \$400\.00 \/ wk/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Rental maintenance .* 1,500\.00 \/ mo/ })).toBeVisible();
  await expect(page.getByText('Left for spending money')).toBeVisible();
  await page.getByRole('link', { name: 'Continue to balances' }).click();

  // Step 4: starting balances, one currency at a time
  await expect(page.getByRole('heading', { name: 'What have you already set aside?' })).toBeVisible();
  await expect(page.getByText(/In your USD accounts\s*\$2,600\.00/)).toBeVisible();
  await expect(page.getByText('Pass-through: starts empty')).toBeVisible();
  await page.getByLabel('Rent').fill('800.00');
  await page.getByLabel('Summer vacation').fill('420.00');
  await expect(page.getByText(/Set aside\s*\$1,220\.00/)).toBeVisible();
  await expect(page.getByText(/Unassigned\s*\$1,380\.00/)).toBeVisible();
  await page.getByRole('button', { name: 'Save and continue to MXN' }).click();
  await page.getByLabel('Rental maintenance').fill('1,500.00');
  await page.getByRole('button', { name: 'Save and finish' }).click();

  // Last step: USD has several accounts, so say which account each subsection's money is in.
  // Each account's opening balance starts out as Unassigned money in that account.
  await expect(page.getByRole('heading', { name: 'Where is your money?' })).toBeVisible();
  await expect(page.getByText('Last step')).toBeVisible();
  await expect(page.getByText('Placed $200.00 · holds $200.00')).toBeVisible();
  await expect(page.getByText('MXN has one account each')).toBeVisible();
  // Keep $100.00 of the vacation money in Cash instead
  await page.getByRole('button', { name: 'Split Summer vacation' }).click();
  await page.getByLabel('Summer vacation in Checking').fill('320.00');
  await page.getByLabel('Summer vacation in Cash').fill('100.00');
  await expect(page.getByText('$100.00 too much')).toBeVisible();
  // M10: accounts that don't match no longer block; Confirm would leave the rest unsorted.
  await expect(page.getByRole('button', { name: 'Confirm, leave the rest unsorted' })).toBeEnabled();
  await page.getByRole('button', { name: 'Split Unassigned' }).click();
  await page.getByLabel('Unassigned in Checking').fill('1,280.00');
  await page.getByLabel('Unassigned in Cash').fill('100.00');
  await expect(page.getByText('Split adds up to $1,380.00')).toBeVisible();
  await page.getByRole('button', { name: 'Confirm' }).click();

  await expect(page.getByRole('heading', { name: 'This week' })).toBeVisible();

  // The balances are in place, and the household survives a reload
  await page.reload();
  await page.getByRole('link', { name: /^Subsections/ }).click();
  await expect(page.getByRole('link', { name: /Rent .*\$800\.00/ })).toBeVisible();
  await expect(page.getByText('$1,380.00')).toBeVisible();

  // The vacation money is split across two accounts
  await page.getByRole('link', { name: /Summer vacation/ }).click();
  const whereItIs = page.getByRole('list', { name: 'Where it is' });
  await expect(whereItIs.getByText('Cash')).toBeVisible();
  await expect(whereItIs.getByText('$100.00')).toBeVisible();
});
