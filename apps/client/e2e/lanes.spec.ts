import { expect, test, type Page } from '@playwright/test';
import pg from 'pg';
import { bowl, openGame, SLOW } from './helpers';

const DB = (process.env.TEST_DATABASE_URL ?? 'postgres://pinaction:test@localhost:5432/postgres').replace(/\/[^/]*$/, '/pinaction_e2e');
test.use({ actionTimeout: SLOW ? 60_000 : 15_000 });
const SHOTS = process.env.SHOTS; // a folder: also save screenshots (not in CI)
const WAIT = { timeout: SLOW ? 150_000 : 45_000 };

interface Reply {
  verified: boolean;
  corrected: boolean;
}
function rolls(page: Page): Reply[] {
  const replies: Reply[] = [];
  page.on('response', async (r) => {
    if (/\/rolls$/.test(r.url()) && r.request().method() === 'POST') replies.push(await r.json());
  });
  return replies;
}
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${test.info().project.name}-${name}.png` });
};
/** Bowls until the bowler is up on a lane matching `lane`. */
async function bowlTo(page: Page, lane: RegExp, replies: Reply[]) {
  for (let i = replies.length + 1; i <= 4; i++) {
    await bowl(page);
    await expect.poll(() => replies.length, WAIT).toBe(i);
    await expect(page.locator('button.bowl')).toHaveText('Bowl', WAIT);
    if (lane.test((await page.locator('.lane-now').textContent()) ?? '')) return;
  }
  throw new Error('never reached that lane');
}

test('league night: left lane then right, oil shared with other bowlers, and live standings', async ({ page }) => {
  test.slow();
  const replies = rolls(page);
  const errors = await openGame(page);
  await page.getByRole('button', { name: /Career/ }).click();
  await page.getByRole('button', { name: 'Start career' }).click();
  await page.getByRole('tab', { name: 'Season' }).click();
  await page.locator('.challenge-card', { hasText: 'Tuesday League Night' }).getByRole('button', { name: /Enter/ }).click();
  await page.getByRole('button', { name: 'Bowl game 1' }).click();
  await expect(page.locator('.lane-now')).toHaveText(/Left lane \d+/);
  const strip = page.getByRole('button', { name: 'Standings' });
  await expect(strip).toContainText(/\d+(st|nd|rd|th) of \d+/);
  await page.waitForTimeout(1500);
  await shot(page, 'left');
  // My aim on the left lane, moved from the usual.
  await page.getByRole('button', { name: 'Laydown left' }).click();
  const stand = page
    .locator('.aim-grid')
    .getByText(/^board /)
    .first();
  const left = await stand.textContent();
  await bowlTo(page, /Right lane \d+/, replies);
  await expect(stand).toHaveText(left!); // the right lane starts from the left lane's aim
  await page.waitForTimeout(2500);
  await shot(page, 'right');
  for (const r of replies) expect(r).toMatchObject({ verified: true, corrected: false });
  await expect(strip).not.toContainText('You 0');
  // One frame in: the full standings are frame for frame.
  await strip.click();
  await expect(page.getByRole('dialog', { name: 'Full standings' })).toContainText('after 1 frame');
  await shot(page, 'standings');
  await strip.click();
  await page.getByTitle('Oil map').click();
  await expect(page.locator('.oil-maps figcaption')).toHaveText([/^Left lane \d+$/, /^Right lane \d+$/]);
  await expect(page.locator('.lane-traffic')).toContainText(/[456] bowlers on this pair/);
  await shot(page, 'oil');
  expect(errors).toEqual([]);
});

test("a TV final: the opponent's scoresheet beside mine, frame for frame", async ({ page }) => {
  test.slow();
  const user = `final-${Math.random().toString(36).slice(2)}@test.local`;
  const replies = rolls(page);
  const errors = await openGame(page, { user });
  await page.getByRole('button', { name: /Career/ }).click();
  await page.getByRole('button', { name: 'Start career' }).click();
  await expect(page.locator('.career-head')).toBeVisible();
  const db = new pg.Client({ connectionString: DB });
  await db.connect();
  await db.query(
    `update careers set state = jsonb_set(jsonb_set(jsonb_set(state, '{level}', '7'), '{money}', '5000'), '{season,week}', '10')
      where user_id = (select id from users where email = $1)`,
    [user],
  );
  await db.end();
  expect((await page.request.post('/api/career/entry', { data: { eventId: 'state-champs' } })).status()).toBe(201);
  const strike = { standing: [], placements: [], gutter: false, track: [] };
  let id = '';
  for (;;) {
    id = (await (await page.request.post('/api/career/entry/game')).json()).id;
    const f = (await (await page.request.get(`/api/games/${id}/field`)).json()).field;
    if (f.kind === 'match') break;
    for (let seq = 0; seq < 12; seq++) await page.request.post(`/api/games/${id}/rolls`, { data: { seq, record: strike } });
  }
  await page.reload();
  await page.getByRole('button', { name: /Career/ }).click();
  await page.getByRole('button', { name: 'Continue game' }).click();
  const rival = page.locator('.score-row.rival');
  await expect(rival).toBeVisible();
  await expect(rival.locator('.ball').first()).toHaveText('');
  await bowlTo(page, /Right lane \d+/, replies);
  // Their first frame shows once mine is done, and not their second.
  await expect(rival.locator('.frame').nth(0).locator('.balls')).toHaveText(/[X\-/1-9]/);
  await expect(rival.locator('.frame').nth(1).locator('.balls')).toHaveText('');
  await expect(page.getByRole('status', { name: 'Match score' })).toContainText(/Title match.*(lead|leads|Tied)/);
  await shot(page, 'final');
  expect(errors).toEqual([]);
});
