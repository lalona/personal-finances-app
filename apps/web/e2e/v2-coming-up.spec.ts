import { expect, type Page, test } from '@playwright/test';
import { pickBucket } from './v2-helpers';

async function startV2(page: Page) {
  await page.goto('/#/settings');
  await page.getByRole('button', { name: 'Use the new version' }).click();
  await page.getByLabel('Your first account').fill('Savings FCB');
  await page.getByRole('radio', { name: 'Savings' }).click();
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
}

async function plan(page: Page, name: string, amount: string, repeat: 'Weekly' | 'Monthly') {
  await page.getByRole('link', { name: 'Plan', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Plan a movement' })).toBeVisible();
  await page.getByLabel('Name').fill(name);
  await page.getByLabel(/^About how much/).fill(amount);
  await page.locator('#from-location').selectOption({ label: 'Savings FCB' });
  await pickBucket(page.locator('#from-bucket'), 'Unassigned');
  await page.locator('#to-location').selectOption({ label: 'Spent' });
  await pickBucket(page.locator('#to-bucket'), 'Unassigned');
  await page.getByRole('radio', { name: repeat }).click();
  await page.getByRole('button', { name: 'Save plan' }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
}

test('plans a bill, records it with the real amount, and skips a weekly one', async ({ page }) => {
  await startV2(page);
  const coming = page.getByRole('list', { name: 'Coming up' });

  await plan(page, 'Phone', '60', 'Monthly');
  await expect(coming.getByRole('link')).toHaveCount(1);
  await expect(coming).toContainText('Phone');
  await expect(coming).toContainText('$60.00');

  // Record it, correcting the amount.
  await coming.getByRole('link', { name: /Phone/ }).click();
  await page.getByRole('link', { name: 'Record it' }).click();
  await expect(page.getByLabel(/^Amount ·/)).toHaveValue('60.00');
  await page.getByLabel(/^Amount ·/).fill('62.40');
  await page.getByRole('button', { name: 'Save movement' }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
  await expect(page.getByText('Nothing in the next two weeks.')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Latest movements' })).toContainText('$62.40');

  // A weekly one shows today, in a week and in two weeks; skipping today's leaves the other two.
  await plan(page, 'Allowance', '20', 'Weekly');
  await expect(coming.getByRole('link')).toHaveCount(3);
  await coming
    .getByRole('link', { name: /Allowance/ })
    .first()
    .click();
  await page.getByRole('button', { name: 'Skip this time' }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
  await expect(coming.getByRole('link', { name: /Allowance/ })).toHaveCount(2);
});
