import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';

const base = { DATABASE_URL: 'postgres://x' };

describe('config', () => {
  it('refuses dev sign-in in production', () => {
    expect(() => loadConfig({ ...base, NODE_ENV: 'production', AUTH_MODE: 'dev' })).toThrow(/not allowed/);
  });

  it('needs both the team domain and an audience for Cloudflare sign-in', () => {
    expect(loadConfig({ ...base }).signInConfigured).toBe(false);
    expect(loadConfig({ ...base, CF_ACCESS_TEAM_DOMAIN: 'x.cloudflareaccess.com' }).signInConfigured).toBe(false);
    const c = loadConfig({ ...base, CF_ACCESS_TEAM_DOMAIN: 'https://x.cloudflareaccess.com/', CF_ACCESS_AUD: ' a , b ' });
    expect(c.signInConfigured).toBe(true);
    expect(c.CF_ACCESS_TEAM_DOMAIN).toBe('x.cloudflareaccess.com');
    expect(c.audiences).toEqual(['a', 'b']);
  });

  it('requires a database URL', () => {
    expect(() => loadConfig({})).toThrow();
  });
});
