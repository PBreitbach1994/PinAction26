import { initPhysics } from '@pinaction/core';
import { buildApp } from './app';
import { cloudflareAuthenticator, devAuthenticator } from './auth';
import { loadConfig } from './config';
import { createPool, migrate } from './db';
import { CloudflareSync, cloudflareListClient, cloudflarePolicyClient } from './cloudflare';

async function main() {
  const config = loadConfig();
  // The core package loads the physics engine; the server only needs the
  // rules today, but initialising keeps later replay verification simple.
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

  const app = buildApp({
    cloudflare,
    pool,
    authenticate,
    signInConfigured: config.signInConfigured,
    policy: { configAdmins: config.adminEmails, playerList: config.PLAYER_LIST === 'on' },
    logger: true,
  });
  const shutdown = async () => {
    await app.close();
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
