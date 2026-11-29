# Real app: from drawn states to a working product (owner, 29 Nov 2026)

> **Continue prompt (any agent):** Repo `yravg/Spekin`, branch `main`. Read `AGENTS.md`, then this file, then `docs/adr/0009-opendesign-engine.md`. Take the first card below whose status is `open` and whose "Needs" are done. Work in your own worktree and branch. Done = the card's proof passes in a real browser against `npm run app`, plus `npm run gate` exit 0 and `npm run harness` all pass (sample mode must not regress). Push the branch; the lead merges.

## Why

Owner, 29 Nov 2026: "I still see the app become interactive, not a real app that can be used. Make it usable and works just like open-design."

Up to IMP-73 the app matches every drawn board, but almost every action only *records intent*: projects, frames, chat, references and hand-off files come from the fictional sample (`@spekin/sample`). The Rust server holds one seeded project in memory, and nothing calls a model. OpenDesign (the reference) is a working studio: you create a project, type a request, a local coding agent writes a design as a single HTML file, it shows in a sandboxed preview, you iterate, and you export it.

## Decisions

- **D-OD-1 (owner, 29 Nov 2026), ADR 0009:** run OpenDesign's daemon now as the reference engine; port it to Rust one API group at a time behind a 100% parity gate, then remove the daemon. This replaces the lead's first plan (RA-D2/RA-D3: a Rust file store and a Rust runner first).
- **Two modes, one app.** `sample` mode stays exactly as now for the boards, the state gate and CI. **Live** mode (`npm run app`) is the real product and never shows sample data: where a screen has no live data yet it shows an honest empty state with the next action.
- **Nothing is accepted by a model.** Output is always a draft; Accept stays a user action (PRD rule).
- **Spekin-only logic is Rust from the start:** the eight stages, spec revisions, proposals, ledger, hand-off manifest. They key on the daemon's project id.
- OpenDesign's screens that Spekin lacks (rail, Settings, Plugins, Design systems pages, Community) are the **od-parity** track: `docs/handoff/opendesign-parity.md` (branch `od-parity-audit`, another lead session). This file owns the engine and the stage screens.

## Phase A: OpenDesign's daemon makes the app work

| Card | What works for real when it is done | Needs | Status |
|---|---|---|---|
| OD-A1 | **Engine runs.** `vendor/open-design` git submodule pinned at `556ccc524a80` (NOTICE entry). `npm run app` installs and builds the daemon once (`npx pnpm@10.33.2`), starts it on loopback (`SPEKIN_OD_PORT`, default 8790, its data under `SPEKIN_DATA`, default `~/.spekin`), starts the Rust server and the web app in api mode; Ctrl+C stops all three. The vite proxy sends `/od/*` to the daemon. Typed client `apps/web/src/data/od.ts` (types from OpenDesign's `packages/contracts`). S36 shows the agents the daemon detects (claude found, version). | – | done (branch `od-a1-engine`; evidence and what was not checked: [OD-A1 evidence](#od-a1-evidence-29-nov-2026)) |
| OD-A2 | **Projects are real.** S27 lists, creates (four domain choices plus idea), deletes and restores projects through the daemon; the Rust server creates the project's eight stages keyed on the daemon's id. Opening a project shows S35 with its real stages. Reload keeps everything. | OD-A1 | open |
| OD-A3 | **Chat and generation.** The S35 chat sends to the daemon's run API with the local claude CLI, streams the reply, has Stop, and settles credits in the Rust ledger. Artifacts the run writes appear on the S29 canvas as sandboxed live previews (Preview and Document views work). | OD-A2 | open |
| OD-A4 | **Edit, alternatives, review.** S32 targeted change, S31 takes, S33 review and Accept or Revert make real draft and accepted revisions. | OD-A3 | open |
| OD-A5 | **References, style, design system.** S28 uploads real images; S30 learns tokens through a run; S14 shows the project's real DESIGN.md. | OD-A3 | open |
| OD-A6 | **Hand off and export.** S34 builds a real zip of accepted revisions with the Rust manifest (sha256 per file) and downloads it; Copy for an agent copies the real prompt. S25 exports the spec. | OD-A4 | open |
| OD-A7 | **Planning stages.** S04 interview, S05 decision log, S06 pitch, S07 spec are produced by runs from the idea and saved as artifacts. | OD-A3 | open |

### OD-A1 evidence (29 Nov 2026)

- **Code:** `tools/app/run.mjs` and `lib.mjs` (tests `lib.test.mjs`, in the gate), the `/od` proxy in `apps/web/vite.config.ts`, `apps/web/src/data/od.ts` and `od-types.ts` (copied types, NOTICE), `apps/web/src/models/LiveAgents.tsx`, proof `tools/e2e/live/od-a1.mjs` and `run-all.mjs`. `rules.mjs` and `licences.mjs` skip the root `vendor/` only.
- **Checks:** `npm run e2e:live` pass after removing the engine's build output (it installed and built again): `/od/api/health` 200 (engine 0.27.3), a foreign Origin 403 through the proxy, a tailnet Host name or a forwarded request 404, claude 2.1.332 detected and shown on S36, 5 of 25 agents found, 0 page errors, 0 console errors, 10 browser calls to `/od` all 200, Ctrl+C leaves no process and no listener. `npm run harness` 163/163, `npm run e2e:sweep` 163/163, `npm run e2e:offline` pass, `npm run gate` exit 0. By hand: SIGTERM, a killed engine, a stop during start-up, a busy port and a bad port all end with no leftover process.
- **Merged tree:** `origin/main` (IMP-74, IMP-75, #92) is merged into the branch; `npm ci`, gate, harness 163/163, sweep 163/163, `e2e:live` and `e2e:offline` pass on the result.
- **Node:** install, build, native SQLite, start, health and detection work on Node 26.13.0 (OpenDesign asks for ~24; pnpm only warns). Node 24 was not tried.
- **Telemetry:** a fresh OpenDesign config turns metrics and content on, and the daemon used the AMR sign-in it found in `~/.amr` as its run sink. `npm run app` turns it off (environment plus `app-config.json`); the engine then reports sink `none`. One hand-started probe during this card ran for a few seconds before those switches existed (temporary data folder, no agent run; its network traffic was not captured).
- **Known failure:** the engine's interactive terminal cannot start: node-pty 1.1.0's `spawn-helper` is installed without the execute bit (`posix_spawnp failed`), because OpenDesign's pnpm settings skip that package's build script. No card uses it yet.
- **Local only:** the `/od` proxy serves this computer only (a tailnet preview of the app gets 404 on `/od`, so S36 shows the engine as not answering there); `vite preview` has no `/od` proxy. `/api` is unchanged.
- **Live S36 is not drawn:** the loading, engine-down and no-agent states have no board. The live Local CLI view drops the board's Connector and run-settings cards (sample data), lists agents as facts (choosing one waits for OD-A3) and hides the engine's `amr` and `byok-opencode` entries.
- **Still sample in live mode:** the project, chat, tabs and usage figures around S36 come from the Rust server's seed and the sample (OD-A2, OD-A3). The chosen source is not in the link, so a reload opens S36 on Hosted.
- **Not checked:** a cold machine (empty pnpm store and Cargo target; the submodule fetch inside `npm run app`), the default data folder `~/.spekin`, Windows and Linux, the live card at 1024 and phone widths, GitHub CI (no pull request), `vendor/open-design/mocks` (needed from OD-A3).

## Phase B: the same engine in Rust

| Card | What | Needs | Status |
|---|---|---|---|
| OD-B0 | `npm run gate:od`: records requests and responses from the daemon, replays them against the Rust server, and diffs (ignoring ids, timestamps and versions by rule). See [How the parity gate works](#how-the-parity-gate-works). | OD-A2 (not needed for the tool) | done, part open (branch `od-b0-parity-gate`): recorder, gate, rules and first cases (`health`, `agents`) built. Open: recording by itself during `npm run e2e:live`; ids and order for stateful groups. |
| OD-B1… | One card per API group, in the order Spekin uses them (projects, agents, runs and streaming, artifacts, uploads, design systems, skills). A group switches from the daemon to Rust only at 100% parity. | OD-B0 | open |

Paused work from the first plan, kept for Phase B: branch `ra-1-real-projects` (project create in core, WIP) and `ra-2a-runner` (Rust runner for claude CLI, API key and a fake, WIP).

### How the parity gate works

`tools/parity/` (Node only, card OD-B0).

- **Record.** `node tools/parity/record.mjs` is a loopback proxy in front of the daemon (`SPEKIN_OD_PORT`, default 8790; it listens on `SPEKIN_RECORD_PORT`, default 8791). Send requests to its port: every `/api/*` pair becomes `cases/<group>/<n>.json`, where the group is the first path segment after `/api`. Server-sent events and NDJSON are saved as an event list. A pair already recorded (ignored values aside) is not saved twice. Delete a group's folder to record it again. Bodies over 1 MB pass through unsaved.
- **Redaction (cases are public).** The data folder, the repo and home folders become `<data>`, `<repo>` and `~`; secrets (by key name and by shape), email addresses, the account name and the computer name are replaced; `private` paths in `rules.json` are saved empty (the PATH folders agent detection searched). Binary bodies are saved as base64 and are **not** redacted. Read new cases before you commit them.
- **Record in a clean environment**, or the cases describe your computer (installed agents, live model lists). `PATH` needs only `node`, `npm`, `npx` (links in a folder of their own), cargo and the system folders; record against an engine that is already built:

```sh
# In every terminal first (bash or zsh):
T=/tmp/spk-parity; mkdir -p $T/home $T/data $T/bin
for t in node npm npx; do ln -sf "$(command -v $t)" $T/bin/$t; done
clean() { env -i HOME=$T/home PATH=$T/bin:$HOME/.cargo/bin:/usr/bin:/bin:/usr/sbin:/sbin CARGO_HOME=$HOME/.cargo RUSTUP_HOME=$HOME/.rustup SPEKIN_DATA=$T/data "$@"; }

clean SPK_WEB_PORT=5185 SPK_API_PORT=9185 SPEKIN_OD_PORT=9186 npm run app        # terminal 1
clean SPEKIN_OD_PORT=9186 SPEKIN_RECORD_PORT=9187 node tools/parity/record.mjs   # terminal 2
curl -s http://127.0.0.1:9187/api/health; curl -s http://127.0.0.1:9187/api/agents   # terminal 3
clean SPK_API_PORT=9186 npm run gate:od   # self-check: the daemon against its own cases, every group 100%
clean SPK_API_PORT=9185 npm run gate:od   # the Rust server
```

- **Replay.** `npm run gate:od` sends each case to a running Rust server (`SPK_API_PORT`, default 8787; start it with `npm run server`, in the same clean environment for groups that depend on the computer) and compares status, body kind and body. It writes `tools/parity/out/report.md` (not committed).
- **Rules** (`rules.json`, `all` plus per group). Paths: `$`, `.key`, `['a.b']`, `[0]`, `[*]`, `..key`; a streamed answer's root is the event list. `ignore` compares only the type (a missing key still shows). `unordered` marks arrays compared in any order (`"$.list"` or `{ "path": "$.list", "by": "id" }`); none is marked yet. `private` is never saved and compared by type.
- **Result per group:** `ported 100%`, `ported N/M (diffs listed)`, or `not ported` (the Rust server answers 404 to all of them). Exit 1 only when a group listed in `ported.json` is below 100% or has no cases; other groups are report-only. Exit 2 when the gate cannot run (no server, broken file).
- **Switching a group to Rust:** add its name to `ported.json` in the same change.

First cases (29 Nov 2026, engine 0.27.3, clean environment): `health` and `agents` (no agent found, by design). Against the daemon itself: both 100%. Against the Rust server: `agents` not ported, `health` 0/1 (it answers the text `ok`). `ported.json` is empty, so the gate exits 0.

**Open:**
- Traffic of `npm run e2e:live` is not recorded by itself: the web app's `/od` proxy uses the daemon's own port. It needs a small switch in `tools/app` to point the proxy at the recorder.
- `gate:od` needs a running server and is not part of `npm run gate` or CI. The tool's own tests are in `npm run gate`; GitHub CI does not run them.
- Replay goes group by group (A to Z), then by case number. Ids a server creates are not carried into later requests, and a repeated identical pair is saved once. The first card with stateful flows (projects) must settle this, and start both servers from an empty data folder.
- A redacted value in a request is replayed as `[redacted]`. WebSocket upgrades are not proxied.

### Proof for every card

Drive the real flow in a headless browser against `npm run app`: 0 page errors, the expected calls return 200, and after a reload the result is still there. Use OpenDesign's mock CLIs (`vendor/open-design/mocks`, a PATH overlay) for deterministic runs in tests and CI, and the real claude CLI once by hand on the owner's Mac. Save each script as `tools/e2e/live/od-a<n>.mjs`; `npm run e2e:live` runs them all, so each card re-checks the earlier ones.

## Not checked yet

- Multi-user and auth (S02 sign-in stays the drawn flow; live mode is single-user on the owner's machine).
- Cost of a real CLI run (the Local CLI uses the owner's own subscription; the ledger records tokens only).
