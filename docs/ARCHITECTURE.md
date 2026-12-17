# Architecture

```
apps/client  ──uses──▶  packages/core  ◀──uses──  apps/server
(three.js, Preact,       (physics, rules,          (Fastify, PostgreSQL,
 Web Audio)               no DOM / no WebGL)        Cloudflare Access)
      │                                                  ▲
      └──────────────── /api over HTTPS ─────────────────┘
```

## Principles

1. **The engine knows nothing about graphics.** `packages/core` runs in a
   browser, in Node for tests, and later on the server. Anything that
   decides an outcome (physics, scoring, turn order, the timing meter) lives
   there and is unit-tested.
2. **Throws are data.** A `ThrowParams` object fully describes a delivery.
   The simulation is deterministic, so the server can replay a throw to
   verify a tournament score instead of trusting the client.
3. **The client is a thin view.** The `GameController` owns a `Match` (rules)
   and a `LaneSim` (physics) and copies poses into the `LaneScene` (3D) each
   frame. UI components read signals and never change game state directly.

## Core (`packages/core/src`)

| Module                          | Responsibility                                                                                                    |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `lane.ts`                       | USBC lane and pin dimensions, board numbering                                                                     |
| `oil.ts`                        | Oil patterns, friction from oil depth, breakdown and carry-down                                                   |
| `balls.ts`                      | Ball specs and how they grip the lane                                                                             |
| `bowler.ts`                     | Bowling styles: rev rate, axis tilt, speed range, accuracy, default line                                          |
| `throw.ts`                      | Converts a throw into the ball's starting position, velocity and spin                                             |
| `sim.ts`                        | `LaneSim`: Rapier world, ball friction model, pins, gutters, shot analysis                                        |
| `lines.ts`                      | Finds the target that hits the pocket (used by the coach)                                                         |
| `scoring.ts`                    | Ten-pin scoring, marks, splits, game stats                                                                        |
| `session.ts`                    | `Match`: turns, racks between balls, shot events                                                                  |
| `meter.ts`                      | The three-click timing meter and release quality                                                                  |
| `ballDynamics.ts`, `contact.ts` | Physics v2: the ball as a rigid body with a real inertia tensor, surface oil and lane friction (see `PHYSICS.md`) |
| `topography.ts`                 | Per-lane tilt and crown                                                                                           |
| `career.ts`                     | Career tiers, events, XP, attributes, simulated opponents                                                         |
| `challenges.ts`                 | Challenge definitions and scoring, the daily challenge                                                            |
| `league.ts`                     | Handicap, round-robin pairings, league points, tournament brackets                                                |
| `calibrate.ts`                  | Fits physics constants to measured shots                                                                          |

## Client (`apps/client/src`)

| Module                                       | Responsibility                                                                |
| -------------------------------------------- | ----------------------------------------------------------------------------- |
| `main.tsx`                                   | Boot: load physics, create scene and controller, run the frame loop, keyboard |
| `game/controller.ts`                         | Runs a game; the only writer of game signals                                  |
| `game/celebrations.ts`                       | Headline and crowd intensity for shot events                                  |
| `render/laneScene.ts`                        | three.js scene: lane, pins, ball, aim line, trail, oil overlay, camera        |
| `render/textures.ts`                         | Procedurally drawn textures (no image assets)                                 |
| `render/centers.ts`, `render/centerScene.ts` | The bowling centers: themes, drawn textures, and the room built from them     |
| `ui/*`                                       | Preact components: menu, setup, HUD, scoreboard, meter, results               |
| `audio.ts`                                   | Synthesised sound effects                                                     |
| `settings.ts`                                | Settings saved in the browser (`localStorage`)                                |

## Server (`apps/server/src`)

| Module                       | Responsibility                                                       |
| ---------------------------- | -------------------------------------------------------------------- |
| `main.ts`                    | Config, database migration (retries while PostgreSQL starts), listen |
| `config.ts`                  | Environment variables, validated; refuses dev sign-in in production  |
| `auth.ts`                    | Verifies Cloudflare Access JWTs (signature, issuer, audience)        |
| `members.ts`                 | Player list and admins                                               |
| `repo.ts`                    | Users, games, balls, stats (SQL)                                     |
| `career.ts`, `challenges.ts` | Career progress and challenge results, settled by the server         |
| `cloudflare.ts`              | Syncs the player list to a Cloudflare Zero Trust list (outbox)       |
| `duels.ts`                   | Asynchronous head-to-head games                                      |
| `live.ts`                    | Live rooms over WebSocket (in memory; each ball saved as it lands)   |
| `leagues.ts`                 | League weeks, pairings and standings, computed from saved games      |
| `tournaments.ts`             | Seeding, brackets, byes and advancement                              |
| `app.ts`                     | HTTP routes                                                          |
| `migrations.ts`              | Schema, applied in order and recorded                                |

**Saving games.** Every ball is a `ShotRecord` (pins left, where they
stand, gutter, a compact ball track). The client keeps the game in progress
in `localStorage` and queues each ball for upload (`net/saveQueue.ts`), so a
reload, a closed tab or a dropped connection loses nothing. The server
rebuilds the match from the saved balls with `Match.restore` and runs each
new ball through the same rules, so it rejects impossible or out-of-turn
balls and computes every score itself. Retries are idempotent (`seq`).

**The server replays every ball.** The device sends the throw (aim, speed,
revs, axis, release error, ball and its drilling) with its result. The
server checks the throw is one the bowler's style and career limits can
produce (`implausibleThrow`) and, in career games, that the ball is in the
bowler's arsenal as drilled and surfaced. It then simulates the ball itself
(`replayNextBall`, on worker threads: `apps/server/src/replayer.ts`) and
saves its own result. The device's result is only a prediction. They agree
because:

- each ball runs on a brand-new physics world (`LaneSim.setPins` rebuilds
  it), so nothing from earlier balls leaks in;
- the state going into a ball (oil wear, where leftover pins stand, the
  lane's tilt and surface from its number) comes from the saved records
  and the game's lane, which both sides use;
- the engine is Rapier's cross-platform deterministic build
  (`@dimforge/rapier3d-deterministic-compat`), and our own ball model uses
  only exactly specified maths (`dmath.ts`: fdlibm algorithms built from
  `+ - * /` and `sqrt`; lint forbids `Math.sin` and friends in the
  simulation).

If they ever disagree, the server keeps its result (the device's is stored
in `rolls.device_record` for diagnosis), the reply says `corrected`, and
the game reloads from the server between balls with a notice (live rooms
broadcast the server's result to everyone). A browser test bowls real balls
in Chrome on a tilted wood lane and checks the server (Node) agrees on
every one. What can't be checked is the timing itself: a perfectly timed
release is a legitimate throw. Challenges are still scored from the
device's results.

**Who can play.** Cloudflare Access proves the email; the server checks it
against the player list (`allowed_emails`) and `ADMIN_EMAILS`.

## The physics engine download

Rapier's npm package inlines its WebAssembly as a base64 string. For
production builds, `apps/client/build/rapierWasm.ts` decodes it back into a
hashed `rapier-*.wasm` file (byte-identical to the package's own `.wasm`),
which the browser compiles while it downloads and caches separately from the
game code. About 1.2 MB compressed instead of about 2 MB, and 0.97 MB of
JavaScript to parse instead of 5 MB. Development and Node (tests, server)
use the package as it is.

## Timing

Physics runs at a fixed 240 steps per second. The frame loop accumulates
real time and runs as many fixed steps as needed (capped, so a slow device
slows down instead of freezing). Fixed steps keep the simulation identical
on every device.

## Tests

| Suite                     | Where                           | Runs           |
| ------------------------- | ------------------------------- | -------------- |
| Unit tests (engine)       | `packages/core/test`            | `npm test`     |
| Unit tests (client logic) | `apps/client/test`              | `npm test`     |
| Browser tests             | `apps/client/e2e`               | `npm run e2e`  |
| Physics report            | `packages/core/scripts/tune.ts` | `npm run tune` |

## Leagues and tournaments

Standings are never stored: `leagueDetail` recomputes them from the saved
league games each time (week by week, with each bowler's handicap from
their average _before_ that week), so a corrected or late game can't leave
the table out of step. Tournament results are stored as they happen
(`onTournamentGameComplete` runs in the same transaction as the final ball),
because the winner has to move into the next round.

Pairings for week _w_ include only bowlers who joined before week _w_
started (anyone joining during week 1 counts for week 1). A bowler who
joins mid-season starts the following week, and since leaving is only
allowed before the season starts, the weeks already bowled never change.
Organisers (and admins) can delete a league or tournament; games already
bowled stay in each bowler's history. A stalled tournament match can be
settled by the organiser with a walkover.
