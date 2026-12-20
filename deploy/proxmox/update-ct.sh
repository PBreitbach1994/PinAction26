#!/usr/bin/env bash
# Pulls the latest PinAction26 and rebuilds it inside the CT.
# Run as root on the Proxmox host:   bash update-ct.sh <CTID>
set -euo pipefail
CTID="${1:?usage: bash update-ct.sh <CTID>}"
APP_DIR="/opt/pinaction26"
# Updates to the latest on main (in-game updates may have left an older version checked out).
pct exec "$CTID" -- bash -c "set -euo pipefail; cd $APP_DIR && git fetch --quiet origin main && git checkout --quiet --detach origin/main && bash deploy/update.sh"
