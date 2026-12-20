import { z } from 'zod';
import { BALLS, BOWLER_STYLES, JERSEY_PATTERNS, OIL_PATTERNS, RELEASE_LIMITS, SPREAD_LIMITS } from '@pinaction/core';

const ids = <T extends { id: string }>(list: T[]) => list.map((x) => x.id) as [string, ...string[]];

/** Printable, trimmed, no control characters. */
const name = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((s) => !/\p{Cc}/u.test(s), 'must not contain control characters');

export const styleId = z.enum(ids(BOWLER_STYLES));
export const ballId = z.enum(ids(BALLS));
export const patternId = z.enum(ids(OIL_PATTERNS));
export const hand = z.enum(['right', 'left']);

const colour = z.string().regex(/^#[0-9a-fA-F]{6}$/);
/** How a bowler looks (see core/look.ts). */
export const lookSchema = z
  .object({
    jersey: colour,
    accent: colour,
    pattern: z.enum(JERSEY_PATTERNS),
    number: z.number().int().min(0).max(99).nullable(),
    backName: z
      .string()
      .max(12)
      .regex(/^[A-Z .'-]*$/),
    pants: colour,
    shoes: colour,
    skin: colour,
  })
  .strict();

export const preferencesSchema = z
  .object({
    styleId: styleId.optional(),
    hand: hand.optional(),
    ballId: ballId.optional(),
    look: lookSchema.optional(),
  })
  .strict();

export const updateMeSchema = z
  .object({
    displayName: name(24).optional(),
    preferences: preferencesSchema.optional(),
  })
  .strict();

/** A bowler's measured release (RELEASE_LIMITS in core). */
export const releaseSchema = z
  .object({
    speedMph: z.number().min(RELEASE_LIMITS.speedMph[0]).max(RELEASE_LIMITS.speedMph[1]),
    revRpm: z.number().min(RELEASE_LIMITS.revRpm[0]).max(RELEASE_LIMITS.revRpm[1]),
    axisTiltDeg: z.number().min(RELEASE_LIMITS.axisTiltDeg[0]).max(RELEASE_LIMITS.axisTiltDeg[1]),
    axisRotationDeg: z.number().min(RELEASE_LIMITS.axisRotationDeg[0]).max(RELEASE_LIMITS.axisRotationDeg[1]),
    /** Shot-to-shot variation (one standard deviation), e.g. from several sensor shots. */
    spread: z
      .object({
        speedMph: z.number().min(0).max(SPREAD_LIMITS.speedMph),
        revRpm: z.number().min(0).max(SPREAD_LIMITS.revRpm),
        axisTiltDeg: z.number().min(0).max(SPREAD_LIMITS.axisTiltDeg),
        axisRotationDeg: z.number().min(0).max(SPREAD_LIMITS.axisRotationDeg),
      })
      .strict()
      .nullish(),
  })
  .strict();

export const playerSchema = z
  .object({
    name: name(16),
    styleId,
    hand,
    ballId,
    bumpers: z.boolean(),
    release: releaseSchema.nullish(),
    /** This bowler is the signed-in user (their stats count). */
    isMe: z.boolean().default(false),
  })
  .strict();

export const createGameSchema = z
  .object({
    patternId,
    players: z.array(playerSchema).min(1).max(4),
    /** Lane 1-24 (each has its own tilt, crown and surface); 0 = flat. */
    lane: z.number().int().min(0).max(24).default(0),
    /** Alternate between `lane` and `lane + 1` each frame (lane must be odd). */
    pair: z.boolean().default(false),
  })
  .strict()
  .refine((g) => !g.pair || (g.lane >= 1 && g.lane <= 23 && g.lane % 2 === 1), 'a lane pair starts on an odd lane (1, 3 ... 23)')
  .refine((g) => g.players.filter((p) => p.isMe).length <= 1, 'only one bowler can be you');

const finite = z.number().finite();

const point = z.object({ x: z.number().finite(), z: z.number().finite() }).strict();

export const shotRecordSchema = z
  .object({
    standing: z.array(z.number().int().min(1).max(10)).max(10),
    placements: z.array(point.extend({ num: z.number().int().min(1).max(10) }).strict()).max(10),
    gutter: z.boolean(),
    track: z.array(point).max(60),
  })
  .strict();

export const layoutSchema = z
  .object({
    pinToPapIn: finite.min(0.5).max(7),
    drillAngleDeg: finite.min(0).max(90),
  })
  .strict();
export const gritSchema = z.number().int().min(300).max(6000);

/** The full delivery, kept for replays and later verification. */
export const throwSchema = z
  .object({
    hand,
    ballId,
    laydownBoard: finite.min(0).max(40),
    targetBoard: finite.min(0).max(40),
    speedMph: finite.min(0).max(40),
    revRpm: finite.min(0).max(1000),
    axisRotationDeg: finite.min(0).max(90),
    axisTiltDeg: finite.min(0).max(90),
    launchErrorDeg: finite.min(-10).max(10),
    equipment: z
      .object({ layout: layoutSchema.optional(), grit: gritSchema.optional(), soak: z.number().min(0).max(1).optional() })
      .strict()
      .optional(),
  })
  .strict();

export const analysisSchema = z.record(z.string(), z.union([z.number(), z.boolean(), z.null()]));

export const addRollSchema = z
  .object({
    /** 0-based position of this ball in the game; makes retries safe. */
    seq: z.number().int().min(0).max(200),
    record: shotRecordSchema,
    throw: throwSchema.optional(),
    analysis: analysisSchema.optional(),
  })
  .strict();

export const listGamesSchema = z.object({
  status: z.enum(['in_progress', 'complete', 'abandoned']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  /** Return games created before this time (for paging). */
  before: z.iso.datetime({ offset: true }).optional(),
});

export const gameIdSchema = z.object({ id: z.uuid() });

const email = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email({ message: 'not a valid email address' }).max(254));

export const addMembersSchema = z
  .object({
    emails: z.array(email).min(1).max(200),
    admin: z.boolean().default(false),
    note: name(80).optional(),
  })
  .strict();

export const memberParamsSchema = z.object({ email });
export const setAdminSchema = z.object({ admin: z.boolean() }).strict();

export const startCareerSchema = z.object({ styleId, hand, age: z.number().int().min(16).max(70).optional() }).strict();
export const careerAgeSchema = z.object({ age: z.number().int().min(16).max(70) }).strict();
export const spendSchema = z
  .object({
    accuracy: z.number().int().min(0).max(99).optional(),
    power: z.number().int().min(0).max(99).optional(),
    revs: z.number().int().min(0).max(99).optional(),
    control: z.number().int().min(0).max(99).optional(),
  })
  .strict();
export const buyBallSchema = z.object({ ballId, layout: layoutSchema, grit: gritSchema.optional() }).strict();
export const resurfaceSchema = z.object({ grit: gritSchema }).strict();
export const redrillSchema = z.object({ layout: layoutSchema }).strict();
export const enterEventSchema = z.object({ eventId: z.string().min(1).max(64) }).strict();
export const ownedBallParams = z.object({ id: z.uuid() });

export const challengeParams = z.object({ id: z.string().min(1).max(64) });
export const attemptSchema = z
  .object({
    /** Pins standing after each ball, in order. */
    standing: z
      .array(z.array(z.number().int().min(1).max(10)).max(10))
      .min(1)
      .max(30),
  })
  .strict();

export const createDuelSchema = z.object({ opponentId: z.uuid(), patternId }).strict();
export const duelGameSchema = z.object({ styleId, hand, ballId, release: releaseSchema.nullish() }).strict();

export const createLeagueSchema = z
  .object({
    name: name(40),
    patternId,
    gamesPerWeek: z.number().int().min(1).max(5).default(3),
    weeks: z.number().int().min(1).max(52).default(10),
    startDate: z.iso.date(),
    handicapBase: z.number().int().min(150).max(300).default(220),
    handicapPct: z.number().int().min(0).max(100).default(90),
    /** Teams of this many bowlers (none: an individual league); the organiser's team name. */
    teamSize: z.number().int().min(2).max(5).nullish(),
    teamName: name(30).optional(),
  })
  .strict()
  .refine((l) => !l.teamSize || !!l.teamName, { message: 'Name your team', path: ['teamName'] });
/** Joining a team league: an existing team, or a new one by name. */
export const joinLeagueSchema = z.object({ teamId: z.uuid().optional(), teamName: name(30).optional() }).strict();
export const createTournamentSchema = z
  .object({ name: name(40), patternId, handicap: z.boolean().default(false), format: z.enum(['bracket', 'stepladder']).default('bracket') })
  .strict();
export const matchParams = z.object({ id: z.uuid(), matchId: z.uuid() });

export const walkoverSchema = z.object({ winner: z.union([z.literal(1), z.literal(2)]) }).strict();

export const careerReleaseSchema = z.object({ release: releaseSchema.nullable() }).strict();

/** A browser push subscription (PushSubscription.toJSON()). Push services are https only. */
export const pushSubscriptionSchema = z
  .object({
    endpoint: z.url({ protocol: /^https$/ }).max(1000),
    expirationTime: z.number().nullish(),
    keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }).strict(),
  })
  .strict();
export const pushEndpointSchema = z.object({ endpoint: z.string().max(1000) }).strict();

export const signContractSchema = z.object({ offerId: z.string().min(1).max(80) }).strict();

export const updateRequestSchema = z.object({ sha: z.string().regex(/^[0-9a-f]{40}$/) }).strict();

const partId = z.string().min(1).max(40);
export const buyShoesSchema = z.object({ shoeId: partId }).strict();
export const buyShoePartSchema = z.object({ shoeId: partId, partId }).strict();
export const wearShoesSchema = z.object({ shoeId: partId, soleId: partId, heelId: partId }).strict();
