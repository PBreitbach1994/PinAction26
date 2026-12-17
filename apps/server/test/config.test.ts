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

describe('Cloudflare sync mode', () => {
  const cf = { ...base, CF_API_TOKEN: 't', CF_ACCOUNT_ID: 'a', CF_ACCESS_TEAM_DOMAIN: 'team.cloudflareaccess.com' };
  it('defaults to the Access policy (found by AUD), a list ID switches to the list, and it is off without token or account', () => {
    expect(loadConfig({ ...cf, CF_ACCESS_AUD: 'aud' }).cloudflareSync).toBe('policy');
    expect(loadConfig({ ...cf, CF_ACCESS_POLICY_ID: 'p' }).cloudflareSync).toBe('policy');
    expect(loadConfig({ ...cf, CF_ACCESS_AUD: 'aud', CF_ACCESS_LIST_ID: 'l' }).cloudflareSync).toBe('list');
    expect(loadConfig({ ...cf }).cloudflareSync).toBeNull();
    expect(loadConfig({ ...base, CF_ACCESS_AUD: 'aud', CF_ACCOUNT_ID: 'a' }).cloudflareSync).toBeNull();
  });
});
