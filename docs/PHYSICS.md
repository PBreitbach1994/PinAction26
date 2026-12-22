# PinAction26 physics

The physics lives in `packages/core` and does not depend on the renderer, so it
runs in the browser, in tests and (later) on the server to verify tournament
scores. It is deterministic: the same `ThrowParams` on the same lane state
always produce the same result (there is a test for this).

## Pieces

| Part                                | Where                        | How                                                                      |
| ----------------------------------- | ---------------------------- | ------------------------------------------------------------------------ |
| Ball on the lane                    | `sim.ts` `applyLaneFriction` | Our own friction model (below), applied every step                       |
| Pins, deck, gutters, kickbacks, pit | `sim.ts`                     | [Rapier](https://rapier.rs) rigid bodies, 240 steps per second           |
| Oil pattern                         | `oil.ts`                     | Oil depth per board per foot, with breakdown and carry-down              |
| Ball specs                          | `balls.ts`                   | RG, differential, coverstock, surface grit, weight                       |
| Release                             | `throw.ts`                   | Laydown board, target at the arrows, speed, revs, axis rotation and tilt |
| Scoring                             | `scoring.ts`                 | Standard ten-pin scoring                                                 |

## The ball model (v2: rigid body with a real core)

While the ball is on the lane it is integrated by hand (`ballDynamics.ts`,
four substeps per physics step, only `+ - * /` and `sqrt` in the dynamics)
so every term is visible:

1. **Inertia.** The ball has three principal moments from its published
   specs: low RG along the pin axis, high RG = low + differential, and the
   intermediate axis = high - intermediate differential (mass bias). Symmetric
   cores have equal intermediate and high moments.
2. **Layout.** The pin is placed `pinToPap` inches of arc from the PAP (the
   bowler's spin axis at release) and turned around it by the drill angle.
3. **Dynamics.** Angular momentum changes only by friction torque at the
   contact patch; angular velocity is `w = I_world^-1 L`. With a lopsided core
   `w` migrates inside the ball: that is axis migration, and the moving
   contact ring is track flare. Nothing about flare is scripted.
4. **Oil on the cover.** About 400 patches on the ball each carry oil. The
   patch touching the lane exchanges oil with it; reactive covers soak oil in
   over time. A flaring ball keeps rolling onto fresh, drier cover, which is
   why flare adds hook.
5. **Friction** (`contact.ts`) comes from the film-to-roughness ratio, the
   tribologist's lambda: `film = lane oil x lane hold + 0.6 x ball oil`,
   `lambda = film / (filmScale x roughness(grit))`, lubrication
   `= 1 - exp(-lambda)`, and `mu = muDry(cover) x laneDry x (1 - lub) + muOil x lub`.
   Sanded covers are rougher, so they need more oil to hydroplane: they read
   the lane earlier.
6. **Topography** adds gravity along the lane's cross slope.

At the pin deck (or when it drops into a gutter) the ball is handed to
Rapier with its full state (position, velocity, spin, orientation, inertia).

### Constants (`CONTACT` and `COVER_PHYSICS` in `contact.ts`)

| Constant                   | Value                                              | Meaning                                      |
| -------------------------- | -------------------------------------------------- | -------------------------------------------- |
| `muOil`                    | 0.012                                              | Friction through a full oil film             |
| `filmScale`                | 0.2                                                | Oil per unit of lambda for a 2000-grit cover |
| `muDry` (plastic .. solid) | 0.085 .. 0.235                                     | Dry-lane friction by coverstock              |
| `absorbPerSecond`          | 0 .. 0.35                                          | How fast the cover soaks up oil              |
| Lane surface               | synthetic 1.0 / wood 1.08 dry, 1.0 / 0.85 oil hold |                                              |

They were chosen with a sweep (house-shot lines for each style stay
realistic, and effect sizes rank as the USBC ball motion study found:
surface > coverstock > core) and can be fitted to real shots (below).

### What each factor does (all tested in `equipment.test.ts` and `physics.test.ts`)

| Factor                           | Effect in the model                                                  | Measured on a house shot |
| -------------------------------- | -------------------------------------------------------------------- | ------------------------ |
| Ball surface 500 vs 4000 grit    | Sanded reads earlier, hooks more                                     | ~9 boards                |
| Coverstock (solid vs urethane)   | More dry friction, more absorption                                   | ~8 boards                |
| Core flare (pin 4.5 in vs 1 in)  | More flare, more fresh cover, more hook                              | ~2 boards                |
| Track flare                      | Strong reactive ~6.6 in, pearl ~4 in, urethane ~2 in, plastic < 1 in |                          |
| Pin-to-PAP                       | Flare peaks at 3-4.5 in, little at 1 in or 6.5 in                    |                          |
| Drill angle                      | Under a board for a symmetric core                                   | See below                |
| Lane surface (wood vs synthetic) | Wood hooks more                                                      | > 1 board                |
| Revs, speed, tilt, rotation      | More revs/rotation and less speed/tilt hook more                     |                          |
| Hand                             | A left-hander is the exact mirror image                              | < 0.02 board             |

**Drill angle** turns the pin around the spin axis. For a symmetric core
that only shifts the phase of a fast spin, so this model finds a small
effect. Bowlers report larger effects; whether they come from things not
modelled here (the bowler's axis changing in the release, asymmetric
cores' preferred spin axis, oil-ring effects) is exactly what measured
shots can settle.

## Calibrating against real shots

"Exact" is not reachable for any bowling simulation: real oil is a film a
few microns thick that moves, evaporates and soaks into covers differently
from ball to ball. What is reachable is _measurably close_:

1. Record real shots with a ball-tracking system (Kegel Specto or similar):
   speed, revs, board at the foul line and at the arrows, breakpoint, board
   at the pins, entry angle and speed at the pins. Note the ball, its layout
   and surface, the oil pattern and lane surface.
2. Put them in a CSV. Our template is `docs/calibration-template.csv`, but
   the importer also understands the metric names Specto uses for its
   readings (Launch Speed, Rev Rate, Laydown Point, Arrows, Breakpoint
   Board, Breakpoint Distance, Entry Board, Impact Angle, Entry Speed), in
   any order, comma, semicolon or tab separated, in mph or km/h (from the
   header, e.g. "Launch Speed (km/h)"). No tracker publishes a file export
   format, so the script prints which column it read each field from.
   Specto reads the entry board at 59.5 ft; we compare it with the board at
   the head pin (60 ft).
3. Run `npx tsx packages/core/scripts/calibrate.ts shots.csv`. Fields the
   file lacks can be given on the command line; Specto doesn't measure axis
   rotation or tilt, so for example `--axis-rotation 45 --axis-tilt 14`. It
   fits the constants above to the shots and prints each shot's error
   before and after. Adopt the fitted values in `contact.ts`, then re-run
   `scripts/ratings.ts` and the tests.

Until real shots are available, the model is checked against published
measurements instead: USBC's ramp throw (17 mph, 250 rpm) reaches the pins
at about 14 mph rolling at about 550 rpm, as USBC reports; a tweener's
pocket line enters at 3-7°, USBC's range from league bowlers to elite
professionals; and pin carry follows USBC's ramp data (above).

The fitter is checked by a self-test (`calibrate.test.ts`): shots generated
from secretly changed constants are fitted from the defaults, and the hidden
constants come back within 5%.

## Ball ratings (0-100)

Ratings are measured, not guessed (`ratingsMeasure.ts`): every ball is thrown
through the physics on the same reference shot (a tweener on a fresh 40 ft
house shot, benchmark layout, factory surface), and its hook (boards), length
(breakpoint distance) and backend (entry angle) are scaled 0-100 across all
balls. `scripts/ratings.ts` writes `ballRatings.ts`; a test re-measures them
so they always match the physics. Published finishes with a compound or
polish count as smoother than their sanding grit (see `catalogue.ts`).

## Equipment and lanes (Phase 3)

- **Layout, surface and mass bias**: see "The ball model" above.
- **Topography** (`topography.ts`): tilt and crown add gravity along the
  slope across the lane, at most a few boards over a shot (USBC allows
  0.040 in of tilt). Each lane number has its own fixed character.
- **Named patterns** are generated from published length, volume and ratio.

Tests check the direction of every effect (`equipment.test.ts`) and that
every pattern has a playable pocket line.

## Determinism (the server replays every ball)

The same throw must knock down the same pins in every browser and on the
server, so:

- **Fresh world per ball.** `LaneSim.setPins` rebuilds the Rapier world, so a
  ball's outcome can't depend on earlier balls (Rapier's contact caches and
  island order otherwise carry over).
- **Deterministic engine build:** `@dimforge/rapier3d-deterministic-compat`
  (Rapier's docs: cross-platform determinism needs its `enhanced-determinism`
  feature, which the plain npm packages are built without).
- **Exactly specified maths.** `Math.sin`, `exp`, `atan2`, `hypot`, `pow` and
  `**` may differ in the last bit between JavaScript engines. The simulation
  uses `dmath.ts` instead (fdlibm's algorithms, built from operations IEEE 754
  defines exactly); ESLint refuses the others in simulation files.
  `test/dmath.test.ts` checks them against `Math` to ~1e-15.
- `test/replay.test.ts` plays whole games the way the device does and
  replays each ball from the saved records; the browser test
  "the server's replay of every ball matches" compares Chrome with Node.

## Pin carry (calibrated against USBC)

USBC's Bowlscore ramp studies roll a ball into the rack at about 14 mph and
550 rpm at 23 offsets (0 to 5.5 in from the head pin's centre) at each entry
angle (USBC 2020 String Pinsetter Research Report; Pin Carry Study, Bowl
Expo 2009). `src/usbcCarry.ts` holds their numbers and runs the same grid
through our pins (a rolling ball at 14 mph turns at ~550 rpm).

The pin-deck contact constants (`PIN_CONTACT` in `sim.ts`: pin friction
0.35, pin restitution 0.4, ball restitution 0.7) were chosen by a grid search
(`scripts/tuneCarry.ts`) scored on three impact speeds: the strike rate per
angle, USBC's 90%+ "sweet spot" (offsets ~2-3 in) and light hits leaving
pins. Strike rate averaged over the 23 offsets:

| Entry angle | Ours | USBC |
| ----------- | ---- | ---- |
| 0°          | 30%  | 36%  |
| 1°          | 39%  | 39%  |
| 2°          | 35%  | 41%  |
| 3°          | 35%  | 48%  |
| 4°          | 56%  | 53%  |
| 5°          | 56%  | 57%  |
| 6°          | 52%  | 59%  |
| 7°          | 61%  | 60%  |
| 8°          | 56%  | 59%  |
| 9°          | 56%  | 51%  |
| 10°         | 48%  | 39%  |

Pin action is chaotic, so each figure from 23 single shots is good to about
±10 points. The sweet spot strikes almost every time, and light hits leave
the 10 pin, as in USBC's graphs (`test/carry.test.ts` holds both).
Report: `npx tsx packages/core/scripts/usbcCarry.ts`.

## Ball wear (`wear.ts`)

Career balls wear as they are used. After each finished game, every owned
ball thrown in it gets one more game on its surface and soaks up oil:

- The surface smooths towards a 4000-grit lane shine (63% of the way after
  60 games), so a sanded ball reads the lane later and later. Resurfacing
  restores it (and lets some oil out).
- The cover soaks up oil at a rate set by its absorption (solid reactive the
  fastest, plastic not at all). A fully soaked cover has 15% less dry
  friction: it hooks less. De-oiling draws 85% of it out.

These rates are tuning choices (no study publishes them), set so a ball
loses its edge over a few dozen games. Throws carry the ball's grit and soak;
the server checks them against the ball's state.

## Known limitations

- Oil is not removed from the lane during a shot by the ball model; lane
  breakdown between shots uses the rule in `applyBreakdown`.
- Holes (finger and thumb) are not removed from the mass, and static
  weights are ignored.
- The friction model is phenomenological (lambda ratio) with fitted
  constants, not a micro-scale contact simulation.
- The pin's base is a hexagonal hull, so a pin dropped at a slight tilt can,
  for a few angles below its balance point (e.g. 5.5°), still topple.
  Pins tipped past ~9° always fall, as real pins do.
- No published data for Brooklyn hits (crossing to the far side of the head
  pin), so carry there is whatever the contact constants give.
- The house patterns are simplified shapes; the named patterns (PBA, Kegel)
  follow their published length, volume and ratio, not every load and buff.

## Bugs the tests guard against

- **Pins toppling at rest.** Pins created "asleep" in Rapier became unstable
  when they woke, and a pin hull with a finely divided base rocked on the deck.
  Pins now start awake and have a hexagonal base.
- **Ball hopping before the head pin.** Separate lane and deck colliders left a
  seam the ball caught on. The lane and deck are now one surface.
- **Ball sinking through the deck.** Pins pressing on the ball pushed it out
  of the bottom of a thin lane collider (39 of 585 shots), and kickbacks
  were too low. Floors are now 2 m slabs and kickbacks are full height.
- **Backspin at release.** An early sign error gave the ball backspin. The
  release tests check the spin direction for both hands.

## Other bowlers' wear (lane traffic)

In events the oil is also worn by the other bowlers on the pair
(`traffic.ts`): 4 to 6 on a pair, two in a stepladder final. Running the full
simulation for each of their balls would take minutes, so each simulated bowler
has a line (laydown, breakpoint about pattern length minus 31, into the pocket,
12% left-handed), misses a little, throws straight spare balls across the lane,
and moves inside as the lane dries. Those paths wear the oil through the same
`applyBreakdown` as real balls. It is all seeded plain arithmetic, so the
bowler's device and the server get identical oil.

How fast it wears is a tuning choice, since nobody publishes oil moved per
ball: simulated balls pull 1.5 times what a ball of yours does.
`npx tsx packages/core/scripts/traffic.ts [pattern] [bowlers]` prints the
effect. With five bowlers, a benchmark shot on the house pattern moves about a
board over three games and the playable lines narrow; on the 38 ft sport
pattern about 3 boards; on the 33 ft one, 12.

What a game's lanes went through is stored with it (`games.prep`), so replays
and the server's check of each ball start from the same oil.
