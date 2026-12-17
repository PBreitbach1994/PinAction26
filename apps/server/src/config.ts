import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  /**
   * cloudflare: identity comes from the Cloudflare Access JWT (production).
   * dev: identity comes from an X-Dev-User header (local development only).
   */
  AUTH_MODE: z.enum(['cloudflare', 'dev']).default('cloudflare'),
  /** e.g. yourteam.cloudflareaccess.com */
  CF_ACCESS_TEAM_DOMAIN: z.string().default(''),
  /** The Access application's audience (AUD) tag. Several may be given, comma-separated. */
  CF_ACCESS_AUD: z.string().default(''),
  /** Always allowed and always admins (comma-separated). The way in for the first admin. */
  ADMIN_EMAILS: z.string().default(''),
  /** on: only emails on the player list (or ADMIN_EMAILS) may play. off: anyone who signs in. */
  PLAYER_LIST: z.enum(['on', 'off']).default('on'),
  /**
   * Optional: keep a Cloudflare Zero Trust email list in sync with the
   * player list. The token needs "Zero Trust: Edit" on the account.
   */
  CF_API_TOKEN: z.string().default(''),
  CF_ACCOUNT_ID: z.string().default(''),
  CF_ACCESS_LIST_ID: z.string().default(''),
});

export type Config = z.infer<typeof schema> & {
  audiences: string[];
  adminEmails: string[];
  signInConfigured: boolean;
  cloudflareSync: boolean;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.parse(env);
  if (parsed.AUTH_MODE === 'dev' && parsed.NODE_ENV === 'production') {
    // Dev mode trusts a plain header; never allow it in production.
    throw new Error('AUTH_MODE=dev is not allowed when NODE_ENV=production');
  }
  const teamDomain = parsed.CF_ACCESS_TEAM_DOMAIN.replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const audiences = parsed.CF_ACCESS_AUD.split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const adminEmails = parsed.ADMIN_EMAILS.split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.includes('@'));
  return {
    ...parsed,
    CF_ACCESS_TEAM_DOMAIN: teamDomain,
    audiences,
    adminEmails,
    signInConfigured: parsed.AUTH_MODE === 'dev' || (teamDomain !== '' && audiences.length > 0),
    cloudflareSync: parsed.CF_API_TOKEN !== '' && parsed.CF_ACCOUNT_ID !== '' && parsed.CF_ACCESS_LIST_ID !== '',
  };
}
