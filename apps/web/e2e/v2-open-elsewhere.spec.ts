import { expect, test } from '@playwright/test';

test.use({ storageState: { cookies: [], origins: [] } });

test('a second tab says the app is open somewhere else, and opens once the first is closed', async ({ context }) => {
  const first = await context.newPage();
  await first.goto('/#/v2/setup');
  await first.getByLabel('Your first account').fill('Checking');
  await first.getByRole('button', { name: 'Start' }).click();
  await expect(first.getByRole('heading', { name: 'Home' })).toBeVisible();

  const second = await context.newPage();
  await second.goto('/#/v2');
  await expect(second.getByRole('heading', { name: 'The app is open somewhere else' })).toBeVisible({
    timeout: 15_000,
  });
  await expect(second.getByRole('link', { name: 'Add movement' })).toHaveCount(0);

  await first.close();
  await second.getByRole('button', { name: 'Try again' }).click();
  await expect(second.getByRole('heading', { name: 'Home' })).toBeVisible({ timeout: 15_000 });
  await expect(second.getByText("can't store data")).toHaveCount(0);
});
