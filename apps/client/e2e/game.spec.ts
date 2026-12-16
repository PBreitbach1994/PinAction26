import { expect, test, type Page } from '@playwright/test';

const SETTINGS_KEY = 'pinaction26.settings.v1';
const SLOW = !!process.env.CI;

/**
 * Opens the game. Gameplay tests use the "low" graphics setting (no shadows
 * or neighbouring lanes) so they stay fast on machines without a GPU; one
 * test below checks the full-quality path. Only applies when nothing is
 * stored yet, so tests that reload keep their own settings.
 */
async function openGame(page: Page, quality: 'low' | 'high' = 'low') {
  await page.addInitScript(
    ([key, q]) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ quality: q }));
    },
    [SETTINGS_KEY, quality] as const,
  );
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible({ timeout: SLOW ? 90_000 : 30_000 });
  return errors;
}

/** Start the swing, set power, release. Timing doesn't matter for these tests. */
async function bowl(page: Page) {
  const button = page.locator('button.bowl');
  await button.dispatchEvent('pointerdown');
  await page.waitForTimeout(600);
  await button.dispatchEvent('pointerdown');
  await page.waitForTimeout(500);
  await button.dispatchEvent('pointerdown');
}

test('loads to the menu without errors at full graphics quality', async ({ page }) => {
  const errors = await openGame(page, 'high');
  await expect(page.getByText('3D bowling with real lane physics')).toBeVisible();
  expect(errors).toEqual([]);
});

test('bowls a ball and scores it', async ({ page }) => {
  const errors = await openGame(page);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.getByRole('button', { name: 'Start game' }).click();
  await expect(page.locator('button.bowl')).toHaveText('Bowl');
  await bowl(page);
  // The first box of frame 1 gets a mark once the ball has settled.
  const firstBall = page.locator('.score-row.active .frame').first().locator('.ball').first();
  const secondBall = page.locator('.score-row.active .frame').first().locator('.ball').nth(1);
  await expect(async () => {
    const text = (await firstBall.textContent()) || (await secondBall.textContent());
    expect(text).toMatch(/^(X|-|[1-9])$/);
  }).toPass({ timeout: SLOW ? 150_000 : 45_000 });
  // The ball-tracking readout (shown beside the lane on desktop, briefly on phones).
  await expect(page.locator('.panel.shot')).toContainText('mph');
  expect(errors).toEqual([]);
});

test('aim controls move the target and are blocked mid-swing', async ({ page }) => {
  await openGame(page);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.getByRole('button', { name: 'Start game' }).click();
  const target = page.locator('.aim-row', { hasText: 'Target' }).locator('.aim-value');
  const before = await target.textContent();
  await page.getByRole('button', { name: 'Target left' }).click();
  await expect(target).not.toHaveText(before!);
  await page.locator('button.bowl').dispatchEvent('pointerdown');
  await expect(page.getByRole('button', { name: 'Target left' })).toBeDisabled();
});

test('supports up to four bowlers taking turns', async ({ page }) => {
  await openGame(page);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.getByRole('button', { name: '+ Add bowler' }).click();
  await page.getByRole('button', { name: '+ Add bowler' }).click();
  await page.getByRole('button', { name: '+ Add bowler' }).click();
  await expect(page.getByRole('button', { name: '+ Add bowler' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Start game' }).click();
  await expect(page.locator('.score-row')).toHaveCount(4);
});

test('settings persist across reloads', async ({ page }) => {
  await openGame(page);
  await page.getByRole('button', { name: 'Settings' }).click();
  const sound = page.getByLabel('Sound effects');
  await sound.uncheck();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible({ timeout: SLOW ? 90_000 : 30_000 });
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByLabel('Sound effects')).not.toBeChecked();
});
