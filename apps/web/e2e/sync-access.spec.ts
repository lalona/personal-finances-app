/**
 * M19: Google Drive sync is invite-only. Request access from Settings, the developer marks it as
 * added on the triage page, and Settings says so. Uses the fake sender and admin backend, and a
 * stub of Google's sign-in script (no real Google or Firebase).
 */
import { expect, type Page, test } from '@playwright/test';

const syncSection = (page: Page) => page.getByRole('region', { name: 'Sync' });

test('requests sync access, gets added, and Settings says so', async ({ page }) => {
  await page.goto('/#/settings');
  await expect(syncSection(page).getByText('Sync is invite-only for now.')).toBeVisible();
  await syncSection(page).getByRole('link', { name: 'Request access' }).click();

  await expect(page.getByRole('heading', { name: 'Request sync access', level: 1 })).toBeVisible();
  await expect(page.getByLabel('Include diagnostic info')).toHaveCount(0);
  await page.getByRole('button', { name: 'Request access' }).click();
  await expect(page.getByText('Enter the Google email you’ll connect with')).toBeVisible();
  await page.getByLabel('Google email').fill('ana@gmail.com');
  await page.getByLabel('Note (optional)').fill('I use two phones.');
  await page.getByRole('button', { name: 'Request access' }).click();

  const row = page.getByRole('listitem').filter({ hasText: 'Sync access' });
  await expect(row.getByText('Received')).toBeVisible();

  await page.goto('/#/settings');
  await expect(syncSection(page).getByText(/^Access requested\./)).toBeVisible();

  // The developer adds the account in Google Cloud, then marks the request on the triage page.
  await page.goto('/#/admin');
  await page.getByRole('button', { name: 'Sign in with Google' }).click();
  await page.getByLabel('Type').selectOption('sync_access');
  await page.getByRole('link', { name: /Sync access/ }).click();
  await expect(page.getByRole('heading', { name: 'Sync access', level: 2 })).toBeVisible();
  await expect(page.getByText('ana@gmail.com')).toBeVisible();
  await expect(page.getByText('Not included.')).toBeVisible();
  await page.getByRole('button', { name: 'Mark as added' }).click();
  await expect(page.getByLabel('Status')).toHaveValue('added');
  await expect(page.getByLabel('Reply')).toHaveValue("You've been added. Open Settings → Connect Google Drive.");

  await page.goto('/#/feedback');
  await expect(row.getByText('Added', { exact: true })).toBeVisible();
  await expect(row.getByText("You've been added. Open Settings → Connect Google Drive.")).toBeVisible();

  await page.goto('/#/settings');
  await expect(syncSection(page).getByText("You've been added. Connect Google Drive to start syncing.")).toBeVisible();
  await expect(syncSection(page).getByText('Sync is invite-only for now.')).toHaveCount(0);
});

test('when Connect fails, Settings offers to request access', async ({ page }) => {
  // Google's script, stubbed: the sign-in window is closed without a token.
  await page.route('https://accounts.google.com/gsi/client', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `window.google = { accounts: { oauth2: {
        initTokenClient: (config) => ({ requestAccessToken: () => setTimeout(() => config.error_callback({ type: 'popup_closed' }), 0) }),
        revoke: () => {},
      } } };`,
    }),
  );
  await page.goto('/#/settings');
  await syncSection(page).getByRole('button', { name: 'Connect Google Drive' }).click();

  const alert = syncSection(page).getByRole('alert');
  await expect(alert).toContainText(
    "Couldn't connect to Google Drive. If you haven't been invited yet, request access.",
  );
  await expect(alert).toContainText('Sign-in was closed before it finished');
  await alert.getByRole('link', { name: 'request access' }).click();
  await expect(page.getByRole('heading', { name: 'Request sync access', level: 1 })).toBeVisible();
});
