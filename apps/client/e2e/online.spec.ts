import { expect, test, type Browser, type Page } from '@playwright/test';
import { bowl, openGame, SLOW, waitForFirstMark } from './helpers';

/** A second, separate bowler (own browser context, own sign-in). */
async function bowler(browser: Browser, name: string): Promise<Page> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await openGame(page, { user: `${name}-${Math.random().toString(36).slice(2, 7)}@test.local` });
  return page;
}

test('two bowlers play a live game from their own devices', async ({ page, browser }) => {
  test.slow(); // two browsers
  await openGame(page);
  await page.getByRole('button', { name: /Online/ }).click();
  await page.getByRole('button', { name: 'Create room' }).click();
  await expect(page.locator('.room-code')).toHaveText(/^[A-Z2-9]{5}$/, { timeout: 15_000 });
  const code = (await page.locator('.room-code').textContent())!.trim();
  expect(code).toMatch(/^[A-Z2-9]{5}$/);

  const guest = await bowler(browser, 'guest');
  await guest.getByRole('button', { name: /Online/ }).click();
  await guest.getByLabel('Room code').fill(code);
  await guest.getByRole('button', { name: 'Join' }).click();
  await expect(page.locator('.lobby .member')).toHaveCount(2);

  await page.getByRole('button', { name: 'Start game' }).click();
  // Both are in the game; the host bowls first, the guest waits.
  await expect(page.locator('button.bowl')).toHaveText('Bowl', { timeout: 20_000 });
  await expect(guest.locator('.prompt')).toContainText('Waiting for', { timeout: 20_000 });
  await expect(guest.locator('button.bowl')).toHaveCount(0);

  await bowl(page);
  // The guest sees the host's ball land on the scoreboard (replayed on their device).
  const hostFrame = guest.locator('.score-row').first().locator('.frame').first().locator('.ball');
  await expect(async () => {
    const t = ((await hostFrame.nth(0).textContent()) || '') + ((await hostFrame.nth(1).textContent()) || '');
    expect(t).toMatch(/^(X|-|[1-9])/);
  }).toPass({ timeout: SLOW ? 150_000 : 45_000 });
});

test('anyone can watch a live game in progress: they see the balls but cannot bowl', async ({ page, browser }) => {
  test.slow(); // three browsers
  await openGame(page);
  await page.getByRole('button', { name: /Online/ }).click();
  await page.getByRole('button', { name: 'Create room' }).click();
  await expect(page.locator('.room-code')).toHaveText(/^[A-Z2-9]{5}$/, { timeout: 15_000 });
  const code = (await page.locator('.room-code').textContent())!.trim();
  const guest = await bowler(browser, 'guest');
  await guest.getByRole('button', { name: /Online/ }).click();
  await guest.getByLabel('Room code').fill(code);
  await guest.getByRole('button', { name: 'Join' }).click();
  await expect(page.locator('.lobby .member')).toHaveCount(2);
  await page.getByRole('button', { name: 'Start game' }).click();
  await expect(page.locator('button.bowl')).toHaveText('Bowl', { timeout: 20_000 });

  // A third person finds it in the list and watches.
  const fan = await bowler(browser, 'fan');
  await fan.getByRole('button', { name: /Online/ }).click();
  const row = fan.locator('.watch-list li').filter({ hasText: `Room ${code}` });
  await expect(row).toBeVisible({ timeout: 15_000 });
  await row.getByRole('button', { name: 'Watch' }).click();
  await expect(fan.locator('.prompt')).toContainText('Watching', { timeout: 20_000 });
  await expect(fan.locator('button.bowl')).toHaveCount(0);
  await expect(fan.locator('.score-row')).toHaveCount(2);
  // The bowlers see someone is watching.
  await expect(page.locator('.watchers-chip')).toHaveText(/1/, { timeout: 15_000 });

  await bowl(page);
  const hostFrame = fan.locator('.score-row').first().locator('.frame').first().locator('.ball');
  await expect(async () => {
    const t = ((await hostFrame.nth(0).textContent()) || '') + ((await hostFrame.nth(1).textContent()) || '');
    expect(t).toMatch(/^(X|-|[1-9])/);
  }).toPass({ timeout: SLOW ? 150_000 : 45_000 });
  // Still can't bowl, whoever is up.
  await expect(fan.locator('button.bowl')).toHaveCount(0);

  // Stop watching from the menu.
  await fan.locator('button[title="Quit to menu"]').click();
  await expect(fan.getByRole('button', { name: 'Back to watching' })).toBeVisible();
  await fan.getByRole('button', { name: /Online/ }).click();
  await fan.getByRole('button', { name: 'Stop watching' }).click();
  await expect(page.locator('.watchers-chip')).toHaveCount(0, { timeout: 15_000 });
});

test('a duel: challenge someone and bowl your game', async ({ page, browser }) => {
  const rival = await bowler(browser, 'rival');
  await rival.goto('/'); // make sure the rival has signed in once (so they can be challenged)
  await openGame(page);
  await page.getByRole('button', { name: /Online/ }).click();
  await page.getByRole('tab', { name: 'Duels' }).click();
  const options = page.getByLabel('Opponent').locator('option');
  await expect(options.nth(1)).toBeAttached();
  await page.getByLabel('Opponent').selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Send challenge' }).click();
  await expect(page.getByText('Challenge sent')).toBeVisible();
  await page.getByRole('button', { name: 'Bowl your game' }).first().click();
  await expect(page.locator('.score-row')).toHaveCount(1);
  await bowl(page);
  await expect(page.locator('.save-chip')).toHaveText('Saved', { timeout: SLOW ? 150_000 : 45_000 });
});

test('start a league, see standings, and bowl a league game', async ({ page }) => {
  await openGame(page);
  await page.getByRole('button', { name: /Online/ }).click();
  await page.getByRole('tab', { name: 'Leagues' }).click();
  await page.getByRole('button', { name: 'Start a league' }).click();
  await page.getByLabel('Name', { exact: true }).fill('E2E Mixed');
  await page.getByLabel('Games a week').fill('1');
  await page.getByRole('button', { name: 'Create league' }).click();
  await expect(page.locator('.league-view h3')).toHaveText('E2E Mixed');
  await expect(page.locator('.league-view')).toContainText('Week 1 of 10');
  await expect(page.locator('.league-table tbody tr')).toHaveCount(1);
  await page.getByRole('button', { name: 'Bowl game 1 of 1' }).click();
  await bowl(page);
  await waitForFirstMark(page);
});

test('a tournament: sign up, start, and the bracket shows the match', async ({ page, browser }) => {
  test.slow(); // two browsers
  await openGame(page);
  await page.getByRole('button', { name: /Online/ }).click();
  await page.getByRole('tab', { name: 'Tournaments' }).click();
  const name = `E2E Open ${Math.random().toString(36).slice(2, 6)}`;
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByRole('button', { name: 'Create tournament' }).click();
  await expect(page.locator('.tournament-view h3')).toHaveText(name);
  await expect(page.getByRole('button', { name: 'Start the tournament' })).toBeDisabled();

  const rival = await bowler(browser, 'rival');
  await rival.getByRole('button', { name: /Online/ }).click();
  await rival.getByRole('tab', { name: 'Tournaments' }).click();
  await rival.locator('.challenge-card', { hasText: name }).getByRole('button', { name: 'Sign up' }).click();
  await expect(rival.locator('.tournament-view .pairings li')).toHaveCount(2);

  await page.getByRole('button', { name: 'All tournaments' }).click();
  await page.locator('.challenge-card', { hasText: name }).getByRole('button', { name: 'Open' }).click();
  await page.getByRole('button', { name: 'Start the tournament' }).click();
  await expect(page.locator('.bracket-round h4')).toHaveText(['Final']);
  await expect(page.locator('.bracket-match.mine')).toHaveCount(1);
  await expect(page.getByRole('button', { name: /Bowl your match vs/ })).toBeVisible();
});

test('the organiser settles a stalled match with a walkover; the menu shows games to bowl', async ({ page, browser }) => {
  test.slow(); // two browsers
  await openGame(page);
  await page.getByRole('button', { name: /Online/ }).click();
  await page.getByRole('tab', { name: 'Tournaments' }).click();
  const name = `Walk ${Math.random().toString(36).slice(2, 6)}`;
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByRole('button', { name: 'Create tournament' }).click();
  await expect(page.locator('.tournament-view h3')).toHaveText(name);

  const rival = await bowler(browser, 'rival');
  await rival.getByRole('button', { name: /Online/ }).click();
  await rival.getByRole('tab', { name: 'Tournaments' }).click();
  await rival.locator('.challenge-card', { hasText: name }).getByRole('button', { name: 'Sign up' }).click();
  await expect(rival.getByRole('button', { name: 'Drop out' })).toBeVisible();

  await page.getByRole('button', { name: 'All tournaments' }).click();
  await page.locator('.challenge-card', { hasText: name }).getByRole('button', { name: 'Open' }).click();
  await page.getByRole('button', { name: 'Start the tournament' }).click();

  // The rival now has a match waiting: the menu says so.
  await rival.getByRole('button', { name: 'All tournaments' }).click();
  await rival.getByRole('button', { name: 'Back' }).click();
  await expect(rival.locator('.badge.todo')).toHaveText('1 to bowl');
  // Non-organisers get no walkover buttons.
  await rival.getByRole('button', { name: /Online/ }).click();
  await rival.getByRole('tab', { name: 'Tournaments' }).click();
  await rival.locator('.challenge-card', { hasText: name }).getByRole('button', { name: 'Open' }).click();
  await expect(rival.locator('.bracket')).toBeVisible();
  await expect(rival.locator('.walkover')).toHaveCount(0);

  const rivalName = (await page.locator('.bracket-match .bracket-line').nth(1).locator('.bracket-name').textContent())!;
  page.once('dialog', (d) => void d.accept());
  await page.locator('.walkover').getByRole('button', { name: rivalName }).click();
  await expect(page.locator('.champion')).toContainText(rivalName);
  await expect(page.locator('.walkover')).toHaveCount(0);
});

test('online games use your career arsenal (spare ball included), or your Play bowler', async ({ page }) => {
  test.slow(); // career, league and a game
  await openGame(page);
  await page.getByRole('button', { name: /Career/ }).click();
  await page.getByRole('button', { name: 'Start career' }).click();
  await expect(page.locator('.money')).toBeVisible();
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('button', { name: /Online/ }).click();
  await expect(page.getByRole('button', { name: 'My career bowler' })).toHaveClass(/on/);
  await expect(page.locator('.online-bowler')).toContainText('House Ball');
  // The Play bowler's bag (one ball by default) instead, and back.
  await page.getByRole('button', { name: 'My Play bowler' }).click();
  await expect(page.locator('.online-bowler')).not.toContainText('House Ball');
  await page.getByRole('button', { name: 'My career bowler' }).click();
  await page.getByRole('tab', { name: 'Leagues' }).click();
  await page.getByRole('button', { name: 'Start a league' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Arsenal League');
  await page.getByLabel('Games a week').fill('1');
  await page.getByRole('button', { name: 'Create league' }).click();
  await page.getByRole('button', { name: 'Bowl game 1 of 1' }).click();
  // Both career balls are in the bag: switch to the plastic spare ball.
  await expect(page.locator('.ball-picker button')).toHaveCount(2);
  await page.locator('.ball-picker button', { hasText: 'House Ball' }).click();
  await expect(page.locator('.release')).toContainText('House Ball');
});

test('a stepladder tournament: qualifying table, then the final', async ({ page, browser }) => {
  test.slow(); // two browsers
  await openGame(page);
  await page.getByRole('button', { name: /Online/ }).click();
  await page.getByRole('tab', { name: 'Tournaments' }).click();
  const name = `E2E Ladder ${Math.random().toString(36).slice(2, 6)}`;
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByLabel('Tournament format').selectOption('stepladder');
  await page.getByRole('button', { name: 'Create tournament' }).click();
  await expect(page.locator('.tournament-view')).toContainText('stepladder');

  const rival = await bowler(browser, 'rival');
  await rival.getByRole('button', { name: /Online/ }).click();
  await rival.getByRole('tab', { name: 'Tournaments' }).click();
  await rival.locator('.challenge-card', { hasText: name }).getByRole('button', { name: 'Sign up' }).click();
  await page.getByRole('button', { name: 'All tournaments' }).click();
  await page.locator('.challenge-card', { hasText: name }).getByRole('button', { name: 'Open' }).click();
  await page.getByRole('button', { name: 'Start the tournament' }).click();
  await expect(page.locator('.qualifying tbody tr')).toHaveCount(2);
  await expect(page.locator('.qualifying')).toContainText('to bowl');
  await expect(page.getByRole('button', { name: 'Bowl your qualifying game' })).toBeVisible();

  // The rival bowls a qualifying game (saved through the API, to keep the test quick).
  const tid = (await (await rival.request.get('/api/tournaments')).json()).tournaments.find((t: { name: string }) => t.name === name).id;
  const q = (await (await rival.request.get(`/api/tournaments/${tid}`)).json()).tournament.myQualifier;
  const g = (
    await (
      await rival.request.post(`/api/tournaments/${tid}/matches/${q.matchId}/game`, {
        data: { styleId: 'tweener', hand: 'right', ballId: 'hybrid-benchmark' },
      })
    ).json()
  ).id;
  const strike = { standing: [], placements: [], gutter: false, track: [] };
  for (let seq = 0; seq < 12; seq++) await rival.request.post(`/api/games/${g}/rolls`, { data: { seq, record: strike } });

  // The organiser closes qualifying: one qualifier, so they're the champion.
  page.once('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: 'All tournaments' }).click();
  await page.locator('.challenge-card', { hasText: name }).getByRole('button', { name: 'Open' }).click();
  await expect(page.locator('.qualifying tbody tr').first()).toContainText('300');
  await page.getByRole('button', { name: 'Close qualifying now' }).click();
  await expect(page.locator('.champion')).toBeVisible();
  await expect(page.locator('.qualifying')).toContainText('did not bowl');
});

test('a team league: start a team, a friend joins it, and the team standings show', async ({ page, browser }) => {
  test.slow(); // two browsers
  await openGame(page);
  await page.getByRole('button', { name: /Online/ }).click();
  await page.getByRole('tab', { name: 'Leagues' }).click();
  await page.getByRole('button', { name: 'Start a league' }).click();
  const name = `E2E Teams ${Math.random().toString(36).slice(2, 6)}`;
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByLabel('League teams').selectOption('2');
  await page.getByLabel("Your team's name").fill('Pin Pals');
  await page.getByLabel('Games a week').fill('1');
  await page.getByRole('button', { name: 'Create league' }).click();
  await expect(page.locator('.league-teams')).toContainText('Pin Pals');

  const friend = await bowler(browser, 'friend');
  await friend.getByRole('button', { name: /Online/ }).click();
  await friend.getByRole('tab', { name: 'Leagues' }).click();
  await friend.locator('.challenge-card', { hasText: name }).getByRole('button', { name: 'Join' }).click();
  await friend.getByRole('button', { name: 'Join Pin Pals' }).click();
  // Both on the team now.
  await expect(friend.locator('.league-teams tbody tr').first()).toContainText(/, Friend/);
  await expect(friend.locator('.league-teams tr.you')).toContainText('Pin Pals');
  await friend.getByRole('button', { name: 'Bowl game 1 of 1' }).click();
  await bowl(friend);
  await waitForFirstMark(friend);
});
