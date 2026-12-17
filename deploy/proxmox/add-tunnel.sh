#!/usr/bin/env bash
# Adds (or replaces) the Cloudflare Tunnel on an existing PinAction26 CT.
# Run as root on the Proxmox host:   TUNNEL_TOKEN=eyJh... bash add-tunnel.sh <CTID>
set -euo pipefail
CTID="${1:?usage: TUNNEL_TOKEN=<token> bash add-tunnel.sh <CTID>}"
: "${TUNNEL_TOKEN:?set TUNNEL_TOKEN to the token from Cloudflare Zero Trust → Networks → Tunnels}"
APP_DIR="/opt/pinaction26"
# The token travels on stdin, so it never appears in the host's process list.
printf 'TUNNEL_TOKEN=%s\n' "$TUNNEL_TOKEN" | pct exec "$CTID" -- bash -c "cd $APP_DIR && bash deploy/set-env.sh"
echo "Tunnel started in CT $CTID. In Cloudflare, point the tunnel's public hostname at:  http://web:8080"
