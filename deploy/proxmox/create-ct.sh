#!/usr/bin/env bash
# Creates a Proxmox LXC container (CT) running PinAction26 in Docker.
#
# Run as root on a Proxmox VE host shell:
#
#   bash create-ct.sh
#
# Everything can be overridden with environment variables, for example:
#
#   CTID=126 STORAGE=local-zfs BRIDGE=vmbr1 IP=192.168.1.126/24 GATEWAY=192.168.1.1 bash create-ct.sh
#
# To also start a Cloudflare Tunnel, pass the tunnel token from the
# Cloudflare dashboard (Zero Trust → Networks → Tunnels):
#
#   TUNNEL_TOKEN=eyJh... bash create-ct.sh
set -euo pipefail

CTID="${CTID:-$(pvesh get /cluster/nextid)}"
HOSTNAME="${HOSTNAME_CT:-pinaction26}"
CORES="${CORES:-2}"
MEMORY="${MEMORY:-2048}"         # MB
SWAP="${SWAP:-512}"              # MB
DISK="${DISK:-12}"               # GB
STORAGE="${STORAGE:-local-lvm}"  # where the CT's disk lives
TEMPLATE_STORAGE="${TEMPLATE_STORAGE:-local}"
BRIDGE="${BRIDGE:-vmbr0}"
IP="${IP:-dhcp}"                 # or a CIDR like 192.168.1.126/24
GATEWAY="${GATEWAY:-}"           # required when IP is static
PORT="${PORT:-8080}"
REPO="${REPO:-https://github.com/PBreitbach1994/PinAction26.git}"
BRANCH="${BRANCH:-main}"
APP_DIR="/opt/pinaction26"
TUNNEL_TOKEN="${TUNNEL_TOKEN:-}"
# Sign-in (optional here; can be set later with configure-ct.sh).
CF_ACCESS_TEAM_DOMAIN="${CF_ACCESS_TEAM_DOMAIN:-}"
CF_ACCESS_AUD="${CF_ACCESS_AUD:-}"
ADMIN_EMAILS="${ADMIN_EMAILS:-}"

say() { printf '\n\033[1;35m==> %s\033[0m\n' "$*"; }
die() { printf '\033[1;31mError: %s\033[0m\n' "$*" >&2; exit 1; }

[[ $EUID -eq 0 ]] || die "run this as root on the Proxmox host"
command -v pct >/dev/null || die "pct not found: this must run on a Proxmox VE host"
pct status "$CTID" >/dev/null 2>&1 && die "CT $CTID already exists (set CTID to another number)"
if [[ "$IP" != "dhcp" && -z "$GATEWAY" ]]; then die "set GATEWAY when using a static IP"; fi

say "Finding the latest Debian 12 template"
pveam update >/dev/null
TEMPLATE="$(pveam available --section system | awk '{print $2}' | grep -E '^debian-12-standard_.*_amd64\.tar\.zst$' | sort -V | tail -1)"
[[ -n "$TEMPLATE" ]] || die "no Debian 12 template found in 'pveam available'"
if ! grep -q "$TEMPLATE" <<<"$(pveam list "$TEMPLATE_STORAGE")"; then
  say "Downloading $TEMPLATE to $TEMPLATE_STORAGE"
  pveam download "$TEMPLATE_STORAGE" "$TEMPLATE"
fi

NET="name=eth0,bridge=${BRIDGE},ip=${IP}"
[[ -n "$GATEWAY" ]] && NET+=",gw=${GATEWAY}"

say "Creating CT $CTID ($HOSTNAME): ${CORES} cores, ${MEMORY} MB RAM, ${DISK} GB disk on $STORAGE"
# Unprivileged, with nesting + keyctl so Docker can run inside.
pct create "$CTID" "${TEMPLATE_STORAGE}:vztmpl/${TEMPLATE}" \
  --hostname "$HOSTNAME" \
  --cores "$CORES" \
  --memory "$MEMORY" \
  --swap "$SWAP" \
  --rootfs "${STORAGE}:${DISK}" \
  --net0 "$NET" \
  --unprivileged 1 \
  --features nesting=1,keyctl=1 \
  --onboot 1 \
  --description "PinAction26 bowling game (Docker). Repo: $REPO"

say "Starting CT $CTID"
pct start "$CTID"

say "Waiting for the network"
for _ in $(seq 1 60); do
  if pct exec "$CTID" -- getent hosts github.com >/dev/null 2>&1; then break; fi
  sleep 2
done
pct exec "$CTID" -- getent hosts github.com >/dev/null || die "CT $CTID has no network/DNS; check BRIDGE/IP/GATEWAY"

say "Installing Docker and git inside the CT"
pct exec "$CTID" -- bash -c '
  set -euo pipefail
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -y -qq ca-certificates curl git >/dev/null
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  . /etc/os-release
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian ${VERSION_CODENAME} stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -qq
  apt-get install -y -qq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin >/dev/null
  systemctl enable --now docker
'

say "Downloading PinAction26"
pct exec "$CTID" -- git clone --branch "$BRANCH" "$REPO" "$APP_DIR"

say "Building and starting the game (the first build takes a few minutes)"
# Settings go to deploy/set-env.sh on stdin (keeps the tunnel token out of the
# process list); it writes .env and runs deploy/update.sh, which also creates
# the database password.
{
  printf 'PORT=%s\n' "$PORT"
  [[ -n "$TUNNEL_TOKEN" ]] && printf 'TUNNEL_TOKEN=%s\n' "$TUNNEL_TOKEN"
  [[ -n "$CF_ACCESS_TEAM_DOMAIN" ]] && printf 'CF_ACCESS_TEAM_DOMAIN=%s\n' "$CF_ACCESS_TEAM_DOMAIN"
  [[ -n "$CF_ACCESS_AUD" ]] && printf 'CF_ACCESS_AUD=%s\n' "$CF_ACCESS_AUD"
  [[ -n "$ADMIN_EMAILS" ]] && printf 'ADMIN_EMAILS=%s\n' "$ADMIN_EMAILS"
  true
} | pct exec "$CTID" -- bash -c "cd $APP_DIR && bash deploy/set-env.sh"

say "Checking it is up"
for _ in $(seq 1 30); do
  if pct exec "$CTID" -- curl -sf "http://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1; then break; fi
  sleep 2
done
pct exec "$CTID" -- curl -sf "http://127.0.0.1:${PORT}/api/health" >/dev/null || die "the game did not answer on port $PORT; see: pct exec $CTID -- docker compose -f $APP_DIR/docker-compose.yml logs"

CT_IP="$(pct exec "$CTID" -- hostname -I | awk '{print $1}')"
say "Done! PinAction26 is running in CT $CTID"
echo "  On your network:  http://${CT_IP}:${PORT}"
if [[ -n "$TUNNEL_TOKEN" ]]; then
  echo "  Cloudflare Tunnel: running. In the tunnel's Public Hostname, set the service to  http://web:8080"
else
  echo "  Cloudflare Tunnel: not set up. Re-run later with:"
  echo "    TUNNEL_TOKEN=<token> bash add-tunnel.sh $CTID"
fi
echo "  Sign-in settings: bash configure-ct.sh $CTID CF_ACCESS_TEAM_DOMAIN=... CF_ACCESS_AUD=... ADMIN_EMAILS=..."
echo "  Update later:     bash update-ct.sh $CTID"
