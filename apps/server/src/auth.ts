import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';

export interface Identity {
  email: string;
}

export interface RequestLike {
  headers: Record<string, string | string[] | undefined>;
}

/** Works out who is making a request. Returns null when they aren't signed in. */
export type Authenticator = (req: RequestLike) => Promise<Identity | null>;

const header = (req: RequestLike, name: string): string | undefined => {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v;
};

/** Reads the CF_Authorization cookie, which Access also sets. */
function cookie(req: RequestLike, name: string): string | undefined {
  const raw = header(req, 'cookie');
  if (!raw) return undefined;
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return undefined;
}

export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Cloudflare Access puts a signed JWT on every request that passed its login
 * (header `Cf-Access-Jwt-Assertion`, plus the `CF_Authorization` cookie). We
 * verify its signature against the team's public keys, the issuer and the
 * application's audience tag, so a request that didn't come through Access
 * (for example straight to the container on the LAN) can't fake an identity.
 */
export function cloudflareAuthenticator(opts: { teamDomain: string; audiences: string[]; keys?: JWTVerifyGetKey }): Authenticator {
  if (!opts.teamDomain || opts.audiences.length === 0) return async () => null;
  const issuer = `https://${opts.teamDomain}`;
  const keys = opts.keys ?? createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`));
  return async (req) => {
    const token = header(req, 'cf-access-jwt-assertion') ?? cookie(req, 'CF_Authorization');
    if (!token) return null;
    try {
      const { payload } = await jwtVerify(token, keys, { issuer, audience: opts.audiences, algorithms: ['RS256'] });
      // Service tokens have no email; they can't play.
      if (typeof payload.email !== 'string' || !payload.email.includes('@')) return null;
      return { email: normaliseEmail(payload.email) };
    } catch {
      return null;
    }
  };
}

/** Local development: trust an X-Dev-User header (or a default user). Never used in production. */
export function devAuthenticator(defaultEmail = 'dev@pinaction.local'): Authenticator {
  return async (req) => ({ email: normaliseEmail(header(req, 'x-dev-user') ?? defaultEmail) });
}
