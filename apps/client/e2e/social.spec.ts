import { expect, test, type Page } from '@playwright/test';
import { openGame } from './helpers';

/** Saves a finished game through the API (a perfect game unless told otherwise). */
async function savedGame(page: Page, strikes = 12) {
  const res = await page.request.post('/api/games', {
    data: {
      patternId: 'house-40',
      players: [{ name: 'Me', styleId: 'tweener', hand: 'right', ballId: 'hybrid-benchmark', bumpers: false, isMe: true }],
    },
  });
  const id = (await res.json()).id as string;
  const strike = { standing: [], placements: [], gutter: false, track: [] };
  for (let seq = 0; seq < strikes; seq++) {
    const r = await page.request.post(`/api/games/${id}/rolls`, { data: { seq, record: strike } });
    expect(r.ok()).toBe(true);
  }
  return id;
}

test('the honor board shows everyone’s records and honor scores, and a 300 makes a score card', async ({ page }) => {
  const errors = await openGame(page);
  await savedGame(page);

  await page.getByRole('button', { name: /Honor board/ }).click();
  await expect(page.locator('.record-list').first()).toContainText('300');
  await expect(page.locator('.honor-roll li').first()).toContainText('300 game');

  // From My stats: a picture of the perfect game.
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('button', { name: 'My stats' }).click();
  await page.getByRole('button', { name: /Share a score card of the 300 game/ }).click();
  const img = page.locator('img.score-card-img');
  await expect(img).toBeVisible({ timeout: 15_000 });
  await expect(img).toHaveAttribute('alt', /300 GAME/);
  // A real picture, sized for sharing.
  const size = await img.evaluate((i: HTMLImageElement) => [i.naturalWidth, i.naturalHeight]);
  expect(size[0]).toBe(1200);
  expect(size[1]).toBeGreaterThan(400);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download' }).click();
  expect((await download).suggestedFilename()).toBe('pinaction26-300-game.png');
  expect(errors).toEqual([]);
});

test('turn notifications: switching them on registers the service worker and this device with the server', async ({ page, context }) => {
  await context.grantPermissions(['notifications']);
  // A browser here can't reach a real push service: stand in for one.
  await page.addInitScript(() => {
    let sub: unknown = null;
    const fake = {
      endpoint: 'https://push.example.com/e2e-device',
      options: { applicationServerKey: null },
      toJSON: () => ({ endpoint: 'https://push.example.com/e2e-device', keys: { p256dh: 'BKey', auth: 'auth' } }),
      unsubscribe: async () => ((sub = null), true),
    };
    PushManager.prototype.subscribe = async function () {
      sub = fake;
      return fake as unknown as PushSubscription;
    };
    PushManager.prototype.getSubscription = async function () {
      return sub as PushSubscription | null;
    };
    // Headless browsers always report notifications as blocked.
    Object.defineProperty(Notification, 'permission', { get: () => 'granted' });
    Notification.requestPermission = async () => 'granted';
  });
  const errors = await openGame(page);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Turn on notifications' }).click();
  await expect(page.getByText('On for this device.')).toBeVisible({ timeout: 15_000 });
  expect(
    await page.evaluate(
      async () => !!(await navigator.serviceWorker.getRegistration('/'))?.active || !!(await navigator.serviceWorker.ready),
    ),
  ).toBe(true);
  expect((await (await page.request.get('/api/push')).json()).devices).toBe(1);

  await page.getByRole('button', { name: 'Turn off' }).click();
  await expect(page.getByRole('button', { name: 'Turn on notifications' })).toBeVisible();
  expect((await (await page.request.get('/api/push')).json()).devices).toBe(0);
  expect(errors).toEqual([]);
});

test('my bowler: a jersey with a name and number, kept with the account and worn on the approach', async ({ page }) => {
  const errors = await openGame(page);
  await page.getByRole('button', { name: /My bowler/ }).click();
  await expect(page.locator('canvas.look-preview')).toBeVisible();
  await page.getByRole('radio', { name: 'Hoops' }).click();
  await page.getByRole('button', { name: 'Main colour #3a86ff' }).click();
  await page.getByLabel('Name on the back').fill('ace');
  await page.getByLabel('Number on the back').fill('7');
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('button', { name: /^(Play|New game)$/ })).toBeVisible();
  const prefs = (await (await page.request.get('/api/me')).json()).user.preferences;
  expect(prefs.look).toMatchObject({ pattern: 'stripes', jersey: '#3a86ff', backName: 'ACE', number: 7 });

  // On another device (no local settings), it comes back from the account.
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.getByRole('button', { name: /My bowler/ }).click();
  await expect(page.getByLabel('Name on the back')).toHaveValue('ACE');
  await expect(page.getByRole('radio', { name: 'Hoops' })).toHaveAttribute('aria-checked', 'true');
  expect(errors).toEqual([]);
});
