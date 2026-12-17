import { describe, expect, it } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { cloudflareAuthenticator, devAuthenticator } from '../src/auth';

const TEAM = 'pinaction.cloudflareaccess.com';
const AUD = 'aud-tag-123';

async function keys() {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256' };
  return { privateKey, jwks: createLocalJWKSet({ keys: [jwk] }) };
}

type Key = Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];

async function token(privateKey: Key, claims: Record<string, unknown> = {}, opts: { iss?: string; aud?: string; exp?: string } = {}) {
  return new SignJWT({ email: 'Pat@Example.com', ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setIssuer(opts.iss ?? `https://${TEAM}`)
    .setAudience(opts.aud ?? AUD)
    .setIssuedAt()
    .setExpirationTime(opts.exp ?? '10m')
    .sign(privateKey);
}

describe('Cloudflare Access sign-in', () => {
  it('accepts a valid Access token and lower-cases the email', async () => {
    const k = await keys();
    const auth = cloudflareAuthenticator({ teamDomain: TEAM, audiences: [AUD], keys: k.jwks });
    const jwt = await token(k.privateKey);
    expect(await auth({ headers: { 'cf-access-jwt-assertion': jwt } })).toEqual({ email: 'pat@example.com' });
  });

  it('also reads the CF_Authorization cookie', async () => {
    const k = await keys();
    const auth = cloudflareAuthenticator({ teamDomain: TEAM, audiences: [AUD], keys: k.jwks });
    const jwt = await token(k.privateKey);
    expect(await auth({ headers: { cookie: `theme=dark; CF_Authorization=${jwt}` } })).toEqual({ email: 'pat@example.com' });
  });

  it('rejects missing, forged, expired and wrong-app tokens', async () => {
    const k = await keys();
    const other = await keys();
    const auth = cloudflareAuthenticator({ teamDomain: TEAM, audiences: [AUD], keys: k.jwks });
    const cases = [
      undefined,
      'not-a-jwt',
      await token(other.privateKey), // signed by someone else
      await token(k.privateKey, {}, { aud: 'another-app' }),
      await token(k.privateKey, {}, { iss: 'https://evil.cloudflareaccess.com' }),
      await token(k.privateKey, {}, { exp: '-1m' }),
      await token(k.privateKey, { email: undefined }), // service token: no email
    ];
    for (const jwt of cases) expect(await auth({ headers: jwt ? { 'cf-access-jwt-assertion': jwt } : {} })).toBeNull();
  });

  it('signs nobody in when Access is not configured', async () => {
    const auth = cloudflareAuthenticator({ teamDomain: '', audiences: [] });
    expect(await auth({ headers: { 'cf-access-jwt-assertion': 'x' } })).toBeNull();
  });

  it('dev mode uses the X-Dev-User header', async () => {
    const auth = devAuthenticator();
    expect(await auth({ headers: { 'x-dev-user': 'Sam@Local' } })).toEqual({ email: 'sam@local' });
    expect(await auth({ headers: {} })).toEqual({ email: 'dev@pinaction.local' });
  });
});
