import { expect, type Page, test } from '@playwright/test';
import { pickBucket } from './v2-helpers';

async function startV2(page: Page) {
  await page.goto('/#/settings');
  await page.getByRole('button', { name: 'Use the new version' }).click();
  await page.getByLabel('Your first account').fill('US Checking');
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
}

test('a USD repayment planned from an MXN account is recorded by typing the MXN amount', async ({ page }) => {
  await startV2(page);
  await page.goto('/#/v2/locations/new');
  await page.getByLabel('Name').fill('Dad Savings');
  await page.getByLabel('Currency').selectOption('MXN');
  await page.getByRole('button', { name: 'Save location' }).click();
  await expect(page.getByRole('heading', { name: 'Locations' })).toBeVisible();
  for (const name of ['Mortgage', 'Tithe']) {
    await page.goto('/#/v2/buckets/new');
    await page.getByLabel('Name').fill(name);
    await page.getByRole('button', { name: 'Save bucket' }).click();
    await expect(page.getByRole('heading', { name })).toBeVisible();
  }

  // $200 from Mortgage to Tithe, paid back from Dad Savings, planned in USD (what arrives).
  await page.goto('/#/v2/plan?kind=loan');
  await page.getByLabel(/^Amount ·/).fill('200');
  await page.locator('#from-location').selectOption({ label: 'US Checking' });
  await pickBucket(page.locator('#from-bucket'), 'Mortgage');
  await page.locator('#to-location').selectOption({ label: 'US Checking' });
  await pickBucket(page.locator('#to-bucket'), 'Tithe');
  await page.locator('#pay-from-location').selectOption({ label: 'Dad Savings · MXN' });
  await pickBucket(page.locator('#pay-from-bucket'), 'Tithe');
  await expect(page.getByRole('radio', { name: 'USD (arriving)' })).toBeChecked();
  await page.getByRole('button', { name: 'Save loan' }).click();
  await expect(page.getByText('Still owed')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Planned repayments' })).toContainText('$200.00');

  // Record it: USD arriving is filled in, the MXN leaving is typed. $120 arrives, so $80 is left.
  await page.getByRole('list', { name: 'Planned repayments' }).getByRole('link').click();
  await page.getByRole('link', { name: 'Record it' }).click();
  await expect(page.getByLabel('Amount arriving · USD')).toHaveValue('200.00');
  await expect(page.getByLabel('Amount · MXN')).toHaveValue('');
  await page.getByLabel('Amount · MXN').fill('2160');
  await page.getByLabel('Amount arriving · USD').fill('120');
  await page.getByRole('button', { name: 'Save movement' }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
  await page.goto('/#/v2/buckets');
  await expect(page.getByRole('list', { name: 'Loans', exact: true })).toContainText('$80.00');
});
