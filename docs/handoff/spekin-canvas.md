# Spekin design canvas: handoff

Updated 22 Nov 2026, 22:15 Asia/Shanghai.

## Continue prompt (paste into any agent)

```text
Work in a clone of github.com/yravg/Spekin (branch main). Read AGENTS.md, then docs/handoff/spekin-canvas.md (this file), then docs/design/spekin-canvas/BOARD-BRIEF.md.
State: all 13 planned boards are drawn (S27-S38, S35, T01) plus F00 Feature map and R00 References and engine, published to the canvas below. The owner reviews them next.
Next step: apply the owner's review comments board by board (each board file is owned by one boards-<group>.mjs; see BOARD-BRIEF.md), then start P0 of the implementation plan only after the owner accepts the boards.
Checks that must pass (from docs/design/spekin-canvas): node build.mjs; PW_FROM=<package.json with playwright> node render.mjs; node build.mjs; lint every project/S*.dc.html and project/T*.dc.html with yra-skills canvas-to-app lint_boards.mjs --after-only; tastestack slop-scan 0 errors.
Publish: SPK_PUBLISH=1 node build.mjs, upload any new asset (stylesheet, reference image) with the Artifact tool (asset: true) and record its id in blobs.json, rebuild, then ONE publish call with root=publish, file_path=publish/project/canvas.json and the changed .dc.html files in files.
Never read a long file through a tool that may summarise it and write it back (see Known failures). End the session with a link the owner can open.
```

## Status

| Item | Status | Evidence |
|---|---|---|
| Inventory of existing yravgHub Studio | done, part blocked | Live image `yraverage-hub:7085ffd3ab28`; source only on the owner's ROG laptop. Not the baseline (owner, 22 Nov). |
| Reference research | done | docs/research/opendesign.md, onlook.md, momo.md, paraframe.md: features, taste, engine, mapping by screen, licence (22 Nov). |
| Canvas format | done | Clausarium style: one board per screen, state buttons at the top right (4 to 6 real states), five aside cards, reference strip. BOARD-BRIEF.md is the contract. |
| S35 Project shell | done, taste pass added | Busy chip, Cmd/Ctrl+K switcher key, usage meter severity (70/90%), resizable chat, live run row with Stop, off-screen frame mark. |
| S27, S28 (intake) | done | boards-intake.mjs, 6 + 6 states. |
| S29, S31 (canvas) | done | boards-canvas.mjs, 6 + 6 states. |
| S30, S38 (style) | done | boards-style.mjs, 6 + 6 states. |
| S32, S33 with S08 (review) | done | boards-review.mjs, 6 + 6 states. |
| S34, S37 (delivery) | done | boards-delivery.mjs, 6 + 6 states. |
| S36, T01 (models) | done | boards-models.mjs, 6 + 5 states. |
| F00 Feature map | done | Generated from the stories of every board (194 features), filters by reference, links to boards. maps-boards.mjs. |
| R00 References and engine | done | Engine stack by layer, taste list with status, licences, features per board by source. maps.mjs. |
| Checks | pass | 13/13 boards lint; render ok on every state; slop scan 99 (A), 0 errors, 7 warnings (known: thumbnail text 6-7 px, 11 px mono labels). |
| Published | done | Canvas below, version 1795356738-55f7. Old Index board removed (F00 replaces it). |
| Implementation | not started | Plan below. |

Canvas (owner view, needs Claude sign-in): https://claude.ai/artifact/1FPcR3TkQhGk4sUjPSPo6U
Repo copy (source of truth): docs/design/spekin-canvas. Offline view: `node build.mjs`, then open docs/design/spekin-canvas/offline/index.html (reference images in project/ref are gitignored; restore them with refs-sources.md).

## The engine, in short (detail on R00 and docs/research)

- OpenDesign (Apache-2.0): product shell, chat, context chips, model switcher, hand-off, GenUI surfaces, tokens and motion. Its engine is a Node daemon that spawns agent CLIs: not reused.
- Momo (no licence): GenUI feel only. Spekin uses the same MIT libraries (@openuidev/react-lang, lang-core, zod) with schemas generated from Rust.
- Onlook (Apache-2.0): the board canvas engine (React Flow, camera, snapping, CanvasOp log) and part picking inside a frame.
- Paraframe (proprietary): frame workflow behaviour only (takes, part edits, nitpicks, hand-off). No wording or assets.
- Rust core (Axum): stages, revisions, proposals, schema validation, ledger, hand-off bundle, model loop (Hosted, BYOK). Local agent is a deferred adapter.

## Phased implementation plan (after boards are accepted)

1. P0 Source and baseline: get the ROG Studio repo; decide reuse vs fresh app per area; dependency and licence inventory (OpenDesign units with NOTICE); port validate.py to Rust or TS golden-equal; set PERF-SPK-A budgets.
2. P1 Shell: S35 and S27 in TS/React from OpenDesign patterns; per-stage state store; deep links. Tests AC-SPK-17, 18, 21.
3. P2 Rust core seam: Axum service for stage status, revisions, proposals and saves; schema fixtures shared with TS (R-ARC-1, 3). Tests AC-SPK-19, 20.
4. P3 Canvas and review: S28-S34 on React Flow with the CanvasOp log; S08 diff and accept (R-CAN, R-WS).
5. P4 Contextual GenUI: S38 with OpenUI react-lang, Rust validation, table fallback (R-GUI). Tests AC-SPK-24 to 28.
6. P5 Models and ledger: S36 registry, estimate, reserve and settle in Rust, caps (R-MOD). Prices stay an owner decision.
7. P6 S37 contracts, evidence, packs, T01 layouts, accessibility and security hardening. Local integration stays deferred.

Workers, when needed: Antigravity Gemini Neon 4 (medium) or Sonnet 5.5 (high) (owner, 22 Nov). This canvas was drawn by six Sonnet 5.5 high workers, one board group each, with the lead owning kit.mjs, spekin.css, build.mjs and the maps.

## Open decisions (recommendation first)

- Accent colour Q-28: keep yravgUI clay #B4532A (used on every board).
- UI language: boards drawn in English for review; ship Bahasa Indonesia first with the EN/ID switch (PRD).
- Payment for top-ups: Midtrans QRIS behind an adapter, Xendit swappable (drawn as LATER on S36).
- Upload limits (S28): 10 MB per image, 30 per import, 30-day retention. **Accepted by owner, 22 Nov.**
- Deleted project restore window (S27): 30 days. **Accepted by owner, 22 Nov.**
- T01: portrait only; phone tabs at the bottom (wireframe shows top). **Accepted by owner, 22 Nov.**
- Model sources (S36): Hosted, Local CLI (bring your own agent, via a Rust Spekin Connector on 127.0.0.1) and API provider (any compatible base URL), following OpenDesign. **Owner comment on S36, 22 Nov**; this brings local CLI runs forward from the PRD's deferral.
- Brand mark: placeholder "S".

## Known failures and cleanups

- **Read hook:** on this Mac a hook replaces long command output and long file reads with a summary. Reading a file that way and writing it back destroys it (happened to spekin.css and to two worker CSS files; all restored). Edit big files with node or sed on disk, never by round-tripping text.
- `build.mjs` with SPK_ONLY rewrites stories.md and offline/index.html with only that group. Run a full `node build.mjs` before committing.
- S29/S31 re-file the shared chat controls under F169 and the shell under F161; the other groups use the kit's "Shared shell" block instead. Harmless for the lint; tidy when S29 is next edited.
- S36 draws the top bar and stage bar as static markup (no data-does); the other boards use the live kit chrome.
- Unused reference images (od-design-dashboard, od-bug-fresh, od-studio-mobile, od-comment-avatars) sit in project/ref (gitignored); deletes were blocked by a safety hook.
- PRD FR- numbers: the Paraframe parity table (FR-01 to FR-62) is on Drive (file id 1N3ryxrMc9Fx4SmEtRBbjEJuKsWmxEuKv), not in the repo, so some workers cited FR groups rather than single IDs.
- Not checked: the canvas was not opened in a browser after publishing (canvas rule: no verification unless asked); CSS animations are not visible in the still renders.

## Restore reference images (gitignored, private to the canvas)

See docs/design/spekin-canvas/refs-sources.md: one line per image with its source path in the OpenDesign, Onlook or Momo clone. Convert with `sips -s format png -Z 1400`. Uploaded copies are on the canvas as assets (ids in blobs.json).

## Build phase (23 Nov 2026)

The canvas phase is done. Implementation continues in [implementation.md](implementation.md): lanes, task cards and the state gate.

## Live states on the canvas (5 Dec 2026)

Branch `canvas-live-states` (from main `d40c0fa`). Ten new boards, all captured from the running app, none hand drawn: **45 boards, 246 states** (board lint), F573 to F618. Every new state is live-only (`tools/harness/live-only.json`), so `npm run harness` still checks the 163 sample states and skips 83 live ones.

**How the captures were made.** `npm run app` on ports 9481 (engine), 9482 (server), 9483 (web), Spekin cloud off, with HOME and SPEKIN_DATA in a temporary folder and a clean PATH whose only agent CLI is the repo's mock claude (`tools/e2e/live/mock`, run from a wrapper outside the home so its path shows no user name; node copied, not linked, so the engine does not find the agents beside the real node install). No real agent run. The exact commands are in the headers of `tools/canvas/capture-od.mjs` (`--1024`) and `tools/canvas/capture-live.mjs` (phases `main`, `noagent`, `down`, `engine`). The privacy scan (copied unchanged from capture-od) passed on every PNG: 0 hits, 0 home-path masks, 0 page errors.

| Board | States | How each state was produced | Status |
|---|---|---|---|
| S48 OpenDesign at 1024: the rail open | Home, Design systems, Plugins, Settings, Community (1024x768, rail opened with OpenDesign's own Expand sidebar), Folded at 1023 (1023x768) | `node tools/canvas/capture-od.mjs --1024`; numbers in `project/od/S48-measure.json`. The 1440 captures were not touched. | done |
| S49 Live: Projects home (S27) | loading, first project, create dialog, projects listed, recently deleted, not answering | loading: GET /api/projects held back in the browser until the PNG was taken; not answering: `npm run app` stopped, only the web app running (port 9482 closed). Others: clicks on an empty data folder. | done |
| S50 Live: project shell (S35) | Planning empty, Design empty, deleted project, sample id, unknown id, could not be read | could not be read: all services but the web app stopped. Others: clicks and typed links. | done, part open |
| S51 Live: design chat (OD-A3) | first frame, preview, Markdown reply, run in progress, stopped, failed | mock markers `[mock:md]`, `[mock:slow]` then Stop run, `[mock:fail]` (the mock's failure mode). | done |
| S52 Live: Models and usage (S36) | looking for agents, agents, runs and tokens, meter at 1024, no agent, engine down | loading: GET /od/api/agents held back in the browser; no agent: the app restarted with no agent CLI on PATH; engine down: engine, server and web started one by one (engine reads with the daemon), S36 opened, then the engine process stopped and Scan again pressed. | done |
| S53 Live: planning (OD-A7) | planning run, interview, decision log, pitch accepted, spec, spec at 1024 | Start planning with the mock; Accept draft on the pitch. | done |
| S54 Live: element edit and takes (OD-A4) | edit one element, edit drafted, three takes, accepted r1, reject and log | Edit element on the title, Takes, Compare, a `[mock:v2]` draft rejected. | done |
| S55 Live: references and style (OD-A5, OD-A8, OD-A10) | references added, style learned, one token at a time, conflict, kept 30 days, remove confirm | two generated 160x100 PNGs uploaded through the file picker; tokens accepted, dismissed and changed in chat. | done |
| S56 Live: hand-off and export (OD-A6, OD-A8) | hand off, copied, linked files (with the stale banner), export spec | files written to the project through the engine API (extra.html; a page linking CSS, images, a script, a remote and a missing file) and accepted; Copy for a coding agent; Export from the planning project. | done, part open |
| S57 Live: tablet and phone (OD-A9) | tablet frames, tablet hand off (820x1180, shown at 900 px high), phone Home, frames, viewer, actions sheet (390x844) | touch contexts, Home composer, Start with the mock. | done |

**1024 measurements (S48, 5 Dec 2026).** At 1024x768: Home, Design systems, Plugins and Community: rail 236 px (x 0 to 236), main panel from x 236, overlap 0 px, 0 of 9 / 5 / 35 / 14 main-panel controls under the rail, scrollWidth 1024 (no sideways scroll), 0 page errors. Settings has no workspace rail (OpenDesign's full page): its own navigation is 272 px (x 0 to 272), content from x 284, overlap 0 px, 0 of 16 controls under it, scrollWidth 1024, 0 page errors. At 1023x768 the rail folds by OpenDesign's own rule (main panel from x 12), scrollWidth 1023, 0 page errors.

**Open**
- S50: the S35 loading state is not drawn: it draws nothing (blank) by design, so there is nothing to capture.
- S56: a separate "changed after export" state for index.html was not captured (the click path through Back to frames timed out); the stale banner is drawn on the Linked files state instead, where linked.html was accepted after the copy.
- S52 engine down is only reachable when the engine stops after S36 has opened: with the engine down at load the project itself cannot be read (S50 could not be read). With the default `SPEKIN_ENGINE_ROUTES=rust` the agent list comes from the Rust server, so this state needs the engine reads left with the daemon (as captured).
- S49 not answering says "no answer from the engine (HTTP 500)" although the closed port was the server's (9482): the app's own wording, seen in the capture, not changed here.
- S53 at 1024: the stage bar cuts the word Specification (known since OD-A7, visible in the capture).
- The S52 agent row shows the mock's path in the temporary folder (`/private/tmp/...`, no user name).

**Checks:** `npm run gate` exit 0 (vitest 71 files, 771 tests; 45 boards pass the board lint, 246 states); `npm run canvas:build` 45 boards, 418 stories; `npm run canvas:states` written and current; `render.mjs` ok for S48 to S57; `npm run harness` (dev server on 9485) exit 0, 163/163, 83 live-only states skipped; privacy scan 0 hits on all 57 new PNGs. Every new PNG was opened and looked at: none blank, no error overlay, no private data.

**Not checked:** the boards in the published Claude Design canvas (not published); the captures on another machine or Node 24; the live-only states against the app by the state gate (they are skipped by design); real agents (mock only); S57 tablet review and phone chat sheet (not captured); a repeat run of `capture-live.mjs main` into a data folder that is not empty (the script refuses it).
