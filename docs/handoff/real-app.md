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
| OD-A1 | **Engine runs.** `vendor/open-design` git submodule pinned at `556ccc524a80` (NOTICE entry). `npm run app` installs and builds the daemon once (`npx pnpm@10.33.2`), starts it on loopback (`SPEKIN_OD_PORT`, default 8790, its data under `SPEKIN_DATA`, default `~/.spekin`), starts the Rust server and the web app in api mode; Ctrl+C stops all three. The vite proxy sends `/od/*` to the daemon. Typed client `apps/web/src/data/od.ts` (types from OpenDesign's `packages/contracts`). S36 shows the agents the daemon detects (claude found, version). | – | open |
| OD-A2 | **Projects are real.** S27 lists, creates (four domain choices plus idea), deletes and restores projects through the daemon; the Rust server creates the project's eight stages keyed on the daemon's id. Opening a project shows S35 with its real stages. Reload keeps everything. | OD-A1 | open |
| OD-A3 | **Chat and generation.** The S35 chat sends to the daemon's run API with the local claude CLI, streams the reply, has Stop, and settles credits in the Rust ledger. Artifacts the run writes appear on the S29 canvas as sandboxed live previews (Preview and Document views work). | OD-A2 | open |
| OD-A4 | **Edit, alternatives, review.** S32 targeted change, S31 takes, S33 review and Accept or Revert make real draft and accepted revisions. | OD-A3 | open |
| OD-A5 | **References, style, design system.** S28 uploads real images; S30 learns tokens through a run; S14 shows the project's real DESIGN.md. | OD-A3 | open |
| OD-A6 | **Hand off and export.** S34 builds a real zip of accepted revisions with the Rust manifest (sha256 per file) and downloads it; Copy for an agent copies the real prompt. S25 exports the spec. | OD-A4 | open |
| OD-A7 | **Planning stages.** S04 interview, S05 decision log, S06 pitch, S07 spec are produced by runs from the idea and saved as artifacts. | OD-A3 | open |

## Phase B: the same engine in Rust

| Card | What | Needs | Status |
|---|---|---|---|
| OD-B0 | `npm run gate:od`: records requests and responses from the daemon while `npm run e2e:live` runs, replays them against the Rust server, and diffs (ignoring ids and timestamps by rule). | OD-A2 | open |
| OD-B1… | One card per API group, in the order Spekin uses them (projects, agents, runs and streaming, artifacts, uploads, design systems, skills). A group switches from the daemon to Rust only at 100% parity. | OD-B0 | open |

Paused work from the first plan, kept for Phase B: branch `ra-1-real-projects` (project create in core, WIP) and `ra-2a-runner` (Rust runner for claude CLI, API key and a fake, WIP).

### Proof for every card

Drive the real flow in a headless browser against `npm run app`: 0 page errors, the expected calls return 200, and after a reload the result is still there. Use OpenDesign's mock CLIs (`vendor/open-design/mocks`, a PATH overlay) for deterministic runs in tests and CI, and the real claude CLI once by hand on the owner's Mac. Save each script as `tools/e2e/live/od-a<n>.mjs`; `npm run e2e:live` runs them all, so each card re-checks the earlier ones.

## Not checked yet

- Multi-user and auth (S02 sign-in stays the drawn flow; live mode is single-user on the owner's machine).
- Cost of a real CLI run (the Local CLI uses the owner's own subscription; the ledger records tokens only).
