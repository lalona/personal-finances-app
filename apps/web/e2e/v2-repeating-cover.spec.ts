import { expect, type Page, test } from '@playwright/test';
import { pickBucket } from './v2-helpers';

async function startV2(page: Page) {
  await page.goto('/#/settings');
  await page.getByRole('button', { name: 'Use the new version' }).click();
  await page.getByLabel('Your first account').fill('Checking');
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
}

const isoIn = (page: Page, days: number) =>
  page.evaluate((d) => {
    const t = new Date();
    t.setDate(t.getDate() + d);
    return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
  }, days);

async function spend(page: Page, amount: string) {
  await page.goto('/#/v2/move');
  await page.getByLabel(/^Amount ·/).fill(amount);
  await page.locator('#from-location').selectOption({ label: 'Checking' });
  await pickBucket(page.locator('#from-bucket'), 'Weekly spending');
  await page.locator('#to-location').selectOption({ label: 'Spent' });
  await pickBucket(page.locator('#to-bucket'), 'Weekly spending');
}

test('a weekly cover puts back everything that left a place, with no switch on each spend', async ({ page }) => {
  await startV2(page);
  const coming = page.getByRole('list', { name: 'Coming up' });

  await page.goto('/#/v2/plan?kind=cover');
  await page.locator('#place-location').selectOption({ label: 'Checking' });
  await pickBucket(page.locator('#place-bucket'), 'Weekly spending');
  await page.getByRole('radio', { name: 'Weekly' }).click();
  await expect(page.getByLabel(/^How much/)).toHaveCount(0);
  await page.getByLabel('Name').fill('Weekly top-up');
  await page.locator('#cover-source').selectOption({ label: 'Checking' });
  await pickBucket(page.locator('#cover-source-bucket'), 'Unassigned');
  await page.getByLabel('First due').fill(await isoIn(page, 3));
  await page.getByRole('button', { name: 'Save cover' }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();

  // Spends from that place are covered by themselves: a note instead of the switch, no pop-up button.
  await spend(page, '40');
  await expect(page.getByRole('note')).toContainText('Covered by itself: Weekly top-up');
  await expect(page.getByLabel('Cover it later')).toHaveCount(0);
  await page.getByRole('button', { name: 'Save movement' }).click();
  const popup = page.getByRole('status').filter({ hasText: 'Saved' });
  await expect(popup).toContainText('covered by itself');
  await expect(popup.getByRole('button', { name: 'Cover it later' })).toHaveCount(0);
  await spend(page, '10');
  await page.getByRole('button', { name: 'Save movement' }).click();
  await expect(coming).toContainText('Weekly top-up');
  await expect(coming).toContainText('$50.00');

  // Put it back: this week's cover is done, and next week's has nothing yet.
  await coming.getByRole('link', { name: /Weekly top-up/ }).click();
  await expect(page.getByText(/for what left/)).toBeVisible();
  await page.getByRole('link', { name: 'Record it' }).click();
  await expect(page.getByLabel(/^Amount · USD/)).toHaveValue('50.00');
  await page.getByRole('button', { name: 'Save movement' }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
  await expect(coming.getByRole('link', { name: /Weekly top-up/ })).toHaveCount(0);
});
