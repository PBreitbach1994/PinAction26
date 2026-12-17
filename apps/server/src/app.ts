import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { ZodError } from 'zod';
import type { Authenticator } from './auth';
import type { Pool } from './db';
import { abandonGame, addRoll, createGame, getGame, HttpError, listGames, updateUser, upsertUser, userStats, type User } from './repo';
import { accessFor, addMembers, listMembers, removeMember, setAdmin, type AccessPolicy } from './members';
import {
  addMembersSchema,
  addRollSchema,
  createGameSchema,
  gameIdSchema,
  listGamesSchema,
  memberParamsSchema,
  setAdminSchema,
  updateMeSchema,
} from './schemas';

export interface AppOptions {
  pool: Pool;
  authenticate: Authenticator;
  /** False when Cloudflare Access isn't configured yet: the game still loads, but nothing is saved. */
  signInConfigured: boolean;
  /** Who may play and who are admins. */
  policy: AccessPolicy;
  logger?: boolean;
}

export function buildApp(opts: AppOptions): FastifyInstance {
  const app = Fastify({
    logger: opts.logger ? { level: 'info', redact: ['req.headers.cookie', 'req.headers["cf-access-jwt-assertion"]'] } : false,
    bodyLimit: 64 * 1024,
    // nginx (and Cloudflare in front of it) proxy every request.
    trustProxy: true,
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ZodError) {
      return reply.status(400).send({ error: 'Invalid request', issues: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`) });
    }
    if (err instanceof HttpError) return reply.status(err.status).send({ error: err.message });
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status < 500) return reply.status(status).send({ error: (err as Error).message });
    req.log.error(err);
    return reply.status(500).send({ error: 'Something went wrong' });
  });

  /**
   * The signed-in user, created on first visit. 401 when not signed in, 403
   * when signed in but not on the player list.
   */
  async function requireUser(req: FastifyRequest): Promise<User & { admin: boolean }> {
    if (!opts.signInConfigured) throw new HttpError(401, 'Sign-in is not set up on this server yet');
    const identity = await opts.authenticate(req);
    if (!identity) throw new HttpError(401, 'Not signed in');
    const access = await accessFor(opts.pool, opts.policy, identity.email);
    if (!access.allowed) throw new HttpError(403, `${identity.email} is not on the player list. Ask an admin to add you.`);
    return { ...(await upsertUser(opts.pool, identity.email)), admin: access.admin };
  }

  async function requireAdmin(req: FastifyRequest) {
    const user = await requireUser(req);
    if (!user.admin) throw new HttpError(403, 'Admins only');
    return user;
  }

  app.get('/api/health', async () => {
    await opts.pool.query('select 1');
    return { ok: true, signIn: opts.signInConfigured };
  });

  // When only /api is behind Cloudflare Access, the page links here to sign
  // in; Access shows its login first, then this sends the player back.
  app.get('/api/auth/login', async (_req, reply) => reply.redirect('/'));

  app.get('/api/me', async (req) => ({ user: await requireUser(req) }));

  app.patch('/api/me', async (req) => {
    const user = await requireUser(req);
    const body = updateMeSchema.parse(req.body);
    return { user: { ...(await updateUser(opts.pool, user.id, body)), admin: user.admin } };
  });

  // --- Admin: the player list ---
  app.get('/api/admin/members', async (req) => {
    await requireAdmin(req);
    return { members: await listMembers(opts.pool, opts.policy), playerList: opts.policy.playerList };
  });

  app.post('/api/admin/members', async (req, reply) => {
    const admin = await requireAdmin(req);
    const body = addMembersSchema.parse(req.body);
    const added = await addMembers(opts.pool, body.emails, { admin: body.admin, note: body.note, addedBy: admin.id });
    return reply.status(201).send({ added });
  });

  app.patch('/api/admin/members/:email', async (req) => {
    await requireAdmin(req);
    const { email } = memberParamsSchema.parse(req.params);
    const { admin } = setAdminSchema.parse(req.body);
    await setAdmin(opts.pool, opts.policy, email, admin);
    return { ok: true };
  });

  app.delete('/api/admin/members/:email', async (req, reply) => {
    await requireAdmin(req);
    const { email } = memberParamsSchema.parse(req.params);
    await removeMember(opts.pool, opts.policy, email);
    return reply.status(204).send();
  });

  app.get('/api/me/stats', async (req) => {
    const user = await requireUser(req);
    return { stats: await userStats(opts.pool, user.id) };
  });

  app.post('/api/games', async (req, reply) => {
    const user = await requireUser(req);
    const body = createGameSchema.parse(req.body);
    const id = await createGame(opts.pool, user.id, body);
    return reply.status(201).send({ id });
  });

  app.get('/api/games', async (req) => {
    const user = await requireUser(req);
    return { games: await listGames(opts.pool, user.id, listGamesSchema.parse(req.query)) };
  });

  app.get('/api/games/:id', async (req) => {
    const user = await requireUser(req);
    const { id } = gameIdSchema.parse(req.params);
    return { game: await getGame(opts.pool, user.id, id) };
  });

  app.post('/api/games/:id/rolls', async (req) => {
    const user = await requireUser(req);
    const { id } = gameIdSchema.parse(req.params);
    return addRoll(opts.pool, user.id, id, addRollSchema.parse(req.body));
  });

  app.post('/api/games/:id/abandon', async (req, reply) => {
    const user = await requireUser(req);
    const { id } = gameIdSchema.parse(req.params);
    await abandonGame(opts.pool, user.id, id);
    return reply.status(204).send();
  });

  return app;
}
