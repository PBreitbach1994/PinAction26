import { randomUUID } from 'node:crypto';
import pg from 'pg';
import type { Replayer } from '../src/replayer';
import { buildApp } from '../src/app';
import type { Authenticator } from '../src/auth';
import { Push, type PushSender } from '../src/push';
import type { Updates } from '../src/updates';
import { migrate } from '../src/db';

/** A server that is already running PostgreSQL (CI service container or local docker). */
const ADMIN_URL = process.env.TEST_DATABASE_URL ?? 'postgres://pinaction:test@localhost:5432/postgres';

/** Creates a brand-new, migrated database for one test file. */
export async function createTestDb() {
  const name = `pa_test_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`create database ${name}`);
  await admin.end();
  const url = new URL(ADMIN_URL);
  url.pathname = `/${name}`;
  const pool = new pg.Pool({ connectionString: url.toString(), max: 5 });
  // As in production (db.ts): a dropped idle connection is not an error.
  pool.on('error', () => {});
  await migrate(pool);
  return {
    pool,
    async drop() {
      await pool.end();
      const a = new pg.Client({ connectionString: ADMIN_URL });
      await a.connect();
      await a.query(`drop database if exists ${name} with (force)`);
      await a.end();
    },
  };
}

/** Test sign-in: the X-Test-User header names the user; no header means signed out. */
export const testAuth: Authenticator = async (req) => {
  const v = req.headers['x-test-user'];
  return typeof v === 'string' ? { email: v } : null;
};

export const CONFIG_ADMIN = 'boss@example.com';

export async function createTestApp(
  signInConfigured = true,
  playerList = false,
  extra: { liveForfeitAfterMs?: number; replayer?: Replayer; recordsCacheMs?: number; pushSender?: PushSender; updates?: Updates } = {},
) {
  const db = await createTestDb();
  const { pushSender, ...rest } = extra;
  const push = new Push(db.pool, { subject: 'https://example.com', sender: pushSender ?? (async () => true) });
  const app = buildApp({
    pool: db.pool,
    authenticate: testAuth,
    signInConfigured,
    policy: { configAdmins: [CONFIG_ADMIN], playerList },
    push,
    ...rest,
  });
  await app.ready();
  return {
    app,
    push,
    pool: db.pool,
    async close() {
      await app.close();
      await db.drop();
    },
  };
}
