import { expect, type Page, test } from '@playwright/test';

async function startV2(page: Page) {
  await page.goto('/#/settings');
  await page.getByRole('button', { name: 'Use the new version' }).click();
  await page.getByLabel('Your first account').fill('Checking');
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
}

async function newBucket(page: Page, name: string, keptIn: string[]) {
  await page.goto('/#/v2/buckets/new');
  await page.getByLabel('Name').fill(name);
  for (const l of keptIn) await page.getByRole('group', { name: 'Kept in' }).getByLabel(l).check();
  await page.getByRole('button', { name: 'Save bucket' }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
}

const options = (page: Page, id: string) => page.locator(id).locator('option').allTextContents();

test('Add movement offers only the buckets kept in each location, and keeps another once used', async ({ page }) => {
  await startV2(page);
  for (const [name, outside] of [
    ['Savings', false],
    ['Work', true],
  ] as const) {
    await page.goto('/#/v2/locations/new');
    await page.getByLabel('Name').fill(name);
    if (outside) await page.getByRole('radio', { name: 'Outside' }).click();
    await page.getByRole('button', { name: 'Save location' }).click();
    await expect(page.getByRole('heading', { name: 'Locations' })).toBeVisible();
  }
  await newBucket(page, 'Trip', ['Savings']);
  await newBucket(page, 'Tithe', ['Savings']);

  await page.goto('/#/v2/move');
  await page.locator('#to-location').selectOption({ label: 'Checking' });
  expect(await options(page, '#to-bucket')).toEqual([
    'Choose a bucket',
    'Unassigned',
    'Weekly spending',
    'Another bucket…',
  ]);
  await page.locator('#to-location').selectOption({ label: 'Savings' });
  expect(await options(page, '#to-bucket')).toEqual([
    'Choose a bucket',
    'Tithe',
    'Trip',
    'Unassigned',
    'Another bucket…',
  ]);
  // Outside locations list every bucket.
  await page.locator('#from-location').selectOption({ label: 'Work' });
  expect(await options(page, '#from-bucket')).toContain('Weekly spending');
  expect(await options(page, '#from-bucket')).toContain('Trip');

  // A bucket the new location doesn't keep is cleared.
  await page.locator('#to-bucket').selectOption({ label: 'Trip' });
  await page.locator('#to-location').selectOption({ label: 'Checking' });
  await expect(page.locator('#to-bucket')).toHaveValue('');

  // Another bucket… shows the rest; saving keeps it there.
  await page.locator('#to-bucket').selectOption({ label: 'Another bucket…' });
  await page.locator('#to-bucket').selectOption({ label: 'Trip' });
  await page.getByLabel(/^Amount ·/).fill('50');
  await page.locator('#from-bucket').selectOption({ label: 'Unassigned' });
  await page.getByRole('button', { name: 'Save movement' }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
  await page.goto('/#/v2/move');
  await page.locator('#to-location').selectOption({ label: 'Checking' });
  expect(await options(page, '#to-bucket')).toContain('Trip');

  // The location screen lists it, and won't take it off while it holds money there.
  await page.goto('/#/v2/locations');
  await page.getByRole('link', { name: /^Checking/ }).click();
  const kept = page.getByRole('region', { name: 'Buckets kept here' });
  await expect(kept).toContainText('Trip, Weekly spending');
  await kept.getByRole('button', { name: 'Change' }).click();
  await page.getByRole('dialog').getByLabel('Trip').uncheck();
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('dialog')).toContainText('It still holds money in Checking. Move the money first.');
  await page.getByRole('dialog').getByLabel('Trip').check();
  await page.getByRole('dialog').getByLabel('Weekly spending').uncheck();
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(kept).toContainText('Trip');
  await expect(kept).not.toContainText('Weekly spending');
});
