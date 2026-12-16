import { expect, type Page, test } from '@playwright/test';
import { pickBucket } from './v2-helpers';

/** From v1's Settings into v2, then v2's first-run setup. */
async function startV2(page: Page, weekly = '200') {
  await page.goto('/#/settings');
  await page.getByRole('button', { name: 'Try the new version' }).click();
  await expect(page).toHaveURL(/#\/v2\/setup$/);
  await expect(page.getByRole('heading', { name: 'Welcome to the new version' })).toBeVisible();
  await page.getByLabel('Your first account').fill('Checking FCB');
  await page.getByLabel('Weekly spending · optional').fill(weekly);
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
}

async function newLocation(page: Page, name: string, outside: boolean, currency?: string) {
  await page.getByRole('link', { name: 'Locations' }).click();
  await page.getByRole('link', { name: 'New', exact: true }).click();
  await page.getByLabel('Name').fill(name);
  if (outside) await page.getByRole('radio', { name: 'Outside' }).click();
  if (currency) await page.getByLabel('Currency').selectOption(currency);
  await page.getByRole('button', { name: 'Save location' }).click();
  await expect(page.getByRole('heading', { name: 'Locations' })).toBeVisible();
}

async function addMovement(
  page: Page,
  m: { amount: string; from: [string, string]; to: [string, string]; arriving?: string },
) {
  await page.goto('/#/v2');
  await page.getByRole('link', { name: 'Add movement' }).click();
  await page.getByLabel(/^Amount ·/).fill(m.amount);
  await page.locator('#from-location').selectOption({ label: m.from[0] });
  await pickBucket(page.locator('#from-bucket'), m.from[1]);
  await page.locator('#to-location').selectOption({ label: m.to[0] });
  await pickBucket(page.locator('#to-bucket'), m.to[1]);
  if (m.arriving) await page.getByLabel(/^Amount arriving/).fill(m.arriving);
  await page.getByRole('button', { name: 'Save movement' }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
}

test('switches to v2, sets it up, and shows weekly spending after movements', async ({ page }) => {
  await startV2(page);
  await expect(page.locator('html')).toHaveAttribute('data-v2-theme', 'dark');

  await newLocation(page, 'Work', true);
  await page.getByRole('link', { name: 'Buckets' }).click();
  await page.getByRole('link', { name: 'New', exact: true }).click();
  await page.getByLabel('Name').fill('Eating outside');
  await page.getByRole('button', { name: 'Save bucket' }).click();
  await expect(page.getByRole('heading', { name: 'Eating outside' })).toBeVisible();

  await addMovement(page, { amount: '200', from: ['Work', 'Unassigned'], to: ['Checking FCB', 'Weekly spending'] });
  const card = page.getByRole('region', { name: 'Weekly spending' });
  await expect(card.getByText('$200.00', { exact: true })).toBeVisible();
  await addMovement(page, {
    amount: '57.50',
    from: ['Checking FCB', 'Weekly spending'],
    to: ['Spent', 'Eating outside'],
  });
  await expect(card.getByText('$142.50', { exact: true })).toBeVisible();
  await expect(card.getByText('$57.50 spent of $200.00')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Latest movements' }).getByRole('listitem')).toHaveCount(2);

  // Your own location shows its balance; outside ones aren't counted as yours.
  await page.getByRole('link', { name: 'Locations' }).click();
  await expect(page.getByRole('list', { name: 'Your locations' })).toContainText('$142.50');
  await expect(page.getByRole('list', { name: 'Outside locations' })).toContainText(
    'SpentEverything you spend goes here',
  );

  // The choice sticks: opening the app goes straight to v2.
  await page.goto('/');
  await expect(page).toHaveURL(/#\/v2$/);
  await expect(card.getByText('$142.50', { exact: true })).toBeVisible();
});

test('a movement between currencies asks for the amount arriving', async ({ page }) => {
  await startV2(page, '');
  await newLocation(page, 'Cash', false, 'MXN');
  await page.getByRole('link', { name: 'Home' }).click();
  await page.getByRole('link', { name: 'Add movement' }).click();
  await page.locator('#from-location').selectOption({ label: 'Checking FCB' });
  await expect(page.getByLabel(/^Amount arriving/)).toBeHidden();
  await page.locator('#to-location').selectOption({ label: 'Cash · MXN' });
  await expect(page.getByLabel('Amount arriving · MXN')).toBeVisible();
  await page.getByRole('link', { name: 'Cancel' }).click();

  await addMovement(page, {
    amount: '100',
    from: ['Checking FCB', 'Unassigned'],
    to: ['Cash · MXN', 'Unassigned'],
    arriving: '1720',
  });
  await page.getByRole('link', { name: 'Buckets' }).click();
  await expect(page.getByText('-$100.00')).toBeVisible();
  await expect(page.getByText('MXN 1,720.00')).toBeVisible();
});

test('switches the theme, and going back to v1 leaves its look and data alone', async ({ page }) => {
  await startV2(page);
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('radio', { name: 'Light' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-v2-theme', 'light');

  await page.getByRole('button', { name: 'Go back to the current version' }).click();
  await expect(page).toHaveURL(/#\/setup\/basics$/);
  await expect(page.locator('html')).not.toHaveAttribute('data-v2-theme', /.*/);
  await page.goto('/');
  await expect(page).toHaveURL(/#\/setup\/basics$/);
});
