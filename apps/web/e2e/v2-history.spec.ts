import { expect, test } from '@playwright/test';
import { pickBucket } from './v2-helpers';

test('edits and undoes a movement from history, keeping both in the record', async ({ page }) => {
  await page.goto('/#/settings');
  await page.getByRole('button', { name: 'Try the new version' }).click();
  await page.getByLabel('Your first account').fill('Checking FCB');
  await page.getByLabel('Weekly spending · optional').fill('200');
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();

  await page.getByRole('link', { name: 'Add movement' }).click();
  await page.getByLabel(/^Amount ·/).fill('40');
  await page.locator('#from-location').selectOption({ label: 'Checking FCB' });
  await pickBucket(page.locator('#from-bucket'), 'Weekly spending');
  await page.locator('#to-location').selectOption({ label: 'Spent' });
  await pickBucket(page.locator('#to-bucket'), 'Weekly spending');
  await page.getByRole('button', { name: 'Save movement' }).click();
  const card = page.getByRole('region', { name: 'Weekly spending' });
  await expect(card.getByText('$40.00 spent of $200.00')).toBeVisible();

  // Edit: the amount becomes 45; the old one is undone and both stay in history.
  await page.getByRole('list', { name: 'Latest movements' }).getByRole('link').first().click();
  await expect(page.getByRole('heading', { name: 'Movement' })).toBeVisible();
  await page.getByRole('link', { name: 'Edit' }).click();
  await expect(page.getByLabel(/^Amount ·/)).toHaveValue('40.00');
  await page.getByLabel(/^Amount ·/).fill('45');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('$45.00', { exact: true })).toBeVisible();

  // Undo it.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText(/^Undone on/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Undo' })).toBeHidden();

  await page.goto('/#/v2/history');
  await expect(page.getByRole('list', { name: 'Movements' }).getByRole('listitem')).toHaveCount(4);
  await page.goto('/#/v2');
  await expect(card.getByText('$0.00 spent of $200.00')).toBeVisible();
});
