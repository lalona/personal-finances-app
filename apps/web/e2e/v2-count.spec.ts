import { expect, type Page, test } from '@playwright/test';

async function startV2(page: Page) {
  await page.goto('/#/settings');
  await page.getByRole('button', { name: 'Try the new version' }).click();
  await page.getByLabel('Your first account').fill('Savings FCB');
  await page.getByRole('radio', { name: 'Savings' }).click();
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
}

test('counts a location, explains what is missing in two movements, and notes the date', async ({ page }) => {
  await startV2(page);
  await page.goto('/#/v2/locations/new');
  await page.getByLabel('Name').fill('Work');
  await page.getByRole('radio', { name: 'Outside' }).click();
  await page.getByRole('button', { name: 'Save location' }).click();
  await expect(page.getByRole('heading', { name: 'Locations' })).toBeVisible();
  await page.goto('/#/v2/move');
  await page.getByLabel(/^Amount ·/).fill('770');
  await page.locator('#from-location').selectOption({ label: 'Work' });
  await page.locator('#from-bucket').selectOption({ label: 'Unassigned' });
  await page.locator('#to-location').selectOption({ label: 'Savings FCB' });
  await page.locator('#to-bucket').selectOption({ label: 'Unassigned' });
  await page.getByRole('button', { name: 'Save movement' }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();

  await page.getByRole('link', { name: 'Count', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Count' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Expected by bucket' })).toContainText('Unassigned100%$770.00');
  const save = page.getByRole('button', { name: 'Save count' });
  await expect(save).toBeDisabled();

  await page.getByLabel(/^What's really there/).fill('733');
  await expect(page.getByText('$37.00 less than expected.')).toBeVisible();
  // The first movement takes the whole difference, to Spent / Corrections.
  await expect(page.getByLabel(/^Amount ·/)).toHaveValue('37.00');
  await expect(page.locator('#row-1-other')).toHaveValue(/.+/);
  await expect(page.locator('#row-1-other-bucket').locator('option:checked')).toHaveText('Corrections');

  // Split it: $30 untracked spending from Weekly spending, the rest a correction.
  await page.getByLabel(/^Amount ·/).fill('30');
  await page.locator('#row-1-bucket').selectOption({ label: 'Weekly spending' });
  await page.locator('#row-1-other-bucket').selectOption({ label: 'Weekly spending' });
  await expect(page.getByText('Left to balance$7.00')).toBeVisible();
  await expect(save).toBeDisabled();
  await page.getByRole('button', { name: 'Add another movement' }).click();
  await expect(page.locator('#row-2-amount')).toHaveValue('7.00');
  await expect(page.getByText('Left to balance$0.00')).toBeVisible();
  await save.click();

  await expect(page.getByRole('heading', { name: 'Savings FCB' })).toBeVisible();
  await expect(page.getByText('$733.00').first()).toBeVisible();
  await expect(page.getByText(/last counted/)).toBeVisible();
  // The $30 counts as this week's spending on Home.
  await page.goto('/#/v2');
  await expect(page.getByRole('region', { name: 'Weekly spending' })).toContainText('$30.00 spent');
});
