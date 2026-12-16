#!/usr/bin/env bash
# Pulls the latest PinAction26 and rebuilds it inside the CT.
# Run as root on the Proxmox host:   bash update-ct.sh <CTID>
set -euo pipefail
CTID="${1:?usage: bash update-ct.sh <CTID>}"
APP_DIR="/opt/pinaction26"
pct exec "$CTID" -- bash -c "
  set -euo pipefail
  cd $APP_DIR
  git pull --ff-only
  profile=''
  grep -q '^TUNNEL_TOKEN=' .env 2>/dev/null && profile='--profile tunnel'
  docker compose \$profile up -d --build
  docker image prune -f >/dev/null
"
PORT="$(pct exec "$CTID" -- bash -c "grep -oP '^PORT=\\K.*' $APP_DIR/.env 2>/dev/null || echo 8080")"
if pct exec "$CTID" -- curl -sf "http://127.0.0.1:${PORT}/healthz" >/dev/null; then
  echo "PinAction26 in CT $CTID is updated and running."
else
  echo "Updated, but the health check failed. Logs: pct exec $CTID -- docker compose -f $APP_DIR/docker-compose.yml logs" >&2
  exit 1
fi
