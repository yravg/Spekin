#!/usr/bin/env bash
# Owner's Mac only: keep the real Spekin app ("npm run app") running whenever this Mac is on
# (starts at login, restarts if it stops), served on the tailnet at https://<mac>.ts.net:8447
# behind the OD-A11 token. Prints the link to open on other devices.
# Since 13 Dec 2026 (audit F-05) it serves a pinned build: `npm run app -- --prod` in a checkout detached at
# origin/main. After an owner-authorized push to origin/main, run tools/app/deploy-live.sh immediately; the
# watcher (com.yravg.spekin.deploy) runs --if-new every 5 minutes only as a fallback. No worker edits this checkout.
# Undo: tools/app/install-mac.sh --remove      Logs: ~/.local/share/spekin/logs/app.log, deploy.log
set -euo pipefail
LABEL=com.yravg.spekin.app
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOGDIR="$HOME/.local/share/spekin/logs"
DATA="${SPEKIN_DATA:-$HOME/.spekin}"
TS=/Applications/Tailscale.app/Contents/MacOS/Tailscale
command -v tailscale >/dev/null && TS=tailscale
WATCH=com.yravg.spekin.deploy
WPLIST="$HOME/Library/LaunchAgents/$WATCH.plist"
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootout "gui/$(id -u)/$WATCH" 2>/dev/null || true
if [ "${1:-}" = "--remove" ]; then rm -f "$PLIST" "$WPLIST"; echo removed; exit 0; fi
# bootout returns before launchd has let go; bootstrapping too soon fails with "5: Input/output error".
boot() { for _ in $(seq 1 20); do launchctl bootstrap "gui/$(id -u)" "$1" 2>/dev/null && return 0; sleep 1; done; launchctl bootstrap "gui/$(id -u)" "$1"; }
# The sample-data preview (tools/preview/install-mac.sh) uses the same port; the live app replaces it.
launchctl bootout "gui/$(id -u)/com.yravg.spekin-preview" 2>/dev/null || true
NPM="$(command -v npm)"
P="$(dirname "$NPM")"
for t in cargo claude; do d="$(dirname "$(command -v $t 2>/dev/null || echo /x/x)")"; [ "$d" != /x ] && P="$P:$d"; done
mkdir -p "$LOGDIR"
cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>$LABEL</string>
<key>ProgramArguments</key><array><string>$NPM</string><string>run</string><string>app</string><string>--</string><string>--prod</string></array>
<key>WorkingDirectory</key><string>$REPO</string>
<key>EnvironmentVariables</key><dict>
<key>PATH</key><string>$P:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
<key>SPEKIN_DATA</key><string>$DATA</string>
<key>SPEKIN_VELA_OPEN_BROWSER</key><string>0</string>
</dict>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>30</integer>
<key>StandardOutPath</key><string>$LOGDIR/app.log</string>
<key>StandardErrorPath</key><string>$LOGDIR/app.log</string>
</dict></plist>
EOF
boot "$PLIST"
cat > "$WPLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>$WATCH</string>
<key>ProgramArguments</key><array><string>/bin/bash</string><string>$REPO/tools/app/deploy-live.sh</string><string>--if-new</string></array>
<key>WorkingDirectory</key><string>$REPO</string>
<key>EnvironmentVariables</key><dict>
<key>PATH</key><string>$P:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
</dict>
<key>StartInterval</key><integer>300</integer><key>RunAtLoad</key><false/>
<key>StandardOutPath</key><string>$LOGDIR/deploy.log</string>
<key>StandardErrorPath</key><string>$LOGDIR/deploy.log</string>
</dict></plist>
EOF
boot "$WPLIST"
"$TS" serve --bg --https=8447 http://127.0.0.1:5173 >/dev/null
echo "started; first start may build for several minutes. Waiting for the app..."
for i in $(seq 1 900); do grep -q 'tailnet\|ts.net' "$LOGDIR/app.log" 2>/dev/null && curl -s -o /dev/null http://127.0.0.1:5173/ && break; sleep 2; done
echo "local: $(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:5173/)"
echo "Tailnet link is in $LOGDIR/app.log (line with ts.net). Keep it private."
