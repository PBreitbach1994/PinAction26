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
