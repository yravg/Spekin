# Spekin on its own tailnet name: https://spekin.tail314bf8.ts.net/

## Continue prompt

> Repo `yravg/Spekin`, branch `yravg/spekin-tsnode` (or main once merged). Read `AGENTS.md`, then this file.
> Goal: Spekin reachable at `https://spekin.tail314bf8.ts.net/` (Funnel, behind per-person sign-in) like Clausarium at
> `https://clausarium.tail314bf8.ts.net/`, and listed on the hub `https://edmdevices.tail314bf8.ts.net/`.
> Next step: see "Status" below. Checks: `curl -s -o /dev/null -w '%{http_code}' https://spekin.tail314bf8.ts.net/`
> answers 401 (sign-in page) without signing in and 200 after it (passcode or `?spk=` link); the hub page links to it.

## How Clausarium does it (found 9 Dec 2026, owner's Mac mini)

Clausarium, Solvarium and the edmdevices hub are each a **second, userspace `tailscaled`** on the Mac mini,
not Tailscale Services and not the VPS. Each has its own state dir and socket and shows up as its own
machine in the tailnet:

| Name | LaunchAgent | State dir | Serves |
|---|---|---|---|
| clausarium | `com.yravg.tsnode.clausarium` | `~/.local/share/ts-nodes/clausarium` | `:443 -> 127.0.0.1:33106` (Funnel on) |
| solvarium | `com.yravg.tsnode.solvarium` | `~/.local/share/ts-nodes/solvarium` | its app |
| edmdevices | `com.yravg.tsnode.edmdevices` | `~/.local/share/ts-nodes/edmdevices` | `:443 -> 127.0.0.1:5541` (hub), `:8446 -> 5530` |
| **spekin** | `com.yravg.tsnode.spekin` | `~/.local/share/ts-nodes/spekin` | `:443 -> 127.0.0.1:5173` (**Funnel on**, owner 9 Dec) |

Each runs `tailscaled --tun=userspace-networking --statedir=<dir> --socket=<dir>/ts.sock --port=0`
(KeepAlive, RunAtLoad), and the app is published with
`tailscale --socket=<dir>/ts.sock serve --bg --https=443 http://127.0.0.1:<port>`. The serve config is
kept in the node's state, so it survives reboots.

Spekin itself already runs as `com.yravg.spekin.app` (`npm run app` in the main checkout
`~/Developer/github/yravg/Spekin`, on main; ports 5173 web, 8787 API, 8790 engine, 8791 cloud), installed by
`tools/app/install-mac.sh`. Nothing about that changed: the new node only adds a second name in front of :5173.
`apps/web/vite.config.ts` already allows any `*.ts.net` host, so no app change was needed.

**Spekin is public through Funnel, like Clausarium** (owner decision 9 Dec 2026, on condition that nobody gets in
without a passcode or token). Only :443 of this node is public; the API (8787), engine (8790) and cloud (8791) listen on
127.0.0.1 only. `tools/app/tsnode-mac.sh --tailnet-only` turns Funnel off again.

## Redo it (plain shell, any agent, on the Mac mini)

```sh
tools/app/install-mac.sh      # only if com.yravg.spekin.app is not installed yet (launchctl list | grep spekin.app)
tools/app/tsnode-mac.sh       # node + Funnel :443; first time prints a login.tailscale.com URL for the owner to approve
tools/app/tsnode-mac.sh --remove   # undo (state dir kept)
```

By hand, what the script does:

```sh
D=~/.local/share/ts-nodes/spekin; mkdir -p $D
# ~/Library/LaunchAgents/com.yravg.tsnode.spekin.plist = the clausarium one with "clausarium" -> "spekin"
sed 's/clausarium/spekin/g' ~/Library/LaunchAgents/com.yravg.tsnode.clausarium.plist > ~/Library/LaunchAgents/com.yravg.tsnode.spekin.plist
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.yravg.tsnode.spekin.plist
tailscale --socket=$D/ts.sock up --hostname=spekin            # owner approves the printed URL
tailscale --socket=$D/ts.sock funnel --bg --https=443 http://127.0.0.1:5173   # or: serve --bg (tailnet only)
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

## Signing in (same method as Clausarium)

Clausarium locks its Funnel address with per-person **e-mail + passcode** sign-in (`POST /api/share/login`,
HMAC-SHA256(secret, passcode) in `~/.config/clausarium/share.json`, a cookie signed per person, rate limits, a CLI).
Spekin now does the same in its gate (`apps/web/od-app/tailnet-gate.ts`, PR #165):

- Any request from another device without a session gets **401 and the "Sign in to Spekin" form** (e-mail, passcode),
  on every path: pages, Vite/source paths, `/api`, `/od`, assets.
- `POST /__spekin/sign-in` checks the people file. Wrong e-mail and wrong passcode give the same 401 answer. 10 failures
  per client or per e-mail in 15 minutes give 429. A POST from another site is 403.
- Success sets `spk_user=u-<id>.<expiry>.<mac>` (30 days, HttpOnly, Secure, SameSite=Strict), signed with that person's
  hash: a reset, disable or removal signs that person out at once. `/__spekin/sign-out` clears it.
- The owner's `?spk=<token>` link (OD-A11) still works beside it.

**Where the secret lives:** `$SPEKIN_DATA/people.json` (`~/.spekin/people.json` on the Mac mini), mode 0600, never in
git. It holds a random secret and per person only the HMAC of the passcode. **How Enrico sets it** (on the Mac mini,
in `~/Developer/github/yravg/Spekin`, after #165 is on main):

```sh
npm run people -- add <his e-mail>      # prints a passcode once, in his own terminal; nothing else keeps it
npm run people -- reset <e-mail>        # new passcode, old sign-ins stop
echo -n '<passcode of 12+ chars>' | npm run -s people -- set <e-mail>   # choose his own
npm run people -- list | disable <e-mail> | enable <e-mail> | remove <e-mail>
```

**Going live (done, 10 Dec 2026):** #165 merged as `276c174`; the main checkout was pulled and the app restarted:
`git -C ~/Developer/github/yravg/Spekin pull --ff-only && launchctl kickstart -k gui/$(id -u)/com.yravg.spekin.app`
(the restart gives the web server `SPEKIN_PEOPLE_FILE`). Enrico was added the same day with
`npm run people -- add <his e-mail>` (his e-mail taken from Clausarium's people list); the passcode was printed once,
handed to him privately, and reset once more before delivery — it is written down nowhere in this repo.
The app itself starts at login via LaunchAgent `com.yravg.spekin.app` (`tools/app/install-mac.sh`); to run it by
hand whenever needed: `cd ~/Developer/github/yravg/Spekin && npm run app` (from any other directory it fails
with ENOENT — that is what happened on 10 Dec).

Token link, for the owner: `echo "https://spekin.tail314bf8.ts.net/?spk=$(cat ~/.spekin/tailnet-token)"` (keep private;
`npm run app -- --new-tailnet-token` locks every old link and cookie).

## Exposure check (9 Dec 2026)

The owner asked for Spekin "exactly like Clausarium", believing Clausarium is private and Solvarium public. Measured:

| Name | Public DNS (1.1.1.1) | From the internet | Config |
|---|---|---|---|
| clausarium | 103.84.155.153 (Funnel ingress) | `/` 200 (app shell), `/api/*` 401 | Funnel on (`AllowFunnel` true) |
| solvarium | none | not reachable | tailnet only |
| spekin (before 9 Dec decision) | none | not reachable | tailnet only |
| spekin (after, 9 Dec) | 103.84.155.153 | every path 401 without sign-in (below) | Funnel on |

So Clausarium **is** public through Funnel (its API needs sign-in), and Solvarium is not. The owner then chose Funnel
for Spekin too, behind the same kind of sign-in. Clausarium was not changed.

## Status (9 Dec 2026)

| Item | Status | Evidence |
|---|---|---|
| Node `spekin` (100.99.83.122) approved and signed in, name `spekin` | done | `tailscale --socket=~/.local/share/ts-nodes/spekin/ts.sock status` = Running |
| Funnel :443 -> 5173 | done | `serve status`: "Funnel on"; public DNS 103.84.155.153 |
| Live lock from the internet (main's token gate) | done | via the public ingress: 20 paths (`/`, `/src/main.tsx`, `/@fs/etc/hosts`, `/node_modules/.vite/...`, `/api/*`, `/od/api/*`, `/od-web`, `/od-media`, `/.env`, ...) and POST `/api/projects` all 401; wrong `?spk=` 401; forged cookie 401; right `?spk=` 302 then 200 |
| Live browser | done | headless Chromium 1440x900 with the token link: `/onboarding`, 0 page/console errors, 0 px overflow |
| Per-person sign-in (PR #165) | done | 35 gate tests + 3 CLI tests; full `npm run gate` exit 0. **Live from the public ingress, 10 Dec after merge + restart:** `/` 401 with the "Sign in to Spekin" form; wrong passcode 401 "Wrong e-mail or passcode."; right passcode 303 → `spk_user` cookie (HttpOnly/Secure/Strict) → 200, app renders at `/onboarding`; bare `/api/projects`, `/api/health`, `/od/api/health`, `/od/api/agents` all 401; sign-out clears the cookie and the address locks again (401); real Chromium through the whole flow: 0 page/console errors. Enrico is in the people file (added 10 Dec, e-mail from Clausarium's list; passcode delivered privately, never written here) |
| Hub card | done | served HTML `href='https://spekin.tail314bf8.ts.net/'`, `Cache-Control: no-cache`; subtitle updated 10 Dec from "tailnet only" to "e-mail + passcode sign-in" (`~/.hermes/scripts/hub_build.py`, outside git) |

Not checked: a sign-in from a real outside network (China) on the live address; Tailscale ACLs for
other users; `edm_ensure.sh on` matches a hand-started hub by `http.server 5541`, which no longer matches.
