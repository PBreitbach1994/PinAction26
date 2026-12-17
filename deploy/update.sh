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
