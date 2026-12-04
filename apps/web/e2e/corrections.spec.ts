/**
 * M14: corrections. Correcting a balance (or recording a count's gap as a correction) keeps the
 * difference in Corrections, unexplained: weekly spending and Unassigned don't change.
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

/** Weekly spending and Unassigned as they were after setup. */
async function expectWeekUnchanged(page: Page) {
  await page.goto('/#/spending');
  await expect(page.getByText('Left this week').locator('..')).toContainText('$1,200.00');
  await expect(page.getByText('$1,584.47 unassigned')).toBeVisible();
}

test('corrects a card that owes more than the app shows, without touching the week', async ({ page }) => {
  await setUp(page);
  await expectWeekUnchanged(page);

  await page.goto('/#/accounts');
  await page.getByRole('link', { name: "What's in it BOF Credit" }).click();
  await page.getByRole('link', { name: 'Correct balance' }).click();
  await expect(page.getByRole('heading', { name: 'Correct balance' })).toBeVisible();
  const owed = page.getByLabel('Owed on the card now');
  await expect(owed).toHaveValue('415.53');
  await expect(page.getByRole('button', { name: 'Save correction' })).toBeDisabled();
  await owed.fill('465.53');
  await page.getByLabel('Note (optional)').fill('Statement differs');
  await expect(page.getByText(/BOF Credit goes from \$415\.53 owed to \$465\.53 owed/)).toBeVisible();
  await expect(page.getByText(/goes to Corrections/)).toBeVisible();
  await page.getByRole('button', { name: 'Save correction' }).click();

  await expect(page.getByRole('heading', { name: 'BOF Credit' })).toBeVisible();
  const corrections = page
    .getByRole('list', { name: "What's in it" })
    .getByRole('listitem')
    .filter({ hasText: 'Corrections' });
  await expect(corrections).toContainText('Not explained yet');
  await expect(corrections).toContainText('50.00');
  // Corrections is a built-in bucket: its row doesn't open the group sheet.
  await expect(corrections.getByRole('button')).toHaveCount(0);

  await expectWeekUnchanged(page);
  await expect(page.getByText(/\$465\.53 card debt from before/)).toBeVisible();
  await expect(page.getByText(/\$[\d,.]+ borrowed from next week/)).toHaveCount(0);

  await page.goto('/#/history');
  const item = page.getByRole('link', { name: /Correction/ }).first();
  await expect(item).toContainText('Statement differs · BOF Credit');
});

test('a count can record a gap as a correction instead of untracked spending', async ({ page }) => {
  await setUp(page);
  await expectWeekUnchanged(page);
  await page.goto('/#/reconcile');
  await page.getByLabel('FCB Main').fill('1,990.00');
  await expect(page.getByRole('radio', { name: /Untracked spending/ })).toBeChecked();
  await page.getByRole('radio', { name: /Record it as a correction/ }).click();
  await page.getByRole('button', { name: 'Save count' }).click();
  await expect(page.getByRole('heading', { name: 'Count your accounts' })).toBeHidden();
  await expectWeekUnchanged(page);

  await page.goto('/#/accounts');
  await page.getByRole('link', { name: "What's in it FCB Main" }).click();
  await expect(
    page.getByRole('list', { name: "What's in it" }).getByRole('listitem').filter({ hasText: 'Corrections' }),
  ).toContainText('10.00');
  await expectWeekUnchanged(page);
  await expect(page.getByText(/^Untracked/)).toHaveCount(0);
});

test('a gap in a currency with no weekly spending money defaults to a correction', async ({ page }) => {
  await setUp(page);
  await page.goto('/#/accounts/new');
  await page.getByLabel('Name').fill('Dad Savings');
  await page.getByLabel('Currency').selectOption('MXN');
  await page.getByLabel('Balance right now').fill('150,000');
  await page.getByRole('button', { name: /^Add account|^Save/ }).click();
  await expect(page.getByRole('heading', { name: 'Accounts' })).toBeVisible();

  await page.goto('/#/reconcile');
  await page.getByLabel('Dad Savings').fill('148,605.00');
  await expect(page.getByRole('radio', { name: /Record it as a correction/ })).toBeChecked();
  await page.getByRole('button', { name: 'Save count' }).click();
  await expect(page.getByRole('heading', { name: 'Count your accounts' })).toBeHidden();

  await page.goto('/#/accounts');
  await page.getByRole('link', { name: "What's in it Dad Savings" }).click();
  const list = page.getByRole('list', { name: "What's in it" });
  await expect(list.getByRole('listitem').filter({ hasText: 'Corrections' })).toContainText('1,395.00');
  await expect(list.getByRole('listitem').filter({ hasText: 'Spending money' })).toHaveCount(0);
  await expectWeekUnchanged(page);
});
