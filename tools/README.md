# Spekin `tools/`

Operational scripts, checks, harnesses, and local deployment tooling for Spekin. Everything here is Node.js (`.mjs`) or Bash (`.sh`) — no Python (rule R1).

## `tools/app/` — Runtime, Auth, Agent API & Autodeploy

| File | Purpose |
| --- | --- |
| `run.mjs` / `lib.mjs` | Live-mode launcher (`npm run app`) for the Rust API (`:8787`) and web front (`:5173`). |
| `tailnet.mjs` | Manages the install-level machine token (`$SPEKIN_DATA/tailnet-token`, mode `0600`) and reads Tailscale serve status. |
| `people.mjs` | Per-person sign-in CLI (`npm run people`) backed by `$SPEKIN_DATA/people.json` (human e-mail + passcode flow). |
| `agent-api.mjs` / `agent-api.sh` | Non-interactive authenticated API client for agents (`npm run api -- <cmd>`). |
| `deploy-app.mjs` / `deploy-app.sh` | Generalized per-app autodeploy for any linked app in `$SPEKIN_DATA/links/<id>.json` (`npm run deploy:app -- <cmd>`). |
| `deploy-live.sh` | **Owner-only** live Spekin platform deploy (pins `origin/main`, restarts `com.yravg.spekin.app`). Workers may only call `--status`. |
| `install-mac.sh` | **Owner-only** macOS `launchd` installer for Spekin (`com.yravg.spekin.app` + 5-min watcher `com.yravg.spekin.deploy`). |
| `tsnode-mac.sh` | **Owner-only** userspace Tailscale node (`com.yravg.tsnode.spekin`) exposing `:5173`. |

### Agent API quickstart

Any agent can call the local Spekin server without knowing the token path or printing credentials:

```sh
npm run api -- token-check                  # verifies install token against GET /api/links (YES/NO only)
npm run api -- status                       # GET /api/health + checkout HEAD
npm run api -- projects                     # list project slots (id, name, product, stage)
npm run api -- stages <id|name>             # stage detail for one project
npm run api -- links                        # list linked app repos
npm run api -- call GET /api/health         # generic authenticated request (optional 3rd arg: JSON body)
npm run api -- deploy-status                # read-only tools/app/deploy-live.sh --status
```

You can also invoke `tools/app/agent-api.sh <cmd>` or `node tools/app/agent-api.mjs <cmd>` directly.

- **Auth model:** reads `$SPEKIN_DATA/tailnet-token` (default `~/.spekin/tailnet-token`, mode `0600`) and presents `Authorization: Bearer <token>` on `/api/*`. Never prints or logs the token.
- **Why `token-check` probes `/api/links`:** `/api/people/session` is the human e-mail + code session endpoint and rejects the machine token. Anonymous callers on `/api/links` over the tailnet receive HTTP `401 {"error":"signed_out"}`, while a valid install token receives HTTP `200`.
- **Env overrides:** `SPEKIN_TOKEN`, `SPEKIN_TAILNET_TOKEN_FILE`, `SPEKIN_API` (default `http://127.0.0.1:5173`), `SPEKIN_DATA` (default `~/.spekin`), `SPEKIN_REPO`.

### Per-app autodeploy quickstart

Linked project apps are registered in `$SPEKIN_DATA/links/<id>.json`. Manage them without touching Spekin's own checkout or ports:

```sh
npm run deploy:app -- list                  # list all linked apps, ports, launchd state & HTTP health
npm run deploy:app -- plan <id>             # read-only dry-run: pin mode, port, build/start cmds, plist & log paths
npm run deploy:app -- status <id>           # current source, port, launchd state, health & last 5 log lines
npm run deploy:app -- deploy <id>           # pin source, build, install/restart launchd agent, health-check & log
npm run deploy:app -- deploy <id> --watch   # also install 5-minute watcher (--if-new)
npm run deploy:app -- deploy <id> --port 5310  # request a specific port (refused if owned by another app)
npm run deploy:app -- logs <id> --lines 40  # tail ~/.local/share/spekin/deploys/<id>.log
npm run deploy:app -- stop <id>             # bootout and remove launchd agent (+ watcher)
```

Key guarantees:
1. **Source pinning:** pins `origin/main` (detached HEAD, refusing uncommitted tracked changes unless `--allow-dirty`) when an `origin` remote exists; pins local `HEAD` when no remote exists; serves in place for non-git folders.
2. **Port isolation (no hijacking):** auto-allocates from `5300..5999`, records `autodeploy.port` in `$SPEKIN_DATA/links/<id>.json` and `~/.local/share/spekin/deploys/ports.json`, never uses Spekin platform ports (`5173`, `8787`, `5180`, `8790`, `8791`), and refuses any port already claimed by another linked app.
3. **Restart-safe supervision & logs:** installs `com.yravg.spekin.deployed.<id>` (`KeepAlive: true`, `RunAtLoad: true`) in `~/Library/LaunchAgents/` and writes both process output and structured deploy records to `~/.local/share/spekin/deploys/<id>.log`.

## Other directories in `tools/`

- `tools/checks/` — House-rule linter (`rules.mjs`) and licence verification (`licences.mjs`).
- `tools/canvas/` — Design canvas linting (`lint-all.mjs`), state manifest updates, and local board server (`serve.mjs`).
- `tools/harness/` — Playwright state gate (`state-gate.mjs`) and board click-paths (`paths/README.md`).
- `tools/e2e/` — End-to-end sweeps (`sweep.mjs`, `reach.mjs`, `offline-real-server.mjs`) and live proofs (`tools/e2e/live/`).
- `tools/parity/` — Rust/engine fixture parity checks.
- `tools/preview/` — Sample-data preview launcher.
