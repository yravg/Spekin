#!/usr/bin/env bash
# Owner's Mac only: keep the Spekin app running on the tailnet (survives logout and reboot).
# Installs a LaunchAgent that runs "npm run dev" from this checkout and serves it on
# https://<mac>.ts.net:8447 through Tailscale Serve. Undo: tools/preview/install-mac.sh --remove
set -euo pipefail
LABEL=com.yravg.spekin-preview
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
TS=/Applications/Tailscale.app/Contents/MacOS/Tailscale
command -v tailscale >/dev/null && TS=tailscale
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
if [ "${1:-}" = "--remove" ]; then rm -f "$PLIST"; "$TS" serve --https=8447 off || true; echo removed; exit 0; fi
NPM="$(command -v npm)"
# Free port 5173 if another dev server from this repo holds it.
for p in $(lsof -tiTCP:5173 -sTCP:LISTEN 2>/dev/null); do
  case "$(lsof -p "$p" -a -d cwd -Fn | tail -1)" in *"$REPO"*) kill "$p";; esac
done
sleep 1
cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>$LABEL</string>
<key>ProgramArguments</key><array><string>$NPM</string><string>run</string><string>dev</string></array>
<key>WorkingDirectory</key><string>$REPO</string>
<key>EnvironmentVariables</key><dict><key>PATH</key><string>$(dirname "$NPM"):/usr/bin:/bin:/usr/sbin:/sbin</string></dict>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
<key>StandardOutPath</key><string>/tmp/spekin-preview.log</string>
<key>StandardErrorPath</key><string>/tmp/spekin-preview.log</string>
</dict></plist>
EOF
launchctl bootstrap "gui/$(id -u)" "$PLIST"
"$TS" serve --bg --https=8447 http://127.0.0.1:5173 >/dev/null
for i in $(seq 1 20); do curl -s -o /dev/null http://127.0.0.1:5173/ && break; sleep 1; done
HOST="$("$TS" status --json | sed -n 's/.*"DNSName": "\([^"]*\)\.".*/\1/p' | head -1)"
echo "local: $(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:5173/)"
echo "live:  https://$HOST:8447/  -> $(curl -s -o /dev/null -w '%{http_code}' "https://$HOST:8447/")"
