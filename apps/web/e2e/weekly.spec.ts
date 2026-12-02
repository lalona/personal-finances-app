/**
 * M3: the weekly loop. Allocate a paycheck (normal and light), log a spend, pay a bill over its
 * estimate, close an overspent week and count the accounts; Home shows the same numbers.
 * The clock is fixed so the spending weeks are known: Monday, Nov 30 2026, then Monday, Dec 7.
 */
import { expect, type Page, test } from '@playwright/test';

const WEEK_1 = new Date('2026-11-30T12:00:00');
const WEEK_2 = new Date('2026-12-07T12:00:00');

/** Weekly paycheck $1,200; Checking $2,400; Rent $1,600 and Electricity $150 a month ($400 and $37.50 a week). */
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
  for (const [name, amount] of [
    ['Rent', '1,600.00'],
    ['Electricity', '150.00'],
  ]) {
    await page.getByRole('button', { name: 'New subsection' }).click();
    dialog = page.getByRole('dialog');
    await dialog.getByLabel('Name').fill(name as string);
    await dialog.getByLabel('Amount').fill(amount as string);
    await dialog.getByLabel('Every').selectOption('monthly');
    await dialog.getByRole('button', { name: 'Create subsection' }).click();
    await expect(dialog).toBeHidden();
  }
  await page.getByRole('link', { name: 'Continue to balances' }).click();
  await page.getByRole('button', { name: 'Save and finish' }).click();
  await expect(page.getByRole('heading', { name: 'This week' })).toBeVisible();
}

async function allocatePaycheck(page: Page) {
  await page.getByRole('link', { name: /Log & allocate paycheck/ }).click();
  await expect(page.getByLabel('Amount received')).toHaveValue('1,200.00');
  await expect(page.getByLabel(/^Rent/)).toHaveValue('400.00');
  await expect(page.getByLabel(/^Electricity/)).toHaveValue('37.50');
  await expect(page.getByText(/Spending money\s*\$762\.50/)).toBeVisible();
  await page.getByRole('button', { name: 'Confirm allocation' }).click();
  await expect(page.getByRole('heading', { name: 'Spending' })).toBeVisible();
}

async function logSpend(page: Page, amount: string, category?: string) {
  await page.getByRole('link', { name: 'Log a spend' }).click();
  await page.getByLabel('Amount in USD').fill(amount);
  await expect(page.getByRole('button', { name: 'Checking' })).toHaveAttribute('aria-pressed', 'true');
  if (category) await page.getByRole('button', { name: category }).click();
  await page.getByRole('button', { name: /^Save \$/ }).click();
  await expect(page.getByRole('heading', { name: 'Spending' })).toBeVisible();
}

test('allocates a paycheck, logs a spend and a bill over its estimate; Home agrees', async ({ page }) => {
  await setUp(page);
  await allocatePaycheck(page);
  await expect(page.getByText(/Left this week\s*\$762\.50/)).toBeVisible();
  await expect(page.getByText('Nothing logged yet')).toBeVisible();

  // A spend: the amount, a category, save
  await page.getByRole('link', { name: 'Log a spend' }).click();
  await page.getByLabel('Amount in USD').fill('42.50');
  await expect(page.getByText('Leaves $720.00 this week')).toBeVisible();
  await page.getByRole('button', { name: 'Groceries' }).click();
  await page.getByRole('button', { name: 'Save $42.50' }).click();
  await expect(page.getByText(/Left this week\s*\$720\.00/)).toBeVisible();
  await expect(page.getByRole('link', { name: /Groceries.*Checking.*\$42\.50/ })).toBeVisible();

  // Home shows the same numbers
  await page.getByRole('link', { name: 'Back' }).click();
  await expect(page.getByTestId('home-spending-left')).toHaveText('$720.00');
  await expect(page.getByTestId('money-USD')).toContainText('$3,557.50');
  await expect(page.getByTestId('money-USD')).toContainText('Spending left $720.00');
  await expect(page.getByText('$2,400.00 unassigned')).toBeVisible();
  await expect(page.getByRole('link', { name: /Log & allocate paycheck/ })).toHaveCount(0);

  // Electricity costs $170 instead of $150: cover the shortfall from spending money, raise the estimate
  await page.getByRole('link', { name: 'Log expense' }).click();
  await page.getByRole('button', { name: /^Electricity/ }).click();
  await page.getByLabel('Amount paid').fill('170');
  await expect(page.getByText('$20.00 over the estimate')).toBeVisible();
  await expect(page.getByLabel('Cover the $132.50 from spending money now')).toBeChecked();
  await page.getByLabel('Raise the estimate to $170.00 for next month').check();
  await page.getByRole('button', { name: 'Log $170.00' }).click();
  await expect(page.getByTestId('home-spending-left')).toHaveText('$587.50');
  await page.getByRole('link', { name: /^Subsections/ }).click();
  await expect(page.getByRole('link', { name: /Electricity.*\$170\.00 monthly.*\$0\.00/ })).toBeVisible();
});

test('a light paycheck keeps money for spending first, then funds by priority', async ({ page }) => {
  await setUp(page);
  await page.getByRole('link', { name: /Log & allocate paycheck/ }).click();
  await page.getByLabel('Amount received').fill('400');
  await expect(page.getByText(/\$800\.00 less/)).toBeVisible();
  await page.getByLabel(/Keep for spending first/).fill('100');
  await expect(page.getByLabel(/^Rent/)).toHaveValue('300.00');
  await expect(page.getByLabel(/^Electricity/)).toHaveValue('0.00');
  await expect(page.getByText(/Spending money\s*\$100\.00/)).toBeVisible();
  await page.getByRole('button', { name: 'Confirm allocation' }).click();
  await expect(page.getByText(/Left this week\s*\$100\.00/)).toBeVisible();
});

test('closes an overspent week before the next paycheck, then counts the accounts', async ({ page }) => {
  await setUp(page);
  await allocatePaycheck(page);
  await logSpend(page, '800');
  await expect(page.getByText(/Over by\s*-?\$37\.50/).first()).toBeVisible();

  // A week later: closing last week comes first
  await page.clock.setFixedTime(WEEK_2);
  await page.goto('/');
  await page.getByRole('link', { name: /Log & allocate paycheck/ }).click();
  await expect(page.getByRole('heading', { name: /Close last week/ })).toBeVisible();
  await expect(page.getByText('Over $37.50')).toBeVisible();
  await expect(page.getByRole('radio', { name: /Take it from this week/ })).toBeChecked();
  await page.getByRole('button', { name: 'Continue to allocation' }).click();
  await expect(page.getByText(/Spending money\s*\$762\.50/)).toBeVisible();
  await page.getByRole('button', { name: 'Confirm allocation' }).click();
  await expect(page.getByText(/Left this week\s*\$725\.00/)).toBeVisible();
  await expect(page.getByText(/Carried from last week\s*−\$37\.50/)).toBeVisible();

  // Count: Checking holds $128 less than expected; record it as untracked spending
  await page.getByRole('link', { name: 'Back' }).click();
  await page.getByRole('link', { name: /Count your accounts/ }).click();
  const checking = page.getByLabel('Checking');
  await expect(checking).toHaveValue('4,000.00');
  await checking.fill('3,872.00');
  await expect(page.getByText('$128.00 short', { exact: true })).toBeVisible();
  await expect(page.getByRole('radio', { name: /Untracked spending/ })).toBeChecked();
  await page.getByRole('button', { name: 'Save count' }).click();
  await expect(page.getByTestId('home-spending-left')).toHaveText('$597.00');
  await expect(page.getByRole('link', { name: /Count your accounts/ })).toHaveCount(0);
  await page.getByTestId('home-spending-left').click();
  await expect(page.getByText(/Untracked\s*From count on Dec 7\s*\$128\.00/)).toBeVisible();
});
