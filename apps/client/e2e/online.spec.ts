import { expect, test, type Browser, type Page } from '@playwright/test';
import { bowl, openGame, SLOW } from './helpers';

/** A second, separate bowler (own browser context, own sign-in). */
async function bowler(browser: Browser, name: string): Promise<Page> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await openGame(page, { user: `${name}-${Math.random().toString(36).slice(2, 7)}@test.local` });
  return page;
}

test('two bowlers play a live game from their own devices', async ({ page, browser }) => {
  await openGame(page);
  await page.getByRole('button', { name: /Online/ }).click();
  await page.getByRole('button', { name: 'Create room' }).click();
  await expect(page.locator('.room-code')).toHaveText(/^[A-Z2-9]{5}$/, { timeout: 15_000 });
  const code = (await page.locator('.room-code').textContent())!.trim();
  expect(code).toMatch(/^[A-Z2-9]{5}$/);

  const guest = await bowler(browser, 'guest');
  await guest.getByRole('button', { name: /Online/ }).click();
  await guest.getByLabel('Room code').fill(code);
  await guest.getByRole('button', { name: 'Join' }).click();
  await expect(page.locator('.lobby .member')).toHaveCount(2);

  await page.getByRole('button', { name: 'Start game' }).click();
  // Both are in the game; the host bowls first, the guest waits.
  await expect(page.locator('button.bowl')).toHaveText('Bowl', { timeout: 20_000 });
  await expect(guest.locator('.prompt')).toContainText('Waiting for', { timeout: 20_000 });
  await expect(guest.locator('button.bowl')).toHaveCount(0);

  await bowl(page);
  // The guest sees the host's ball land on the scoreboard (replayed on their device).
  const hostFrame = guest.locator('.score-row').first().locator('.frame').first().locator('.ball');
  await expect(async () => {
    const t = ((await hostFrame.nth(0).textContent()) || '') + ((await hostFrame.nth(1).textContent()) || '');
    expect(t).toMatch(/^(X|-|[1-9])/);
  }).toPass({ timeout: SLOW ? 150_000 : 45_000 });
});

test('a duel: challenge someone and bowl your game', async ({ page, browser }) => {
  const rival = await bowler(browser, 'rival');
  await rival.goto('/'); // make sure the rival has signed in once (so they can be challenged)
  await openGame(page);
  await page.getByRole('button', { name: /Online/ }).click();
  await page.getByRole('tab', { name: 'Duels' }).click();
  const options = page.getByLabel('Opponent').locator('option');
  await expect(options.nth(1)).toBeAttached();
  await page.getByLabel('Opponent').selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Send challenge' }).click();
  await expect(page.getByText('Challenge sent')).toBeVisible();
  await page.getByRole('button', { name: 'Bowl your game' }).first().click();
  await expect(page.locator('.score-row')).toHaveCount(1);
  await bowl(page);
  await expect(page.locator('.save-chip')).toHaveText('Saved', { timeout: SLOW ? 150_000 : 45_000 });
});
