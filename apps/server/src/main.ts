import { initPhysics } from '@pinaction/core';
import { buildApp } from './app';
import { cloudflareAuthenticator, devAuthenticator } from './auth';
import { loadConfig } from './config';
import { createPool, migrate } from './db';
import { workerReplayer } from './replayer';
import { CloudflareSync, cloudflareListClient, cloudflarePolicyClient } from './cloudflare';
import { leagueWeekNotices, Push } from './push';
import { Updates } from './updates';

async function main() {
  const config = loadConfig();
  // The physics engine: the server replays every throw (replayer.ts).
  await initPhysics();
  const pool = createPool(config.DATABASE_URL);

  // The database may still be starting (docker compose): retry for a while.
  for (let attempt = 1; ; attempt++) {
    try {
      const applied = await migrate(pool);
      if (applied.length) console.warn(`Applied migrations: ${applied.join(', ')}`);
      break;
    } catch (err) {
      if (attempt >= 30) throw err;
      console.warn(`Database not ready (${(err as Error).message}); retrying in 2s`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }

  const authenticate =
    config.AUTH_MODE === 'dev'
      ? devAuthenticator()
      : cloudflareAuthenticator({ teamDomain: config.CF_ACCESS_TEAM_DOMAIN, audiences: config.audiences });
  if (config.AUTH_MODE === 'dev') console.warn('AUTH_MODE=dev: anyone can sign in as anyone. Local development only.');
  else if (!config.signInConfigured)
    console.warn('Cloudflare Access is not configured (CF_ACCESS_TEAM_DOMAIN / CF_ACCESS_AUD). The game works, but nothing is saved.');

  if (config.PLAYER_LIST === 'on' && config.adminEmails.length === 0)
    console.warn('No ADMIN_EMAILS set: nobody can manage the player list until one is added.');
  const cloudflare = new CloudflareSync(
    pool,
    config.cloudflareSync === 'list'
      ? cloudflareListClient({ token: config.CF_API_TOKEN, accountId: config.CF_ACCOUNT_ID, listId: config.CF_ACCESS_LIST_ID })
      : config.cloudflareSync === 'policy'
        ? cloudflarePolicyClient({
            token: config.CF_API_TOKEN,
            accountId: config.CF_ACCOUNT_ID,
            policyId: config.CF_ACCESS_POLICY_ID || undefined,
            audiences: config.audiences,
          })
        : null,
    config.adminEmails,
  );
  if (cloudflare.enabled) {
    // Catch up on anything missed while the server was down, then every 10 minutes.
    void cloudflare.sync();
    setInterval(() => void cloudflare.sync(), 10 * 60_000).unref();
  }

  // Replays run on worker threads. Under tsx (development, browser tests) the
  // worker is the .ts file and inherits tsx's loader; in the container it is
  // the bundled dist/replay-worker.mjs.
  const fromSource = import.meta.url.endsWith('.ts');
  const replayer = workerReplayer({ workerUrl: new URL(fromSource ? './replayWorker.ts' : './replay-worker.mjs', import.meta.url) });

  // Turn notifications: send the outbox every few seconds; check for new league weeks every 10 minutes.
  const push = await new Push(pool, {
    subject: process.env.PUSH_SUBJECT || 'https://github.com/PBreitbach1994/PinAction26',
    log: (m) => console.warn(m),
  }).init();
  const tick = (f: () => Promise<unknown>, what: string) => () => void f().catch((e: Error) => console.warn(`${what}: ${e.message}`));
  setInterval(
    tick(() => push.flush(), 'Sending notifications'),
    5_000,
  ).unref();
  const leagueTick = tick(() => leagueWeekNotices(pool), 'League week notices');
  leagueTick();
  setInterval(leagueTick, 10 * 60_000).unref();

  const updates = new Updates({
    dir: config.DEPLOY_DIR || null,
    version: config.APP_VERSION,
    repo: config.UPDATE_REPO,
    githubToken: config.GITHUB_TOKEN || undefined,
  });

  const app = buildApp({
    updates,
    version: config.APP_VERSION,
    push,
    replayer,
    cloudflare,
    pool,
    authenticate,
    signInConfigured: config.signInConfigured,
    policy: { configAdmins: config.adminEmails, playerList: config.PLAYER_LIST === 'on' },
    logger: true,
  });
  const shutdown = async () => {
    await app.close();
    await replayer.close();
    await pool.end();
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  await app.listen({ host: '0.0.0.0', port: config.PORT });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
