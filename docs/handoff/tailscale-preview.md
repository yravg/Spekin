# Spekin on its own tailnet name: https://spekin.tail314bf8.ts.net/

## Continue prompt

> Repo `yravg/Spekin`, branch `yravg/spekin-tsnode` (or main once merged). Read `AGENTS.md`, then this file.
> Goal: Spekin reachable at `https://spekin.tail314bf8.ts.net/` (tailnet only) like Clausarium at
> `https://clausarium.tail314bf8.ts.net/`, and listed on the hub `https://edmdevices.tail314bf8.ts.net/`.
> Next step: see "Status" below. Checks: `curl -s -o /dev/null -w '%{http_code}' https://spekin.tail314bf8.ts.net/`
> answers 401 (lock page) without the token and 200 after opening the `?spk=` link; the hub page links to it.

## How Clausarium does it (found 9 Dec 2026, owner's Mac mini)

Clausarium, Solvarium and the edmdevices hub are each a **second, userspace `tailscaled`** on the Mac mini,
not Tailscale Services and not the VPS. Each has its own state dir and socket and shows up as its own
machine in the tailnet:

| Name | LaunchAgent | State dir | Serves |
|---|---|---|---|
| clausarium | `com.yravg.tsnode.clausarium` | `~/.local/share/ts-nodes/clausarium` | `:443 -> 127.0.0.1:33106` (Funnel on) |
| solvarium | `com.yravg.tsnode.solvarium` | `~/.local/share/ts-nodes/solvarium` | its app |
| edmdevices | `com.yravg.tsnode.edmdevices` | `~/.local/share/ts-nodes/edmdevices` | `:443 -> 127.0.0.1:5541` (hub), `:8446 -> 5530` |
| **spekin** | `com.yravg.tsnode.spekin` | `~/.local/share/ts-nodes/spekin` | `:443 -> 127.0.0.1:5173` (**tailnet only**) |

Each runs `tailscaled --tun=userspace-networking --statedir=<dir> --socket=<dir>/ts.sock --port=0`
(KeepAlive, RunAtLoad), and the app is published with
`tailscale --socket=<dir>/ts.sock serve --bg --https=443 http://127.0.0.1:<port>`. The serve config is
kept in the node's state, so it survives reboots.

Spekin itself already runs as `com.yravg.spekin.app` (`npm run app` in the main checkout
`~/Developer/github/yravg/Spekin`, on main; ports 5173 web, 8787 API, 8790 engine, 8791 cloud), installed by
`tools/app/install-mac.sh`. Nothing about that changed: the new node only adds a second name in front of :5173.
`apps/web/vite.config.ts` already allows any `*.ts.net` host, so no app change was needed.

**Spekin is tailnet only, unlike Clausarium (Funnel on).** AGENTS.md says never Funnel for Spekin.

## Redo it (plain shell, any agent, on the Mac mini)

```sh
tools/app/install-mac.sh      # only if com.yravg.spekin.app is not installed yet (launchctl list | grep spekin.app)
tools/app/tsnode-mac.sh       # node + serve; first time prints a login.tailscale.com URL for the owner to approve
tools/app/tsnode-mac.sh --remove   # undo (state dir kept)
```

By hand, what the script does:

```sh
D=~/.local/share/ts-nodes/spekin; mkdir -p $D
# ~/Library/LaunchAgents/com.yravg.tsnode.spekin.plist = the clausarium one with "clausarium" -> "spekin"
sed 's/clausarium/spekin/g' ~/Library/LaunchAgents/com.yravg.tsnode.clausarium.plist > ~/Library/LaunchAgents/com.yravg.tsnode.spekin.plist
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.yravg.tsnode.spekin.plist
tailscale --socket=$D/ts.sock up --hostname=spekin            # owner approves the printed URL
tailscale --socket=$D/ts.sock serve --bg --https=443 http://127.0.0.1:5173
tailscale --socket=$D/ts.sock serve status
```

## The hub (edmdevices)

The page `https://edmdevices.tail314bf8.ts.net/` is static HTML in `~/.local/share/ts-nodes/edmdevices/hub/index.html`,
served by LaunchAgent `com.yravg.edmdevices.hub` (`python3 -m http.server 5541`). It is **generated** by
`~/.hermes/scripts/hub_build.py` (outside git; list `APPS` near the top). Change made 9 Dec 2026:

```
- ("Spekin", f"https://enricos-mac-mini.{SUFFIX}:8447/", "Mac mini, port 8447"),
+ ("Spekin", f"https://spekin.{SUFFIX}/", "Idea to software · tailnet only"),
```

Backup: `~/.hermes/scripts/hub_build.py.bak-2026-12-09`. Rebuild: `python3 ~/.hermes/scripts/hub_build.py`
(no restart needed, the server reads the file each request).

## Opening Spekin on a device

A bare visit answers **401 "Spekin is locked on this device"** by design (OD-A11 token gate). Open the token link
once per device; the cookie is per host name, so a device unlocked on `:8447` must open it once on the new name:

```sh
echo "https://spekin.tail314bf8.ts.net/?spk=$(cat ~/.spekin/tailnet-token)"   # on the Mac; keep it private
```

The old address `https://enricos-mac-mini.tail314bf8.ts.net:8447/` still works.

## Status (9 Dec 2026)

| Item | Status | Evidence |
|---|---|---|
| Found the Clausarium pattern | done | `tailscale --socket=~/.local/share/ts-nodes/clausarium/ts.sock serve status` |
| Node `com.yravg.tsnode.spekin` installed and running | done | `launchctl list \| grep tsnode.spekin` |
| Node signed in to the tailnet | blocked (owner) | `tailscale --socket=~/.local/share/ts-nodes/spekin/ts.sock status` says "Logged out"; login URL is in `~/.local/share/ts-nodes/spekin/up.log` |
| `serve :443 -> 5173` on the node | open | cannot be set while logged out ("No serve config") |
| Hub card points at spekin.tail314bf8.ts.net | done | hub 200, card `href='https://spekin.tail314bf8.ts.net/'` |
| App behind the token gate | done | via the old name :8447: bare 401, `?spk=` link 200 to `/onboarding`, 0 page/console errors, 0 px sideways overflow at 1440x900 (headless Chromium) |

**Exact next step:** the owner opens the login URL from `up.log` (or runs `tailscale --socket=$HOME/.local/share/ts-nodes/spekin/ts.sock up --hostname=spekin` for a fresh one) and approves machine `spekin` in the admin console. If it shows as `spekin-1`, remove any older `spekin` machine first and rename it to `spekin`. Then any agent runs `tools/app/tsnode-mac.sh` (sets the serve) and checks `curl -s -o /dev/null -w '%{http_code}' https://spekin.tail314bf8.ts.net/` = 401 and the token link = 200, then `python3 ~/.hermes/scripts/hub_build.py` so the device list shows the new machine.

Not checked: Tailscale ACLs for other users (only the owner's devices were tested).
