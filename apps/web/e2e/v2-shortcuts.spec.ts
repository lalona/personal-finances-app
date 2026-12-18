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
  await page.getByLabel(/^Amount ·/).fill(amount);
  await page.locator('#from-location').selectOption({ label: 'Checking' });
  await pickBucket(page.locator('#from-bucket'), 'Weekly spending');
  await page.locator('#to-location').selectOption({ label: 'Spent' });
  await pickBucket(page.locator('#to-bucket'), 'Weekly spending');
  await page.getByLabel('Note').fill(note);
}

const todayIso = (page: Page) =>
  page.evaluate(() => {
    const t = new Date();
    return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
  });

test('save a shortcut from the pop-up and from Add movement, then use it', async ({ page }) => {
  await startV2(page);
  const chips = page.getByRole('list', { name: 'Shortcuts' });

  // From the pop-up after a save: named from the note, amount not kept.
  await page.goto('/#/v2/move');
  await fillSpend(page, '25', 'Groceries');
  await page.getByRole('button', { name: 'Save movement' }).click();
  await page.getByRole('status').getByRole('button', { name: 'Save as shortcut' }).click();
  await expect(page.getByLabel('Name')).toHaveValue('Groceries');
  await expect(page.getByLabel('Keep this amount')).not.toBeChecked();
  await page.getByRole('button', { name: 'Save shortcut' }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
  // "Add movement" only: not on Home.
  await expect(chips).toHaveCount(0);

  // Using it fills everything but the amount, which has the cursor.
  await page.getByRole('link', { name: 'Add movement' }).click();
  await chips.getByRole('link', { name: 'Groceries' }).click();
  await expect(page.locator('#from-location')).toHaveValue(/.+/);
  await expect(page.getByLabel('Note')).toHaveValue('Groceries');
  await expect(page.getByLabel(/^Amount ·/)).toBeFocused();
  await page.getByLabel(/^Amount ·/).fill('30');
  await page.getByRole('button', { name: 'Save movement' }).click();
  const popup = page.getByRole('status').filter({ hasText: 'Saved' });
  await expect(popup).toBeVisible();
  await expect(popup.getByRole('button', { name: 'Save as shortcut' })).toHaveCount(0);

  // From Add movement: back to the form, with what was typed and the new shortcut chosen.
  await page.goto('/#/v2/move');
  await fillSpend(page, '7', '');
  await page.getByRole('button', { name: 'Save as shortcut' }).click();
  await page.getByLabel('Name').fill('Coffee');
  await page.getByRole('radio', { name: 'Always', exact: true }).click();
  await page.getByRole('button', { name: 'Save shortcut' }).click();
  await expect(page.getByLabel(/^Amount ·/)).toHaveValue('7');
  await expect(chips.getByRole('link', { name: 'Coffee' })).toHaveAttribute('aria-current', 'true');
  await page.getByRole('button', { name: 'Save movement' }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
  await expect(chips.getByRole('link', { name: 'Coffee' })).toBeVisible();
  await expect(chips.getByRole('button', { name: 'Not now: Coffee' })).toHaveCount(0);
});

test('a scheduled shortcut shows on Home on its day until used, or until Not now, and can leave Add movement', async ({
  page,
}) => {
  await startV2(page);
  const chips = page.getByRole('list', { name: 'Shortcuts' });
  const today = await todayIso(page);

  for (const name of ['Rent', 'Gym']) {
    await page.goto('/#/v2/settings');
    await page.getByRole('link', { name: 'Shortcuts' }).click();
    await page.getByRole('button', { name: 'New shortcut' }).click();
    await page.getByLabel('Name').fill(name);
    await page.locator('#shortcut-from-location').selectOption({ label: 'Checking' });
    await pickBucket(page.locator('#shortcut-from-bucket'), 'Weekly spending');
    await page.locator('#shortcut-to-location').selectOption({ label: 'Spent' });
    await pickBucket(page.locator('#shortcut-to-bucket'), 'Weekly spending');
    await page.getByLabel('Keep this amount').check();
    await page.getByLabel(/^Amount ·/).fill('1200');
    // Rent only on Home, not in Add movement.
    if (name === 'Rent') await page.getByLabel('Show in Add movement').uncheck();
    await page.getByRole('radio', { name: 'On a schedule' }).click();
    await page.getByLabel('First day').fill(today);
    await expect(page.getByLabel('Days on Home')).toHaveValue('1');
    await page.getByRole('button', { name: 'Save shortcut' }).click();
  }
  await page.goto('/#/v2/shortcuts');
  await expect(page.getByRole('list', { name: 'Shortcuts' })).toContainText(
    'Add movement · on Home every month, for 1 day',
  );
  await expect(page.getByRole('list', { name: 'Shortcuts' }).getByRole('link', { name: /^Rent/ })).toContainText(
    'On Home every month, for 1 day',
  );
  await page.getByRole('button', { name: 'Move Gym up' }).click();
  await expect(page.getByRole('list', { name: 'Shortcuts' }).getByRole('listitem').first()).toContainText('Gym');

  await page.goto('/#/v2');
  await expect(chips.getByRole('link')).toHaveText(['Gym', 'Rent']);
  await chips.getByRole('button', { name: 'Not now: Gym' }).click();
  await expect(chips.getByRole('link')).toHaveText(['Rent']);
  await page.reload();
  await expect(chips.getByRole('link')).toHaveText(['Rent']);

  // The amount is kept: Save is all that's left, and once used it leaves Home.
  await chips.getByRole('link', { name: 'Rent' }).click();
  await expect(page.getByLabel(/^Amount ·/)).toHaveValue('1,200.00');
  await expect(chips.getByRole('link')).toHaveText(['Gym']);
  await page.getByRole('button', { name: 'Save movement' }).click();
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
  await expect(chips).toHaveCount(0);
});

test('a shortcut must show in Add movement or on Home', async ({ page }) => {
  await startV2(page);
  await page.goto('/#/v2/shortcuts/new');
  await page.getByLabel('Name').fill('Nowhere');
  await page.getByLabel('Show in Add movement').uncheck();
  await page.getByRole('button', { name: 'Save shortcut' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Show it in Add movement or on Home' })).toBeVisible();
});
