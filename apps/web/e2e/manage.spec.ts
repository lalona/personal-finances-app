/** M2: managing income, subsections, bills and accounts after setup. */
import { expect, test } from '@playwright/test';

test('adds, reorders and archives subsections and income', async ({ page }) => {
  // A minimal household: one paycheck and one account.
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

  // New subsection with money already saved for it
  await page.getByRole('link', { name: /^Subsections/ }).click();
  await page.getByRole('link', { name: '+ New subsection' }).click();
  await page.getByLabel('Name').fill('Rent');
  await page.getByLabel('Amount').fill('1,600');
  await expect(page.getByText(/\(\$2,400\.00 available\)/)).toBeVisible();
  await page.getByLabel('Already saved for this').fill('800');
  await page.getByRole('button', { name: 'Create subsection' }).click();
  await expect(page.getByRole('heading', { name: 'Rent' })).toBeVisible();
  await expect(page.getByText('$800.00', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Starting balance')).toBeVisible();

  // A subsection planned from bills, and its first bill
  await page.getByRole('link', { name: 'Back' }).click();
  await page.getByRole('link', { name: '+ New subsection' }).click();
  await page.getByLabel('Name').fill('Subscriptions');
  await page.getByRole('radio', { name: 'From bills' }).click();
  await page.getByRole('button', { name: 'Create subsection' }).click();
  await page.getByRole('link', { name: 'Add bill' }).first().click();
  await page.getByLabel('Name').fill('Netflix');
  await page.getByLabel('Estimate').fill('15.49');
  await expect(page.getByText(/Subscriptions goes from \$0\.00 to \$3\.88 a week/)).toBeVisible();
  await page.getByRole('button', { name: 'Add bill' }).click();
  await expect(page.getByRole('link', { name: /Netflix .*\$3\.88/ })).toBeVisible();

  // Reorder with the keyboard: Subscriptions is funded before Rent
  await page.getByRole('link', { name: 'Back' }).click();
  const handle = page.getByRole('button', { name: 'Reorder Subscriptions' });
  const target = page.getByRole('button', { name: 'Reorder Rent' });
  const from = await handle.boundingBox();
  const to = await target.boundingBox();
  if (!from || !to) throw new Error('No handles');
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, to.y + to.height / 2 - 20, { steps: 12 });
  await page.mouse.up();
  const rows = page.getByRole('region', { name: /Weekly paycheck/ }).getByRole('listitem');
  await expect(rows.first()).toContainText('Subscriptions');
  await page.getByRole('link', { name: 'Back' }).click();
  await page.getByRole('link', { name: /^Income/ }).click();
  await page.getByRole('link', { name: /Weekly paycheck/ }).click();
  const funds = page.getByRole('list', { name: 'Funds, in this order' }).getByRole('listitem');
  await expect(funds.first()).toContainText('Subscriptions');
  await expect(funds.nth(1)).toContainText('Rent');
  await page.getByRole('link', { name: 'Cancel' }).click();
  await page.getByRole('link', { name: 'Back' }).click();

  // Archive Rent: its money moves to spending money first
  await page.getByRole('link', { name: /^Subsections/ }).click();
  await page.getByRole('link', { name: /^Rent/ }).click();
  await page.getByRole('link', { name: 'Edit Rent' }).click();
  await expect(page.getByText('Priority 2 of 2 in Weekly paycheck')).toBeVisible();
  await page.getByRole('button', { name: 'Fund it earlier' }).click();
  await expect(page.getByText('Priority 1 of 2 in Weekly paycheck')).toBeVisible();
  await page.getByRole('button', { name: 'Move money and archive' }).click();
  dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Move the money to')).toHaveValue(/.+/);
  await dialog.getByRole('button', { name: 'Move money and archive' }).click();
  await expect(page.getByRole('heading', { name: 'Subsections' })).toBeVisible();
  await expect(page.getByRole('link', { name: /^Rent/ })).toHaveCount(0);
  await expect(page.getByText(/USD spending money\s*\$800\.00/)).toBeVisible();

  // Archive the paycheck: Subscriptions is funded by hand from now on
  await page.getByRole('link', { name: 'Back' }).click();
  await page.getByRole('link', { name: /^Income/ }).click();
  await page.getByRole('link', { name: /Weekly paycheck/ }).click();
  await page.getByRole('button', { name: 'Archive income source' }).click();
  dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel(/Subscriptions/)).toHaveValue('');
  await dialog.getByRole('button', { name: 'Archive income source' }).click();
  await expect(page.getByRole('heading', { name: 'Income' })).toBeVisible();
  await expect(page.getByText('No income sources yet.', { exact: false })).toBeVisible();
  await page.getByRole('link', { name: 'Back' }).click();
  await page.getByRole('link', { name: /^Subsections/ }).click();
  await expect(page.getByRole('heading', { name: 'Funded by hand' })).toBeVisible();
});

test('adds a card account with its own cap', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Continue to accounts' }).click();
  await page.getByRole('link', { name: 'Close setup' }).click();
  await page.getByRole('link', { name: /^Accounts/ }).click();
  await page.getByRole('link', { name: 'Add account' }).click();
  await page.getByRole('radio', { name: 'Card', exact: true }).click();
  await page.getByLabel('Name').fill('Visa');
  await page.getByLabel('Owed right now').fill('85.40');
  await page.getByLabel(/Cap/).fill('300');
  await page.getByLabel(/Prepay/).fill('100');
  await expect(page.getByText(/Card spends up to \$100\.00 a week are already paid for/)).toBeVisible();
  await page.getByRole('button', { name: 'Add account' }).click();
  // M9: what the card owed when it was added is debt from before, not borrowing; the cap measures
  // only what spending money borrows on the card.
  await expect(page.getByText('0% of your cap used')).toBeVisible();
  await expect(page.getByText('Pay $28.47 / wk to clear it')).toBeVisible();
});
