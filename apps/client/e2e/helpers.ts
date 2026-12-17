import { expect, type Page } from '@playwright/test';

export const SETTINGS_KEY = 'pinaction26.settings.v1';
export const SLOW = !!process.env.CI;

/**
 * Opens the game. Gameplay tests use the "low" graphics setting (no shadows
 * or neighbouring lanes) so they stay fast on machines without a GPU. Only
 * applies when nothing is stored yet, so tests that reload keep their own
 * settings.
 */
export async function openGame(page: Page, opts: { quality?: 'low' | 'high'; user?: string } = {}) {
  // Each test signs in as its own user (the e2e server uses dev sign-in).
  await page.context().setExtraHTTPHeaders({ 'x-dev-user': opts.user ?? `e2e-${Math.random().toString(36).slice(2)}@test.local` });
  await page.addInitScript(
    ([key, q]) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ quality: q }));
    },
    [SETTINGS_KEY, opts.quality ?? 'low'] as const,
  );
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text());
  });
  await page.goto('/');
  await expect(page.getByRole('button', { name: /^(Play|New game)$/ })).toBeVisible({ timeout: SLOW ? 90_000 : 30_000 });
  return errors;
}

/** Start the swing, set power, release. Timing doesn't matter for these tests. */
export async function bowl(page: Page) {
  const button = page.locator('button.bowl');
  await expect(button).toHaveText('Bowl', { timeout: SLOW ? 60_000 : 20_000 });
  await button.dispatchEvent('pointerdown');
  await page.waitForTimeout(600);
  await button.dispatchEvent('pointerdown');
  await page.waitForTimeout(500);
  await button.dispatchEvent('pointerdown');
  // Fast-forward the roll, as a player can (keeps slow CI machines quick).
  await page.waitForTimeout(300);
  if ((await button.textContent()) === 'Next') await button.dispatchEvent('pointerdown');
}

/** Waits until frame 1 of the active bowler shows a mark. */
export async function waitForFirstMark(page: Page) {
  const balls = page.locator('.score-row').first().locator('.frame').first().locator('.ball');
  await expect(async () => {
    const text = ((await balls.nth(0).textContent()) || '') + ((await balls.nth(1).textContent()) || '');
    expect(text).toMatch(/^(X|-|[1-9])/);
  }).toPass({ timeout: SLOW ? 150_000 : 45_000 });
  return ((await balls.nth(0).textContent()) || '') + ((await balls.nth(1).textContent()) || '');
}

export async function startGame(page: Page) {
  await page.getByRole('button', { name: /^(Play|New game)$/ }).click();
  await page.getByRole('button', { name: 'Start game' }).click();
}
