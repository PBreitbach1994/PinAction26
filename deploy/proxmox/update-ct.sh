#!/usr/bin/env bash
# Pulls the latest PinAction26 and rebuilds it inside the CT.
# Run as root on the Proxmox host:   bash update-ct.sh <CTID>
set -euo pipefail
CTID="${1:?usage: bash update-ct.sh <CTID>}"
APP_DIR="/opt/pinaction26"
pct exec "$CTID" -- bash -c "set -euo pipefail; cd $APP_DIR && git pull --ff-only && bash deploy/update.sh"
