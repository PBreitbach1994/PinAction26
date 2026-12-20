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
   * Optional: keep Cloudflare Access in sync with the player list.
   * With just a token and account ID, players are added to the game's Access
   * policy (found by CF_ACCESS_AUD; token needs "Access: Apps and Policies
   * Write"). CF_ACCESS_POLICY_ID picks a policy by ID instead.
   * CF_ACCESS_LIST_ID uses a Zero Trust email list instead (token needs
   * "Zero Trust: Edit").
   */
  CF_API_TOKEN: z.string().default(''),
  CF_ACCOUNT_ID: z.string().default(''),
  CF_ACCESS_POLICY_ID: z.string().default(''),
  CF_ACCESS_LIST_ID: z.string().default(''),
  /** The git commit this build is from (set by deploy/update.sh). */
  APP_VERSION: z.string().default('unknown'),
  /** The folder shared with the host's updater (in-game updates); empty turns them off. */
  DEPLOY_DIR: z.string().default(''),
  /** Where updates come from (owner/name on GitHub). */
  UPDATE_REPO: z.string().default('PBreitbach1994/PinAction26'),
  /** Optional: a GitHub token for more API calls an hour (not needed for a public repo). */
  GITHUB_TOKEN: z.string().default(''),
});

export type Config = z.infer<typeof schema> & {
  audiences: string[];
  adminEmails: string[];
  signInConfigured: boolean;
  /** How the player list reaches Cloudflare, if at all. */
  cloudflareSync: 'policy' | 'list' | null;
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
    cloudflareSync:
      parsed.CF_API_TOKEN === '' || parsed.CF_ACCOUNT_ID === ''
        ? null
        : parsed.CF_ACCESS_LIST_ID !== ''
          ? 'list'
          : parsed.CF_ACCESS_POLICY_ID !== '' || audiences.length > 0
            ? 'policy'
            : null,
  };
}
