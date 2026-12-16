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

test('a bucket with sub-items shows its weekly amount, and a location breaks down by group', async ({ page }) => {
  await startV2(page);
  await page.goto('/#/v2/locations/new');
  await page.getByLabel('Name').fill('Work');
  await page.getByRole('radio', { name: 'Outside' }).click();
  await page.getByRole('button', { name: 'Save location' }).click();

  // A bill bucket with two monthly items: 60 / 4.3 + 70 / 4.3, rounded up to the cent.
  await page.goto('/#/v2/buckets/new');
  await page.getByLabel('Name').fill('Monthly bills');
  await page.getByRole('radio', { name: 'Bill' }).click();
  await page.getByRole('radio', { name: 'Items' }).click();
  for (const [name, amount] of [
    ['Phone', '60'],
    ['Internet', '70'],
  ] as const) {
    await page.getByRole('button', { name: 'Add item' }).click();
    const n = (await page.getByLabel('Name', { exact: true }).count()) - 2;
    await page.locator(`#item-${n}-name`).fill(name);
    await page.locator(`#item-${n}-amount`).fill(amount);
  }
  await page.getByRole('button', { name: 'Save bucket' }).click();
  await expect(page.getByRole('heading', { name: 'Monthly bills' })).toBeVisible();
  await expect(page.getByText('$30.24', { exact: true })).toBeVisible();
  await expect(page.getByText('Behind $30.24')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Items' }).getByRole('listitem')).toHaveCount(2);

  await page.goto('/#/v2/buckets/new');
  await page.getByLabel('Name').fill('Mortgage savings');
  await page.getByRole('radio', { name: 'Goal' }).click();
  await page.getByRole('button', { name: 'Save bucket' }).click();
  await expect(page.getByRole('heading', { name: 'Mortgage savings' })).toBeVisible();

  await move(page, '600', ['Work', 'Unassigned'], ['Savings FCB', 'Mortgage savings']);
  await move(page, '20', ['Work', 'Unassigned'], ['Savings FCB', 'Monthly bills']);

  await page.getByRole('link', { name: 'Locations' }).click();
  await page
    .getByRole('list', { name: 'Your locations' })
    .getByRole('link', { name: /Savings FCB/ })
    .click();
  await expect(page.getByRole('heading', { name: 'Savings FCB' })).toBeVisible();
  await expect(page.getByText('$620.00').first()).toBeVisible();
  await expect(page.getByText('97%')).toBeVisible();

  await page.getByRole('button', { name: 'New group' }).click();
  await page.getByLabel('Name').fill('Long term');
  await page.getByLabel('Mortgage savings').check();
  await page.getByRole('button', { name: 'Save group' }).click();
  const group = page.locator('details', { hasText: 'Long term' });
  await expect(group).toContainText('$600.00');
  await expect(page.getByRole('list', { name: 'Not in a group' })).toContainText('Monthly bills');

  // The bucket screen shows where its money is.
  await page.getByRole('link', { name: /Monthly bills/ }).click();
  await expect(page.getByRole('list', { name: 'Where it is' })).toContainText('Savings FCB$20.00');
});

test('edits and archives a location only when it holds nothing', async ({ page }) => {
  await startV2(page);
  await page.goto('/#/v2/locations/new');
  await page.getByLabel('Name').fill('Old bank');
  await page.getByRole('button', { name: 'Save location' }).click();
  await page.getByRole('link', { name: /Old bank/ }).click();
  await page.getByRole('link', { name: 'Edit' }).click();
  await page.getByLabel('Name').fill('Old bank account');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { name: 'Old bank account' })).toBeVisible();

  await page.getByRole('link', { name: 'Edit' }).click();
  await page.getByRole('button', { name: 'Archive location' }).click();
  await expect(page.getByRole('heading', { name: 'Locations' })).toBeVisible();
  await expect(page.getByText('Old bank account')).toBeHidden();
});
