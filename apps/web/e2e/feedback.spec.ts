/**
 * M17: report a problem or suggest an idea, see it in My reports, send it later when offline, and
 * report from the crash screen. The e2e build uses the fake sender (browser storage), never Firebase.
 */
import { expect, type Page, test } from '@playwright/test';

const FAKE_REPORTS_KEY = 'sfa-fake-feedback-reports';
const FAKE_STATUS_KEY = 'sfa-fake-feedback-status';

interface StoredReport {
  id: string;
  type: string;
  title: string;
  body: string;
  contactEmail: string | null;
  dbVersion: number | null;
  diagnostics: string | null;
  platform: string;
}

const sentReports = (page: Page) =>
  page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '[]') as StoredReport[], FAKE_REPORTS_KEY);

async function openFromSettings(page: Page, name: 'Report a problem' | 'Suggest an idea') {
  await page.goto('/#/settings');
  await page.getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
}

test('reports a problem with diagnostic info, then sees it received and answered', async ({ page }) => {
  await openFromSettings(page, 'Report a problem');
  await expect(page.getByLabel('Include diagnostic info')).toBeChecked();

  await page.getByRole('button', { name: "See what's included" }).click();
  await expect(page.getByText(/^App .* · database version \d+ · /)).toBeVisible();
  await expect(page.getByTestId('diagnostics-preview')).toContainText('Diagnostic log');
  await expect(page.getByTestId('diagnostics-preview')).toContainText('route');

  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Give it a short title' })).toBeVisible();

  await page.getByLabel('Title').fill('Home shows the wrong total');
  await page.getByLabel('What happened?').fill('After undoing a spend the week total stayed the same.');
  await page.getByLabel('Email (optional)').fill('not an email');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('Enter an email like name@example.com')).toBeVisible();
  await page.getByLabel('Email (optional)').fill('ana@example.com');
  await page.getByRole('button', { name: 'Send' }).click();

  await expect(page.getByRole('heading', { name: 'My reports' })).toBeVisible();
  await expect(page.getByText('Reports sent from this device')).toBeVisible();
  await expect(page.getByText(/^Sent\. Thank you!/)).toBeVisible();
  const row = page.getByRole('listitem').filter({ hasText: 'Home shows the wrong total' });
  await expect(row.getByText('Received')).toBeVisible();
  await expect(row.getByText(/^Problem · /)).toBeVisible();

  const [sent] = await sentReports(page);
  expect(sent?.type).toBe('problem');
  expect(sent?.contactEmail).toBe('ana@example.com');
  expect(sent?.diagnostics).toContain('Diagnostic log');
  expect(sent?.platform).toMatch(/ px wide · sync off$/);

  // The developer answers.
  await page.evaluate(
    ([key, id]) =>
      localStorage.setItem(
        key as string,
        JSON.stringify({ [id as string]: { status: 'resolved', reply: 'Fixed in 0.2' } }),
      ),
    [FAKE_STATUS_KEY, sent?.id],
  );
  await page.reload();
  await expect(row.getByText('Resolved')).toBeVisible();
  await expect(row.getByText('Fixed in 0.2')).toBeVisible();
});

test('suggests an idea without an email or diagnostic info', async ({ page }) => {
  await openFromSettings(page, 'Suggest an idea');
  await expect(page.getByLabel('Include diagnostic info')).not.toBeChecked();
  await page.getByLabel('Title').fill('Dark mode');
  await page.getByLabel('What would you like?').fill('A dark theme for evenings.');
  await page.getByRole('button', { name: 'Send' }).click();

  const row = page.getByRole('listitem').filter({ hasText: 'Dark mode' });
  await expect(row.getByText('Received')).toBeVisible();
  await expect(row.getByText(/^Idea · /)).toBeVisible();
  const [sent] = await sentReports(page);
  expect(sent?.contactEmail).toBeNull();
  expect(sent?.diagnostics).toBeNull();
  expect(sent?.dbVersion).toBeGreaterThan(0);
});

test('a report made offline waits, then is sent once back online', async ({ page, context }) => {
  await openFromSettings(page, 'Report a problem');
  await page.getByLabel('Title').fill('Sync is stuck');
  await page.getByLabel('What happened?').fill('The chip says syncing forever.');
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Send' }).click();

  await expect(page.getByText(/couldn't be sent right now/)).toBeVisible();
  const row = page.getByRole('listitem').filter({ hasText: 'Sync is stuck' });
  await expect(row.getByText('Waiting to send')).toBeVisible();
  expect(await sentReports(page)).toHaveLength(0);

  await context.setOffline(false);
  await expect(row.getByText('Received')).toBeVisible();
  expect(await sentReports(page)).toHaveLength(1);
});

test('a screen that throws shows the crash screen, and the problem can be reported', async ({ page }) => {
  await page.goto('/#/e2e/crash');
  await expect(page.getByRole('heading', { name: 'Something went wrong' })).toBeVisible();
  await expect(page.getByText('Test crash for the crash screen')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy diagnostic info' })).toBeVisible();

  await page.getByRole('button', { name: 'Report this problem' }).click();
  await expect(page.getByRole('heading', { name: 'Report a problem', level: 1 })).toBeVisible();
  await expect(page.getByLabel('Title')).toHaveValue('The app showed an error');
  await expect(page.getByLabel('What happened?')).toHaveValue(/Test crash for the crash screen/);
  await page.getByRole('button', { name: "See what's included" }).click();
  await expect(page.getByTestId('diagnostics-preview')).toContainText('Test crash for the crash screen');

  await page.getByLabel('What happened?').press('End');
  await page.getByLabel('What happened?').pressSequentially('opening a screen');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(
    page.getByRole('listitem').filter({ hasText: 'The app showed an error' }).getByText('Received'),
  ).toBeVisible();
});
