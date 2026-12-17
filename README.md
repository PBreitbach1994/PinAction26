# PinAction26

A 3D bowling game in the browser with real lane physics: oil patterns, ball
specs (RG, differential, coverstock), rev rate, axis tilt and rotation, and
pins that fly like real pins.

**Today:** single lane, 1-4 players taking turns on one device,
timing-meter controls, classic ten-pin scoring, optional bumpers, five oil
patterns with lane wear, sound effects and celebrations. Sign in with your
email (Cloudflare Access) and every ball is saved: resume unfinished games
on any device, see your history and career stats. Admins manage who may
play. Career mode (league night to the pro tour, with a pro shop of 45
real balls), challenges with leaderboards, named PBA and Kegel oil
patterns, drilling layouts and lanes with their own tilt. See
[docs/ROADMAP.md](docs/ROADMAP.md) for what comes next.

## Play locally

Requires Node.js 20 or newer.

```bash
npm install
npm run dev
```

Then open http://localhost:5173. To run the server too, see
[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## Project layout

| Path            | What                                                                                                                            |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `packages/core` | Game engine: physics, oil, balls, scoring, match flow, timing meter. No graphics.                                               |
| `apps/client`   | The browser game: 3D scene (three.js), UI (Preact), sound (Web Audio).                                                          |
| `deploy/`       | nginx configuration for the production container.                                                                               |
| `docs/`         | [Architecture](docs/ARCHITECTURE.md), [physics](docs/PHYSICS.md), [deployment](docs/DEPLOYMENT.md), [roadmap](docs/ROADMAP.md). |

## Checks

Every push runs these in GitHub Actions; run them locally before pushing:

```bash
npm run check
```

That runs type checking, linting, formatting, unit tests and a production
build. Browser tests (real Chromium, desktop and phone layouts):

```bash
npm run e2e
```

To see how the physics behaves for each bowling style and oil pattern:

```bash
npm run tune
```

## Deploy

On a Proxmox host, one command creates a CT and starts the game:

```bash
curl -fsSLO https://raw.githubusercontent.com/PBreitbach1994/PinAction26/main/deploy/proxmox/create-ct.sh
bash create-ct.sh
```

Anywhere else with Docker: `bash deploy/update.sh` (port 8080). See
[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for options and the Cloudflare
Tunnel.
