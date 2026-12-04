/**
 * M8: which account each subsection's money is in. A paycheck suggests a move that is then
 * marked done; a bill paid from an account where its subsection has too little takes the rest
 * from another account; paying the card says whose money pays it; and a database from before
 * M8 asks once where the money is.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';

type Account = { name: string; type?: 'Bank' | 'Card'; balance?: string };

/**
 * Weekly paycheck $1,200 lands in Checking. Rent ($1,600 a month, $800 set aside) is kept in
 * Checking; Emergency fund ($400 a month) is kept in Savings.
 */
async function setUp(page: Page, opts: { accounts: Account[]; emergency?: string }) {
  await page.clock.setFixedTime(new Date('2026-11-30T12:00:00'));
  await page.goto('/');
  await page.getByRole('button', { name: 'Add income source' }).click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name').fill('Weekly paycheck');
  await dialog.getByLabel(/Least you expect/).fill('1,200');
  await dialog.getByRole('button', { name: 'Save income source' }).click();
  await page.getByRole('button', { name: 'Continue to accounts' }).click();
  for (const account of opts.accounts) {
    await page.getByRole('button', { name: 'Add account' }).click();
    dialog = page.getByRole('dialog');
    if (account.type) await dialog.getByRole('radio', { name: account.type, exact: true }).click();
    await dialog.getByLabel('Name').fill(account.name);
    if (account.balance) await dialog.getByLabel(/right now/).fill(account.balance);
    await dialog.getByRole('button', { name: 'Add account' }).click();
    await expect(dialog).toBeHidden();
  }
  await page.getByRole('link', { name: 'Continue to subsections' }).click();
  for (const [name, keptIn] of [
    ['Rent', null],
    ['Emergency fund', 'Savings'],
  ] as const) {
    await page.getByRole('button', { name: 'New subsection' }).click();
    dialog = page.getByRole('dialog');
    await dialog.getByLabel('Name').fill(name);
    await dialog.getByLabel('Amount').fill(name === 'Rent' ? '1,600.00' : '400.00');
    await dialog.getByLabel('Every').selectOption('monthly');
    if (keptIn && opts.accounts.some((a) => a.name === keptIn))
      await dialog.getByRole('radio', { name: new RegExp(`^${keptIn}`) }).click();
    await dialog.getByRole('button', { name: 'Create subsection' }).click();
    await expect(dialog).toBeHidden();
  }
  await page.getByRole('link', { name: 'Continue to balances' }).click();
  await page.getByLabel('Rent').fill('800.00');
  if (opts.emergency) await page.getByLabel('Emergency fund').fill(opts.emergency);
  await page.getByRole('button', { name: 'Save and finish' }).click();
  // Two USD accounts or more: the last step is saying where the money is. Starting balances are
  // already in their main accounts, so everything matches.
  await expect(page.getByRole('heading', { name: 'Where is your money?' })).toBeVisible();
  await page.getByRole('button', { name: 'Confirm' }).click();
  await expect(page.getByRole('heading', { name: 'This week' })).toBeVisible();
}

/** Picks the option whose text starts with `name` (the text also shows the balance). */
async function selectAccount(page: Page, label: string, name: string) {
  const select = page.getByLabel(label, { exact: true });
  const value = await select.locator('option', { hasText: new RegExp(`^${name}`) }).getAttribute('value');
  await select.selectOption(value ?? '');
}

async function whatsIn(page: Page, account: string) {
  await page.goto('/#/accounts');
  await page.getByRole('link', { name: `What's in it ${account}` }).click();
  await expect(page.getByRole('heading', { name: account })).toBeVisible();
}

test('a paycheck suggests moving the emergency fund to Savings; Done marks it moved', async ({ page }) => {
  await setUp(page, {
    accounts: [
      { name: 'Checking', balance: '2,400.00' },
      { name: 'Savings', balance: '0' },
    ],
  });
  await page.getByRole('link', { name: /Log & allocate paycheck/ }).click();
  await page.getByRole('button', { name: 'Confirm allocation' }).click();

  // The paycheck landed in Checking; the emergency fund's $100.00 belongs in Savings
  await expect(page.getByText('Next: move the money')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Move $100.00 to Savings' })).toBeVisible();
  await expect(page.getByText('Staying in Checking')).toBeVisible();
  await page.getByRole('link', { name: 'Go to Home' }).click();

  const move = page.getByRole('region', { name: 'Move $100.00 to Savings' });
  await expect(move).toBeVisible();
  await move.getByRole('button', { name: 'Done moving Emergency fund' }).click();
  await expect(move).toBeHidden();

  // Savings now holds the emergency fund's money
  await whatsIn(page, 'Savings');
  await expect(page.getByRole('listitem').filter({ hasText: 'Emergency fund' })).toContainText('$100.00');
  await page.goto('/#/subsections');
  await page.getByRole('link', { name: /^Emergency fund/ }).click();
  const whereItIs = page.getByRole('list', { name: 'Where it is' });
  await expect(whereItIs.getByRole('listitem').filter({ hasText: 'Savings' })).toContainText('$100.00');
  await expect(whereItIs.getByText('Out of place')).toHaveCount(0);
});

test('rent paid from Savings takes the rest from its money in Checking', async ({ page }) => {
  await setUp(page, {
    accounts: [
      { name: 'Checking', balance: '2,400.00' },
      { name: 'Savings', balance: '500.00' },
    ],
    emergency: '500.00',
  });
  await page.getByRole('link', { name: 'Log expense' }).click();
  await page.getByRole('button', { name: /^Rent/ }).click();
  await page.getByLabel('Amount paid').fill('300');
  // Rent is kept in Checking, so that is the default; pay from Savings instead
  await expect(page.getByRole('button', { name: 'Checking · main' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Savings', exact: true }).click();
  await page.getByRole('button', { name: 'Log $300.00' }).click();

  const sheet = page.getByRole('dialog');
  await expect(sheet.getByRole('heading', { name: 'Rent has $0.00 in Savings' })).toBeVisible();
  await expect(sheet.getByText('Move $300.00 from Checking to Savings')).toBeVisible();
  await sheet.getByRole('button', { name: 'Take $300.00 from Checking' }).click();
  await expect(sheet).toBeHidden();

  // The emergency fund's money stood in for rent's, so Home suggests moving it back
  await expect(page.getByRole('heading', { name: 'This week' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Move $300.00 to Savings' })).toBeVisible();
  await page.getByRole('link', { name: /^Subsections/ }).click();
  await expect(page.getByRole('link', { name: /Rent .*\$500\.00/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /Emergency fund .*\$500\.00/ })).toBeVisible();
});

test('paying the card is filled in with whose money was spent on it', async ({ page }) => {
  await setUp(page, {
    accounts: [
      { name: 'Checking', balance: '2,400.00' },
      { name: 'Visa', type: 'Card' },
    ],
  });
  await page.goto('/#/spending/log');
  await page.getByLabel('Amount in USD').fill('50');
  await page.getByRole('button', { name: 'Visa' }).click();
  await page.getByRole('button', { name: 'Save $50.00' }).click();
  await expect(page.getByRole('heading', { name: 'Spending' })).toBeVisible();

  await page.goto('/#/move');
  await selectAccount(page, 'From', 'Checking');
  await page.getByLabel('Amount (USD)').fill('50');
  await selectAccount(page, 'To', 'Visa');
  // M9: a card payment says what it's for. Spending money borrowed the $50, so it all goes there.
  await expect(page.getByRole('heading', { name: 'What is this payment for?' })).toBeVisible();
  await expect(page.getByLabel("This week's spending")).toHaveValue('50.00');
  await expect(page.getByText('Clears the $50.00 spending money borrowed')).toBeVisible();
  await expect(page.getByTestId('debt-parts')).toHaveText('No card debt from before');
  await page.getByRole('button', { name: 'Pay $50.00 to Visa' }).click();
  await expect(page.getByRole('heading', { name: 'Accounts' })).toBeVisible();

  await whatsIn(page, 'Visa');
  await expect(page.getByText('Spending money')).toHaveCount(0);
});

/** Turns a backup into one from before M8: not placed, no shares, no main accounts. */
async function makePreM8(path: string, out: string) {
  const sqlite3 = await sqlite3InitModule();
  const bytes = new Uint8Array(await readFile(path));
  const db = new sqlite3.oo1.DB();
  const p = sqlite3.wasm.allocFromTypedArray(bytes);
  const flags = sqlite3.capi.SQLITE_DESERIALIZE_FREEONCLOSE | sqlite3.capi.SQLITE_DESERIALIZE_RESIZEABLE;
  db.checkRc(sqlite3.capi.sqlite3_deserialize(db.pointer as number, 'main', p, bytes.length, bytes.length, flags));
  const trigger = db.selectValue("SELECT sql FROM sqlite_master WHERE name = 'entry_line_no_update'") as string;
  db.exec(`
    DROP TRIGGER entry_line_no_update;
    UPDATE entry_line SET held_location_id = NULL;
    DELETE FROM subsection_location;
    UPDATE household SET placed_at = NULL;
    ${trigger};
  `);
  await writeFile(out, sqlite3.capi.sqlite3_js_db_export(db));
  db.close();
}

test('a database from before M8 asks once where the money is', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'canShare', { value: undefined }));
  await setUp(page, {
    accounts: [
      { name: 'Checking', balance: '2,400.00' },
      { name: 'Savings', balance: '600.00' },
    ],
  });
  await page.goto('/#/settings');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /^Save a backup/ }).click();
  const backup = await (await download).path();
  const old = test.info().outputPath('before-m8.sqlite');
  // Restoring reloads the app; Home offers the placement once per session
  await page.evaluate(() => sessionStorage.clear());
  await makePreM8(backup, old);

  await page.goto('/#/settings');
  await page.getByRole('button', { name: /^Restore from backup/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Backup file').setInputFiles(old);
  await dialog.getByRole('button', { name: 'Replace everything' }).click();

  // Home offers the one-time placement, starting with everything in its main account
  await expect(page.getByText('New in this version · one time')).toBeVisible();
  await expect(page.getByText('Placed $0.00 · holds $600.00')).toBeVisible();
  await expect(page.getByText('$600.00 to place')).toBeVisible();
  await page.getByRole('link', { name: 'Finish later' }).click();
  await expect(page.getByRole('link', { name: /Finish setting up where your money is/ })).toBeVisible();

  // Rent's money is really split: $100.00 of it is in Savings
  await page.getByRole('link', { name: /Finish setting up where your money is/ }).click();
  await page.getByRole('button', { name: 'Split Rent' }).click();
  await page.getByLabel('Rent in Checking').fill('700.00');
  await page.getByLabel('Rent in Savings').fill('100.00');
  await expect(page.getByText('$500.00 to place')).toBeVisible();
  await page.getByRole('button', { name: 'Split Unassigned' }).click();
  await page.getByLabel('Unassigned in Checking').fill('1,700.00');
  await page.getByLabel('Unassigned in Savings').fill('500.00');
  await page.getByRole('button', { name: 'Confirm' }).click();
  await expect(page.getByRole('heading', { name: 'This week' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Finish setting up where your money is/ })).toHaveCount(0);

  await whatsIn(page, 'Savings');
  await expect(page.getByRole('listitem').filter({ hasText: 'Rent' })).toContainText('$100.00');
  await expect(page.getByRole('listitem').filter({ hasText: 'Unassigned' })).toContainText('$500.00');
});
