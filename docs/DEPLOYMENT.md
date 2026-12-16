# Deployment

PinAction26 is currently a static site served by nginx in one container.
Phase 2 adds a game server and a database to the same `docker-compose.yml`.

## Requirements

- A Proxmox VM or LXC container with Docker. 1 vCPU and 1 GB RAM is plenty
  for Phase 1; plan on 2 vCPU and 4 GB once the server and database arrive.
  All 3D rendering happens in each player's browser, so the server needs no GPU.
- A Cloudflare account with your domain, for the tunnel.

## Option A: one command on Proxmox (recommended)

`deploy/proxmox/create-ct.sh` creates an unprivileged Debian 12 LXC
container (CT) with Docker nesting enabled, installs Docker, downloads the
game, builds it and starts it. Run it as root in the **Proxmox host's**
shell (Datacenter → your node → Shell):

```bash
curl -fsSLO https://raw.githubusercontent.com/PBreitbach1994/PinAction26/main/deploy/proxmox/create-ct.sh
bash create-ct.sh
```

The defaults are 2 cores, 2 GB RAM, a 12 GB disk on `local-lvm`, DHCP on
`vmbr0`, and the next free CT ID. Override any of them, for example:

```bash
CTID=126 STORAGE=local-zfs IP=192.168.1.126/24 GATEWAY=192.168.1.1 bash create-ct.sh
```

| Variable                    | Default             | Meaning                                        |
| --------------------------- | ------------------- | ---------------------------------------------- |
| `CTID`                      | next free ID        | Container ID                                   |
| `STORAGE`                   | `local-lvm`         | Storage for the CT disk                        |
| `TEMPLATE_STORAGE`          | `local`             | Storage holding CT templates                   |
| `BRIDGE`                    | `vmbr0`             | Network bridge                                 |
| `IP` / `GATEWAY`            | `dhcp` / none       | Static address in CIDR form, plus gateway      |
| `CORES` / `MEMORY` / `DISK` | `2` / `2048` / `12` | CPU cores, RAM (MB), disk (GB)                 |
| `PORT`                      | `8080`              | Port the game is served on inside your network |
| `TUNNEL_TOKEN`              | none                | Cloudflare Tunnel token; starts the tunnel too |

When it finishes it prints the address, for example
`http://192.168.1.126:8080`.

To set up the Cloudflare Tunnel in the same run, create the tunnel first
(next section), copy its token, then:

```bash
TUNNEL_TOKEN=eyJh... bash create-ct.sh
```

Or add it to an existing CT later:

```bash
curl -fsSLO https://raw.githubusercontent.com/PBreitbach1994/PinAction26/main/deploy/proxmox/add-tunnel.sh
TUNNEL_TOKEN=eyJh... bash add-tunnel.sh 126
```

To update to the latest version:

```bash
curl -fsSLO https://raw.githubusercontent.com/PBreitbach1994/PinAction26/main/deploy/proxmox/update-ct.sh
bash update-ct.sh 126
```

## Option B: any machine with Docker

```bash
git clone https://github.com/PBreitbach1994/PinAction26.git
cd PinAction26
docker compose up -d --build
curl http://localhost:8080/healthz
```

> **LXC note:** if you create the CT by hand, Docker inside an unprivileged
> CT needs `nesting=1` and `keyctl=1` (Options → Features).

The image runs the engine's unit tests while building, so a broken build
never replaces a working one.

## Cloudflare Tunnel

In the Cloudflare dashboard: **Zero Trust → Networks → Tunnels → Create a
tunnel**, type _Cloudflared_. On the "install connector" step, choose
**Docker** and copy only the token (the long `eyJ...` string). The tunnel
runs as a container next to the game (`docker compose --profile tunnel`), so
there's nothing to install on the CT itself.

Then add a **public hostname**:

| Field              | Value                         |
| ------------------ | ----------------------------- |
| Subdomain / domain | e.g. `bowling.yourdomain.com` |
| Service            | `HTTP` → `web:8080`           |

`web:8080` is the game container's name on the Compose network. WebSockets
(needed for online play later) work through tunnels with no extra settings.
The token is stored in `/opt/pinaction26/.env` inside the CT, readable only
by root.

## 3. Sign-in (Phase 2)

To sign people in with their email like your other apps, add a Cloudflare
Access application for the hostname with the **One-time PIN** login method.
The game server will read the verified identity from Cloudflare's signed
header, so there are no passwords to store.

## Updating (Option B)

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
