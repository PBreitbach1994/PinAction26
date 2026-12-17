#!/usr/bin/env bash
# Changes PinAction26 settings in the CT and restarts it.
# Run as root on the Proxmox host, for example:
#
#   bash configure-ct.sh 100 \
#     CF_ACCESS_TEAM_DOMAIN=yourteam.cloudflareaccess.com \
#     CF_ACCESS_AUD=abc123... \
#     ADMIN_EMAILS=you@example.com
#
# Settings: CF_ACCESS_TEAM_DOMAIN, CF_ACCESS_AUD, ADMIN_EMAILS (comma-separated),
# PLAYER_LIST (on/off), PORT. For the tunnel token use add-tunnel.sh.
set -euo pipefail
CTID="${1:?usage: bash configure-ct.sh <CTID> KEY=VALUE...}"
shift
[[ $# -gt 0 ]] || { echo "Give at least one KEY=VALUE" >&2; exit 1; }
APP_DIR="/opt/pinaction26"
# Values go over stdin, one per line.
printf '%s\n' "$@" | pct exec "$CTID" -- bash -c "cd $APP_DIR && bash deploy/set-env.sh"
