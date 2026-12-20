#!/usr/bin/env bash
# The in-game updater, run on the machine (the CT) by systemd whenever the
# game asks for an update (deploy-requests/request.json appears).
#
# It installs only a version that is on GitHub's main branch, checks it out,
# rebuilds and restarts the game with deploy/update.sh, and writes its
# progress to deploy-requests/status.json and update.log for the Admin
# screen. If the new version doesn't come up, it goes back to the version
# that was running.
#
# systemd runs a copy of this script (from /run), with the app folder as its
# argument, because the update checks out a new version of this very file.
set -uo pipefail
APP_DIR="${1:?usage: apply-update.sh <app folder>}"
cd "$APP_DIR" || exit 1
D="$APP_DIR/deploy-requests"
REQ="$D/request.json"
LOG="$D/update.log"
[ -f "$REQ" ] || exit 0

# Take the request (so a new one can be made later), then read it. The game
# server wrote it, so trust nothing in it: only a 40-hex-digit commit and a
# plain name are used.
mv -f "$REQ" "$D/request.taken"
SHA="$(grep -oE '"sha"[[:space:]]*:[[:space:]]*"[0-9a-f]{40}"' "$D/request.taken" | grep -oE '[0-9a-f]{40}' | head -n1)"
BY="$(grep -oE '"requestedBy"[[:space:]]*:[[:space:]]*"[^"]*"' "$D/request.taken" | sed -E 's/.*:[[:space:]]*"(.*)"/\1/' | tr -cd 'A-Za-z0-9@._ -' | cut -c1-80)"
rm -f "$D/request.taken"

now() { date -u +%Y-%m-%dT%H:%M:%SZ; }
STARTED="$(now)"
CURRENT="$(git rev-parse HEAD)"
status() { # state message
  local tmp="$D/.status.tmp"
  printf '{"state":"%s","sha":"%s","previous":"%s","requestedBy":"%s","startedAt":"%s","finishedAt":%s,"message":%s}\n' \
    "$1" "${SHA:-}" "$CURRENT" "$BY" "$STARTED" \
    "$([ "$1" = running ] && echo null || echo "\"$(now)\"")" \
    "$([ -n "${2:-}" ] && printf '"%s"' "$2" || echo null)" >"$tmp"
  chown --reference="$D" "$tmp" 2>/dev/null || true
  mv -f "$tmp" "$D/status.json"
}

: >"$LOG"
chown --reference="$D" "$LOG" 2>/dev/null || true
if [ -z "$SHA" ]; then
  status failed "The request had no valid version."
  exit 1
fi
status running
log() { echo "==> $*" >>"$LOG"; }

log "Updating from ${CURRENT:0:7} to ${SHA:0:7} (asked by ${BY:-an admin}) at $STARTED"
if ! git fetch --quiet origin main >>"$LOG" 2>&1; then
  status failed "Couldn't reach GitHub."
  exit 1
fi
if ! git merge-base --is-ancestor "$SHA" origin/main 2>>"$LOG"; then
  log "Refused: ${SHA:0:7} is not a version on main."
  status failed "That version is not on GitHub's main branch."
  exit 1
fi
git checkout --quiet --detach "$SHA" >>"$LOG" 2>&1
log "Building and restarting (a few minutes)..."
if bash deploy/update.sh >>"$LOG" 2>&1; then
  [ "$CURRENT" != "$SHA" ] && echo "$CURRENT" >"$D/previous"
  log "Done: ${SHA:0:7} is running."
  status succeeded
  exit 0
fi

log "The new version did not start. Going back to ${CURRENT:0:7}..."
git checkout --quiet --detach "$CURRENT" >>"$LOG" 2>&1
if bash deploy/update.sh >>"$LOG" 2>&1; then
  log "Back on ${CURRENT:0:7}."
  status failed "The new version did not start, so the game went back to the one before."
else
  log "Going back failed too. On the machine: cd $APP_DIR && bash deploy/update.sh"
  status failed "The update failed and so did going back. See the log."
fi
exit 1
