# Spekin on the VPS: spekin.yraveragehub.io (1 Dec 2026)

> **Continue prompt.** Repo github.com/yravg/Spekin, branch `main` (work from `vps-google-signin`). Read this file, then `apps/web/od-app/tailnet-gate.ts` (`frontUser`, `frontFromEnv`). Next step: once the owner has added the DNS record and the Google redirect URI (below), open https://spekin.yraveragehub.io, sign in with the owner's Google account, and run the browser proof: 0 page errors, the app loads, and another Google account is refused. Checks: `npm run gate` exit 0; `curl -s -o /dev/null -w '%{http_code}' https://spekin.yraveragehub.io/` gives 302 to accounts.google.com.

## How it works

Internet → Coolify's traefik (`coolify-proxy`, TLS by Let's Encrypt) → **oauth2-proxy** (container `spekin-auth`, host network, listens on the Docker gateway `172.16.1.1:4180` only) → Spekin web on `127.0.0.1:33106` (systemd `spekin-web`, User=dev, `npm run app`).

- oauth2-proxy signs in with Google (the same OAuth client as yraveragehub.io). Only addresses in `/etc/spekin/emails.txt` get in. It forwards `X-Forwarded-Email` and replaces any copy the client sent.
- Spekin's gate (`SPEKIN_FRONT_HOST` + `SPEKIN_FRONT_EMAILS`) believes that header only from a loopback peer, under Host `spekin.yraveragehub.io`, for a listed address. It then makes the request local, as the OD-A11 token path does. The cross-origin rules (403) still apply. Tests: `apps/web/src/od-tailnet-gate.test.ts`, "behind a sign-in proxy".
- Firewall: one ufw rule, `allow in from 172.16.1.0/24 to 172.16.1.1 port 4180` (the Coolify network only). No public port was added. 4180 is not reachable on 187.53.135.168 (checked).

## Where things are (VPS `srv1961736`)

| What | Where |
|---|---|
| Checkout | `/home/user/dev/Spekin/Spekin` (dev), `git pull` then `sudo systemctl restart spekin-web` |
| App env | `/home/user/dev/Spekin/spekin.env` (ports 33106–33109, data `/home/dev/.spekin`, front host and emails) |
| Service | `/etc/systemd/system/spekin-web.service`, logs `journalctl -u spekin-web` |
| Sign-in | container `spekin-auth`, secrets `/etc/spekin/oauth2-proxy.env` (root, 0600; client id/secret copied from the hub container, cookie secret random), allow list `/etc/spekin/emails.txt` |
| Route | `/data/coolify/proxy/dynamic/spekin.yaml` |
| Ports | registry `/home/user/dev/.yravgvps-ports.tsv` (33106 web; 33107 api, 33108 engine, 33109 cloud on loopback) |

Recreate the sign-in container: the `docker run` line is in the session log of this card. Key flags: `--network host --http-address=172.16.1.1:4180 --provider=google --authenticated-emails-file=/emails.txt --redirect-url=https://spekin.yraveragehub.io/oauth2/callback --upstream=http://127.0.0.1:33106/ --reverse-proxy --pass-user-headers --pass-host-header --cookie-secure --cookie-samesite=lax --upstream-timeout=3600s`.

## Status

| Item | Status | Evidence |
|---|---|---|
| Gate mode behind a sign-in proxy | done | 27/27 gate tests; `npm run gate` |
| Spekin built and running on the VPS | done | `systemctl is-active spekin-web` active; local 200; direct request without the proxy 401 |
| Sign-in layer and route | done | via the server IP: `/` 302 to Google with redirect_uri spekin.yraveragehub.io/oauth2/callback; a forged X-Forwarded-Email 302 (never reaches Spekin) |
| DNS `spekin.yraveragehub.io` | **open (owner)** | no record yet; add an A record → 187.53.135.168 in Hostinger hPanel (DNS for yraveragehub.io) |
| Google redirect URI | **open (owner)** | Google Cloud Console, OAuth client `772172989850-f6rv…`: add `https://spekin.yraveragehub.io/oauth2/callback` |
| TLS certificate | open | issues by itself once DNS resolves |
| Final sign-in and browser proof | open | after the two owner steps |

Not checked: the full sign-in, the app in a browser at the public address, agent runs on the VPS (they use the dev user's Claude login), and a VPS reboot.

The VPS copy has its own data. The Mac Mini copy (`tools/app/install-mac.sh`, tailnet :8447) keeps running with its own projects.
