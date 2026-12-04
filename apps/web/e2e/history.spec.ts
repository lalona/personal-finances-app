/**
 * M5: History, edits and undo, and the monthly review. Editing a spend from History saves a
 * reversal plus a new entry; undoing it puts every balance back. A seeded November gives known
 * review numbers. The clock is fixed so the spending weeks are known.
 */
import { expect, type Page, test } from '@playwright/test';

/** Weekly paycheck $1,200; Checking $2,400; Rent $1,600 and Electricity $150 a month ($400 and $37.50 a week). */
async function setUp(page: Page, now: Date) {
  await page.clock.setFixedTime(now);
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

async function allocatePaycheck(page: Page, closeWeek = false) {
  await page.getByRole('link', { name: /Log & allocate paycheck/ }).click();
  if (closeWeek) {
    await expect(page.getByRole('heading', { name: /Close last week/ })).toBeVisible();
    await page.getByRole('radio', { name: /Keep for next week/ }).click();
    await page.getByRole('button', { name: 'Continue to allocation' }).click();
  }
  await expect(page.getByLabel('Amount received')).toHaveValue('1,200.00');
  await page.getByRole('button', { name: 'Confirm allocation' }).click();
  await expect(page.getByRole('heading', { name: 'Spending' })).toBeVisible();
}

async function logSpend(page: Page, amount: string, category?: string) {
  await page.getByRole('link', { name: 'Log a spend' }).click();
  await page.getByLabel('Amount in USD').fill(amount);
  if (category) await page.getByRole('button', { name: category }).click();
  await page.getByRole('button', { name: /^Save \$/ }).click();
  await expect(page.getByRole('heading', { name: 'Spending' })).toBeVisible();
}

test('edits a spend from History, then undoes it; balances follow', async ({ page }) => {
  await setUp(page, new Date('2026-11-30T12:00:00'));
  await allocatePaycheck(page);
  await logSpend(page, '69.20', 'Groceries');
  await page.goto('/');
  await expect(page.getByTestId('home-spending-left')).toHaveText('$693.30');

  // Edit: the form opens pre-filled; saving reverses the original and saves the new amount
  await page.getByRole('link', { name: /^History/ }).click();
  await page.getByRole('link', { name: /Groceries.*−\$69\.20/ }).click();
  await page.getByRole('link', { name: 'Edit' }).click();
  await expect(page.getByLabel('Amount in USD')).toHaveValue('69.20');
  await page.getByLabel('Amount in USD').fill('96.20');
  await page.getByRole('button', { name: 'Save $96.20' }).click();
  await expect(page.getByText('Edited', { exact: true })).toBeVisible();
  await expect(page.getByText('Amount changed from $69.20 to $96.20')).toBeVisible();

  // History shows the latest version once; "Show undone and edited entries" shows the original and its reversal
  await page.getByRole('link', { name: 'History' }).click();
  await expect(page.getByRole('link', { name: /Groceries.*−\$96\.20.*Edited/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /Groceries/ })).toHaveCount(1);
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByLabel('Show undone and edited entries').check();
  await expect(page.getByRole('link', { name: /Groceries.*−\$69\.20.*Replaced/ })).toBeVisible();
  await page.getByLabel('Show undone and edited entries').uncheck();

  await page.goto('/');
  await expect(page.getByTestId('home-spending-left')).toHaveText('$666.30');

  // Undo: a reversal; the spend is gone and the money is back
  await page.getByRole('link', { name: /^History/ }).click();
  await page.getByRole('link', { name: /Groceries.*−\$96\.20/ }).click();
  await page.getByRole('button', { name: 'Undo entry' }).click();
  await page.getByRole('button', { name: 'Yes, undo' }).click();
  await expect(page.getByRole('heading', { name: 'History' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Groceries/ })).toHaveCount(0);
  await page.goto('/');
  await expect(page.getByTestId('home-spending-left')).toHaveText('$762.50');
});

test('reviews a seeded November', async ({ page }) => {
  // Week of Nov 2: paycheck, $700 of groceries
  await setUp(page, new Date('2026-11-02T12:00:00'));
  await allocatePaycheck(page);
  await logSpend(page, '700', 'Groceries');

  // Week of Nov 9: $62.50 carried in, $900 unlabeled; Electricity paid $60
  await page.clock.setFixedTime(new Date('2026-11-09T12:00:00'));
  await page.goto('/');
  await allocatePaycheck(page, true);
  await logSpend(page, '900');
  await page.goto('/');
  await page.getByRole('link', { name: 'Log expense' }).click();
  await page.getByRole('button', { name: /^Electricity/ }).click();
  await page.getByLabel('Amount paid').fill('60');
  await page.getByRole('button', { name: 'Log $60.00' }).click();
  await expect(page.getByRole('heading', { name: 'This week' })).toBeVisible();

  // In December, History offers November's review
  await page.clock.setFixedTime(new Date('2026-12-02T12:00:00'));
  await page.goto('/#/history');
  await page.getByRole('link', { name: /November review/ }).click();
  await expect(page.getByRole('heading', { name: 'November' })).toBeVisible();

  // Targets: five paychecks were planned in November, two came in
  await expect(page.getByText(/Targets met\s*0 of 2/)).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: 'Rent' })).toContainText('$800.00 of $2,000.00');
  await expect(page.getByRole('listitem').filter({ hasText: 'Rent' })).toContainText('Behind $1,200.00');

  // Bills: Electricity against its $150 plan
  await expect(page.getByText('Planned $150.00 · paid $60.00')).toBeVisible();

  // Weekly spending: $62.50 left in the first week and carried, $75 over in the second
  await expect(page.getByText('Left $62.50')).toBeVisible();
  await expect(page.getByText('Over $75.00')).toBeVisible();
  await expect(page.getByText('over plan')).toBeVisible();
  await expect(page.getByText(/Groceries\s*\$700\.00/)).toBeVisible();
  await expect(page.getByText(/Unlabeled\s*\$900\.00/)).toBeVisible();
});
