#!/usr/bin/env bash
# Adds (or replaces) the Cloudflare Tunnel on an existing PinAction26 CT.
# Run as root on the Proxmox host:   TUNNEL_TOKEN=eyJh... bash add-tunnel.sh <CTID>
set -euo pipefail
CTID="${1:?usage: TUNNEL_TOKEN=<token> bash add-tunnel.sh <CTID>}"
: "${TUNNEL_TOKEN:?set TUNNEL_TOKEN to the token from Cloudflare Zero Trust → Networks → Tunnels}"
APP_DIR="/opt/pinaction26"
# Keep the other settings, replace any old token. The token travels on stdin,
# so it never appears in the host's process list.
printf 'TUNNEL_TOKEN=%s\n' "$TUNNEL_TOKEN" | pct exec "$CTID" -- bash -c "
  set -euo pipefail
  cd $APP_DIR
  umask 077
  touch .env
  grep -v '^TUNNEL_TOKEN=' .env > .env.new || true
  cat >> .env.new
  mv .env.new .env
  docker compose --profile tunnel up -d
"
echo "Tunnel started in CT $CTID. In Cloudflare, point the tunnel's public hostname at:  http://web:8080"
