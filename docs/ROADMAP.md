# Roadmap

| Phase                                   | Scope                                                                                                                                                    | Status          |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| **1. Playable core**                    | 3D lane, timing meter, ball physics with oil, pin action, ten-pin scoring, bumpers, sound toggle, celebrations, pass-and-play for 1-4                    | ✅ This release |
| **2. Accounts and saves**               | Email sign-in through Cloudflare Access, profiles, every game and stat saved (PostgreSQL)                                                                | Next            |
| **3. Lane science and pro shop** (next) | Catalogue of current market balls (real names and published specs), drilling layouts (pin and CG), more oil patterns, lane topography, deeper carry-down |                 |
| **4. Career mode**                      | Local league → regional → pro tour. Bowler stats grow with play (revs, speed control, accuracy) and equipment matters                                    |                 |
| **5. Challenges**                       | Spare drills, pin-target challenges, daily challenge                                                                                                     |                 |
| **6. Online multiplayer**               | Live head-to-head and group games, plus asynchronous "bowl now, compare later"; server-verified scores                                                   |                 |
| **7. Leagues and tournaments**          | Weekly league nights with handicaps and standings, bracket tournaments                                                                                   |                 |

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
- Server-side score verification by replay (Phase 6/7). Rapier is
  deterministic, but pin results depend on the simulation's history, so each
  game must be simulated on a fresh `LaneSim` on both sides, and JavaScript's
  `Math.sin`/`exp` can differ by a last bit between browsers; both need
  handling before tournament scores are verified rather than trusted.
- The coach ("Find my line") runs on the main thread and pauses the game for
  about a second on slow devices; move it to a Web Worker.
