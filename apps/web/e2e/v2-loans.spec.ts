import { expect, type Page, test } from '@playwright/test';

async function startV2(page: Page) {
  await page.goto('/#/settings');
  await page.getByRole('button', { name: 'Try the new version' }).click();
  await page.getByLabel('Your first account').fill('Savings FCB');
  await page.getByRole('radio', { name: 'Savings' }).click();
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
}

async function newLocation(page: Page, name: string, kind: 'Outside' | 'Cash') {
  await page.goto('/#/v2/locations/new');
  await page.getByLabel('Name').fill(name);
  if (kind === 'Outside') await page.getByRole('radio', { name: 'Outside' }).click();
  else await page.getByLabel('Type').selectOption({ label: kind });
  await page.getByRole('button', { name: 'Save location' }).click();
  await expect(page.getByRole('heading', { name: 'Locations' })).toBeVisible();
}

async function newBucket(page: Page, name: string) {
  await page.goto('/#/v2/buckets/new');
  await page.getByLabel('Name').fill(name);
  await page.getByRole('button', { name: 'Save bucket' }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
}

test('lends from one bucket to another, pays back weekly, and records an extra payment', async ({ page }) => {
  await startV2(page);
  await newLocation(page, 'Work', 'Outside');
  await newLocation(page, 'Cash', 'Cash');
  await newBucket(page, 'Mortgage savings');
  await newBucket(page, 'Tithe');
  await page.goto('/#/v2/move');
  await page.getByLabel(/^Amount ·/).fill('600');
  await page.locator('#from-location').selectOption({ label: 'Work' });
  await page.locator('#from-bucket').selectOption({ label: 'Unassigned' });
  await page.locator('#to-location').selectOption({ label: 'Savings FCB' });
  await page.locator('#to-bucket').selectOption({ label: 'Mortgage savings' });
  await page.getByRole('button', { name: 'Save movement' }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();

  // $200 from Mortgage savings to Tithe, paid back $50 a week starting in a week.
  await page.getByRole('link', { name: 'Plan', exact: true }).click();
  await page.getByRole('radio', { name: 'Loan' }).click();
  await page.getByLabel(/^Amount ·/).fill('200');
  await page.locator('#from-location').selectOption({ label: 'Savings FCB' });
  await page.locator('#from-bucket').selectOption({ label: 'Mortgage savings' });
  await page.locator('#to-location').selectOption({ label: 'Cash' });
  await page.locator('#to-bucket').selectOption({ label: 'Tithe' });
  // Paid back from where it went, to where it came from.
  await expect(page.locator('#pay-from-location')).toHaveValue(await page.locator('#to-location').inputValue());
  await expect(page.locator('#pay-to-bucket')).toHaveValue(await page.locator('#from-bucket').inputValue());
  await page.getByRole('radio', { name: 'In payments' }).click();
  await page.getByLabel(/^Each ·/).fill('50');
  await expect(page.getByText(/^4 payments, the last on/)).toBeVisible();
  await page.getByRole('button', { name: 'Save loan' }).click();

  await expect(page.getByRole('heading', { name: 'Mortgage savings' })).toBeVisible();
  await expect(page.getByText('Still owed')).toBeVisible();
  await expect(page.getByText('$200.00', { exact: true })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Planned repayments' }).getByRole('listitem')).toHaveCount(4);

  // An extra payment of $50: three reminders are left.
  await page.getByRole('link', { name: 'Record a payment' }).click();
  await expect(page.getByLabel(/^Amount ·/)).toHaveValue('200.00');
  await page.getByLabel(/^Amount ·/).fill('50');
  await page.getByRole('button', { name: 'Save payment' }).click();
  await expect(page.getByText('$150.00', { exact: true })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Repayments', exact: true }).getByRole('listitem')).toHaveCount(1);
  await expect(page.getByRole('list', { name: 'Planned repayments' }).getByRole('listitem')).toHaveCount(3);

  // The lending bucket says what's lent; Home shows the next ones as Loan.
  await page.goto('/#/v2/buckets');
  await expect(page.getByRole('list', { name: 'Loans', exact: true })).toContainText('$150.00');
  await page
    .getByRole('list', { name: 'Other buckets' })
    .getByRole('link', { name: /Mortgage savings/ })
    .click();
  await expect(page.getByRole('list', { name: 'Loans', exact: true })).toContainText('$150.00 lent to Tithe');
  await page.goto('/#/v2');
  await expect(page.getByRole('list', { name: 'Coming up' })).toContainText('Pay back Mortgage savings');
  await expect(page.getByRole('list', { name: 'Coming up' })).toContainText('Loan');
});
