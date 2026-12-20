#!/usr/bin/env bash
# Builds and (re)starts PinAction26 from this checkout. Run inside the CT
# (or any Docker host) from the repository folder:   bash deploy/update.sh
#
# Creates .env on first run (with a random database password) and adds any
# settings newer versions need, without touching values you already set.
set -euo pipefail
cd "$(dirname "$0")/.."

umask 077
touch .env
chmod 600 .env
has() { grep -q "^$1=" .env; }
add() { has "$1" || printf '%s=%s\n' "$1" "$2" >> .env; }

add PORT 8080
add POSTGRES_PASSWORD "$(head -c 48 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 32)"
add CF_ACCESS_TEAM_DOMAIN ''
add CF_ACCESS_AUD ''
add ADMIN_EMAILS ''
add PLAYER_LIST on
add CF_API_TOKEN ''
add CF_ACCOUNT_ID ''
add CF_ACCESS_POLICY_ID ''
add CF_ACCESS_LIST_ID ''
mkdir -p backups

# The version being built (shown in the Admin screen, used by in-game updates).
APP_VERSION="$(git rev-parse HEAD 2>/dev/null || echo unknown)"
export APP_VERSION

# In-game updates: a folder shared with the game server for update requests
# and progress (the server runs as uid 1000 in its container), and, where this
# runs as root under systemd (the CT), the updater that acts on them.
mkdir -p deploy-requests
if [ "$(id -u)" = 0 ]; then
  chown 1000:1000 deploy-requests
  chmod 770 deploy-requests
else
  chmod 777 deploy-requests
fi
if [ "$(id -u)" = 0 ] && [ -d /run/systemd/system ]; then
  app_dir="$(pwd)"
  cat >/etc/systemd/system/pinaction26-updater.service <<UNIT
[Unit]
Description=PinAction26 in-game update
After=docker.service

[Service]
Type=oneshot
TimeoutStartSec=45min
ExecStart=/bin/sh -c 'install -m 700 ${app_dir}/deploy/updater/apply-update.sh /run/pinaction26-apply-update.sh && exec /bin/bash /run/pinaction26-apply-update.sh ${app_dir}'
UNIT
  cat >/etc/systemd/system/pinaction26-updater.path <<UNIT
[Unit]
Description=PinAction26 in-game updates (watches for requests from the game)

[Path]
PathExists=${app_dir}/deploy-requests/request.json
Unit=pinaction26-updater.service

[Install]
WantedBy=multi-user.target
UNIT
  systemctl daemon-reload
  systemctl enable --now pinaction26-updater.path >/dev/null 2>&1
  echo "$APP_VERSION" >deploy-requests/updater-installed
  chown 1000:1000 deploy-requests/updater-installed
fi

profile=()
if grep -q '^TUNNEL_TOKEN=.' .env; then profile=(--profile tunnel); fi

docker compose "${profile[@]}" up -d --build --remove-orphans
docker image prune -f >/dev/null

port="$(grep -oP '^PORT=\K.*' .env)"
for _ in $(seq 1 60); do
  if health="$(curl -sf "http://127.0.0.1:${port}/api/health")"; then
    echo "PinAction26 is running: ${health}"
    exit 0
  fi
  sleep 2
done
echo "The game did not come up. Logs: docker compose logs --tail 50" >&2
exit 1
