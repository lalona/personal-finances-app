import { expect, type Page, test } from '@playwright/test';
import { pickBucket } from './v2-helpers';

async function startV2(page: Page) {
  await page.goto('/#/settings');
  await page.getByRole('button', { name: 'Try the new version' }).click();
  await page.getByLabel('Your first account').fill('Savings FCB');
  await page.getByRole('radio', { name: 'Savings' }).click();
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
}

async function move(page: Page, amount: string, from: [string, string], to: [string, string]) {
  await page.goto('/#/v2/move');
  await page.getByLabel(/^Amount ·/).fill(amount);
  await page.locator('#from-location').selectOption({ label: from[0] });
  await pickBucket(page.locator('#from-bucket'), from[1]);
  await page.locator('#to-location').selectOption({ label: to[0] });
  await pickBucket(page.locator('#to-bucket'), to[1]);
  await page.getByRole('button', { name: 'Save movement' }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
}

function bucketRow(page: Page, name: string) {
  return page.getByRole('list', { name: 'Bills' }).getByRole('link', { name: new RegExp(name) });
}

test('a bucket shows its weekly amount and whether it is ahead or behind; paying out does not count', async ({
  page,
}) => {
  await startV2(page);
  await page.goto('/#/v2/locations/new');
  await page.getByLabel('Name').fill('Work');
  await page.getByRole('radio', { name: 'Outside' }).click();
  await page.getByRole('button', { name: 'Save location' }).click();

  // $50 every week, due today: this week needs all $50.
  const today = await page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  await page.goto('/#/v2/buckets/new');
  await page.getByLabel('Name').fill('Groceries fund');
  await page.getByRole('radio', { name: 'Bill' }).click();
  await page.getByRole('radio', { name: 'Repeats' }).click();
  await page.locator('#amount').fill('50');
  await page.locator('#next-due').fill(today);
  await page.locator('#every').selectOption('week');
  await page.getByRole('button', { name: 'Save bucket' }).click();
  await expect(page.getByRole('heading', { name: 'Groceries fund' })).toBeVisible();

  await page.goto('/#/v2/buckets');
  await expect(bucketRow(page, 'Groceries fund')).toContainText('Save $50.00 a week');
  await expect(bucketRow(page, 'Groceries fund')).toContainText('Behind $50.00');

  await move(page, '60', ['Work', 'Unassigned'], ['Savings FCB', 'Groceries fund']);
  await page.goto('/#/v2/buckets');
  await expect(bucketRow(page, 'Groceries fund')).toContainText('Ahead $10.00');

  // Spending it is what the bucket is for: still ahead.
  await move(page, '60', ['Savings FCB', 'Groceries fund'], ['Spent', 'Groceries fund']);
  await page.goto('/#/v2/buckets');
  await bucketRow(page, 'Groceries fund').click();
  await expect(page.getByRole('heading', { name: 'Groceries fund' })).toBeVisible();
  await expect(page.getByText('Save each week')).toBeVisible();
  await expect(page.getByText('Ahead $10.00')).toBeVisible();
  await expect(page.getByText('Put in this week: $60.00.')).toBeVisible();
});
