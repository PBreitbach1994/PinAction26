import { expect, test } from '@playwright/test';
import { bowl, openGame, SLOW, startGame, waitForFirstMark } from './helpers';

test('loads to the menu without errors at full graphics quality', async ({ page }) => {
  const errors = await openGame(page, { quality: 'high' });
  await expect(page.getByText('3D bowling with real lane physics')).toBeVisible();
  expect(errors).toEqual([]);
});

test('the physics engine arrives as its own WebAssembly file, compiled while streaming', async ({ page }) => {
  const wasm: { type: string | undefined; size: number }[] = [];
  page.on('response', async (r) => {
    if (r.url().endsWith('.wasm')) wasm.push({ type: r.headers()['content-type'], size: (await r.body()).length });
  });
  // Warnings too: wasm-bindgen warns if it has to fall back from streaming compile.
  const warnings: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'warning' && /wasm|WebAssembly/i.test(m.text())) warnings.push(m.text());
  });
  const errors = await openGame(page);
  await expect.poll(() => wasm.length).toBe(1);
  expect(wasm[0].type).toMatch(/^application\/wasm/);
  expect(wasm[0].size).toBeGreaterThan(1_000_000);
  expect(warnings).toEqual([]);
  expect(errors).toEqual([]);
});

test('bowls a ball and scores it', async ({ page }) => {
  const errors = await openGame(page);
  await startGame(page);
  await bowl(page);
  await waitForFirstMark(page);
  // The ball-tracking readout (shown beside the lane on desktop, briefly on phones).
  await expect(page.locator('.panel.shot')).toContainText('mph');
  expect(errors).toEqual([]);
});

test('aim controls move the target and are blocked mid-swing', async ({ page }) => {
  await openGame(page);
  await startGame(page);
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
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: '+ Add bowler' }).click();
  await expect(page.getByRole('button', { name: '+ Add bowler' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Start game' }).click();
  await expect(page.locator('.score-row')).toHaveCount(4);
});

test('settings persist across reloads', async ({ page }) => {
  await openGame(page);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByLabel('Sound effects').uncheck();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible({ timeout: SLOW ? 90_000 : 30_000 });
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByLabel('Sound effects')).not.toBeChecked();
});

test('the coach finds a line in a background worker', async ({ page }) => {
  const errors = await openGame(page);
  await startGame(page);
  await expect(page.locator('button.bowl')).toHaveText('Bowl', { timeout: SLOW ? 60_000 : 20_000 });
  const worker = page.waitForEvent('worker');
  await page.getByRole('button', { name: /Find my line/ }).click();
  expect((await worker).url()).toMatch(/coach/);
  await expect(page.locator('.coach-tip')).toContainText(/Aim at board|No pocket line/, { timeout: SLOW ? 120_000 : 30_000 });
  expect(errors).toEqual([]);
});
