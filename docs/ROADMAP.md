# Roadmap

| Phase                            | Scope                                                                                                                                                                                                     | Status  |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| **1. Playable core**             | 3D lane, timing meter, ball physics with oil, pin action, ten-pin scoring, bumpers, sound toggle, celebrations, pass-and-play for 1-4                                                                     | ✅ Done |
| **2. Accounts and saves**        | Email sign-in through Cloudflare Access, profiles, every game and stat saved (PostgreSQL), admin player list                                                                                              | ✅ Done |
| **3. Lane science and pro shop** | Real market balls with published specs, drilling layouts, surface grit, named oil patterns, lane topography, physics v2 (rigid-body ball)                                                                 | ✅ Done |
| **4. Career mode**               | Six tiers from league night to a pro tour; XP and attributes; prize money buys and maintains equipment                                                                                                    | ✅ Done |
| **5. Challenges**                | Spare drills, pin-target challenges, daily challenge, leaderboards                                                                                                                                        | ✅ Done |
| **6. Online multiplayer**        | Live rooms (up to four bowlers, each on their own device) and duels ("bowl now, compare later"); scores computed by the server                                                                            | ✅ Done |
| **7. Leagues and tournaments**   | Weekly handicap leagues (round-robin, 2+1 points, standings) and knockout tournaments (seeded by average, byes, optional handicap, walkovers); season results and champions; menu badge for games to bowl | ✅ Done |

Next (planned December 2026):

| Phase                    | Features                                                                                                                                                                                                                        |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **8. Realism**           | Your real consistency (shot-to-shot spread from your sensor numbers); ball wear and maintenance (covers dull and soak up oil; resurface and de-oil); lane pairs (alternate lanes each frame) and an oil map; spare system coach |
| **9. Replays and tools** | Replays of any saved ball; ball test drive in the pro shop; watching live games                                                                                                                                                 |
| **10. Social**           | Turn notifications (browser push); center records and honor board; shareable score cards; stepladder finals                                                                                                                     |
| **11. Big builds**       | Team leagues; a visible bowler on the approach; install as an app (offline practice)                                                                                                                                            |

Since the phases:

- Server replays every throw with deterministic physics; pin carry
  calibrated against USBC ramp data; oil carry-down reworked.
- Bowlers can enter their own measured release (speed, revs, tilt,
  rotation from a Storm Sensor, Specto...); there is no per-shot hook
  control: hook comes from the ball and the line.
- Choose the layout when buying a ball.
- Five bowling centers (visual), chosen in Play; career events at their own.

Decisions so far:

- Login: Cloudflare Access with email one-time PIN (same as other apps).
- Ball names: real names and specs for now (non-commercial, for fun).
- Career progression: a mix of stat growth and equipment.
- Online: both live and asynchronous play.
- Leagues: with handicaps.
- Chat: not yet.
- Player list: managed in-game by admins, synced to a Cloudflare Zero Trust email list.

## Ideas parked for later

- Career opponents bowl visibly on the neighbouring lanes (today their
  games are simulated statistically from their averages).
- Lane choice per career event (today each event game gets its own lane).
- Ball "breakdown" over a season and oil absorption.

## Known issues and tuning work

- Ball motion is checked against published USBC figures, not yet against
  real tracker shots: a few dozen shots from a Specto (or similar) would let
  `scripts/calibrate.ts` fit the friction constants to real lanes.
