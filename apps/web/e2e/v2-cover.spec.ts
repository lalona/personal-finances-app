import { expect, type Page, test } from '@playwright/test';

async function startV2(page: Page) {
  await page.goto('/#/settings');
  await page.getByRole('button', { name: 'Try the new version' }).click();
  await page.getByLabel('Your first account').fill('US Checking');
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
}

async function newLocation(page: Page, name: string, outside: boolean, currency: string) {
  await page.goto('/#/v2/locations/new');
  await page.getByLabel('Name').fill(name);
  if (outside) await page.getByRole('radio', { name: 'Outside' }).click();
  await page.getByLabel('Currency').selectOption(currency);
  await page.getByRole('button', { name: 'Save location' }).click();
  await expect(page.getByRole('heading', { name: 'Locations' })).toBeVisible();
}

async function fill(page: Page, amount: string, from: [string, string], to: [string, string]) {
  await page.goto('/#/v2/move');
  await page.getByLabel(/^Amount ·/).fill(amount);
  await page.locator('#from-location').selectOption({ label: from[0] });
  await page.locator('#from-bucket').selectOption({ label: from[1] });
  await page.locator('#to-location').selectOption({ label: to[0] });
  await page.locator('#to-bucket').selectOption({ label: to[1] });
}

const isoIn = (page: Page, days: number) =>
  page.evaluate((d) => {
    const t = new Date();
    t.setDate(t.getDate() + d);
    return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
  }, days);

test('card spends in MXN join one cover, recovered from USD by typing the USD amount', async ({ page }) => {
  await startV2(page);
  await newLocation(page, 'MX card', false, 'MXN');
  await newLocation(page, 'Tienda', true, 'MXN');
  const popup = page.getByRole('status').filter({ hasText: 'Saved' });
  const coming = page.getByRole('list', { name: 'Coming up' });

  // First spend, covered from US Checking within the week.
  await fill(page, '300', ['MX card · MXN', 'Weekly spending'], ['Tienda · MXN', 'Weekly spending']);
  await page.getByLabel('Cover it later').check();
  await page.locator('#cover-source').selectOption({ label: 'US Checking' });
  await page.locator('#cover-source-bucket').selectOption({ label: 'Unassigned' });
  await page.getByLabel('By').fill(await isoIn(page, 5));
  await page.getByRole('button', { name: 'Save movement' }).click();
  await expect(popup).toContainText('Saved, with a cover.');
  await expect(popup.getByRole('button', { name: 'Cover it later' })).toHaveCount(0);

  // The second one joins it.
  await fill(page, '200', ['MX card · MXN', 'Weekly spending'], ['Tienda · MXN', 'Weekly spending']);
  await page.getByLabel('Cover it later').check();
  await page.getByRole('radio', { name: /^Add to the cover due/ }).check();
  await expect(page.getByText('MXN 300.00 so far')).toBeVisible();
  await page.getByRole('button', { name: 'Save movement' }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
  await expect(coming.getByRole('link')).toHaveCount(1);
  await expect(coming).toContainText('Cover Weekly spending in MX card');
  await expect(coming).toContainText('MXN 500.00');

  // Recover it: what arrives is filled in, what leaves (USD) is typed.
  await coming.getByRole('link').click();
  await expect(page.getByText('Left to cover')).toBeVisible();
  await page.getByRole('link', { name: 'Record it' }).click();
  await expect(page.getByLabel('Amount arriving · MXN')).toHaveValue('500.00');
  await expect(page.getByLabel(/^Amount · USD/)).toHaveValue('');
  await page.getByLabel(/^Amount · USD/).fill('28.50');
  await page.getByRole('button', { name: 'Save movement' }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
  await expect(page.getByText('Nothing in the next two weeks.')).toBeVisible();
  await page.goto('/#/v2/locations');
  await expect(page.getByRole('link', { name: /MX card/ })).toContainText('MXN 0.00');
});

test('covers a movement from the pop-up, and a partial recovery leaves the rest', async ({ page }) => {
  await startV2(page);
  const popup = page.getByRole('status').filter({ hasText: 'Saved' });
  const coming = page.getByRole('list', { name: 'Coming up' });

  await fill(page, '80', ['US Checking', 'Unassigned'], ['Spent', 'Unassigned']);
  await page.getByRole('button', { name: 'Save movement' }).click();
  await popup.getByRole('button', { name: 'Cover it later' }).click();
  await expect(page.getByText('Put back $80.00 into US Checking / Unassigned.')).toBeVisible();
  await page.locator('#cover-source').selectOption({ label: 'US Checking' });
  await page.locator('#cover-source-bucket').selectOption({ label: 'Weekly spending' });
  await page.getByLabel('By').fill(await isoIn(page, 3));
  await page.getByRole('button', { name: 'Save cover' }).click();
  await expect(coming).toContainText('Cover Unassigned in US Checking');
  await expect(coming).toContainText('$80.00');

  await coming.getByRole('link').click();
  await page.getByRole('link', { name: 'Record it' }).click();
  await expect(page.getByLabel(/^Amount · USD/)).toHaveValue('80.00');
  await page.getByLabel(/^Amount · USD/).fill('30');
  await page.getByRole('button', { name: 'Save movement' }).click();
  await expect(coming).toContainText('$50.00');
  await coming.getByRole('link').click();
  await expect(page.getByText('$30.00 of $80.00 put back')).toBeVisible();
});
