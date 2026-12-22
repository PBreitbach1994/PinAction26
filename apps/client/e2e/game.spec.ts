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

test("the server's replay of every ball matches what this browser showed", async ({ page }) => {
  test.slow();
  const replies: { verified: boolean; corrected: boolean; record: { standing: number[] } }[] = [];
  page.on('response', async (r) => {
    if (/\/api\/games\/[^/]+\/rolls$/.test(r.url()) && r.request().method() === 'POST') replies.push(await r.json());
  });
  const errors = await openGame(page);
  await page.getByRole('button', { name: /^(Play|New game)$/ }).click();
  // Lane 15: a wood lane with its own tilt and crown, so all the lane physics is in play.
  await page.getByLabel('Lane', { exact: true }).selectOption('15');
  await page.getByRole('button', { name: 'Start game' }).click();
  for (let ball = 1; ball <= 4; ball++) {
    await bowl(page);
    await expect.poll(() => replies.length, { timeout: SLOW ? 150_000 : 45_000 }).toBe(ball);
  }
  for (const r of replies) expect(r).toMatchObject({ verified: true, corrected: false });
  // The pins really were knocked down (this isn't comparing four gutter balls).
  expect(replies.some((r) => r.record.standing.length < 10)).toBe(true);
  await expect(page.locator('.notice')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("if the device's result ever differs, the server's wins and the game shows it", async ({ page }) => {
  test.slow();
  // Make this device "claim" a strike on its first ball (as a buggy or tampered device might).
  await page.route(/\/api\/games\/[^/]+\/rolls$/, async (route) => {
    const body = route.request().postDataJSON();
    if (body.seq === 0) body.record = { standing: [], placements: [], gutter: false, track: body.record.track };
    await route.continue({ postData: JSON.stringify(body) });
  });
  const saved: { corrected: boolean; record: { standing: number[] } }[] = [];
  page.on('response', async (r) => {
    if (/\/rolls$/.test(r.url()) && r.request().method() === 'POST') saved.push(await r.json());
  });
  const errors = await openGame(page);
  await page.getByRole('button', { name: /^(Play|New game)$/ }).click();
  await page.getByRole('button', { name: 'Start game' }).click();
  await bowl(page);
  await expect.poll(() => saved.length, { timeout: SLOW ? 150_000 : 45_000 }).toBe(1);
  const server = saved[0];
  if (server.record.standing.length === 0) {
    // The ball really was a strike: nothing to correct, nothing to show.
    expect(server.corrected).toBe(false);
  } else {
    expect(server.corrected).toBe(true);
    await expect(page.locator('.notice')).toContainText("server's result", { timeout: SLOW ? 60_000 : 20_000 });
    // The scoreboard shows the server's first ball, not a strike.
    const first = page.locator('.score-row').first().locator('.frame').first().locator('.ball').first();
    await expect(first).toHaveText(String(10 - server.record.standing.length).replace(/^0$/, '-'));
  }
  expect(errors).toEqual([]);
});

test("a bowler's own numbers: entered once, thrown with, and accepted by the server", async ({ page }) => {
  test.slow();
  const throws: { revRpm: number; axisTiltDeg: number; axisRotationDeg: number; speedMph: number }[] = [];
  const replies: { verified: boolean; corrected: boolean }[] = [];
  page.on('request', (r) => {
    if (/\/rolls$/.test(r.url()) && r.method() === 'POST') throws.push(r.postDataJSON().throw);
  });
  page.on('response', async (r) => {
    if (/\/rolls$/.test(r.url()) && r.request().method() === 'POST') replies.push(await r.json());
  });
  const errors = await openGame(page);
  await page.getByRole('button', { name: /^(Play|New game)$/ }).click();
  await page.getByLabel('Use my own numbers').check();
  // A real sensor session: 17.2 mph, 405 rpm, 18° tilt, 60° rotation.
  await page.getByLabel('Release speed (mph)').fill('17.2');
  await page.getByLabel('Rev rate (rpm)').fill('405');
  await page.getByLabel('Axis tilt (°)').fill('18');
  await page.getByLabel('Axis rotation (°)').fill('60');
  await page.getByLabel('Rev rate (rpm)').fill('2000');
  await expect(page.getByRole('button', { name: 'Start game' })).toBeDisabled();
  await page.getByLabel('Rev rate (rpm)').fill('405');
  await page.getByRole('button', { name: 'Start game' }).click();
  // No per-shot hook control: the release is shown instead.
  await expect(page.getByRole('button', { name: /hook/i })).toHaveCount(0);
  await expect(page.locator('.release')).toContainText('tilt 18° · rotation 60°');
  await bowl(page);
  await expect.poll(() => replies.length, { timeout: SLOW ? 150_000 : 45_000 }).toBe(1);
  expect(throws[0]).toMatchObject({ axisTiltDeg: 18, axisRotationDeg: 60 });
  expect(throws[0].revRpm).toBeLessThanOrEqual(405);
  expect(replies[0]).toMatchObject({ verified: true, corrected: false });
  expect(errors).toEqual([]);
});

test('every bowling center can be chosen and bowled in', async ({ page }) => {
  test.slow();
  const errors = await openGame(page, { quality: 'high' });
  // "Start a new game? Your unfinished game..." after the first one.
  page.on('dialog', (d) => void d.accept());
  for (const name of ['Maple Grove Lanes', 'Orbit Cosmic Bowl', "Starlite '72", 'Championship Arena', 'Neon Nights Bowl']) {
    await page.getByRole('button', { name: /^(Play|New game)$/ }).click();
    await page.getByLabel('Bowling center').selectOption({ label: name });
    await page.getByRole('button', { name: 'Start game' }).click();
    await expect(page.locator('button.bowl')).toHaveText('Bowl', { timeout: SLOW ? 60_000 : 20_000 });
    await page.getByTitle('Quit to menu').click();
  }
  // The choice is remembered.
  await page.reload();
  await page.getByRole('button', { name: /^(Play|New game)$/ }).click();
  await expect(page.getByLabel('Bowling center')).toHaveValue('neon-nights');
  expect(errors).toEqual([]);
});

test('your consistency from several shots: each throw varies, and the server accepts them', async ({ page }) => {
  test.slow();
  const throws: { speedMph: number; revRpm: number; axisTiltDeg: number; axisRotationDeg: number }[] = [];
  const replies: { verified: boolean; corrected: boolean }[] = [];
  page.on('request', (r) => {
    if (/\/rolls$/.test(r.url()) && r.method() === 'POST') throws.push(r.postDataJSON().throw);
  });
  page.on('response', async (r) => {
    if (/\/rolls$/.test(r.url()) && r.request().method() === 'POST') replies.push(await r.json());
  });
  const errors = await openGame(page);
  await page.getByRole('button', { name: /^(Play|New game)$/ }).click();
  await page.getByLabel('Use my own numbers').check();
  await page.getByRole('button', { name: /Work them out from several shots/ }).click();
  const shots = [
    [17.2, 405, 18, 60],
    [16.9, 419, 17, 38],
    [17.0, 410, 18, 50],
  ];
  const names = ['release speed', 'rev rate', 'axis tilt', 'axis rotation'];
  await page.getByRole('button', { name: '+ Another shot' }).click();
  for (const [i, shot] of shots.entries())
    for (const [k, v] of shot.entries()) await page.getByLabel(`Shot ${i + 1} ${names[k]}`).fill(String(v));
  await expect(page.locator('.shots-entry')).toContainText('From 3 shots: 17.03 mph, 411 rpm');
  await page.getByRole('button', { name: 'Use these numbers' }).click();
  await expect(page.getByLabel("I'm not the same every shot")).toBeChecked();
  await page.getByRole('button', { name: 'Start game' }).click();
  for (let ball = 1; ball <= 2; ball++) {
    await bowl(page);
    await expect.poll(() => replies.length, { timeout: SLOW ? 150_000 : 45_000 }).toBe(ball);
  }
  for (const r of replies) expect(r).toMatchObject({ verified: true, corrected: false });
  // Two throws with the same aim aren't identical.
  expect(throws[0].axisRotationDeg).not.toBe(throws[1].axisRotationDeg);
  expect(errors).toEqual([]);
});

test('a lane pair: alternate lanes each frame, each ball checked on its lane; the oil map shows both lanes', async ({ page }) => {
  test.slow();
  const replies: { verified: boolean; corrected: boolean }[] = [];
  page.on('response', async (r) => {
    if (/\/rolls$/.test(r.url()) && r.request().method() === 'POST') replies.push(await r.json());
  });
  const errors = await openGame(page);
  await page.getByRole('button', { name: /^(Play|New game)$/ }).click();
  await page.getByLabel('Lane', { exact: true }).selectOption('16');
  await page.getByLabel(/Bowl a lane pair \(15-16\)/).check();
  await page.getByRole('button', { name: 'Start game' }).click();
  await expect(page.locator('.lane-now')).toHaveText(' · Left lane 15');
  // Three balls span at least two frames, so at least one is on lane 16.
  for (let ball = 1; ball <= 3; ball++) {
    await bowl(page);
    await expect.poll(() => replies.length, { timeout: SLOW ? 150_000 : 45_000 }).toBe(ball);
  }
  for (const r of replies) expect(r).toMatchObject({ verified: true, corrected: false });
  await page.getByTitle('Oil map').click();
  await expect(page.locator('.oil-maps figcaption')).toHaveText(['Left lane 15', 'Right lane 16']);
  await expect(page.locator('canvas.oil-map')).toHaveCount(2);
  expect(errors).toEqual([]);
});

test('the spare coach: at a leave it gives the key pin, stance and target; then back to your strike stance', async ({ page }) => {
  test.slow();
  const errors = await openGame(page);
  await page.getByRole('button', { name: /^(Play|New game)$/ }).click();
  await page.getByLabel(/Bowl a lane pair/).uncheck();
  await page.getByRole('button', { name: 'Start game' }).click();
  // Bowl until there's a leave (a ball that isn't a strike).
  for (let i = 0; i < 6; i++) {
    await bowl(page);
    await expect(page.locator('button.bowl')).toHaveText('Bowl', { timeout: SLOW ? 150_000 : 45_000 });
    if ((await page.getByRole('button', { name: /Spare line/ }).count()) > 0) break;
  }
  const spare = page.getByRole('button', { name: /Spare line/ });
  test.skip((await spare.count()) === 0, 'six strikes in a row: no leave to coach');
  const strikeStance = await page.locator('.aim-row').first().locator('.aim-value').textContent();
  await spare.click();
  await expect(page.locator('.coach-tip')).toContainText(/(Single pin|Hit the \d+ pin|Split)/, { timeout: SLOW ? 120_000 : 30_000 });
  await expect(page.locator('.coach-tip')).toContainText(/Stand on board \d+, aim at board/);
  const spareStance = await page.locator('.aim-row').first().locator('.aim-value').textContent();
  // Bowl the spare; on the next frame's full rack, the coach puts you back where you stood for strikes.
  await bowl(page);
  await expect(page.locator('button.bowl')).toHaveText('Bowl', { timeout: SLOW ? 150_000 : 45_000 });
  if ((await page.getByRole('button', { name: /Find my line/ }).count()) > 0 && spareStance !== strikeStance) {
    await page.getByRole('button', { name: /Find my line/ }).click();
    await expect(page.locator('.coach-tip')).toContainText(/Back to your strike stance on board/, { timeout: SLOW ? 120_000 : 30_000 });
    await expect(page.locator('.aim-row').first().locator('.aim-value')).toHaveText(strikeStance!);
  }
  expect(errors).toEqual([]);
});

test('on a pair, a spare on one lane leaves your strike stance on the other alone', async ({ page }) => {
  test.slow();
  const errors = await openGame(page);
  await startGame(page);
  // Bowl until there's a leave (a ball that isn't a strike).
  // Aim well right of the pocket, so the first ball on the left lane leaves pins.
  const target = page.locator('.aim-row').nth(1).getByRole('button').last();
  for (let i = 0; i < 5; i++) await target.click();
  await bowl(page);
  await expect(page.locator('button.bowl')).toHaveText('Bowl', { timeout: SLOW ? 150_000 : 45_000 });
  const spare = page.getByRole('button', { name: /Spare line/ });
  await expect(spare).toBeVisible();
  const strikeStance = await page.locator('.aim-row').first().locator('.aim-value').textContent();
  await spare.click();
  await expect(page.locator('.coach-tip')).toContainText(/(Single pin|Hit the \d+ pin|Split)/, { timeout: SLOW ? 120_000 : 30_000 });
  await expect(page.locator('.coach-tip')).toContainText(/Stand on board \d+, aim at board/);
  await bowl(page);
  await expect(page.locator('button.bowl')).toHaveText('Bowl', { timeout: SLOW ? 150_000 : 45_000 });
  await expect(page.locator('.lane-now')).toContainText('Right lane');
  await expect(page.locator('.aim-row').first().locator('.aim-value')).toHaveText(strikeStance!);
  expect(errors).toEqual([]);
});

test('shoes and approaches: the slide shows in the game, and soles can be switched between shots', async ({ page }) => {
  const errors = await openGame(page);
  await page.getByRole('button', { name: /My bowler/ }).click();
  await page.getByLabel('Shoes', { exact: true }).selectOption('dexter-the-9');
  await page.getByRole('button', { name: 'Done' }).click();
  await startGame(page);
  const footing = page.locator('.footing');
  await expect(footing).toContainText(/Approaches: (very sticky|sticky|medium|slick|very slick)/);
  await expect(footing).toContainText('Dexter THE 9');
  await expect(footing).toContainText(/slide: (sticking|a little short|smooth|a little long|sliding too far)/);
  // The grippiest sole on any approach but the slickest sticks; the slickest on any but the stickiest slides long.
  await page.getByLabel('Slide sole').selectOption('the9-s1');
  await page.getByLabel('Heel').selectOption('dex-h1');
  await expect(footing).toContainText(/slide: (sticking|a little short)/);
  await page.getByLabel('Slide sole').selectOption('the9-s10');
  await page.getByLabel('Heel').selectOption('dex-h8');
  await expect(footing).toContainText(/slide: (sliding too far|a little long)/);
  await bowl(page);
  await waitForFirstMark(page);
  expect(errors).toEqual([]);
});
