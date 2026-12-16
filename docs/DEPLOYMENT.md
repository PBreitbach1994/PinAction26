# Deployment

PinAction26 is currently a static site served by nginx in one container.
Phase 2 adds a game server and a database to the same `docker-compose.yml`.

## Requirements

- A Proxmox VM or LXC container with Docker. 1 vCPU and 1 GB RAM is plenty
  for Phase 1; plan on 2 vCPU and 4 GB once the server and database arrive.
  All 3D rendering happens in each player's browser, so the server needs no GPU.
- A Cloudflare account with your domain, for the tunnel.

## 1. Run the container

On the VM / LXC:

```bash
git clone https://github.com/PBreitbach1994/PinAction26.git
cd PinAction26
docker compose up -d --build
```

Check it:

```bash
curl http://localhost:8080/healthz
```

The image runs the engine's unit tests while building, so a broken build
never replaces a working one.

> **LXC note:** Docker inside an unprivileged LXC needs `nesting=1` (and
> usually `keyctl=1`) in the container's Options → Features in Proxmox.

## 2. Cloudflare Tunnel

In the Cloudflare dashboard: **Zero Trust → Networks → Tunnels → Create a
tunnel** (type _Cloudflared_). Install the connector on the same VM with the
command Cloudflare shows, then add a public hostname:

| Field              | Value                         |
| ------------------ | ----------------------------- |
| Subdomain / domain | e.g. `bowling.yourdomain.com` |
| Service            | `HTTP` → `localhost:8080`     |

WebSockets (needed for online play later) work through tunnels with no extra
settings.

## 3. Sign-in (Phase 2)

To sign people in with their email like your other apps, add a Cloudflare
Access application for the hostname with the **One-time PIN** login method.
The game server will read the verified identity from Cloudflare's signed
header, so there are no passwords to store.

## Updating

```bash
git pull
docker compose up -d --build
```

## Smoke-testing a deployment

The browser test suite can run against a live URL:

```bash
cd apps/client
npx playwright install chromium
PW_BASE_URL=https://bowling.yourdomain.com npx playwright test
```
