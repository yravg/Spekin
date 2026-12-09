#!/usr/bin/env bash
# Owner's Mac only: give Spekin its own tailnet name, https://spekin.<tailnet>.ts.net/, the way
# Clausarium and Solvarium have theirs. A second, userspace tailscaled ("node") runs as LaunchAgent
# com.yravg.tsnode.spekin with its state in ~/.local/share/ts-nodes/spekin, and `tailscale serve`
# on that node proxies :443 to the app on 127.0.0.1:5173 (com.yravg.spekin.app, tools/app/install-mac.sh).
# Tailnet only: never Funnel. The app's OD-A11 token gate still applies (bare URL = 401 lock page).
# First run prints a login URL: the owner opens it once and approves the machine "spekin".
# Undo: tools/app/tsnode-mac.sh --remove      Handoff: docs/handoff/tailscale-preview.md
set -euo pipefail
NAME="${SPEKIN_TSNODE_NAME:-spekin}"
LABEL="com.yravg.tsnode.$NAME"
DIR="$HOME/.local/share/ts-nodes/$NAME"
SOCK="$DIR/ts.sock"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
TSD="$(command -v tailscaled || echo /opt/homebrew/bin/tailscaled)"
TS="$(command -v tailscale || echo /opt/homebrew/bin/tailscale)"
if [ "${1:-}" = "--remove" ]; then
  "$TS" --socket="$SOCK" serve reset 2>/dev/null || true
  "$TS" --socket="$SOCK" logout 2>/dev/null || true
  launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
  rm -f "$PLIST"; echo "removed $LABEL (state kept in $DIR; delete it to forget the node)"; exit 0
fi
[ -x "$TSD" ] || { echo "tailscaled not found: brew install tailscale" >&2; exit 1; }
mkdir -p "$DIR" "$HOME/Library/LaunchAgents"
cat > "$PLIST" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>$LABEL</string>
<key>ProgramArguments</key><array><string>$TSD</string><string>--tun=userspace-networking</string><string>--statedir=$DIR</string><string>--socket=$SOCK</string><string>--port=0</string></array>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
<key>StandardOutPath</key><string>$DIR/tailscaled.log</string><key>StandardErrorPath</key><string>$DIR/tailscaled.log</string>
</dict></plist>
PL
launchctl print "gui/$(id -u)/$LABEL" >/dev/null 2>&1 || launchctl bootstrap "gui/$(id -u)" "$PLIST"
for i in $(seq 1 30); do [ -S "$SOCK" ] && break; sleep 1; done
if ! "$TS" --socket="$SOCK" status >/dev/null 2>&1; then
  echo "Not signed in yet. Open the login URL below once and approve machine \"$NAME\":"
  "$TS" --socket="$SOCK" up --hostname="$NAME"
fi
"$TS" --socket="$SOCK" serve --bg --https=443 http://127.0.0.1:5173 >/dev/null
"$TS" --socket="$SOCK" serve status
