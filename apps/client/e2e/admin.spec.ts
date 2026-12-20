import { expect, test } from '@playwright/test';
import { openGame } from './helpers';

test('an admin adds, promotes and removes players', async ({ page }) => {
  await openGame(page, { user: 'admin@test.local' });
  await page.getByRole('button', { name: 'Admin: updates & player list' }).click();
  // The Updates panel (off here: the test server has no updater folder).
  await expect(page.locator('.updates')).toContainText('Updates');
  const unique = Math.random().toString(36).slice(2, 8);
  const a = `amy-${unique}@test.local`;
  const b = `bob-${unique}@test.local`;
  await page.getByLabel('Email addresses to add').fill(`${a}, Bob <${b}>`);
  await page.getByRole('button', { name: 'Add 2 people' }).click();
  await expect(page.getByText('Added 2 people.')).toBeVisible();
  const amy = page.locator('.member', { hasText: a });
  await expect(amy).toContainText('Hasn’t signed in yet');
  await amy.getByRole('button', { name: 'Make admin' }).click();
  await expect(amy.locator('.badge')).toHaveText('admin');
  page.once('dialog', (d) => d.accept());
  await page.locator('.member', { hasText: b }).getByRole('button', { name: 'Remove' }).click();
  await expect(page.locator('.member', { hasText: b })).toHaveCount(0);
  // The configured admin can't be removed from the screen.
  await expect(page.locator('.member', { hasText: 'admin@test.local' }).getByRole('button')).toHaveCount(0);
});

test('people who are not admins do not see the admin screen', async ({ page }) => {
  await openGame(page);
  await expect(page.getByRole('button', { name: 'My stats' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Admin: updates & player list' })).toHaveCount(0);
});

test('someone signed in but not on the list is told so and cannot start a game', async ({ page }) => {
  await page.route('**/api/me', (r) =>
    r.fulfill({
      status: 403,
      contentType: 'application/json',
      body: '{"error":"x@y.z is not on the player list. Ask an admin to add you."}',
    }),
  );
  await page.goto('/');
  await expect(page.locator('.account-bar')).toContainText('not on the player list', { timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toHaveCount(0);
});
