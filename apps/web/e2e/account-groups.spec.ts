/**
 * M12: grouping subsections inside one account to see their total. Tap a subsection to add it to
 * a group, tap the group to open it; rename, take one out, remove the group. No money moves.
 * M13: on Move money, "Fill in from a group" fills whose money from the paying account's group.
 */
import { expect, type Page, test } from '@playwright/test';

async function setUp(page: Page) {
  await page.clock.setFixedTime(new Date('2026-11-30T12:00:00'));
  await page.goto('/');
  await page.getByRole('button', { name: 'Add income source' }).click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name').fill('Weekly paycheck');
  await dialog.getByLabel(/Least you expect/).fill('1,200');
  await dialog.getByRole('button', { name: 'Save income source' }).click();
  await page.getByRole('button', { name: 'Continue to accounts' }).click();
  for (const [name, balance] of [
    ['FCB Main', '1,655.46'],
    ['FCB Saving', '0'],
  ]) {
    await page.getByRole('button', { name: 'Add account' }).click();
    dialog = page.getByRole('dialog');
    await dialog.getByLabel('Name').fill(name as string);
    await dialog.getByLabel(/right now/).fill(balance as string);
    await dialog.getByRole('button', { name: 'Add account' }).click();
    await expect(dialog).toBeHidden();
  }
  await page.getByRole('link', { name: 'Continue to subsections' }).click();
  for (const name of ['Rent', 'Electricity', 'Night out']) {
    await page.getByRole('button', { name: 'New subsection' }).click();
    dialog = page.getByRole('dialog');
    await dialog.getByLabel('Name').fill(name);
    await dialog.getByLabel('Amount').fill('100.00');
    await dialog.getByLabel('Every').selectOption('monthly');
    await dialog.getByRole('button', { name: 'Create subsection' }).click();
    await expect(dialog).toBeHidden();
  }
  await page.getByRole('link', { name: 'Continue to balances' }).click();
  await page.getByLabel('Rent').fill('800.00');
  await page.getByLabel('Electricity').fill('100.00');
  await page.getByLabel('Night out').fill('120.00');
  await page.getByRole('button', { name: 'Save and finish' }).click();
  await expect(page.getByRole('heading', { name: 'Where is your money?' })).toBeVisible();
  await page.getByRole('button', { name: 'Confirm' }).click();
  await expect(page.getByRole('heading', { name: 'This week' })).toBeVisible();

  await page.goto('/#/accounts');
  await page.getByRole('link', { name: "What's in it FCB Main" }).click();
  await expect(page.getByRole('heading', { name: 'FCB Main' })).toBeVisible();
}

test('groups subsections in an account to see their total', async ({ page }) => {
  await setUp(page);
  const list = page.getByRole('list', { name: "What's in it" });

  // Spending money and Unassigned don't group: their rows aren't buttons.
  await expect(list.getByRole('button', { name: /^Unassigned/ })).toHaveCount(0);

  // A new group from Rent.
  await list.getByRole('button', { name: /^Rent/ }).click();
  let dialog = page.getByRole('dialog', { name: 'Add to a group' });
  await expect(dialog.getByRole('radio', { name: 'New group' })).toBeChecked();
  // The sheet links to the subsection itself.
  await dialog.getByRole('link', { name: 'Open Rent' }).click();
  await expect(page.getByRole('heading', { name: 'Rent' })).toBeVisible();
  await page.goBack();
  await list.getByRole('button', { name: /^Rent/ }).click();
  dialog = page.getByRole('dialog', { name: 'Add to a group' });
  await dialog.getByLabel('Group name').fill('Bills');
  await dialog.getByRole('button', { name: 'Add to group' }).click();
  await expect(dialog).toBeHidden();
  const bills = list.getByRole('button', { name: /^Bills/ });
  await expect(bills).toHaveText(/Bills\(1\)\$800\.00/);
  await expect(bills).toHaveAttribute('aria-expanded', 'false');
  await expect(list.getByRole('button', { name: /^Rent/ })).toHaveCount(0);

  // Electricity joins it.
  await list.getByRole('button', { name: /^Electricity/ }).click();
  dialog = page.getByRole('dialog', { name: 'Add to a group' });
  await dialog.getByRole('radio', { name: 'Bills' }).click();
  await dialog.getByRole('button', { name: 'Add to group' }).click();
  await expect(dialog).toBeHidden();
  await expect(bills).toHaveText(/Bills\(2\)\$900\.00/);

  // Open it; it stays open after a reload (remembered on this device).
  await bills.click();
  const inside = page.getByRole('list', { name: 'Bills' });
  await expect(inside.getByRole('button', { name: /^Rent/ })).toBeVisible();
  await expect(inside.getByRole('button', { name: /^Electricity/ })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('list', { name: 'Bills' })).toBeVisible();
  await expect(page.getByText('Adds up to the account balance')).toBeVisible();
  await expect(page.getByLabel('matches')).toBeVisible();

  // Rename it.
  await page.getByRole('button', { name: 'Edit group' }).click();
  dialog = page.getByRole('dialog', { name: 'Edit group' });
  await dialog.getByLabel('Group name').fill('Monthly bills');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  const monthly = list.getByRole('button', { name: /^Monthly bills/ });
  await expect(monthly).toBeVisible();

  // Take Rent out.
  await page.getByRole('list', { name: 'Monthly bills' }).getByRole('button', { name: /^Rent/ }).click();
  dialog = page.getByRole('dialog', { name: 'Move to another group' });
  await expect(dialog.getByText('Rent is in Monthly bills in FCB Main.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Remove from group' }).click();
  await expect(dialog).toBeHidden();
  await expect(monthly).toHaveText(/Monthly bills\(1\)\$100\.00/);
  await expect(list.getByRole('button', { name: /^Rent/ })).toBeVisible();

  // Remove the group: Electricity is listed on its own again.
  await page.getByRole('button', { name: 'Edit group' }).click();
  await page.getByRole('dialog', { name: 'Edit group' }).getByRole('button', { name: 'Remove group' }).click();
  await expect(monthly).toHaveCount(0);
  await expect(list.getByRole('button', { name: /^Electricity/ })).toBeVisible();
  await expect(page.getByLabel('matches')).toBeVisible();
});

async function selectAccount(page: Page, label: string, name: string) {
  const select = page.getByLabel(label, { exact: true });
  const value = await select.locator('option', { hasText: new RegExp(`^${name}`) }).getAttribute('value');
  await select.selectOption(value ?? '');
}

test('M13: fills whose money from a group, in proportion, and the rows stay editable', async ({ page }) => {
  await setUp(page);
  const list = page.getByRole('list', { name: "What's in it" });
  await list.getByRole('button', { name: /^Rent/ }).click();
  let dialog = page.getByRole('dialog', { name: 'Add to a group' });
  await dialog.getByLabel('Group name').fill('Bills');
  await dialog.getByRole('button', { name: 'Add to group' }).click();
  await expect(dialog).toBeHidden();
  await list.getByRole('button', { name: /^Electricity/ }).click();
  dialog = page.getByRole('dialog', { name: 'Add to a group' });
  await dialog.getByRole('radio', { name: 'Bills' }).click();
  await dialog.getByRole('button', { name: 'Add to group' }).click();
  await expect(dialog).toBeHidden();

  await page.goto('/#/move');
  await selectAccount(page, 'From', 'FCB Main');
  await selectAccount(page, 'To', 'FCB Saving');
  const whose = page.getByRole('region', { name: 'Whose money moves' });

  // More than the group has: everything it has is filled in, the rest is left to assign.
  await page.getByLabel(/^Amount/).fill('1,000');
  await whose.getByRole('button', { name: 'Bills · $900.00' }).click();
  await expect(whose.getByLabel('Rent', { exact: true })).toHaveValue('800.00');
  await expect(whose.getByLabel('Electricity', { exact: true })).toHaveValue('100.00');
  await expect(whose.getByTestId('group-fill')).toHaveText(/Assign the other \$100\.00 yourself/);
  await expect(page.getByRole('button', { name: /^Move/ })).toBeDisabled();

  // $90 from Bills: $80 Rent and $10 Electricity, then changed by hand.
  await page.getByLabel(/^Amount/).fill('90');
  await whose.getByRole('button', { name: 'Bills · $900.00' }).click();
  await expect(whose.getByRole('button', { name: 'Bills · $900.00' })).toHaveAttribute('aria-pressed', 'true');
  await expect(whose.getByLabel('Rent', { exact: true })).toHaveValue('80.00');
  await expect(whose.getByLabel('Electricity', { exact: true })).toHaveValue('10.00');
  await expect(whose.getByLabel('Night out', { exact: true })).toHaveCount(0);
  await expect(whose.getByText('$90.00 of $90.00')).toBeVisible();
  await whose.getByLabel('Rent', { exact: true }).fill('70');
  await whose.getByLabel('Electricity', { exact: true }).fill('20');
  await expect(whose.getByTestId('group-fill')).toHaveCount(0);
  await page.getByRole('button', { name: /^Move/ }).click();
  await expect(page.getByRole('heading', { name: 'Move money' })).toBeHidden();

  // Recorded per subsection, as if typed by hand.
  await page.goto('/#/accounts');
  await page.getByRole('link', { name: "What's in it FCB Saving" }).click();
  const saving = page.getByRole('list', { name: "What's in it" });
  await expect(saving.getByRole('button', { name: /^Rent/ })).toContainText('$70.00');
  await expect(saving.getByRole('button', { name: /^Electricity/ })).toContainText('$20.00');
});
