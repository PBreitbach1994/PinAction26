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

- Straight-on pocket hits carry a little too often; tune pin carry against
  the USBC pin carry study.
- The physics engine is inlined as base64 (≈2 MB gzipped). Loading it as a
  separate `.wasm` file would cut the download and allow streaming compile.
- Server-side physics replay. Today the server applies the rules to each
  ball (it rejects impossible pinfalls and computes every score) but trusts
  which pins the client's physics knocked down. Replaying throws on the
  server needs care: Rapier is
  deterministic, but pin results depend on the simulation's history, so each
  game must be simulated on a fresh `LaneSim` on both sides, and JavaScript's
  `Math.sin`/`exp` can differ by a last bit between browsers; both need
  handling before tournament scores are verified rather than trusted.
- The coach ("Find my line") runs on the main thread and pauses the game for
  about a second on slow devices; move it to a Web Worker.
