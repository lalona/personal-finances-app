/**
 * M18: the developer's triage page, with the e2e build's fake backend (never real Firebase).
 * A report sent from the app is answered on /admin, and My reports shows the answer.
 */
import { expect, type Page, test } from '@playwright/test';

async function sendReport(page: Page, title: string, email = '') {
  await page.goto('/#/feedback/new?type=problem');
  await page.getByLabel('Title').fill(title);
  await page.getByLabel('What happened?').fill('After undoing a spend the week total stayed the same.');
  if (email) await page.getByLabel('Email (optional)').fill(email);
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: title }).getByText('Received')).toBeVisible();
}

test('answers a report on the triage page; My reports shows the answer', async ({ page }) => {
  await sendReport(page, 'Home shows the wrong total', 'ana@example.com');
  await page.goto('/#/feedback/new?type=idea');
  await page.getByLabel('Title').fill('Dark mode');
  await page.getByLabel('What would you like?').fill('A dark theme.');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Dark mode' })).toBeVisible();

  await page.goto('/#/admin');
  await page.getByRole('button', { name: 'Sign in with Google' }).click();
  const reports = page.getByRole('list', { name: 'Reports' });
  await expect(reports.getByRole('link')).toHaveCount(2);

  // Filters and search.
  await page.getByLabel('Type').selectOption('idea');
  await expect(reports.getByRole('link')).toHaveCount(1);
  await expect(reports.getByRole('link', { name: /Dark mode/ })).toBeVisible();
  await page.getByLabel('Type').selectOption('all');
  await page.getByLabel('Search titles').fill('wrong total');
  await expect(reports.getByRole('link')).toHaveCount(1);
  await expect(reports.getByRole('link', { name: /Home shows the wrong total/ })).toContainText('Has email');

  await reports.getByRole('link', { name: /Home shows the wrong total/ }).click();
  await expect(page.getByRole('heading', { name: 'Home shows the wrong total' })).toBeVisible();
  await expect(page.getByText('After undoing a spend the week total stayed the same.')).toBeVisible();
  await expect(page.getByTestId('admin-diagnostics')).toContainText('Diagnostic log');
  await expect(page.getByRole('link', { name: 'Email' })).toHaveAttribute(
    'href',
    'mailto:ana@example.com?subject=Re%3A%20Home%20shows%20the%20wrong%20total',
  );

  await page.getByLabel('Status').selectOption('resolved');
  await page.getByLabel('Reply').fill('Fixed in the next version.');
  await page.getByRole('button', { name: 'Save answer' }).click();
  await expect(page.getByText(/^Saved\. The user sees it/)).toBeVisible();

  await page.getByRole('textbox', { name: 'Notes (only you see these)' }).fill('Asked for a backup to reproduce.');
  await page.getByRole('button', { name: 'Save notes' }).click();
  await expect(page.getByText('Notes saved.')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Notes (only you see these)' })).toHaveValue(
    'Asked for a backup to reproduce.',
  );
  await expect(page.getByLabel('Status')).toHaveValue('resolved');

  await page.getByRole('link', { name: 'Back to reports' }).click();
  // Wait for the list: until it shows, "Status" is still the report's own select.
  await expect(page.getByRole('heading', { name: 'Reports', level: 1 })).toBeVisible();
  await page.getByLabel('Status').selectOption('resolved');
  await expect(reports.getByRole('link')).toHaveCount(1);

  await page.goto('/#/feedback');
  const row = page.getByRole('listitem').filter({ hasText: 'Home shows the wrong total' });
  await expect(row.getByText('Resolved')).toBeVisible();
  await expect(row.getByText('Fixed in the next version.')).toBeVisible();
});

test('a signed-in account that isn’t the admin sees Not allowed', async ({ page }) => {
  await page.goto('/#/settings');
  await page.evaluate(() => localStorage.setItem('sfa-fake-admin-denied', '1'));
  await page.goto('/#/admin');
  await page.getByRole('button', { name: 'Sign in with Google' }).click();
  await expect(page.getByRole('heading', { name: 'Not allowed' })).toBeVisible();
  await expect(page.getByText("admin@example.com can't open the reports.")).toBeVisible();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible();
});
