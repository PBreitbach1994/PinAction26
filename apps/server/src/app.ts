import { gameField } from './field';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import websocket from '@fastify/websocket';
import * as duels from './duels';
import * as leagues from './leagues';
import * as tournaments from './tournaments';
import { LiveRooms } from './live';
import { inlineReplayer, type Replayer } from './replayer';
import { onlineTodo } from './todo';
import { notify, Push } from './push';
import { Updates } from './updates';
import { Health } from './health';
import {
  buyShoePartSchema,
  buyShoesSchema,
  wearShoesSchema,
  joinLeagueSchema,
  signContractSchema,
  updateRequestSchema,
  pushSubscriptionSchema,
  pushEndpointSchema,
} from './schemas';
import { honorsAndStats, houseRecords } from './honors';
import { ZodError } from 'zod';
import type { Authenticator } from './auth';
import type { Pool } from './db';
import {
  abandonGame,
  addRoll,
  createGame,
  getGame,
  getReplay,
  HttpError,
  listGames,
  updateUser,
  upsertUser,
  userStats,
  type User,
} from './repo';
import { accessFor, addMembers, listMembers, removeMember, setAdmin, type AccessPolicy } from './members';
import * as career from './career';
import * as challenges from './challenges';
import { CloudflareSync } from './cloudflare';
import {
  attemptSchema,
  createDuelSchema,
  createLeagueSchema,
  createTournamentSchema,
  matchParams,
  careerReleaseSchema,
  walkoverSchema,
  duelGameSchema,
  buyBallSchema,
  challengeParams,
  enterEventSchema,
  ownedBallParams,
  redrillSchema,
  resurfaceSchema,
  spendSchema,
  startCareerSchema,
  careerAgeSchema,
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
  /** Keeps the Cloudflare Access email list in sync (optional). */
  cloudflare?: CloudflareSync;
  /** Turn notifications (browser push). */
  push?: Push;
  /** In-game updates (Admin screen). */
  updates?: Updates;
  /** The version (git commit) running. */
  version?: string;
  /** How long a live game waits for a disconnected bowler before counting their balls as misses. */
  liveForfeitAfterMs?: number;
  /** How long the house records are cached (tests use 0). */
  recordsCacheMs?: number;
  /** Replays throws to check them (default: on the request's own thread). */
  replayer?: Replayer;
  logger?: boolean;
}

export function buildApp(opts: AppOptions): FastifyInstance {
  const health = new Health();
  const replayer = health.timed(opts.replayer ?? inlineReplayer());
  const app = Fastify({
    logger: opts.logger ? { level: 'info', redact: ['req.headers.cookie', 'req.headers["cf-access-jwt-assertion"]'] } : false,
    bodyLimit: 64 * 1024,
    // nginx (and Cloudflare in front of it) proxy every request.
    trustProxy: true,
  });
  // How long each kind of call takes (Admin > Server health).
  app.addHook('onResponse', async (req, reply) => {
    const route = req.routeOptions?.url;
    if (route) health.requests.add(`${req.method} ${route}`, reply.elapsedTime);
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
    return { ok: true, signIn: opts.signInConfigured, version: opts.version ?? 'unknown' };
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

  app.get('/api/admin/health', async (req) => {
    await requireAdmin(req);
    return health.report(opts.pool);
  });

  // --- Admin: in-game updates ---
  const updates = opts.updates ?? new Updates({ dir: null, version: opts.version ?? 'unknown', repo: 'PBreitbach1994/PinAction26' });
  app.get('/api/admin/updates', async (req) => {
    await requireAdmin(req);
    return updates.status();
  });
  app.post('/api/admin/updates', async (req, reply) => {
    const user = await requireAdmin(req);
    await updates.request(updateRequestSchema.parse(req.body).sha, user.email);
    return reply.status(202).send(await updates.status());
  });

  // --- Admin: the player list ---
  app.get('/api/admin/members', async (req) => {
    await requireAdmin(req);
    return {
      members: await listMembers(opts.pool, opts.policy),
      playerList: opts.policy.playerList,
      cloudflare: opts.cloudflare ? await opts.cloudflare.status() : { enabled: false },
    };
  });

  app.post('/api/admin/cloudflare/sync', async (req) => {
    await requireAdmin(req);
    if (!opts.cloudflare?.enabled) throw new HttpError(409, 'Cloudflare sync is not set up on this server');
    await opts.cloudflare.sync();
    return { cloudflare: await opts.cloudflare.status() };
  });

  app.post('/api/admin/cloudflare/import', async (req) => {
    const admin = await requireAdmin(req);
    if (!opts.cloudflare?.enabled) throw new HttpError(409, 'Cloudflare sync is not set up on this server');
    const added = await opts.cloudflare.importFromCloudflare(admin.id);
    return { added, cloudflare: await opts.cloudflare.status() };
  });

  app.post('/api/admin/members', async (req, reply) => {
    const admin = await requireAdmin(req);
    const body = addMembersSchema.parse(req.body);
    const added = await addMembers(opts.pool, body.emails, { admin: body.admin, note: body.note, addedBy: admin.id });
    if (opts.cloudflare?.enabled) {
      await CloudflareSync.enqueue(opts.pool, body.emails, 'add');
      await opts.cloudflare.sync();
    }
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
    if (opts.cloudflare?.enabled) {
      await CloudflareSync.enqueue(opts.pool, [email], 'remove');
      await opts.cloudflare.sync();
    }
    return reply.status(204).send();
  });

  app.get('/api/me/stats', async (req) => {
    const user = await requireUser(req);
    return { stats: await userStats(opts.pool, user.id) };
  });

  // House records and the honor board (shared by everyone; cached briefly).
  let records: { at: number; value: Promise<Awaited<ReturnType<typeof houseRecords>>> } | null = null;
  app.get('/api/records', async (req) => {
    await requireUser(req);
    if (!records || Date.now() - records.at > (opts.recordsCacheMs ?? 60_000)) {
      const value = houseRecords(opts.pool);
      records = { at: Date.now(), value };
      value.catch(() => (records = null));
    }
    return records.value;
  });

  app.get('/api/me/honors', async (req) => {
    const user = await requireUser(req);
    const { honors, stats } = await honorsAndStats(opts.pool, user.id);
    return { honors, stats };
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

  app.get('/api/games/:id/replay', async (req) => {
    const user = await requireUser(req);
    const { id } = gameIdSchema.parse(req.params);
    return { replay: await getReplay(opts.pool, id, user.id) };
  });

  app.get('/api/games/:id', async (req) => {
    const user = await requireUser(req);
    const { id } = gameIdSchema.parse(req.params);
    return { game: await getGame(opts.pool, user.id, id) };
  });

  /** Who I'm up against in this game: the field or my opponent (null when it's just me). */
  app.get('/api/games/:id/field', async (req) => {
    const user = await requireUser(req);
    const { id } = gameIdSchema.parse(req.params);
    return { field: await gameField(opts.pool, user.id, id) };
  });

  app.post('/api/games/:id/rolls', async (req) => {
    const user = await requireUser(req);
    const { id } = gameIdSchema.parse(req.params);
    return addRoll(opts.pool, user.id, id, addRollSchema.parse(req.body), replayer);
  });

  app.post('/api/games/:id/abandon', async (req, reply) => {
    const user = await requireUser(req);
    const { id } = gameIdSchema.parse(req.params);
    await abandonGame(opts.pool, user.id, id);
    return reply.status(204).send();
  });

  // --- Career ---
  app.get('/api/career', async (req) => {
    const user = await requireUser(req);
    return career.getCareer(opts.pool, user.id, user.displayName);
  });

  app.post('/api/career', async (req, reply) => {
    const user = await requireUser(req);
    const body = startCareerSchema.parse(req.body);
    await career.startCareer(opts.pool, user.id, body.styleId, body.hand, body.age);
    return reply.status(201).send(await career.getCareer(opts.pool, user.id, user.displayName));
  });

  app.put('/api/career/release', async (req) => {
    const user = await requireUser(req);
    await career.setRelease(opts.pool, user.id, careerReleaseSchema.parse(req.body).release);
    return career.getCareer(opts.pool, user.id, user.displayName);
  });

  app.post('/api/career/points', async (req) => {
    const user = await requireUser(req);
    await career.spend(opts.pool, user.id, spendSchema.parse(req.body));
    return career.getCareer(opts.pool, user.id, user.displayName);
  });

  app.post('/api/career/shoes', async (req) => {
    const user = await requireUser(req);
    await career.buyShoes(opts.pool, user.id, buyShoesSchema.parse(req.body).shoeId);
    return career.getCareer(opts.pool, user.id, user.displayName);
  });
  app.post('/api/career/shoes/part', async (req) => {
    const user = await requireUser(req);
    const b = buyShoePartSchema.parse(req.body);
    await career.buyShoePart(opts.pool, user.id, b.shoeId, b.partId);
    return career.getCareer(opts.pool, user.id, user.displayName);
  });
  app.post('/api/career/shoes/wear', async (req) => {
    const user = await requireUser(req);
    await career.wearShoes(opts.pool, user.id, wearShoesSchema.parse(req.body));
    return career.getCareer(opts.pool, user.id, user.displayName);
  });
  app.post('/api/career/week', async (req) => {
    const user = await requireUser(req);
    await career.skipWeek(opts.pool, user.id);
    return career.getCareer(opts.pool, user.id, user.displayName);
  });
  app.post('/api/career/age', async (req) => {
    const user = await requireUser(req);
    await career.chooseAge(opts.pool, user.id, careerAgeSchema.parse(req.body).age);
    return career.getCareer(opts.pool, user.id, user.displayName);
  });
  app.post('/api/career/contract', async (req) => {
    const user = await requireUser(req);
    await career.signOffer(opts.pool, user.id, signContractSchema.parse(req.body).offerId);
    return career.getCareer(opts.pool, user.id, user.displayName);
  });
  app.post('/api/career/contract/release', async (req) => {
    const user = await requireUser(req);
    await career.endContract(opts.pool, user.id);
    return career.getCareer(opts.pool, user.id, user.displayName);
  });

  app.post('/api/career/balls', async (req) => {
    const user = await requireUser(req);
    const body = buyBallSchema.parse(req.body);
    await career.buyBall(opts.pool, user.id, body.ballId, body.layout, body.grit);
    return career.getCareer(opts.pool, user.id, user.displayName);
  });

  app.post('/api/career/balls/:id/deoil', async (req) => {
    const user = await requireUser(req);
    const { id } = gameIdSchema.parse(req.params);
    await career.deoil(opts.pool, user.id, id);
    return career.getCareer(opts.pool, user.id, user.displayName);
  });

  app.post('/api/career/balls/:id/resurface', async (req) => {
    const user = await requireUser(req);
    const { id } = ownedBallParams.parse(req.params);
    await career.resurface(opts.pool, user.id, id, resurfaceSchema.parse(req.body).grit);
    return career.getCareer(opts.pool, user.id, user.displayName);
  });

  app.post('/api/career/balls/:id/redrill', async (req) => {
    const user = await requireUser(req);
    const { id } = ownedBallParams.parse(req.params);
    await career.redrill(opts.pool, user.id, id, redrillSchema.parse(req.body).layout);
    return career.getCareer(opts.pool, user.id, user.displayName);
  });

  app.delete('/api/career/balls/:id', async (req) => {
    const user = await requireUser(req);
    const { id } = ownedBallParams.parse(req.params);
    await career.sellBall(opts.pool, user.id, id);
    return career.getCareer(opts.pool, user.id, user.displayName);
  });

  app.post('/api/career/entry', async (req, reply) => {
    const user = await requireUser(req);
    await career.enterEvent(opts.pool, user.id, enterEventSchema.parse(req.body).eventId);
    return reply.status(201).send(await career.getCareer(opts.pool, user.id, user.displayName));
  });

  app.post('/api/career/entry/withdraw', async (req) => {
    const user = await requireUser(req);
    await career.withdraw(opts.pool, user.id);
    return career.getCareer(opts.pool, user.id, user.displayName);
  });

  app.post('/api/career/entry/game', async (req, reply) => {
    const user = await requireUser(req);
    const id = await career.startEventGame(opts.pool, user.id, user.displayName);
    return reply.status(201).send({ id });
  });

  // --- Challenges ---
  app.get('/api/challenges', async (req) => {
    const user = await requireUser(req);
    return { bests: await challenges.myBests(opts.pool, user.id) };
  });

  app.post('/api/challenges/:id/attempts', async (req, reply) => {
    const user = await requireUser(req);
    const { id } = challengeParams.parse(req.params);
    const { standing } = attemptSchema.parse(req.body);
    return reply.status(201).send(await challenges.recordAttempt(opts.pool, user.id, id, standing));
  });

  app.get('/api/challenges/:id/leaderboard', async (req) => {
    await requireUser(req);
    const { id } = challengeParams.parse(req.params);
    const def = challenges.findChallenge(id);
    return { leaderboard: await challenges.leaderboard(opts.pool, def.id) };
  });

  // --- Duels ("bowl now, compare later") ---
  app.get('/api/players', async (req) => {
    const user = await requireUser(req);
    return { players: await duels.players(opts.pool, user.id, opts.policy.configAdmins, opts.policy.playerList) };
  });

  app.get('/api/duels', async (req) => {
    const user = await requireUser(req);
    return { duels: await duels.listDuels(opts.pool, user.id) };
  });

  app.post('/api/duels', async (req, reply) => {
    const user = await requireUser(req);
    const body = createDuelSchema.parse(req.body);
    const id = await duels.createDuel(opts.pool, user.id, body.opponentId, body.patternId);
    return reply.status(201).send({ id });
  });

  app.post('/api/duels/:id/game', async (req, reply) => {
    const user = await requireUser(req);
    const { id } = gameIdSchema.parse(req.params);
    const setup = duelGameSchema.parse(req.body);
    return reply.status(201).send({ id: await duels.duelGame(opts.pool, user.id, id, { name: user.displayName, ...setup }) });
  });

  app.post('/api/duels/:id/decline', async (req, reply) => {
    const user = await requireUser(req);
    const { id } = gameIdSchema.parse(req.params);
    await duels.declineDuel(opts.pool, user.id, id);
    return reply.status(204).send();
  });

  // --- Leagues ---
  app.get('/api/leagues', async (req) => {
    const user = await requireUser(req);
    return { leagues: await leagues.listLeagues(opts.pool, user.id) };
  });
  app.post('/api/leagues', async (req, reply) => {
    const user = await requireUser(req);
    return reply.status(201).send({ id: await leagues.createLeague(opts.pool, user.id, createLeagueSchema.parse(req.body)) });
  });
  app.get('/api/leagues/:id', async (req) => {
    const user = await requireUser(req);
    return { league: await leagues.leagueDetail(opts.pool, user.id, gameIdSchema.parse(req.params).id) };
  });
  app.post('/api/leagues/:id/join', async (req, reply) => {
    const user = await requireUser(req);
    await leagues.joinLeague(opts.pool, user.id, gameIdSchema.parse(req.params).id, joinLeagueSchema.parse(req.body ?? {}));
    return reply.status(204).send();
  });
  app.post('/api/leagues/:id/leave', async (req, reply) => {
    const user = await requireUser(req);
    await leagues.leaveLeague(opts.pool, user.id, gameIdSchema.parse(req.params).id);
    return reply.status(204).send();
  });
  app.delete('/api/leagues/:id', async (req, reply) => {
    const user = await requireUser(req);
    await leagues.deleteLeague(opts.pool, user.id, gameIdSchema.parse(req.params).id, user.admin);
    return reply.status(204).send();
  });
  app.post('/api/leagues/:id/game', async (req, reply) => {
    const user = await requireUser(req);
    const id = gameIdSchema.parse(req.params).id;
    const setup = duelGameSchema.parse(req.body);
    return reply.status(201).send({ id: await leagues.leagueGame(opts.pool, user.id, id, { name: user.displayName, ...setup }) });
  });

  // --- Tournaments ---
  app.get('/api/tournaments', async (req) => {
    const user = await requireUser(req);
    return { tournaments: await tournaments.listTournaments(opts.pool, user.id) };
  });
  app.post('/api/tournaments', async (req, reply) => {
    const user = await requireUser(req);
    return reply.status(201).send({ id: await tournaments.createTournament(opts.pool, user.id, createTournamentSchema.parse(req.body)) });
  });
  app.get('/api/tournaments/:id', async (req) => {
    const user = await requireUser(req);
    return { tournament: await tournaments.tournamentDetail(opts.pool, user.id, gameIdSchema.parse(req.params).id, user.admin) };
  });
  app.post('/api/tournaments/:id/join', async (req, reply) => {
    const user = await requireUser(req);
    await tournaments.joinTournament(opts.pool, user.id, gameIdSchema.parse(req.params).id);
    return reply.status(204).send();
  });
  app.post('/api/tournaments/:id/leave', async (req, reply) => {
    const user = await requireUser(req);
    await tournaments.leaveTournament(opts.pool, user.id, gameIdSchema.parse(req.params).id);
    return reply.status(204).send();
  });
  app.delete('/api/tournaments/:id', async (req, reply) => {
    const user = await requireUser(req);
    await tournaments.deleteTournament(opts.pool, user.id, gameIdSchema.parse(req.params).id, user.admin);
    return reply.status(204).send();
  });
  app.post('/api/tournaments/:id/matches/:matchId/walkover', async (req, reply) => {
    const user = await requireUser(req);
    const { id, matchId } = matchParams.parse(req.params);
    const { winner } = walkoverSchema.parse(req.body);
    await tournaments.awardWalkover(opts.pool, user.id, id, matchId, winner, user.admin);
    return reply.status(204).send();
  });
  // --- Turn notifications ---
  const push = opts.push ?? new Push(opts.pool, { subject: 'https://github.com/PBreitbach1994/PinAction26' });
  let pushReady: Promise<Push> | null = null;
  const ready = () => (pushReady ??= push.init().catch((e: Error) => ((pushReady = null), Promise.reject(e))));
  app.get('/api/push', async (req) => {
    const user = await requireUser(req);
    const p = await ready();
    return { publicKey: p.publicKey, devices: await p.devices(user.id) };
  });
  app.post('/api/push/subscribe', async (req, reply) => {
    const user = await requireUser(req);
    await (await ready()).subscribe(user.id, pushSubscriptionSchema.parse(req.body));
    return reply.status(204).send();
  });
  app.post('/api/push/unsubscribe', async (req, reply) => {
    const user = await requireUser(req);
    await (await ready()).unsubscribe(user.id, pushEndpointSchema.parse(req.body).endpoint);
    return reply.status(204).send();
  });
  app.post('/api/push/test', async (req) => {
    const user = await requireUser(req);
    const p = await ready();
    await notify(opts.pool, [user.id], {
      title: 'PinAction26',
      body: "Notifications are on. We'll tell you when it's your turn.",
      url: '/',
    });
    return { sent: await p.flush() };
  });

  app.get('/api/online/todo', async (req) => {
    const user = await requireUser(req);
    return { todo: await onlineTodo(opts.pool, user.id) };
  });
  app.post('/api/tournaments/:id/close-qualifying', async (req, reply) => {
    const user = await requireUser(req);
    await tournaments.closeQualifying(opts.pool, user.id, gameIdSchema.parse(req.params).id, user.admin);
    return reply.status(204).send();
  });
  app.post('/api/tournaments/:id/start', async (req, reply) => {
    const user = await requireUser(req);
    await tournaments.startTournament(opts.pool, user.id, gameIdSchema.parse(req.params).id);
    return reply.status(204).send();
  });
  app.post('/api/tournaments/:id/matches/:matchId/game', async (req, reply) => {
    const user = await requireUser(req);
    const { matchId } = matchParams.parse(req.params);
    const setup = duelGameSchema.parse(req.body);
    return reply.status(201).send({ id: await tournaments.matchGame(opts.pool, user.id, matchId, { name: user.displayName, ...setup }) });
  });

  // --- Live rooms (WebSocket) ---
  const live = new LiveRooms(opts.pool, { forfeitAfterMs: opts.liveForfeitAfterMs, replayer });
  app.addHook('onClose', async () => live.close());
  app.get('/api/live/rooms', async (req) => {
    await requireUser(req);
    return { rooms: live.list() };
  });
  void app.register(websocket, { options: { maxPayload: 64 * 1024 } });
  void app.register(async (scoped) => {
    scoped.get('/api/live', { websocket: true }, async (socket, req) => {
      let user: User & { admin: boolean };
      // Queue messages that arrive while we check who this is.
      const early: unknown[] = [];
      const onEarly = (data: Buffer) => early.push(data);
      socket.on('message', onEarly);
      try {
        user = await requireUser(req);
      } catch (err) {
        socket.send(JSON.stringify({ t: 'error', message: (err as Error).message }));
        socket.close(4401, 'Not signed in');
        return;
      }
      socket.off('message', onEarly);
      const who = { id: user.id, name: user.displayName };
      const handle = (data: unknown) => {
        let msg: unknown;
        try {
          msg = JSON.parse(String(data));
        } catch {
          socket.send(JSON.stringify({ t: 'error', message: 'Invalid message' }));
          return;
        }
        void live.handle(socket, who, msg).catch((err: Error) => {
          req.log.error(err);
          socket.send(JSON.stringify({ t: 'error', message: 'Something went wrong' }));
        });
      };
      socket.on('message', handle);
      socket.on('close', () => live.disconnected(socket, user.id));
      for (const m of early) handle(m);
      socket.send(JSON.stringify({ t: 'hello', name: user.displayName }));
    });
  });

  return app;
}
