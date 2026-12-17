import { expect, type Page, test } from '@playwright/test';
import { pickBucket } from './v2-helpers';

async function startV2(page: Page) {
  await page.goto('/#/settings');
  await page.getByRole('button', { name: 'Use the new version' }).click();
  await page.getByLabel('Your first account').fill('Checking');
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
}

async function fillSpend(page: Page, amount: string, note = '') {
  await page.getByLabel(/^(Amount|About how much) ·/).fill(amount);
  await page.locator('#from-location').selectOption({ label: 'Checking' });
  await pickBucket(page.locator('#from-bucket'), 'Weekly spending');
  await page.locator('#to-location').selectOption({ label: 'Spent' });
  await pickBucket(page.locator('#to-bucket'), 'Weekly spending');
  if (note) await page.locator('#note').fill(note);
}

const isoIn = (page: Page, days: number) =>
  page.evaluate((d) => {
    const t = new Date();
    t.setDate(t.getDate() + d);
    return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
  }, days);

test('Add movement plans for later, and the pop-up after saving offers to plan one', async ({ page }) => {
  await startV2(page);
  const coming = page.getByRole('list', { name: 'Coming up' });
  const popup = page.getByRole('status').filter({ hasText: 'Saved.' });

  // Later: the same form becomes a plan.
  await page.getByRole('link', { name: 'Add movement' }).click();
  await fillSpend(page, '45', 'Haircut');
  await page.getByRole('radio', { name: 'Later' }).click();
  await expect(page.getByRole('heading', { name: 'Plan a movement' })).toBeVisible();
  await expect(page.getByLabel(/^About how much ·/)).toHaveValue('45');
  await page.getByLabel('First').fill(await isoIn(page, 3));
  await page.getByRole('button', { name: 'Save plan' }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
  await expect(coming).toContainText('Haircut');
  await expect(page.getByText('$0.00 spent')).toBeVisible();
  await expect(popup).toHaveCount(0);

  // Now: saved, then the pop-up offers a plan filled in from it.
  await page.getByRole('link', { name: 'Add movement' }).click();
  await fillSpend(page, '60', 'Phone');
  await page.getByRole('button', { name: 'Save movement' }).click();
  await expect(popup).toBeVisible();
  await popup.getByRole('button', { name: 'Plan one for later' }).click();
  await expect(page.getByRole('heading', { name: 'Plan a movement' })).toBeVisible();
  await expect(page.getByLabel(/^About how much ·/)).toHaveValue('60.00');
  await expect(page.getByLabel('Name')).toHaveValue('Phone');
  await expect(page.getByRole('radio', { name: 'Monthly' })).toBeChecked();
  await expect(page.getByLabel('First')).toHaveValue(/^\d{4}-\d{2}-\d{2}$/);
  await page.getByLabel('First').fill(await isoIn(page, 5));
  await page.getByRole('button', { name: 'Save plan' }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
  await expect(coming).toContainText('Phone');
  await expect(popup).toHaveCount(0);

  // The pop-up closes with ×, and by itself.
  await page.getByRole('link', { name: 'Add movement' }).click();
  await fillSpend(page, '5');
  await page.getByRole('button', { name: 'Save movement' }).click();
  await popup.getByRole('button', { name: 'Close' }).click();
  await expect(popup).toHaveCount(0);
  await page.getByRole('link', { name: 'Add movement' }).click();
  await fillSpend(page, '7');
  await page.getByRole('button', { name: 'Save movement' }).click();
  await expect(popup).toBeVisible();
  await expect(popup).toHaveCount(0, { timeout: 10_000 });
  await expect(page.getByText('$72.00 spent')).toBeVisible();
});
