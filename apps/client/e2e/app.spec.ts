import { expect, test } from '@playwright/test';
import { bowl, openGame, SLOW, startGame, waitForFirstMark } from './helpers';

test('installable: a manifest with icons, and practice games work offline once the game has loaded', async ({ page, context }) => {
  test.slow();
  await openGame(page);
  const manifest = await (await page.request.get('/manifest.webmanifest')).json();
  expect(manifest).toMatchObject({ name: 'PinAction26', display: 'standalone', start_url: '/' });
  for (const icon of manifest.icons) expect((await page.request.get(icon.src)).ok()).toBe(true);

  // The service worker installs (caching this release) and takes over.
  await page.waitForFunction(async () => (await navigator.serviceWorker.ready).active?.state === 'activated', null, {
    timeout: SLOW ? 90_000 : 30_000,
  });
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  expect(await page.evaluate(async () => (await caches.keys()).filter((k) => k.startsWith('pinaction26-')).length)).toBe(1);

  // No connection: the game still loads (from the cache) and bowls.
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('button', { name: /^(Play|New game)$/ })).toBeVisible({ timeout: SLOW ? 90_000 : 30_000 });
  await expect(page.locator('.account-bar')).toContainText('Offline');
  await startGame(page);
  await bowl(page);
  await waitForFirstMark(page);
  await context.setOffline(false);
});
