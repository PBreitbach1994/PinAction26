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

## The ball model

Where the ball touches the lane, its surface slides relative to the lane until
the ball is fully rolling. The sliding speed is

    slip = v + w x r        (r = vector from the centre to the contact point)

Friction opposes the slip with force `mu * m * g`, capped so it never more than
cancels the slip in one step. The same force applied at the contact point also
twists the ball. That single rule produces the three phases of a real shot:

1. **Skid**: in the oil `mu` is small, so the ball keeps sliding and the side
   rotation the bowler put on it barely changes the direction.
2. **Hook**: past the oil `mu` is large, and the sideways part of the slip
   pushes the ball towards the pocket.
3. **Roll**: once the slip reaches zero the ball rolls straight on.

`mu` comes from the oil under the ball and the ball itself:

    coverage = 1 - exp(-coverageRate * oilDepth)
    mu = muDry * grip.dry * (1 - coverage) + muOil * grip.oil * coverage

`grip` combines coverstock, surface grit and differential (`ballGrip` in
`balls.ts`). The moment of inertia comes from the RG (`I = m * RG^2`), so
low-RG balls rev up and hook sooner.

### Tuning constants (`LANE_PHYSICS` in `oil.ts`)

| Constant            | Value | Why                                                                                                        |
| ------------------- | ----- | ---------------------------------------------------------------------------------------------------------- |
| `muOil`             | 0.02  | Ball barely hooks in the oil, so breakpoints land near the end of the pattern                              |
| `muDry`             | 0.20  | Commonly cited dry-lane friction for reactive resin                                                        |
| `coverageRate`      | 10    | The "hold" area outside the crown still skids; lower values made the ball hook at 24 ft on a 40 ft pattern |
| `rollingResistance` | 0.006 | Small; most speed is lost while skidding                                                                   |

They were chosen with `npm run tune`, which finds the pocket line for each
bowler style on each pattern and reports breakpoint, entry angle, speed loss
and strike rate.

### Reference ranges the tests hold the model to

| Behaviour                                           | Target                          | Test              |
| --------------------------------------------------- | ------------------------------- | ----------------- |
| Speed at the pins                                   | 78-92% of release speed         | `physics.test.ts` |
| Tweener pocket line on a house shot                 | breakpoint 30-46 ft, entry 3-7° | `physics.test.ts` |
| Hook responds to oil, revs, speed, tilt, coverstock | direction of change             | `physics.test.ts` |
| Pocket hit at 6°                                    | strikes most of the time        | `physics.test.ts` |
| Higher entry angle                                  | better carry than straight on   | `physics.test.ts` |
| Nose hit and light hit                              | leave pins                      | `physics.test.ts` |
| Left-hander                                         | exact mirror of right-hander    | `physics.test.ts` |
| Rack at rest                                        | all ten stand indefinitely      | `pins.test.ts`    |
| Tipped pin                                          | ≤ 6° rights itself, ≥ 9° falls  | `pins.test.ts`    |

## Determinism

A fresh `LaneSim` given the same throws produces bit-identical results.
Pin collisions are chaotic, though, and Rapier's internal ordering depends
on which bodies the world has created and removed before, so the _same_
shot on a simulation with a different history can leave different pins.
Anything that must reproduce results (tests, server replays) uses a fresh
simulation per game.

## Equipment and lanes (Phase 3)

- **Layout** (`balls.ts`): pin-to-PAP distance sets how much of the core's
  differential becomes track flare (most at about 3 3/8 in); drill angle
  shifts grip from the oil (low angles, earlier read) to the back end (high
  angles, later and sharper). The benchmark layout (50° x 4 1/2 in)
  reproduces the ball's rated behaviour exactly.
- **Surface**: lower grit grips more in the oil, polish saves energy.
- **Mass bias** adds a little back-end response for asymmetric cores.
- **Topography** (`topography.ts`): tilt and crown add gravity along the
  slope across the lane, at most a few boards over a shot (USBC allows
  0.040 in of tilt). Each lane number has its own fixed character.
- **Named patterns** are generated from published length, volume and ratio.

Tests check the direction of every effect (`equipment.test.ts`) and that
every pattern has a playable pocket line.

## Known limitations

- Track flare and layout are modelled as friction multipliers, not by
  simulating the ball's asymmetric inertia and axis migration.
- A straight-on pocket hit (0° entry) carries a little more often than in real
  bowling. Pin carry will be tuned further against the USBC pin carry study.
- The oil patterns are simplified shapes, not reproductions of named patterns.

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
