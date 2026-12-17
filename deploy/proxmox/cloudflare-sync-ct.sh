#!/usr/bin/env bash
# Turns on syncing of the in-game player list to a Cloudflare Access email list.
# Run as root on the Proxmox host:   bash cloudflare-sync-ct.sh <CTID>
# It asks for the account ID, list ID and API token (the token is typed
# without being shown and never appears in the process list or history).
set -euo pipefail
CTID="${1:?usage: bash cloudflare-sync-ct.sh <CTID>}"
APP_DIR="/opt/pinaction26"
read -rp "Cloudflare account ID: " account
read -rp "Zero Trust email list ID: " list
read -rsp "API token (Zero Trust: Edit): " token
echo
[[ -n "$account" && -n "$list" && -n "$token" ]] || { echo "All three are needed." >&2; exit 1; }
printf 'CF_ACCOUNT_ID=%s\nCF_ACCESS_LIST_ID=%s\nCF_API_TOKEN=%s\n' "$account" "$list" "$token" |
  pct exec "$CTID" -- bash -c "cd $APP_DIR && bash deploy/set-env.sh"
echo "Done. Open Admin: player list in the game to see the Cloudflare sync status."
