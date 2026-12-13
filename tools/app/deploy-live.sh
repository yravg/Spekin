#!/usr/bin/env bash
# Owner's Mac only (audit F-05, owner 13 Dec 2026): the live address serves a pinned build of origin/main.
#
# The live checkout (default: the folder this script sits in) is detached at origin/main and served by
# com.yravg.spekin.app as `npm run app -- --prod` (release Rust server + built web bundle, vite preview, port 5173).
# No worker edits that checkout: work happens in worktrees and reaches it only through main.
#
#   tools/app/deploy-live.sh            fetch, pin origin/main, restart, wait for HTTP 200
#   tools/app/deploy-live.sh --if-new   the same, only when origin/main moved since the last deploy (the watcher)
#   tools/app/deploy-live.sh --status   print what is deployed
#
# The watcher (tools/app/install-mac.sh --watch) runs --if-new every 5 minutes, so a merge reaches the live
# address without a manual step. Record of each deploy: ~/.local/share/spekin/deploys.log
set -euo pipefail
LIVE="${SPEKIN_LIVE_CHECKOUT:-$(cd "$(dirname "$0")/../.." && pwd)}"
LABEL=com.yravg.spekin.app
STATE="$HOME/.local/share/spekin"
LOG="$STATE/deploys.log"
URL="${SPEKIN_LIVE_URL:-http://127.0.0.1:5173/}"
mkdir -p "$STATE"
say() { printf '[deploy] %s\n' "$*"; }
cd "$LIVE"

if [ "${1:-}" = "--status" ]; then
  say "checkout $LIVE at $(git rev-parse --short HEAD) ($(git log -1 --format=%s | cut -c1-70))"
  say "origin/main $(git rev-parse --short origin/main 2>/dev/null || echo unknown)"
  tail -n 3 "$LOG" 2>/dev/null || true
  exit 0
fi

# Tracked changes mean someone edited the live checkout: stop, never overwrite their work.
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  say "refused: $LIVE has uncommitted tracked changes. The live checkout is deploy-only; move that work to a worktree."
  git status --short --untracked-files=no | head -20
  exit 1
fi

git fetch --quiet origin main
target="$(git rev-parse origin/main)"
current="$(git rev-parse HEAD)"
if [ "${1:-}" = "--if-new" ] && [ "$target" = "$current" ] && curl -s -o /dev/null -m 5 "$URL"; then
  exit 0
fi

lock_before="$(git rev-parse HEAD:package-lock.json 2>/dev/null || true)"
git -c advice.detachedHead=false checkout --quiet --detach "$target"
lock_after="$(git rev-parse HEAD:package-lock.json)"
if [ "$lock_before" != "$lock_after" ] || [ ! -d node_modules ]; then
  say "package-lock.json changed: npm ci"
  npm ci --no-audit --no-fund >/dev/null
fi

say "pinned $LIVE at $(git rev-parse --short HEAD); restarting $LABEL"
APPLOG="$STATE/logs/app.log"
seen="$(wc -l < "$APPLOG" 2>/dev/null || echo 0)"
launchctl kickstart -k "gui/$(id -u)/$LABEL"
# A release build after a Rust change takes minutes; the page answers once both services are ready.
for _ in $(seq 1 600); do
  sleep 2
  if [ "$(curl -s -o /dev/null -w '%{http_code}' -m 5 "$URL")" = 200 ] && tail -n +"$((seen + 1))" "$APPLOG" 2>/dev/null | grep -q "pinned to this checkout"; then
    code=200
    break
  fi
done
code="${code:-$(curl -s -o /dev/null -w '%{http_code}' -m 5 "$URL" || true)}"
printf '%s %s %s http=%s\n' "$(date -u +%FT%TZ)" "$(git rev-parse --short HEAD)" "$current" "$code" >> "$LOG"
say "live at $(git rev-parse --short HEAD): HTTP $code on $URL"
[ "$code" = 200 ]
