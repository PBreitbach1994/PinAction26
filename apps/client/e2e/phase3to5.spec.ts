import { expect, test } from '@playwright/test';
import { bowl, openGame, SLOW } from './helpers';
import pg from 'pg';

test('the ball wall shows real balls with their published specs', async ({ page }) => {
  await openGame(page);
  await page.getByRole('button', { name: /Ball wall/ }).click();
  await page.getByLabel('Brand').selectOption('Storm');
  await page.getByLabel('Search balls').fill('ion max');
  await expect(page.getByText('2 balls', { exact: true })).toBeVisible(); // Ion Max and Ion Max Pearl
  await page.getByRole('button', { name: /Ion Max(?! Pearl)/ }).click();
  const card = page.locator('.ball-card.open');
  await expect(card).toContainText('2.470');
  await expect(card).toContainText('0.055');
  await expect(card.getByRole('link', { name: 'Specs source' })).toHaveAttribute('href', /^https:\/\//);
});

test('a bowler can carry two balls and switch between them', async ({ page }) => {
  await openGame(page);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.getByRole('button', { name: '+ Add a ball' }).click();
  await page.getByLabel('Coverstock').selectOption('plastic');
  await page.locator('.ball-card-head').first().click();
  await page.getByRole('button', { name: 'Add to bag' }).click();
  await expect(page.locator('.bag-ball')).toHaveCount(2);
  await page.getByLabel('Lane', { exact: true }).selectOption('7');
  await page.getByRole('button', { name: 'Start game' }).click();
  const picker = page.locator('.ball-picker button');
  await expect(picker).toHaveCount(2);
  await picker.nth(1).click();
  await expect(picker.nth(1)).toHaveClass(/on/);
  await bowl(page);
  await expect(page.locator('.panel.shot')).toContainText('mph', { timeout: SLOW ? 150_000 : 45_000 });
});

test('a challenge racks its leave and keeps score', async ({ page }) => {
  await openGame(page);
  await page.getByRole('button', { name: /Challenges/ }).click();
  await expect(page.locator('.challenge-card').first()).toContainText('Today');
  await page.locator('.challenge-card', { hasText: 'Corner pins' }).getByRole('button', { name: 'Play' }).click();
  await expect(page.locator('.challenge-board')).toContainText('of 10');
  await bowl(page);
  const first = page.locator('.challenge-board .frame').first().locator('.frame-total');
  await expect(first).toHaveText(/^(\+1|·)$/, { timeout: SLOW ? 150_000 : 45_000 });
});

test('career: start, enter league night, bowl the first ball of game 1', async ({ page }) => {
  await openGame(page);
  await page.getByRole('button', { name: /Career/ }).click();
  await page.getByRole('button', { name: 'Start career' }).click();
  await expect(page.locator('.money')).toHaveText('$150');
  await page.getByRole('tab', { name: 'Season' }).click();
  await page.locator('.challenge-card', { hasText: 'Tuesday League Night' }).getByRole('button', { name: /Enter/ }).click();
  await expect(page.locator('.active-event')).toContainText('game 1 of 3');
  await page.getByRole('button', { name: 'Bowl game 1' }).click();
  await expect(page.locator('.score-row')).toHaveCount(1);
  // The career bag (house plastic and the benchmark hybrid) is available.
  await expect(page.locator('.ball-picker button')).toHaveCount(2);
  await bowl(page);
  await expect(page.locator('.save-chip')).toHaveText('Saved', { timeout: SLOW ? 150_000 : 45_000 });
  await page.getByTitle('Quit to menu').click();
  await page.getByRole('button', { name: /Career/ }).click();
  await expect(page.getByRole('button', { name: 'Continue game' })).toBeVisible();
});

test('career pro shop sells balls for prize money', async ({ page }) => {
  await openGame(page);
  await page.getByRole('button', { name: /Career/ }).click();
  await page.getByRole('button', { name: 'Start career' }).click();
  await page.getByRole('tab', { name: 'Bag & pro shop' }).click();
  await page.getByRole('button', { name: 'Visit the pro shop' }).click();
  await page.getByLabel('Sort').selectOption('price');
  await page.locator('.ball-card-head').first().click();
  await page.getByRole('button', { name: /Buy for \$/ }).click();
  // Choose the layout before paying.
  await page.getByLabel('Drilling').selectOption('skid-snap');
  await page.getByRole('button', { name: /Drill and buy for \$/ }).click();
  await expect(page.getByText(/^Bought the /)).toBeVisible();
  await expect(page.locator('.owned-ball')).toHaveCount(3);
  // The new ball is drilled the way it was chosen.
  await expect(page.locator('.owned-ball').last()).toContainText('70° x 4"');
  // Each ball shows its condition (games on the surface, oil soaked), and can be de-oiled.
  await expect(page.locator('.owned-ball').last()).toContainText('0 games on this surface · 0% oil soaked');
});

test('admins see whether Cloudflare sync is on', async ({ page }) => {
  await openGame(page, { user: 'admin@test.local' });
  await page.getByRole('button', { name: 'Admin: updates & player list' }).click();
  await expect(page.getByText('Cloudflare sync is off')).toBeVisible();
});

test('career with your own numbers: saved, thrown with, checked by the server; the meter shows power', async ({ page }) => {
  test.slow();
  const throws: { revRpm: number; axisTiltDeg: number; axisRotationDeg: number }[] = [];
  const replies: { verified: boolean; corrected: boolean }[] = [];
  page.on('request', (r) => {
    if (/\/rolls$/.test(r.url()) && r.method() === 'POST') throws.push(r.postDataJSON().throw);
  });
  page.on('response', async (r) => {
    if (/\/rolls$/.test(r.url()) && r.request().method() === 'POST') replies.push(await r.json());
  });
  const errors = await openGame(page);
  await page.getByRole('button', { name: /Career/ }).click();
  await page.getByRole('button', { name: 'Start career' }).click();
  // A real sensor session: 17.2 mph, 405 rpm, 18° tilt, 60° rotation.
  await page.getByLabel('Use my own numbers').check();
  await page.getByLabel('Release speed (mph)').fill('17.2');
  await page.getByLabel('Rev rate (rpm)').fill('405');
  await page.getByLabel('Axis tilt (°)').fill('18');
  await page.getByLabel('Axis rotation (°)').fill('60');
  await page.getByRole('button', { name: 'Save my numbers' }).click();
  await expect(page.getByText('Saved your numbers.')).toBeVisible();
  await expect(page.locator('.career')).toContainText('Now: 405 rpm, tilt 18°, rotation 60°');

  await page.getByRole('tab', { name: 'Season' }).click();
  await page.locator('.challenge-card', { hasText: 'Tuesday League Night' }).getByRole('button', { name: /Enter/ }).click();
  await page.getByRole('button', { name: 'Bowl game 1' }).click();
  await expect(page.locator('.release')).toContainText('405 rpm · tilt 18° · rotation 60°');

  // The meter shows the power (and its speed) while you swing.
  const button = page.locator('button.bowl');
  await expect(button).toHaveText('Bowl', { timeout: SLOW ? 60_000 : 20_000 });
  await button.dispatchEvent('pointerdown');
  await expect(page.locator('.meter-readout')).toHaveText(/^Power \d+% · \d+\.\d mph$/);
  const first = await page.locator('.meter-readout').textContent();
  await expect.poll(() => page.locator('.meter-readout').textContent(), { timeout: 5_000 }).not.toBe(first); // rising
  // Set the power once it's past 40% (so there's time to check it before the swing ends by itself).
  const percent = async () => Number(/(\d+)%/.exec((await page.locator('.meter-readout').textContent()) ?? '')?.[1] ?? 0);
  await expect.poll(percent, { timeout: 5_000, intervals: [20] }).toBeGreaterThanOrEqual(40);
  await button.dispatchEvent('pointerdown');
  const set = await page.locator('.meter-readout').textContent();
  await page.waitForTimeout(150);
  expect(await page.locator('.meter-readout').textContent()).toBe(set); // locked in
  await button.dispatchEvent('pointerdown');

  await expect.poll(() => replies.length, { timeout: SLOW ? 150_000 : 45_000 }).toBe(1);
  expect(throws[0]).toMatchObject({ axisTiltDeg: 18, axisRotationDeg: 60 });
  expect(replies[0]).toMatchObject({ verified: true, corrected: false });
  expect(errors).toEqual([]);
});

test('test drive: compare balls on the same shot, in a worker, with a top-down path chart', async ({ page }) => {
  const errors = await openGame(page);
  await page.getByRole('button', { name: /Ball wall/ }).click();
  await page.getByLabel('Sort').selectOption('hook');
  for (const i of [0, 4]) {
    await page.locator('.ball-card-head').nth(i).click();
    await page.getByRole('button', { name: 'Add to test drive' }).click();
  }
  await page.getByRole('button', { name: 'Test drive (2)' }).click();
  await expect(page.locator('.test-drive-table tbody tr')).toHaveCount(2, { timeout: SLOW ? 120_000 : 30_000 });
  await expect(page.locator('.test-drive-table tbody tr').first()).toContainText(/@ \d+ ft/);
  await expect(page.locator('canvas.test-drive-lane')).toBeVisible();
  // Another pattern reruns it.
  await page.getByLabel('Test drive oil pattern').selectOption({ index: 3 });
  await expect(page.locator('.test-drive-table tbody tr')).toHaveCount(2, { timeout: SLOW ? 120_000 : 30_000 });
  expect(errors).toEqual([]);
});

test('career progress and a major: level progress, the career path, and a stepladder final after qualifying', async ({ page }) => {
  test.slow();
  const user = `major-${Math.random().toString(36).slice(2, 8)}@test.local`;
  await openGame(page, { user });
  await page.getByRole('button', { name: /Career/ }).click();
  await page.getByRole('button', { name: 'Start career' }).click();
  await expect(page.locator('.level-progress')).toContainText(/Level 1.*to level 2/);
  // Tours: Amateur open; Regional opens at level 6; the season starts at week 1.
  await expect(page.locator('.career-path li.open')).toHaveCount(1);
  await expect(page.locator('.career-path')).toContainText('Reach level 6 for the Regional Tour');
  await expect(page.locator('.career-head')).toContainText('Season 1 · week 1 of 16');

  // Jump ahead to level 7 (the database directly: playing there would take hours).
  const db = new pg.Client({
    connectionString: (process.env.TEST_DATABASE_URL ?? 'postgres://pinaction:test@localhost:5432/postgres').replace(
      /\/[^/]*$/,
      '/pinaction_e2e',
    ),
  });
  await db.connect();
  await db.query(
    `update careers set state = jsonb_set(jsonb_set(jsonb_set(state, '{level}', '7'), '{money}', '5000'), '{season,week}', '10')
      where user_id = (select id from users where email = $1)`,
    [user],
  );
  await db.end();
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('button', { name: /Career/ }).click();
  // Level 7: the Regional Tour is open now; it's week 10, the State Championships.
  await expect(page.locator('.career-path li.open')).toHaveCount(2);
  await expect(page.locator('.career-head')).toContainText('week 10 of 16');

  await page.getByRole('tab', { name: 'Season' }).click();
  await page.locator('.challenge-card', { hasText: 'State Championships' }).getByRole('button', { name: /Enter/ }).click();
  await expect(page.locator('.active-event')).toContainText('qualifying game 1 of 4');
  // Four perfect qualifying games (saved through the API to keep the test quick).
  const strike = { standing: [], placements: [], gutter: false, track: [] };
  for (let g = 0; g < 4; g++) {
    const id = (await (await page.request.post('/api/career/entry/game')).json()).id;
    for (let seq = 0; seq < 12; seq++)
      expect((await page.request.post(`/api/games/${id}/rolls`, { data: { seq, record: strike } })).ok()).toBe(true);
  }
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('button', { name: /Career/ }).click();
  await expect(page.locator('.active-event')).toContainText('stepladder final');
  await expect(page.locator('.ladder .ladder-match')).toHaveCount(4);
  await expect(page.locator('.ladder .ladder-match').last()).toContainText('Title match');
  await expect(page.getByRole('button', { name: /Bowl your stepladder match v / })).toBeVisible();
});

test('career contracts: offers once noticed, sign one, wear their colours, and their balls cost less', async ({ page }) => {
  const user = `sponsor-${Math.random().toString(36).slice(2, 8)}@test.local`;
  const errors = await openGame(page, { user });
  await page.getByRole('button', { name: /Career/ }).click();
  await page.getByRole('button', { name: 'Start career' }).click();
  await page.getByRole('tab', { name: 'Sponsor' }).click();
  await expect(page.locator('.contracts')).toContainText('No offers yet');

  const db = new pg.Client({
    connectionString: (process.env.TEST_DATABASE_URL ?? 'postgres://pinaction:test@localhost:5432/postgres').replace(
      /\/[^/]*$/,
      '/pinaction_e2e',
    ),
  });
  await db.connect();
  await db.query(`update careers set state = jsonb_set(state, '{level}', '3') where user_id = (select id from users where email = $1)`, [
    user,
  ]);
  await db.end();
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('button', { name: /Career/ }).click();
  await page.getByRole('tab', { name: 'Sponsor' }).click();
  const sign = page.getByRole('button', { name: /^Sign with / }).first();
  const brand = ((await sign.textContent()) ?? '').replace('Sign with ', '');
  await sign.click();
  await expect(page.getByText('Signed!')).toBeVisible();
  await expect(page.locator('.contract-card')).toContainText(`${brand}`);
  await expect(page.locator('.contract-card')).toContainText('Pro Shop / Advisory Staff');
  await expect(page.locator('.career-head')).toContainText('staff credit');
  await page.getByRole('button', { name: 'Wear their colours' }).click();

  await page.getByRole('tab', { name: 'Bag & pro shop' }).click();
  // Exclusive: the starter balls (not theirs) can't be thrown in events now.
  await expect(page.locator('.owned-ball .badge.off')).toHaveCount(2);
  await page.getByRole('button', { name: 'Visit the pro shop' }).click();
  await page.getByLabel('Brand').selectOption(brand);
  await page.locator('.ball-card-head').first().click();
  await expect(page.getByRole('button', { name: /sponsor price, was \$/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test('career shoes: rental to start, buy shoes from the shoe wall, add a sole', async ({ page }) => {
  const user = `shoes-${Math.random().toString(36).slice(2, 8)}@test.local`;
  const errors = await openGame(page, { user });
  await page.getByRole('button', { name: /Career/ }).click();
  await page.getByRole('button', { name: 'Start career' }).click();
  await expect(page.locator('.career-head')).toBeVisible();
  const db = new pg.Client({
    connectionString: (process.env.TEST_DATABASE_URL ?? 'postgres://pinaction:test@localhost:5432/postgres').replace(
      /\/[^/]*$/,
      '/pinaction_e2e',
    ),
  });
  await db.connect();
  await db.query(`update careers set state = jsonb_set(state, '{money}', '1000') where user_id = (select id from users where email = $1)`, [
    user,
  ]);
  await db.end();
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('button', { name: /Career/ }).click();
  await page.getByRole('tab', { name: 'Bag & pro shop' }).click();
  await expect(page.locator('.owned-shoe')).toContainText('Rental shoes');
  await page.getByRole('button', { name: 'Shoe wall' }).click();
  await page
    .locator('.shoe-wall .challenge-card', { hasText: 'SST 8 Pro' })
    .getByRole('button', { name: /Buy for/ })
    .click();
  await expect(page.locator('.owned-shoe', { hasText: 'SST 8 Pro' })).toContainText('wearing');
  await page.getByLabel('Buy a sole or heel for the SST 8 Pro').selectOption('sst-s10');
  await expect(page.locator('.owned-shoe', { hasText: 'SST 8 Pro' })).toContainText('SST S10');
  expect(errors).toEqual([]);
});
