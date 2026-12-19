# Deployment

PinAction26 runs as four containers from `docker-compose.yml`:

| Container | Job                                                         |
| --------- | ----------------------------------------------------------- |
| `web`     | nginx: serves the game, forwards `/api` to the server       |
| `server`  | Game server (accounts, saved games, stats, player list)     |
| `db`      | PostgreSQL. Data lives in the `db-data` Docker volume       |
| `backup`  | Dumps the database every night to `backups/`, keeps 14 days |
| `tunnel`  | Optional Cloudflare Tunnel (`--profile tunnel`)             |

Settings are in `.env` (root-only), created by `deploy/update.sh` with a
random database password.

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

To change settings (sign-in, admins, port):

```bash
curl -fsSLO https://raw.githubusercontent.com/PBreitbach1994/PinAction26/main/deploy/proxmox/configure-ct.sh
bash configure-ct.sh 126 ADMIN_EMAILS=you@example.com,friend@example.com
```

## Option B: any machine with Docker

```bash
git clone https://github.com/PBreitbach1994/PinAction26.git
cd PinAction26
bash deploy/update.sh
```

Change settings with `bash deploy/set-env.sh KEY=VALUE ...`.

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

## Sign-in and the player list

1. In Cloudflare Zero Trust → Access → Applications, add a **self-hosted**
   application for the game's hostname, login method **One-time PIN**, with
   a policy that allows **Everyone**. Access proves people own their email.
2. Copy the application's **AUD tag** and your **team domain**
   (`yourteam.cloudflareaccess.com`), then on the Proxmox host:

   ```bash
   bash configure-ct.sh 100 CF_ACCESS_TEAM_DOMAIN=yourteam.cloudflareaccess.com CF_ACCESS_AUD=<aud tag> ADMIN_EMAILS=you@example.com
   ```

3. Sign in as an admin, open **Admin: player list** from the menu and add
   the people who may play. Anyone else who signs in is told to ask an admin.

The server checks the signature of Cloudflare's token on every request, so
someone reaching the container directly (e.g. on the LAN at port 8080) can't
pretend to be signed in. `ADMIN_EMAILS` admins can't be removed in-game,
so you can't lock yourself out. `PLAYER_LIST=off` lets anyone who signs in
play.

## Updating (Option B)

```bash
git pull
bash deploy/update.sh
```

## Cloudflare sync: adding players to Cloudflare automatically

With this on, adding someone on the in-game **Admin: player list** screen
also adds them to the game's **Cloudflare Access policy** (as an "Emails"
include rule), and removing them takes them out again. Nobody has to touch
the Cloudflare dashboard to let a new bowler in.

1. **Create an API token.** Cloudflare dashboard → My Profile → API Tokens →
   Create Token → **Create Custom Token**. Permission: **Account → Access:
   Apps and Policies → Edit**, limited to your account. Copy the token.
2. **Find your account ID:** on the dashboard home page (right side,
   "Account ID"), or in the URL after `dash.cloudflare.com/`.
3. **On the Proxmox host:**

   ```bash
   curl -fsSLO https://raw.githubusercontent.com/PBreitbach1994/PinAction26/main/deploy/proxmox/cloudflare-sync-ct.sh
   bash cloudflare-sync-ct.sh 100
   ```

   It asks for the account ID and token (the token isn't shown as you type)
   and an optional policy ID: leave it blank. The server finds the Access
   application with the game's AUD (`CF_ACCESS_AUD`) and uses its Allow
   policy. It then runs a first sync and prints the result.

If the application has more than one Allow policy, the script says so; run
it again and give the policy ID (Zero Trust → Access → Policies, open the
policy: the ID is in the address bar).

**What it will and won't touch.** It only adds and removes single-email
include rules. Email domains, groups, lists, exclude and require rules, and
session settings are sent back exactly as they were. It never removes an
email it didn't add (only people an admin removes in the game), refuses to
change a policy that isn't Allow, and refuses any change that would leave
the policy letting nobody in. Cloudflare saves a policy as a whole, so each
change re-reads the policy just before writing: avoid editing that policy in
the dashboard during the second it takes.

The Admin screen shows the sync status, a **Sync now** button, and
**Import** for emails that were already on the policy. Changes are queued in
the database and retried if Cloudflare is unreachable, and every 10 minutes
the server adds anyone on the player list that Cloudflare is missing.

**Prefer a Zero Trust email list?** Set `CF_ACCESS_LIST_ID` (with a token
that has **Zero Trust → Edit**) and include that list in your policy; the
game then edits the list instead of the policy.

## Turn notifications

Players switch notifications on per device in Settings. Nothing to set
up: the server makes its push key pair on first start and keeps it in the
database (so devices stay subscribed across updates). The CT needs outbound
HTTPS to the browsers' push services (fcm.googleapis.com,
updates.push.services.mozilla.com, web.push.apple.com and similar), which
a normal home network allows. Notifications need the HTTPS site (the
Cloudflare Tunnel), not `http://10.0.0.x:8080`.

On iPhone and iPad, Safari only offers notifications to a site added to
the home screen (Share, then "Add to Home Screen").

Optional: `PUSH_SUBJECT` (an `https://` URL or `mailto:` address) is sent
to the push services as the contact for this server; it defaults to the
project's GitHub page.

## Backups and restore

Nightly dumps are in `/opt/pinaction26/backups` inside the CT (and in your
Proxmox backups of the CT). To restore one:

```bash
cd /opt/pinaction26
gunzip -c backups/pinaction-YYYYMMDD-HHMM.sql.gz | docker compose exec -T db psql -U pinaction -d pinaction
```

(Restore into an empty database: stop the server first with
`docker compose stop server`.)

## Smoke-testing a deployment

The browser test suite can run against a live URL:

```bash
cd apps/client
npx playwright install chromium
PW_BASE_URL=https://bowling.yourdomain.com npx playwright test
```
