#!/usr/bin/env bash
# Sets values in .env and restarts so they take effect. Run from the repo folder:
#   bash deploy/set-env.sh CF_ACCESS_AUD=abc123 ADMIN_EMAILS=you@example.com
# With no arguments, reads KEY=VALUE lines from standard input (keeps secrets
# such as TUNNEL_TOKEN out of the process list).
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
touch .env
chmod 600 .env

allowed='^(PORT|CF_ACCESS_TEAM_DOMAIN|CF_ACCESS_AUD|ADMIN_EMAILS|PLAYER_LIST|TUNNEL_TOKEN|CF_API_TOKEN|CF_ACCOUNT_ID|CF_ACCESS_LIST_ID|CF_ACCESS_POLICY_ID)$'
set_one() {
  local key="${1%%=*}" value="${1#*=}"
  [[ "$1" == *=* ]] || { echo "Expected KEY=VALUE, got: $1" >&2; exit 1; }
  [[ "$key" =~ $allowed ]] || { echo "Unknown setting: $key" >&2; exit 1; }
  grep -v "^${key}=" .env > .env.new || true
  printf '%s=%s\n' "$key" "$value" >> .env.new
  mv .env.new .env
  # Never echo secrets.
  if [[ "$key" == *TOKEN ]]; then echo "Set ${key}"; else echo "Set ${key}=${value}"; fi
}

if [[ $# -gt 0 ]]; then
  for kv in "$@"; do set_one "$kv"; done
else
  while IFS= read -r line; do [[ -n "$line" ]] && set_one "$line"; done
fi
exec bash deploy/update.sh
