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

**Stale card fix (9 Dec 2026):** the owner still saw the old ":8447" card after the rebuild. The served file was
already new; `python3 -m http.server` sends `Last-Modified` but no `Cache-Control`, so browsers kept their cached
copy. The hub LaunchAgent now runs `~/.hermes/scripts/hub_serve.py <hub dir>` (same server on 127.0.0.1:5541 plus
`Cache-Control: no-cache, must-revalidate`). Old plist: `~/.hermes/scripts/com.yravg.edmdevices.hub.plist.bak-2026-12-09`.
Restart: `launchctl bootout gui/$(id -u)/com.yravg.edmdevices.hub; launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.yravg.edmdevices.hub.plist`.
A browser that cached the old page before this needs one reload (Cmd+Shift+R).

## Opening Spekin on a device

A bare visit answers **401 "Spekin is locked on this device"** by design (OD-A11 token gate). Open the token link
once per device; the cookie is per host name, so a device unlocked on `:8447` must open it once on the new name:

```sh
echo "https://spekin.tail314bf8.ts.net/?spk=$(cat ~/.spekin/tailnet-token)"   # on the Mac; keep it private
```

The old address `https://enricos-mac-mini.tail314bf8.ts.net:8447/` still works.

## Exposure check (9 Dec 2026)

The owner asked for Spekin "exactly like Clausarium", believing Clausarium is private and Solvarium public. Measured:

| Name | Public DNS (1.1.1.1) | From the internet | Config |
|---|---|---|---|
| clausarium | 103.84.155.153 (Funnel ingress) | `/` 200 (app shell), `/api/*` 401 | Funnel on (`AllowFunnel` true) |
| solvarium | none | not reachable | tailnet only |
| spekin | none | not reachable | tailnet only |

So Clausarium **is** public through Funnel (its API needs sign-in), and Solvarium is not. Spekin was left tailnet only
(AGENTS.md: never Funnel). Owner decision open: keep Clausarium on Funnel or turn it off with
`tailscale --socket=$HOME/.local/share/ts-nodes/clausarium/ts.sock funnel --https=443 off` (then re-add the
tailnet serve if needed). Not changed by this work.

## Status (9 Dec 2026)

| Item | Status | Evidence |
|---|---|---|
| Node `spekin` (100.99.83.122) approved and signed in, name `spekin` | done | `tailscale --socket=~/.local/share/ts-nodes/spekin/ts.sock status` = Running, `spekin.tail314bf8.ts.net.` |
| `serve :443 -> 5173`, tailnet only | done | `tools/app/tsnode-mac.sh` -> `https://spekin.tail314bf8.ts.net (tailnet only)` |
| Live | done | bare 401 lock page; `?spk=` link 302 then 200 with the cookie; headless Chromium 1440x900: `/onboarding`, title Spekin, 0 page/console errors, 0 px sideways overflow |
| Hub card | done | served HTML `href='https://spekin.tail314bf8.ts.net/'`, "Idea to software · tailnet only", `Cache-Control: no-cache` |

Not checked: Tailscale ACLs for other users (only the owner's devices were tested); `edm_ensure.sh on` kills a hand-started
hub by matching `http.server 5541`, which no longer matches (only matters if the hub is started outside launchd).
