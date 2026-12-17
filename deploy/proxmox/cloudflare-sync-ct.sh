#!/usr/bin/env bash
# Makes the in-game player list update Cloudflare Access automatically: every
# player an admin adds in the game is added to the game's Access policy (as an
# "Emails" rule), and removed again if an admin removes them.
#
# Run as root on the Proxmox host:   bash cloudflare-sync-ct.sh <CTID>
#
# It asks for your Cloudflare account ID and an API token with
# "Access: Apps and Policies - Edit". The token is typed without being shown
# and never appears in the process list or shell history.
#
# The server finds the Access application by the AUD you already configured
# and uses its Allow policy. If that app has more than one Allow policy, give
# the policy ID when asked (blank = find it automatically).
set -euo pipefail
CTID="${1:?usage: bash cloudflare-sync-ct.sh <CTID>}"
APP_DIR="/opt/pinaction26"
read -rp "Cloudflare account ID: " account
read -rsp "API token (Access: Apps and Policies - Edit): " token
echo
read -rp "Access policy ID (leave blank to find it automatically): " policy
[[ -n "$account" && -n "$token" ]] || { echo "The account ID and token are both needed." >&2; exit 1; }
# CF_ACCESS_LIST_ID is cleared so the policy is used, not an email list.
printf 'CF_ACCOUNT_ID=%s\nCF_ACCESS_POLICY_ID=%s\nCF_ACCESS_LIST_ID=\nCF_API_TOKEN=%s\n' "$account" "$policy" "$token" |
  pct exec "$CTID" -- bash -c "cd $APP_DIR && bash deploy/set-env.sh"
echo "Checking the first sync..."
for _ in $(seq 1 20); do
  line=$(pct exec "$CTID" -- bash -c "cd $APP_DIR && docker compose logs --since 5m server 2>/dev/null | grep -E 'Cloudflare sync (OK|failed)' | tail -1" || true)
  [[ -n "$line" ]] && break
  sleep 3
done
if [[ "$line" == *"sync OK"* ]]; then
  echo "${line#*| }"
  echo "Done. Players you add in the game (Admin: player list) now get access automatically."
elif [[ -n "$line" ]]; then
  echo "${line#*| }" >&2
  echo "Fix the problem above and run this script again." >&2
  exit 1
else
  echo "No result yet; open Admin: player list in the game to see the sync status."
fi
