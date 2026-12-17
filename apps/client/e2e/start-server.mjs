// Starts the game server for browser tests: a fresh database, dev sign-in.
// Needs a PostgreSQL server (TEST_DATABASE_URL, default matches CI and the
// local docker command in docs/DEVELOPMENT.md).
import { spawn } from 'node:child_process';
import pg from 'pg';

const admin = process.env.TEST_DATABASE_URL ?? 'postgres://pinaction:test@localhost:5432/postgres';
const db = 'pinaction_e2e';
const c = new pg.Client({ connectionString: admin });
await c.connect();
await c.query(`drop database if exists ${db} with (force)`);
await c.query(`create database ${db}`);
await c.end();

const url = new URL(admin);
url.pathname = `/${db}`;
const server = spawn('npx', ['tsx', 'src/main.ts'], {
  cwd: new URL('../../server/', import.meta.url),
  stdio: 'inherit',
  env: {
    ...process.env,
    DATABASE_URL: url.toString(),
    AUTH_MODE: 'dev',
    NODE_ENV: 'test',
    PORT: '3000',
    // Test users are random, so the player list is off; the admin test signs in as the config admin.
    PLAYER_LIST: 'off',
    ADMIN_EMAILS: 'admin@test.local',
  },
});
const stop = () => server.kill('SIGTERM');
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
server.on('exit', (code) => process.exit(code ?? 0));
