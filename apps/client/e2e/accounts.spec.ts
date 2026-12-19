import { expect, test, type Page } from '@playwright/test';
import { bowl, openGame, SLOW, startGame, waitForFirstMark } from './helpers';

/** The signed-in user's games, straight from the server. */
async function serverGames(page: Page, status?: string) {
  const res = await page.request.get(`/api/games${status ? `?status=${status}` : ''}`);
  expect(res.ok()).toBe(true);
  return (await res.json()).games as { id: string; status: string }[];
}

async function serverRolls(page: Page, id: string) {
  return ((await (await page.request.get(`/api/games/${id}`)).json()).game.rolls as unknown[]).length;
}

test("a signed-in bowler's balls are saved to the server", async ({ page }) => {
  await openGame(page);
  await expect(page.locator('.account-bar')).toContainText('Signed in as');
  await startGame(page);
  await bowl(page);
  await waitForFirstMark(page);
  await expect(page.locator('.save-chip')).toHaveText('Saved');
  const games = await serverGames(page, 'in_progress');
  expect(games).toHaveLength(1);
  expect(await serverRolls(page, games[0].id)).toBe(1);
});

test('a game survives a reload and can be resumed', async ({ page }) => {
  await openGame(page);
  await startGame(page);
  await bowl(page);
  const mark = await waitForFirstMark(page);
  await page.reload();
  await page.getByRole('button', { name: /Resume game/ }).click();
  const balls = page.locator('.score-row').first().locator('.frame').first().locator('.ball');
  await expect(async () =>
    expect(((await balls.nth(0).textContent()) || '') + ((await balls.nth(1).textContent()) || '')).toBe(mark),
  ).toPass();
  // And play carries on.
  await expect(page.locator('button.bowl')).toHaveText('Bowl');
});

test('starting a new game abandons the unfinished one (after asking)', async ({ page }) => {
  await openGame(page);
  await startGame(page);
  await bowl(page);
  await waitForFirstMark(page);
  await expect(page.locator('.save-chip')).toHaveText('Saved');
  await page.getByTitle('Quit to menu').click();
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'New game' }).click();
  await page.getByRole('button', { name: 'Start game' }).click();
  await expect(async () => {
    const games = await serverGames(page);
    expect(games.map((g) => g.status).sort()).toEqual(['abandoned', 'in_progress']);
  }).toPass({ timeout: 20_000 });
});

test('balls bowled while the server is unreachable upload later', async ({ page }) => {
  await openGame(page);
  await startGame(page);
  await expect(page.locator('.save-chip')).toHaveText('Saved');
  await page.route('**/api/games/*/rolls', (r) => r.abort('internetdisconnected'));
  await bowl(page);
  await waitForFirstMark(page);
  await expect(page.locator('.save-chip')).toHaveText(/Not saved yet/);
  await page.unroute('**/api/games/*/rolls');
  // The queue retries in the background.
  await expect(page.locator('.save-chip')).toHaveText('Saved', { timeout: SLOW ? 60_000 : 30_000 });
  const games = await serverGames(page, 'in_progress');
  expect(await serverRolls(page, games[0].id)).toBe(1);
});

test('guests can play without signing in', async ({ page }) => {
  await page.route('**/api/**', (r) => r.fulfill({ status: 401, contentType: 'application/json', body: '{"error":"Not signed in"}' }));
  await openGame(page);
  await expect(page.locator('.account-bar')).toContainText('Playing as a guest');
  await expect(page.getByRole('button', { name: 'My stats' })).toHaveCount(0);
  await startGame(page);
  await bowl(page);
  await waitForFirstMark(page);
  await expect(page.locator('.save-chip')).toHaveCount(0);
});

test('history and stats screens', async ({ page }) => {
  await openGame(page);
  await startGame(page);
  await bowl(page);
  await waitForFirstMark(page);
  await expect(page.locator('.save-chip')).toHaveText('Saved');
  await page.getByTitle('Quit to menu').click();
  await page.getByRole('button', { name: 'History' }).click();
  await page.locator('.game-item').first().click();
  await expect(page.locator('.history-detail .score-row')).toHaveCount(1);
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('button', { name: 'My stats' }).click();
  await expect(page.getByText('Finish a game while signed in')).toBeVisible();
  await page.getByLabel('Display name').fill('Strike King');
  await page.getByRole('button', { name: 'Save name' }).click();
  await expect(page.getByRole('heading', { name: 'Strike King' })).toBeVisible();
});

test('honor scores: a 300 shows on My stats with the deeper numbers', async ({ page }) => {
  const user = `honor-${Math.random().toString(36).slice(2, 8)}@test.local`;
  await openGame(page, { user });
  // A perfect game saved through the API (as the game does, ball by ball).
  const headers = { 'x-dev-user': user };
  const game = await page.request.post('/api/games', {
    headers,
    data: {
      patternId: 'house-40',
      players: [{ name: 'Me', styleId: 'tweener', hand: 'right', ballId: 'hybrid-benchmark', bumpers: false, isMe: true }],
    },
  });
  const id = (await game.json()).id;
  for (let seq = 0; seq < 12; seq++) {
    const r = await page.request.post(`/api/games/${id}/rolls`, {
      headers,
      data: { seq, record: { standing: [], placements: [], gutter: false, track: [] } },
    });
    expect(r.ok()).toBe(true);
  }
  await page.getByRole('button', { name: 'My stats' }).click();
  await expect(page.locator('.honor.perfect')).toContainText('300 game');
  await expect(page.locator('.honor-list').last()).toContainText('First 250 game');
  await expect(page.locator('.stat', { hasText: 'Most strikes in a row' })).toContainText('12');
  await expect(page.locator('.stat', { hasText: 'Clean games' })).toContainText('1');
});

test('replays: watch a game again from History, and by a shared link', async ({ page, browser }) => {
  test.slow();
  const user = `replay-${Math.random().toString(36).slice(2, 8)}@test.local`;
  await openGame(page, { user });
  await startGame(page);
  await bowl(page);
  await bowl(page);
  await expect(page.locator('.save-chip')).toHaveText('Saved', { timeout: SLOW ? 150_000 : 45_000 });
  await page.getByTitle('Quit to menu').click();
  await page.getByRole('button', { name: 'History' }).click();
  await page.locator('.game-item').first().click();
  await page.getByRole('button', { name: /Watch replay/ }).click();
  // The two balls roll again, then the replay ends (the game is still in progress).
  await expect(page.locator('.prompt')).toContainText('End of the replay', { timeout: SLOW ? 200_000 : 60_000 });
  const firstFrame = page.locator('.score-row').first().locator('.frame').first().locator('.ball');
  expect(((await firstFrame.nth(0).textContent()) ?? '') + ((await firstFrame.nth(1).textContent()) ?? '')).toMatch(/^(X|-|[1-9])/);

  // Someone else opens the link.
  await page.getByTitle('Quit to menu').click();
  await page.getByRole('button', { name: 'History' }).click();
  await page.locator('.game-item').first().click();
  const id = await page.evaluate(async () => {
    const r = await fetch('/api/games?limit=1');
    return (await r.json()).games[0].id as string;
  });
  const ctx = await browser.newContext();
  const friend = await ctx.newPage();
  await openGame(friend, { user: `friend-${Math.random().toString(36).slice(2, 8)}@test.local` });
  await friend.goto(`/#replay=${id}`);
  await expect(friend.locator('.prompt')).toContainText(/Replay|End of the replay/, { timeout: SLOW ? 120_000 : 40_000 });
});
