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
| OD-A1 | **Engine runs.** `vendor/open-design` git submodule pinned at `556ccc524a80` (NOTICE entry). `npm run app` installs and builds the daemon once (`npx pnpm@10.33.2`), starts it on loopback (`SPEKIN_OD_PORT`, default 8790, its data under `SPEKIN_DATA`, default `~/.spekin`), starts the Rust server and the web app in api mode; Ctrl+C stops all three. The vite proxy sends `/od/*` to the daemon. Typed client `apps/web/src/data/od.ts` (types from OpenDesign's `packages/contracts`). S36 shows the agents the daemon detects (claude found, version). | – | done (branch `od-a1-engine`; evidence and what was not checked: [OD-A1 evidence](#od-a1-evidence-29-nov-2026)) (merged as #95) |
| OD-A2 | **Projects are real.** S27 lists, creates (four domain choices plus idea), deletes and restores projects through the daemon; the Rust server creates the project's eight stages keyed on the daemon's id. Opening a project shows S35 with its real stages. Reload keeps everything. | OD-A1 | done, part open (branch `od-a2-projects`; evidence and what is open: [OD-A2 evidence](#od-a2-evidence-29-nov-2026)) (merged as #103) |
| OD-A3 | **Chat and generation.** The S35 chat sends to the daemon's run API with the local claude CLI, streams the reply, has Stop, and settles credits in the Rust ledger. Artifacts the run writes appear on the S29 canvas as sandboxed live previews (Preview and Document views work). | OD-A2 | done, part open (branch `od-a3-generation`; evidence and what is open: [OD-A3 evidence](#od-a3-evidence-30-nov-2026)) (merged as #107) |
| OD-A3b | **Follow-ups to OD-A3.** A run on the user's own agent (or API key) records its tokens and costs no Spekin credits; the chat draws the reply's Markdown; a run stopped or failed after writing a file leaves the frame at the revision of what is on disk. | OD-A3 | done, part open (branch `od-a3b-credits-markdown`, code `6cb1dc1`, no pull request; evidence and what is open: [OD-A3b evidence](#od-a3b-evidence-30-nov-2026)) (merged as #110) |
| OD-A4 | **Edit, alternatives, review.** S32 targeted change, S31 takes, S33 review and Accept or Revert make real draft and accepted revisions. | OD-A3 | done, part open (merged as #111; evidence and what is open: [OD-A4 evidence](#od-a4-evidence-30-nov-2026)) |
| OD-A5 | **References, style, design system.** S28 uploads real images; S30 learns tokens through a run; S14 shows the project's real DESIGN.md. | OD-A3 | done (merged as #112) |
| OD-A6 | **Hand off and export.** S34 builds a real zip of accepted revisions with the Rust manifest (sha256 per file) and downloads it; Copy for an agent copies the real prompt. S25 exports the spec. | OD-A4 | done, part open (merged as #113; evidence and what is open: [OD-A6 evidence](#od-a6-evidence-30-nov-2026)) |
| OD-A7 | **Planning stages.** S04 interview, S05 decision log, S06 pitch, S07 spec are produced by runs from the idea and saved as artifacts. | OD-A3 | done, part open (branch `od-a7-planning`; evidence and what is open: [OD-A7 evidence](#od-a7-evidence-30-nov-2026)) (merged as #109) |
| OD-A8 | **Live polish.** The hand-off zip carries a page's linked local files; references can be removed and expire after 30 days; Markdown tables; a sample project id in live mode says so; an oversize upload answers 413. | OD-A4, OD-A5, OD-A6 | done, part open (branch `od-a8-live-polish`, no pull request; evidence and what is open: [OD-A8 evidence](#od-a8-evidence-30-nov-2026)) |
| OD-A9 | **Live mode on tablet and phone.** Below 1024 px a real project and Projects home use the T01 layouts: frame list and one sandboxed frame, the chat in a sheet (phone) or in place of the list (tablet), review with Apply behind a confirmation, hand off with a ready sheet; 44 px targets, no sideways scroll. | OD-A4, OD-A6 | done, part open (branch `od-a9-live-tablet-phone`, no pull request; evidence and what is open: [OD-A9 evidence](#od-a9-evidence-30-nov-2026)) |
| OD-A10 | **S30 accept follows the board** (D-S30-1). One token accepted, dismissed or edited stays in the style draft with no revision; only Accept whole draft makes one; S14, design runs and the hand-off read the last revision. | OD-A5 | done, part open (branch `od-a10-s30-board-accept`, no pull request; evidence and what is open: [OD-A10 evidence](#od-a10-evidence-30-nov-2026)) |
| OD-A11 | **Live app over the tailnet, behind a token** (D-TAIL-1). Another device opens the link `npm run app` prints and gets the whole app: agent runs, the engine and Rust routes, review, hand off. Without the install's secret it gets 401 on everything. This computer needs no token. | OD-A9 | done, part open (branch `od-a11-tailnet-token`, no pull request; evidence, threat model and what is open: [OD-A11 evidence](#od-a11-evidence-30-nov-2026)) |
| OD-A12 | **Fonts from this computer, not Google.** Inter and JetBrains Mono come from the repo for the app and the boards; the state gate and the sweep fail on any request to another computer. | OD-A10 | done, part open (branch `od-a12-local-fonts`, no pull request; OpenDesign's workspace screens still load previews from open-design.ai: [OD-A12 evidence](#od-a12-evidence-30-nov-2026)) |
| OD-A13 | **Nothing leaves the Mac, and a clear lock page.** On OpenDesign's screens every preview picture, clip and sound of another computer is asked for at this app's `/od-media/<host>/<path>`, answered from the vendored engine's own files or a placeholder; catalogue preview pages in a frame load nothing from another computer. Another device without the cookie reads "Spekin is locked on this device." and what to do on the Mac. | OD-A11, OD-A12 | done, part open (merged 4 Dec, #134; evidence and what still leaves the Mac: [OD-A13 evidence](#od-a13-evidence-4-dec-2026)) |

### OD-A1 evidence (29 Nov 2026)

- **Code:** `tools/app/run.mjs` and `lib.mjs` (tests `lib.test.mjs`, in the gate), the `/od` proxy in `apps/web/vite.config.ts`, `apps/web/src/data/od.ts` and `od-types.ts` (copied types, NOTICE), `apps/web/src/models/LiveAgents.tsx`, proof `tools/e2e/live/od-a1.mjs` and `run-all.mjs`. `rules.mjs` and `licences.mjs` skip the root `vendor/` only.
- **Checks:** `npm run e2e:live` pass after removing the engine's build output (it installed and built again): `/od/api/health` 200 (engine 0.27.3), a foreign Origin 403 through the proxy, a tailnet Host name or a forwarded request 404, claude 2.1.332 detected and shown on S36, 5 of 25 agents found, 0 page errors, 0 console errors, 10 browser calls to `/od` all 200, Ctrl+C leaves no process and no listener. `npm run harness` 163/163, `npm run e2e:sweep` 163/163, `npm run e2e:offline` pass, `npm run gate` exit 0. By hand: SIGTERM, a killed engine, a stop during start-up, a busy port and a bad port all end with no leftover process.
- **Merged tree:** `origin/main` (IMP-74, IMP-75, #92) is merged into the branch; `npm ci`, gate, harness 163/163, sweep 163/163, `e2e:live` and `e2e:offline` pass on the result.
- **Node:** install, build, native SQLite, start, health and detection work on Node 26.13.0 (OpenDesign asks for ~24; pnpm only warns). Node 24 was not tried.
- **Telemetry:** a fresh OpenDesign config turns metrics and content on, and the daemon used the AMR sign-in it found in `~/.amr` as its run sink. `npm run app` turns it off (environment plus `app-config.json`); the engine then reports sink `none`. One hand-started probe during this card ran for a few seconds before those switches existed (temporary data folder, no agent run; its network traffic was not captured).
- **Known failure:** the engine's interactive terminal cannot start: node-pty 1.1.0's `spawn-helper` is installed without the execute bit (`posix_spawnp failed`), because OpenDesign's pnpm settings skip that package's build script. No card uses it yet.
- **Local only:** the `/od` proxy serves this computer only (a tailnet preview of the app gets 404 on `/od`, so S36 shows the engine as not answering there); `vite preview` has no `/od` proxy. `/api` is unchanged. (Changed by [OD-A11](#od-a11-evidence-30-nov-2026): `/api` is closed to other devices too, and the live app lets a tailnet device in with a token.)
- **Live S36 is not drawn:** the loading, engine-down and no-agent states have no board. The live Local CLI view drops the board's Connector and run-settings cards (sample data), lists agents as facts (choosing one waits for OD-A3) and hides the engine's `amr` and `byok-opencode` entries.
- **Still sample in live mode:** the project, chat, tabs and usage figures around S36 come from the Rust server's seed and the sample (OD-A2, OD-A3). The chosen source is not in the link, so a reload opens S36 on Hosted.
- **Not checked:** a cold machine (empty pnpm store and Cargo target; the submodule fetch inside `npm run app`), the default data folder `~/.spekin`, Windows and Linux, the live card at 1024 and phone widths, GitHub CI (no pull request), `vendor/open-design/mocks` (needed from OD-A3).

### OD-A2 evidence (29 Nov 2026)

- **Code:** `crates/spekin-core/src/live.rs` (rules: ids, idea, name from idea, eight new stages, empty ledger), new crate `crates/spekin-store-fs` (one folder per project), `crates/spekin-server/src/live.rs` and `lib.rs` (`GET /api/projects`, `POST /api/projects/check`, `POST /api/projects/{id}/init`; every per-project route reads the file store for a live id), `apps/web/src/data/od.ts` and `live.ts`, `projects/LiveProjectsHome.tsx` (S27), `shell/LiveProjectShell.tsx` (S35 and S36), `routes.tsx`, proof `tools/e2e/live/od-a2.mjs`.
- **Who keeps what:** the engine keeps the project (id, name, files) under `$SPEKIN_DATA/od`. The server keeps the stages, state, ledger and deletion under `$SPEKIN_DATA/projects/<id>/` (written to a temporary file, synced, then renamed; a capital letter in an id is stored with `~` before it, for disks that ignore case). Delete is Spekin's: restorable for 30 days; the engine's delete is permanent and Spekin never calls it. A project with no record yet (made elsewhere in the engine) is listed with no stages started and gets its record when opened or deleted. Without `SPEKIN_DATA` the server answers `503 projects_unavailable`.
- **Checks (after merging `origin/main` up to #101, with OD-B0 and OD-C1 to OD-C10):** `npm run gate` exit 0 (vitest 41 files, 306 tests; Rust 389 passed; 35 boards, 189 states lint); `npm run harness` 163/163 and `npm run e2e:sweep` 163/163 (the 26 states of the live-only boards S42 to S47 are skipped); `npm run e2e:offline` pass; `npm run e2e:live` pass (od-a1 24 checks, od-a2 59 checks).
- **What od-a2 shows:** an empty install shows the first-project start; two projects made through the dialog and the composer, newest first; S35 with the name from the idea and eight stages (all Not started, Planning current); the record on disk and the project in the engine under one id; reload and an app restart keep the list and the deletion; delete, 30 days left, restore; 83 browser calls to `/od` and `/api` all 200, no DELETE to the engine, 0 failed requests, 0 page errors, 0 console errors; refusals 422 and 409, an unknown id 404 with nothing written; no process or listener left; no sideways scroll at 1440x900.
- **Found by the proof, fixed:** a browser sends a POST without a body as `Content-Length: 0`, which the server's JSON-only guard refuses (415), so Delete and Restore failed from a browser. The client now always declares JSON; the guard is unchanged.
- **Changed in an earlier proof:** `od-a1.mjs` opens the seeded sample project by its URL, because live S27 lists real projects only.
- **Live S27 and S35 states are not drawn:** the empty stage, loading, failed and deleted states have no board. Live mode has no palette, filters, rename, archive, tablet or phone shell, or EN/ID switch. `/new/interview` and `/skills` go to `/`.
- **Open:** typing `/p/meranti-yard/…` in live mode still shows the server's seeded sample (the older proofs use it). OpenDesign's own All projects screen (OD-C mount) reads the engine, so it also lists projects deleted in Spekin, and its Delete is permanent. Nothing purges a project after 30 days.
- **Not checked:** live screens at 1024 and phone widths, keyboard and screen reader, `od-c.mjs`, `od-c8.mjs`, `npm run gate:od`, reach, PgStore against a real Postgres, two servers on one data folder, a full disk, the default `~/.spekin`, Node 24, Windows and Linux, GitHub CI (no pull request).

### OD-A3 evidence (30 Nov 2026)

Live mode only. The sample app and every board are unchanged; no board generator was edited.

**What works**

- **Home composer** (`LiveProjectsHome.tsx`): creates the project, opens `/p/<id>/design` and sends the idea as the first design run, once. As OpenDesign's Home does, the idea travels in a session flag, so a reload never sends it again. The New project dialog still only creates.
- **Chat** (`data/chat.ts`, `shell/LiveDesign.tsx`): the engine's own routes (`/api/runs`, its event stream, cancel, conversations and messages), with OpenDesign's transcript format. The engine stores the conversation, so a reload shows it and joins a run that is still going. A task the engine carries into a further run is followed. Agent missing, not signed in, credits refused, start failed, run failed, lost connection and settle failed are each said in words with a next action.
- **Agent:** claude unless the user picks another on Models and usage (saved in the engine's settings).
- **Credits:** the Rust ledger holds 36 credits (the drawn S36 estimate) before a run and settles with the tokens the run reports: 1 credit per 1,000 input plus output tokens, rounded up, capped at the hold. No report, stopped or failed to start: 0 with a note in the audit trail. A hold left by a closed tab is settled at the next read of the project. New: `GET /api/projects/{id}/runs/active`; `runs/settle` also takes `tokens` and `note`.
- **Frames:** every HTML file of the project is a frame on the Design board, an `iframe sandbox="allow-scripts"` on the engine's preview address; Preview and Document views show the same file. Revision numbers are the engine's file versions, read without creating any. Frames are drafts; nothing is accepted.

**Checks** (after merging `origin/main` with OD-C12 and OD-B1; macOS, Node 26.13.0)

- `npm run gate` exit 0 (vitest 45 files, 358 tests; Rust 417 passed; 35 boards pass the lint, 189 states).
- `npm run harness` 163/163, `npm run e2e:sweep` 163/163, `npm run e2e:offline` pass. The `S29:chat` app and board pictures were looked at.
- `npm run e2e:live` passes od-a1, od-a2 and od-a3 (137 checks, 51 of them od-a3). Two ports of od-a2 were in use by another worktree, so the run set `OD_A2_*_PORT` and `OD_A3_*_PORT`.
- `od-a3.mjs` runs OpenDesign's mock stream renderer through a mock claude on PATH (`tools/e2e/live/mock/`; it also writes the file it says it wrote, which OpenDesign's replay mocks do not). It checks: streamed reply, sandboxed frame with no origin, 3 credits settled, Preview and Document, reload, a second message that changes the frame (r1 to r2), Stop, rejoin after reload and Stop, a failed run, 0 page errors, 0 console errors, no process left. `od-a2.mjs` now follows the composer to Design on the same mock.
- **One real run** with claude CLI 2.1.332 through `npm run app` (a one-screen budget tracker): succeeded in **143 s** (first step 9 s, first words 29 s, first frame 132 s; two engine runs, plan then production). One working page, `index.html` r1 Draft; 8 input and 15,096 output tokens reported; 16 credits settled; a reload kept the chat and the frame; 0 page and console errors. Pictures: `tools/e2e/out/od-a3-real.png` and `od-a3-real-preview.png` (not committed).

**Found by the proofs, fixed**

- A frame kept its old revision number: the engine records a version after the file is written, so revisions are read again when a run ends.
- The real run showed a raw `<od-done …/>` tag in the chat; OpenDesign's control markers are now removed as its own chat does.

**Decisions for the owner** (the first is decided and built: [OD-A3b](#od-a3b-evidence-30-nov-2026))

- **Local runs are charged to the ledger.** This card asked for it, but [ADR 0005](../adr/0005-model-sources.md) says Local CLI uses no Spekin credits. Recommendation: keep recording the tokens, but as usage that does not count against the paid cap, and amend ADR 0005, before any billing is real.
- Cache tokens are not counted (the real run reported 8 input tokens). Recommendation: keep so while credits are a record only.

**Open**

- ~~The chat shows the reply as plain text.~~ Fixed in OD-A3b.
- The engine passes a reply on a whole line at a time (OpenDesign does the same).
- A task of two engine runs reads as one reply while it runs and as two after a reload.
- Chat is on the Design stage only. Not in live mode: attach, mention, context list, history, new chat, collapse, Compare, board tools, moving or resizing frames, accepting a frame. The stage bar still says "Not started" with drafts on the board.
- New projects skip the engine's discovery questions (`skipDiscoveryBrief`); there is no question form in Spekin's chat. Projects made before this card ask in plain words.
- An install with no project has no Home composer (the first-run view); its first project comes from the dialog.
- ~~A run that was stopped or failed after writing a file keeps the engine's older revision number.~~ Fixed in OD-A3b.
- Settling leftover holds reads the latest conversation only; two open tabs can race (the second settle is refused and ignored).
- Live chat, frame and error states are not drawn on any board.

**Not checked:** a real run's Stop, failure or second turn (mock only); real Codex or any agent but claude; agent not signed in against a real CLI; 1024 and phone widths, keyboard and screen reader on the live screens; two tabs; a project with many or non-root HTML files; a preview address expiring after a long idle; `od-c` proofs, `gate:od`, reach, PgStore on a real Postgres, Node 24, Windows and Linux, GitHub CI (no pull request opened).

### OD-A3b evidence (30 Nov 2026)

Live mode only. No board generator was edited, so the sample app and every board are unchanged. No dependency was added.

**What changed**

- **Credits** (lead decision, ADR 0005): a ledger run now carries its source. Only `hosted` holds and spends credits. A `local_cli` or `api_provider` run (`Ledger::reserve_for`, `runs/reserve` with `source`) holds 0, can only be settled at 0, is refused by no cap, takes no concurrency slot, and keeps its tokens on the run and its ledger entry. `GET /api/projects/{id}/usage` adds `outside` (runs, input and output tokens). The audit says who bills. Ledgers saved before this read as Hosted. A hold the OD-A3 app left open is released at 0 credits, with its tokens in the note.
- **Where it shows:** the top-bar meter reads "0 of 5,000 cr · N tokens, billed by your agent's plan" (below 1280 px the phrase leaves the bar and stays in the button's tooltip); S36 usage lists runs, tokens in / out ("not reported" when none) and "Spekin credits used: none"; the composer says "no Spekin credits".
- **Markdown** (`ui/Markdown.tsx`): headings, paragraphs, lists (nested), quotes, rules, code, bold, italics, links. It builds React elements only, so raw HTML stays visible words; links only to `http`, `https` and `mailto`, new tab, `rel="noopener noreferrer"`; images are links, never loaded; searches and nesting are bounded.
- **Revision after stop or failure:** the engine records file versions only for a successful run. After any other end (also found at the next read of the project) the app compares each HTML file with the engine's current version and, when they differ, records one (`POST …/files/{name}/versions`, source `ai`). If that fails the frame shows no number rather than an old one.

**Checks** (macOS; all rerun after merging `origin/main` with OD-C13)

- `npm run e2e:live`: od-a1, od-a2 and od-a3 pass, 166 checks, 80 of them od-a3. od-a3 now checks: 0 credits and the mock's tokens in meter, ledger, audit and S36; a Markdown reply drawn as `<strong>`, `<li>` and one safe link, with its `<script>` and `<img onerror>` shown as words and not run; stop after a write gives r3 (engine text equal to disk, no further version on reload); failure after a write gives r4; the meter at 1024 px; 0 page and console errors; no process left. od-a2 now expects 0 credits and 2,424 tokens.
- `npm run harness` 163/163 and `npm run e2e:sweep` 163/163 (port 5197). `npm run gate` exit 0 (vitest 46 files, 390 tests; Rust 442 passed; 35 boards pass the lint, 189 states). The live run set `OD_A3_*_PORT` because another worktree held 5199.
- The Markdown, 1024 px and usage-card screenshots in `tools/e2e/out/` were looked at (not committed).

**Open**

- No live screen starts a Hosted or API provider run yet: the live chat always sends `local_cli`. The API provider rule is proven in Rust and the server tests only.
- The live meter, usage card and Markdown reply are not drawn on any board.
- Markdown tables show as plain lines.
- The caps and the "used 0 of 5,000 credits" line still show, although local runs never move them.

**Not checked:** a real claude run (mock only); other agents; a leftover pre-change hold on real data (unit test only); two tabs ending the same run (each may record the same text as a version); a Vite-style project, whose raw read may differ from disk and so record a version again; many or non-root HTML files (an HTML file with no version gets r1 after a stopped or failed run); Design stage at 1024 px, phone width, keyboard and screen reader; `e2e:offline`, `gate:od`, `od-c` proofs, reach, PgStore on a real Postgres, Node 24, Windows and Linux, GitHub CI (no pull request).
### OD-A7 evidence (30 Nov 2026)

**Continue prompt** (paste into any agent):

```text
Repo github.com/yravg/Spekin, branch od-a7-planning (card OD-A7, pushed, no pull request yet; the lead opens and merges). Read AGENTS.md, then the "OD-A7 evidence" section of docs/handoff/real-app.md. Next step: merge origin/main (OD-A3b changes the live chat, LiveDesign, the ledger and od-a3.mjs), then show planning prompts by their label in the Design chat (promptLabel in apps/web/src/planning/live-prompts.ts) and share Turn, Problem and runLine between LiveDesign.tsx and planning/LivePlanningScreen.tsx. Checks that must pass: npm ci; npm run gate; npm run e2e:live; with npm run dev on SPK_WEB_PORT=5199: APP_URL=http://127.0.0.1:5199 npm run harness (163/163) and npm run e2e:sweep (163/163).
```

Live mode only. The sample app and every board are unchanged; no board generator was edited.

**What works**

- **Start planning** (`planning/LivePlanningScreen.tsx`): the empty Planning and Specification stages show the idea and one action. It runs the project's agent as an ordinary chat run (same engine routes, credits hold, Stop and rejoin as OD-A3; `data/chat.ts` is unchanged) with a prompt built from the idea and domain. Every prompt is in `planning/live-prompts.ts`. The agent writes `interview.md`, `decisions.md`, `pitch.md` and `spec.md` (requirements with stable `R-` ids) in the engine's project folder. The planning chat streams the reply and names each step.
- **S04 to S07** show those files: `/p/<id>/planning` (interview), `?artifact=decisions`, `?artifact=pitch`, `/p/<id>/spec`. Each says Not written, Draft, Accepted r<n> or Draft changed since r<n>. Markdown is drawn as React elements (`planning/Markdown.tsx`): a tag in the text stays text, only web addresses become links, no image loads.
- **Answers:** S04 edits an answer; Update planning sends the changed answers and the run rewrites the four files. A draft with an unsent change cannot be accepted. A change typed in the planning chat does the same.
- **Accept** is only the button. It sends the text shown and makes the artifact's next Rust revision with one audit entry. Nothing can be accepted while a run is going.
- **Stage bar** from the Rust stage state: Planning is Not started, In progress, Ready for review (four drafts) or Ready (four accepted); Specification is Not started, Draft to review or Accepted r<n>.

**New in Rust** (`crates/spekin-core/src/planning.rs`): `GET` and `POST /api/projects/{id}/planning` (stages and accepted revisions; the app reports a running planning run and which draft files exist) and `POST /api/projects/{id}/revisions/{artifact}/accept` `{base, content}`. The second was needed because the proposal and revert routes need a revision that already exists and nothing could make a first one. Both serve real projects only (the file store); the sample and the Postgres store are untouched.

**Checks** (macOS, Node 26.13.0)

- `npm run gate` exit 0 (vitest 49 files, 388 tests; Rust 448 passed; 35 boards pass the lint, 189 states).
- `npm run harness` 163/163, `npm run e2e:sweep` 163/163. No sample screen changed, so no board picture was compared by eye.
- `npm run e2e:live` passes od-a1, od-a2, od-a3 and od-a7 (OD-A3's worker held ports 5199, 9199 and 9200, so the run set `OD_A1_*`, `OD_A2_*` and `OD_A3_*` ports).
- `tools/e2e/live/od-a7.mjs` (62 checks, mock claude, which now writes the four files for a planning prompt): empty state, run in progress, four files, S04 to S07 with the real text and no sample, model HTML shown as text, changed answer carried into the others, accept r1 and r2, audit, reload, all four accepted, 1024 px with no sideways scroll, all calls 200 or 202, 0 failed requests, 0 page errors, 0 console errors. Pictures: `tools/e2e/out/od-a7-*.png` (not committed).
- od-a3 failed once on this branch at "with Send again and Models and usage": it counts the buttons while the failed run is still settling. The planning now reads only at the start and end of a design run (it had read at every step); od-a3 then passed three times in a row. The timing window is still in that check.

**Open**

- The Design chat shows a planning message as the whole prompt (`LiveDesign.tsx` was OD-A3b's file). The planning chat shows what was asked.
- The planning chat repeats LiveDesign's turn, problem and run line; share them once OD-A3b is merged.
- Edited answers that were not sent are lost on reload.
- No reject, revert, history or diff against the accepted revision in live mode.
- The stage state follows what the app reports: a tab closed during a planning run leaves In progress until the project is opened again.
- A project made from the Home composer still starts a design run; planning starts with the button.
- At 1024 px the stage bar clips the word Specification in the live shell (seen in a picture; not compared with main).
- Live planning screens are not drawn on any board.
- `AGENTS.md` was not updated (lead's file, and OD-A3b is working beside this card).

**Not checked**

- A run with a real agent: whether a real model keeps the file format (S04 then shows plain Markdown, without answer boxes) and how OpenDesign's design-mode system prompt treats a request that draws no screen.
- Postgres, Linux, keyboard-only use, screen readers, a very long artifact, two windows accepting at once (the server refuses the stale one, covered by a Rust test only), restart of the app between accept and read (covered by a Rust test only).

### OD-A4 evidence (30 Nov 2026)

> **Continue prompt (any agent):** Repo `yravg/Spekin`, branch `od-a4-edit-review`. Read `AGENTS.md`, then this section. The card is built and pushed, with no pull request; the lead merges. Next step: the lead's review and merge, then OD-A6 (needs OD-A4). Checks that must stay green: `npm ci`, `npm run gate`, `npm run e2e:live`, `npm run harness` and `npm run e2e:sweep` (both against `npm run dev`).

Live mode only. No board generator was edited, so the sample app and every board are unchanged. No dependency was added. `LiveProjectShell` and `apps/web/od-app` were not edited.

**What works** (Design stage of a real project, `shell/LiveDesign.tsx`)

- **Change one element (S32).** Preview, then Edit element: the frame shows the page with the engine's own selection bridge (`raw/<file>?odPreviewBridge=selection`, loaded into `srcdoc` with its `<base>` moved behind `/od`; sandbox `allow-scripts`, no origin). A click outlines the element and asks "What should change about this element?". Send is one ordinary design run of the same chat, with OpenDesign's `commentAttachments` and, after the person's words, the CSS path and outer HTML (read from the file with `DOMParser`). The result is a new draft with **Apply** and **Dismiss**; Dismiss restores the draft from before (the engine's own version restore, so it is a new draft number). A waiting edit survives a reload. Dismiss is refused once the page changed again.
- **Takes (S31).** 2 to 5, 3 by default, each its own file `<name>.take-<batch>-<n>.html` beside the page. Takes show side by side with the current draft; **Keep take n** makes it the page's next draft and keeps all takes. A take is never a frame, and the server refuses to accept one. If the run also changed the page, it is put back.
- **Compare (S33).** A fourth view: any two of the accepted revisions and the engine's drafts, side by side, with the changed lines. **Accept** makes the next Rust revision of the page shown; **Reject** writes an audit entry and no revision; **Revert to r<n>** makes a new revision holding that older one and writes it back to the file. Nothing can be decided while a run is going, and no run accepts anything. The board marks a frame "Accepted r<n>" while the file equals it.
- All runs are `local_cli`: tokens recorded, 0 Spekin credits (ADR 0005).

**New in Rust** (`crates/spekin-core/src/frames.rs`, `crates/spekin-server/src/live_frames.rs`): `GET /api/projects/{id}/frames` (accepted revisions, oldest first, and the frame audit entries), `POST …/frames/accept` `{path, base, content}`, `…/frames/reject` `{path, base, draft}`, `…/frames/revert` `{path, base, to}`. Each decision is one audit entry. The file store now keeps every accepted revision (`history` in `state.json`; older files read as before). Real projects only. A page may be at most 700,000 bytes.

**Two engine facts found on the way**

- A resumed agent session is sent `currentPrompt` alone. The instructions for an edit or takes therefore travel in `currentPrompt` too, and the chat leaves everything from `[spekin:edit]` or `[spekin:takes]` out of the message it shows.
- On such a turn the engine records the marked element as a run fact but its `<attached-preview-comments>` block was not in the prompt the agent got. The scope the agent sees is Spekin's own text.

**Checks** (macOS)

- `npm run gate` exit 0 (vitest 54 files, 465 tests; Rust 471 passed; 35 boards pass the lint, 189 states).
- `npm run harness` 163/163, `npm run e2e:sweep` 163/163 (dev server on 5201). No sample screen changed, so no board picture was compared by eye.
- `npm run e2e:live` passes od-a1, od-a2, od-a3, od-a4 and od-a7.
- `tools/e2e/live/od-a4.mjs` (66 checks; ports 5241, 9241, 9242, `OD_A4_*_PORT`; mock claude, which now edits one element for `[spekin:edit]` and writes the listed files for `[spekin:takes]`): draw, pick the heading, Dismiss, edit again, reload, Apply, three takes, keep one, accept r1, reject a draft, accept r2, revert to r3, reload; 0 failed requests, 0 page errors, 0 console errors, no sideways scroll at 1440 on takes and compare. Pictures: `tools/e2e/out/od-a4-*.png` (not committed).

**Open**

- Not built from the boards: variations of one element (F228 stepper and "Variation 1 of 3"), "Also changed" list, Send to chat, undo and redo, part inspector, the takes stack viewer with filmstrip and Single/Grid, word-level hunks and per-hunk include, linked requirements and follow-up tickets.
- The outline of a picked element does not follow the page when it scrolls.
- An element a page script created is not in the file, so only its opening tag goes to the agent. A very large page cannot be picked from (the engine adds no bridge; the screen says so).
- The server stores the page text the app sends and does not check a rejected draft number against the engine.
- The stage bar still says Not started for Design, also with an accepted frame (open since OD-A3).
- Live screens of this card are not drawn on any board.

**Not checked**

- A run with a real agent: whether a real model changes only the marked element and writes takes under the names given.
- A page with relative assets in the picking preview and in Compare (the mock page has none).
- A reload while an edit run is still going (unit tests only; the browser proof reloads with the edit already waiting), a stopped or failed edit or takes run in the browser, two windows at once.
- 1024 px for these views, keyboard-only use, screen readers, a very long diff, Postgres, Linux.
### OD-A5 evidence (30 Nov 2026)

**Continue prompt** (paste into any agent):

```text
Repo github.com/yravg/Spekin, branch od-a5-refs-style (card OD-A5, with main up to #111 (OD-A4) merged in, pushed, no pull request yet; the lead opens and merges). Read AGENTS.md, then the "OD-A5 evidence" section of docs/handoff/real-app.md. Next step: the lead opens the pull request and reads its GitHub checks. If main moved again, merge origin/main and keep both sides; what a chat shows is decided in one place, spekinLabel (apps/web/src/style/style-prompts.ts). Checks that must pass: npm ci; git submodule update --init; npm run gate; npm run e2e:live; with SPK_WEB_PORT=5213 npm run dev running: APP_URL=http://127.0.0.1:5213 npm run harness (163/163) and APP_URL=http://127.0.0.1:5213 npm run e2e:sweep (163/163).
```

Live mode only; sample mode is drawn as before. No board generator changed.

**What works**

- The Design stage of a real project has four tabs: Design frames, References (S28, `design?artifact=references`), Style (S30, `design?artifact=style`) and Design system (S14, `design/system`). A reload keeps the tab.
- S28: PNG, JPEG or WebP images, 10 MB each, 30 per batch, after a consent tick; chosen or dropped, with preview, status, reason, Retry and Clear. The browser checks type and size; the Rust server checks consent, name, batch, size and the type by the file's first bytes (`spekin-core/src/references.rs`), then stores the file in the engine project under `references/` through OpenDesign's own upload route (`POST /api/projects/{id}/upload`, multipart). The same bytes again add nothing. The server keeps the list in the project's `references.json`.
- S30: Learn style runs the user's agent with the images attached; it writes `DESIGN.md` in the project as a draft with a token table. The server reads the tokens (`spekin-core/src/design_system.rs`): only plain names and plain values are tokens, so `url()` and markup are not. Each token is Inferred, Accepted or Conflict. The chat asks for a change to the draft.
- Accept is a person's click, on one token or on the whole draft. Each makes one Rust revision (`design`, rN) and one audit entry; a stale base is refused; nothing is accepted while a run is going. A model writes only the draft. (Replaced by OD-A10: only the whole draft makes a revision.)
- S14: the accepted DESIGN.md (`Accepted rN`, saying when the draft differs), or the draft marked "Draft — not accepted", or an empty state.
- A design run sends the accepted DESIGN.md as the run's `systemPrompt`, in OpenDesign's active-design-system wording. If it cannot be read, nothing is sent and the chat says so. A draft is never sent. The chat shows the typed words.
- Local runs cost no Spekin credits (ADR 0005). Model text is drawn as Markdown without HTML; a colour swatch is drawn only for a plain colour.

**Checks** (macOS, Node 26.13.0)

- `node tools/e2e/live/od-a5.mjs` (ports 5215, 9215, 9216; `OD_A5_*_PORT` to move them): 57 checks pass with the mock claude: two images added and a third of 10 MB + 1 byte refused; server 413, 422 `not_an_image`, 400 without consent, 404; the stored bytes equal the sent ones; Learn style gives 5 Inferred tokens and no accepted revision; accept one token (r1), then the draft (r2, byte for byte); S14 shows r2; the next design run's prompt holds r2; a reload keeps references, style, frame and chat and starts no run; no sideways scroll at 1024; 0 failed requests, 0 page errors, 0 console errors.
- `npm run e2e:live` (before the OD-A4 merge): od-a1, a2, a3, a5 and a7 pass.
- `npm run gate` (before the merge): exit 0 (455 vitest, 485 Rust).
- On the dev server at port 5203 (before the merge): `npm run harness` 163/163 (26 live-only states skipped), `npm run e2e:sweep` 163/163.

**Merged with OD-A4** (main at `9489b7b`, #111; merge commit `6641fc5`; macOS)

- Both cards' routes, modules, store methods, types, API client functions, chat options and mock claude markers are kept. In the mock, the latest of the planning, style, edit, takes and `[mock:…]` markers picks the run.
- One rule for what a chat shows: `spekinLabel` now also leaves out the `[spekin:edit]` and `[spekin:takes]` instructions, and both chats draw through it. `shell/spokenChat.ts` and the regex in `data/chat.ts` are gone. The chat state keeps a message as the engine stored it, so Send again sends it unchanged; a later run's transcript drops the added instructions. New tests: the rule, the Design chat drawing by it, and one element change carrying both the design system and the instructions.
- `npm run gate` exit 0 (vitest 58 files, 503 tests; Rust 500 passed; 35 boards pass the lint, 189 states; contract types current).
- `npm run e2e:live`: all 6 proofs pass (checks: od-a1 24, a2 62, a3 80, a4 66, a5 57, a7 62; 0 failed).
- Dev server on port 5213: `npm run harness` 163/163 (26 live-only states skipped), `npm run e2e:sweep` 163/163. No board generator and no sample screen changed in the merge fixes. Looked at: `od-a5-frames.png` and `od-a4-pending.png` (both chats show the asked words only).
- Not checked after the merge: an edit or takes run with an accepted design system in a browser (vitest only), a real agent, Linux, Windows, GitHub CI.

**Found by the proof, fixed**

- The Design frames chat showed the whole style prompt as the user's message. It now shows what was asked (`spekinLabel`), and Send again still sends the prompt. This also closes OD-A7's open item about the planning prompt there.
- Tokens that are no colour had an empty swatch box; the Tokens / DESIGN.md buttons showed no selection.

**Open**

- References cannot be removed; nothing deletes them after 30 days; no personal-data check (F151); no paste with preview (F145, F152).
- ~~Accept on one token made a revision, which the S30 board (F186, IMP-75) says it must not.~~ Decided (D-S30-1) and built in [OD-A10](#od-a10-evidence-30-nov-2026).
- A Conflict token shows the accepted value and Accept replaces it; there is no side-by-side resolve.
- The live screens are not drawn on boards, and the consent sentence differs from the board's (it says what really happens here).
- A body past the server's 15 MiB cap sent through the vite proxy shows as a proxy 500, not the server's 413. The browser refuses such a file before sending.
- The planning screen's run line now says "Recording the run" (shared with the style screen in `shell/LiveChatParts.tsx`).
- `AGENTS.md` was not updated for OD-A5 (lead's file).

**Not checked**

- A run with a real agent: whether a real model reads the images, keeps the token table, and follows DESIGN.md. For the style run the engine logs `[od-next-task] completion evidence rejected … no_artifact` (it expects a screen); the run still ended as succeeded with the mock.
- Linux, Windows, Postgres, keyboard-only use, screen readers, drag and drop (no automated test; only the file picker is driven), 30 files in one real batch (Rust and vitest tests only), two windows accepting at once (Rust test of the stale refusal only), GitHub CI (no pull request).

### OD-A6 evidence (30 Nov 2026)

**Continue prompt** (paste into any agent):

```text
Repo github.com/yravg/Spekin, branch od-a6-handoff (card OD-A6, pushed, no pull request; the lead opens and merges). Read AGENTS.md, then the "OD-A6 evidence" section of docs/handoff/real-app.md. Next step: merge origin/main once OD-A5 is in it (a trial merge with origin/od-a5-refs-style at 5091866 had no conflict and passed typecheck, tests, build and clippy), replace DESIGN_KEY in crates/spekin-core/src/bundle.rs with DESIGN_ARTIFACT, and add an accepted DESIGN.md step to tools/e2e/live/od-a6.mjs. Checks that must pass: npm ci; npm run gate; npm run e2e:live; with npm run dev on SPK_WEB_PORT=5215: APP_URL=http://127.0.0.1:5215 npm run harness (163/163) and npm run e2e:sweep (163/163).
```

Live mode only. The sample app and every board are unchanged; no board generator was edited. No dependency was added.

**What works**

- **S34** (`/p/<id>/design?artifact=handoff`, button **Hand off** on the Design stage; `delivery/LiveHandoffScreen.tsx`): the project's accepted frames (and DESIGN.md when accepted) can be ticked; a never accepted page, a newer draft and a take are listed with the reason and cannot be bundled. The manifest preview comes from Rust: exact revisions, sha256 per file, left-out items, inputs by name (`PRD: missing`). Download zip holds `GUIDE.md` (for React, Vue 3, Svelte, Next.js or JavaScript), `MANIFEST.json` and `frames/<page>-r<n>.html`. Copy for a coding agent copies the guide, the manifest id and the accepted files as one text. After a later accept or revert the screen says what changed since the exported manifest; Re-finalize ticks the accepted revisions as they are now and shows the new manifest. No link is made (R-WS-3).
- **S25** (`/p/<id>/spec/export`, button **Export** on the planning screens; `export/LiveExportScreen.tsx`): the accepted interview, decision log, pitch, specification and DESIGN.md as a zip of Markdown with its own `MANIFEST.json`; drafts are listed as left out.
- **Rules in Rust** (`crates/spekin-core/src/bundle.rs`, on top of `handoff::build_manifest`): the manifest id is derived from the manifest (`m-`/`x-` plus 12 hex of its sha256), so the same selection makes the same bytes and any change makes a new id. The zip is stored (not compressed), in name order, dated 1980-01-01. The server bundles only revisions it holds; the app reports which engine files differ, which only adds left-out lines (names that are not project pages are dropped, so a file name cannot add lines to the guide).
- **Routes** (`crates/spekin-server/src/live_bundle.rs`, real projects only): `POST /api/projects/{id}/handoff`, `…/handoff/zip`, `…/handoff/copied`, `…/export`, `…/export/zip`. A preview records nothing; a download or copy writes one audit entry (new action `export`). A manifest that changed since it was shown is refused with `409 manifest_changed`; a draft id with `422 draft_not_accepted`.

**Checks** (macOS, Node 26.13.0)

- `npm run gate` exit 0 (vitest 56 files, 477 tests; Rust 500 passed; 35 boards pass the lint, 189 states).
- `npm run harness` 163/163 and `npm run e2e:sweep` 163/163 (port 5215). No sample screen changed, so no board picture was compared by eye.
- `npm run e2e:live` passes od-a1, a2, a3, a4, a6 and a7 (367 checks, 73 of them od-a6).
- `tools/e2e/live/od-a6.mjs` (mock claude): frame drawn and accepted, newer draft and a never accepted page left out with their reason, two downloads byte-identical, every file matches its manifest sha256, the page is the accepted r1, clipboard holds the real prompt, accept r2 then re-finalize gives a new manifest and r2 zip, reload, S25 two identical exports of the accepted Markdown, new manifest after another accept, S34 and S25 at 1440 and 1024 without sideways scroll or overlapping columns, 315 calls to `/od` and `/api` all 200, 202 or 304, 0 page errors, 0 console errors, no process left. The `od-a6-*.png` pictures were looked at (not committed); at 1024 the status pill covered the revision in the S34 list, fixed and now checked.
- Trial merge with `origin/od-a5-refs-style` (`5091866`) in a temporary folder: no conflict; typecheck, vitest 513 passed (2 skipped), build, Rust 529 passed, clippy clean. The live proofs were not run on the merged tree.

**Open**

- A page's relative files (images, stylesheets) are not in the zip; only the HTML page is.
- No screenshots are made, and there is no live PRD: both are listed as missing.
- The check for keys and secret values before a file is made (F273) is not built.
- S34 shows only the last export, not the history list; no keyboard shortcuts. S25 has the Markdown zip only: no yravgbuilder bundle and no status import (F524, F529).
- The accepted specification is named in the hand-off as an input but is not one of its files (the board leaves the whole spec to S25). Recommendation: keep.
- The manifest lists what was left out, so a new draft also changes the manifest id. Recommendation: keep; an exported manifest is never rewritten.
- An accepted DESIGN.md needs OD-A5; until it is merged live mode cannot accept one.
- The live S34 and S25 screens are not drawn on any board.
- `AGENTS.md` was not changed (the lead's file).

**Not checked:** a real agent; an accepted DESIGN.md in the browser (Rust tests only); keyboard only, screen readers, phone width; a large project or a page near the 700,000 byte limit; the app on a plain `http` address other than loopback (comparing drafts needs a secure context); unzip tools other than macOS `unzip`; `e2e:offline`, `gate:od`, PgStore, Node 22 and 24, Linux, Windows, GitHub CI (no pull request).

### OD-A8 evidence (30 Nov 2026)

**Continue prompt** (paste into any agent):

```text
Repo github.com/yravg/Spekin, branch od-a8-live-polish (card OD-A8, pushed, no pull request; the lead opens and merges). Read AGENTS.md, then the "OD-A8 evidence" section of docs/handoff/real-app.md. Next step: the lead reviews and merges (origin/main with OD-B3 is already merged in). Checks that must pass: git submodule update --init vendor/open-design; npm ci; npm run gate; npm run gate:od:fixture; npm run e2e:live (set SPEKIN_CLOUD_PORT if 8791 is taken); with SPK_WEB_PORT=5221 npm run dev running: APP_URL=http://127.0.0.1:5221 npm run harness (163/163) and npm run e2e:sweep (163/163).
```

Live mode only. The sample app and every board are unchanged; no board generator was edited. No dependency was added.

| Item | Status | What changed | Proof |
|---|---|---|---|
| Linked files in the hand-off zip | done, part open | `crates/spekin-core/src/assets.rs` finds `img` and `source` `src` and `srcset`, stylesheet `link href`, `script src`, `base href`, CSS `url()` and `@import`. The zip holds each file under `frames/` with its own sha256 in `MANIFEST.json` (`assets`). Remote, missing, outside, too large, clashing and unread links are listed (`unbundled`); nothing remote is fetched. Same input, same bytes. S34 lists both. | `tests/bundle_assets.rs`, `tests/live_bundle.rs`, `od-a6.mjs` section 6c |
| Remove a reference, 30-day expiry | done | Each card says the days left and has Remove (confirm, Cancel focused, Escape cancels). Expired references are removed at app start, on list and before an upload; the file is deleted through the engine. `POST /api/projects/{id}/references/remove`. | `references.rs` tests, `tests/design.rs`, `od-a5.mjs` |
| Markdown tables | done | `ui/Markdown.tsx` draws GitHub-style tables as React elements (alignment, escaped pipes, at most 32 columns and 4,000 cells). A wide table scrolls in its own box. | `Markdown.test.tsx`, `od-a3.mjs` |
| Sample project id in live mode | done | `/p/<sample id>/…` shows "Not a project on this computer" with a link home and makes no request. `VITE_SPK_SERVER_SAMPLE=1` keeps `e2e:offline`, whose real server serves the sample. | `sample-in-live.test.tsx`, `od-a2.mjs` |
| Oversize upload | done | The body limit reads a refused body to its end (at most 64 MiB, within the request timeout) before the 413, so the proxy passes the typed answer on and S28 shows it. OD-B3's per-route limits and the engine's 413 shape are kept. | `tests/hardening.rs`, `od-a5.mjs` (12 MB and 30 MB through the proxy) |

**Checks** (macOS; code `e747ff1`, merge of `origin/main` with #114 and #115 `0061059`):

- On the merged tree: `npm run gate` exit 0 (vitest 544 in 61 files, Rust 582); `npm run gate:od:fixture` `agents`, `files`, `health`, `projects` 100%; `npm run e2e:live` all 7 proofs pass (run with `SPEKIN_CLOUD_PORT=8795`: the default port was taken by another running app).
- Before the merge, which changed no web, board or harness file: `npm run harness` 163/163, `npm run e2e:sweep` 163/163, `npm run e2e:offline` pass.

**Open:**

- Linked files are taken as the project folder has them now, not as accepted revisions. Each is hashed, and a change gives a new manifest id. Recommendation: keep.
- Not followed: favicons and other `link` kinds, video posters, SVG `use`, addresses built by script. Root-absolute paths are listed as outside the project.
- Limits: 10 MB a file, 40 MB and 200 files a zip. S34's "last export changed" does not name which linked file changed.
- No audit entry for removing or expiring a reference. Expiry runs at start, on list and before an upload, with no timer. An upload answers 502 if an expired file cannot be deleted.
- A body over 64 MiB may still reach the browser as a proxy 500.
- Only sample project ids get the new page; other unknown ids keep "This page does not exist".
- The new live states (remove confirm, days left, linked files, the new page) are not drawn on any board; the controls reuse F142, F147 and F264.
- `AGENTS.md` was not changed (the lead's file).

**Not checked:** a real agent; keyboard only beyond the remove dialog, screen readers, tablet and phone width; `od-c*` proofs; the live `gate:od` against a running daemon; PgStore, Node 22 and 24, Linux, Windows, GitHub CI (no pull request).

### OD-A9 evidence (30 Nov 2026)

**Continue prompt** (paste into any agent):

```text
Repo github.com/yravg/Spekin, branch od-a9-live-tablet-phone (card OD-A9, pushed, no pull request; the lead opens and merges). Read AGENTS.md, then the "OD-A9 evidence" section of docs/handoff/real-app.md. Next step: the lead reviews and merges (origin/main with OD-B4 is already merged in). Checks that must pass: git submodule update --init vendor/open-design; npm ci; npm run gate; npm run e2e:live (set SPEKIN_CLOUD_PORT if 8791 is taken); with SPK_WEB_PORT=5227 npm run dev running: APP_URL=http://127.0.0.1:5227 npm run harness (163/163) and npm run e2e:sweep (163/163).
```

Live mode only. No board generator was edited, no dependency added, nothing in `crates/`, `tools/parity` or `apps/web/od-app` touched. The sample T01 shell now shares its tab bar and stage sheet with the live one (`mobile/T01Parts.tsx`) and passes the same five boards. `apps/web/index.html` gained `viewport-fit=cover` so the safe-area insets T01 already uses are real on a phone.

| Item | Status | What changed | Proof |
|---|---|---|---|
| Projects home | done | Composer, project rows, Recently deleted with Restore, row actions and New project in sheets (`mobile/LiveMobileHome.tsx`). | `live-mobile.test.tsx`, `od-a9.mjs` 1 and 7 |
| Frames | done | Tablet: list beside one frame, with revisions, Compare and Propose change. Phone: list, one frame, sheets; search and status filter. The page is scaled from 1280 x 900 in a sandboxed frame (scripts only, no origin). | `od-a9.mjs` 2 |
| Chat | done | Phone: bottom sheet. Tablet: in place of the frame list. On planning and style screens it is a sheet on both, and the run or problem line stays visible while it is closed. | `od-a9.mjs` 3 and 7 |
| Review | done, part open | Queue, Original and Changed, Dismiss, Apply with a confirm sheet (Cancel is the default), revert, take pick, Apply or Dismiss of an element edit. | `od-a9.mjs` 4 and 5 (accept, dismiss); revert, take and edit answer in `live-mobile.test.tsx` only |
| Hand off | done | Accepted revisions only with the reason for the rest, framework, manifest and agent prompt, ready sheet, Retry, zip and copy. | `od-a9.mjs` 6 |
| Style, planning, export, usage | done, part open | The desktop screens stacked in one column with 44 px targets and 16 px fields; no phone drawing of their own. | `od-a9.mjs` 7 (layout only) |

**Checks** (macOS; code `8e8dbd6`, merge of `origin/main` with #117 `08b63b1`, all on the merged tree):

- `npm run gate` exit 0 (vitest 560 in 62 files, Rust 591, 35 boards, 189 states).
- `npm run e2e:live`: all 8 proofs pass with `SPEKIN_CLOUD_PORT=9391` (8791 was taken by another running app). The first run on the merged tree failed once in `od-a3.mjs` at "with Send again and Models and usage"; the second run passed all 8.
- `od-a9.mjs` at 820x1180 and 390x844: 26 and 27 screens measured, each with no sideways scroll, no element past either edge, every visible control at least 44 x 44, fields at 16 px and no two controls overlapping; 229 and 227 calls to `/od` and `/api` all 200, 202 or 304; 0 failed requests, 0 page errors, 0 console errors.
- `npm run harness` 163/163 and `npm run e2e:sweep` 163/163 (`SPK_WEB_PORT=5227`).

**Open:**

- On desktop only, as T01 says: the canvas, picking an element, asking for new takes, and the Document (source) view. The screens say so.
- The Review count on the Style and Hand off tabs is the last one counted; after a reload on those tabs there is no badge until Frames or Review is opened.
- The T01 board draws reorder, duplicate and "import a reference" in the frame list; the engine has no order or copy for pages, so live mode leaves the first two out, and references are added on Style.
- The live tablet and phone states are not drawn on any board; the controls reuse existing feature ids.
- Flaky check in `od-a3.mjs`: `data/chat.ts` shows a failed run's banner before it clears the run, and "Send again" appears only after that. Recommendation: have the proof wait for the button.
- `AGENTS.md` was not changed (the lead's file).

**Not checked:** a real agent; a real phone or tablet, iOS Safari, the on-screen keyboard and the safe-area insets; widths other than 390 and 820 (320, 767/768, landscape); long file names or many frames on a small screen; keyboard only (sheets do not trap focus), screen readers; a planning run, a reference upload, a style run and the S25 download driven from a phone (those screens were measured, not used); `gate:od:fixture`, `e2e:offline`, `od-c*` proofs, PgStore, Node 22 and 24, Linux, Windows, GitHub CI (no pull request).

### OD-A10 evidence (30 Nov 2026)

**Continue prompt** (paste into any agent):

```text
Repo github.com/yravg/Spekin, branch od-a10-s30-board-accept (card OD-A10, owner decision D-S30-1, pushed, no pull request; the lead opens and merges). Read AGENTS.md, then the "OD-A10 evidence" section of docs/handoff/real-app.md. Next step: the lead opens the pull request, reads its GitHub checks and decides the two wording points under "For the lead". Checks that must pass: npm ci; git submodule update --init; npm run gate; npm run e2e:live:both (set SPEKIN_CLOUD_PORT and the OD_A*_PORT variables to free ports if an app is running); with SPK_WEB_PORT=5243 npm run dev running: APP_URL=http://127.0.0.1:5243 npm run harness (163/163) and APP_URL=http://127.0.0.1:5243 npm run e2e:sweep (163/163).
```

Live mode only; sample mode is drawn as before and no board generator changed. This replaces OD-A5's revision per accepted token.

**The rules** (`spekin-core/src/design_system.rs`)

- One token: **Accept to draft** or **Dismiss** (a conflict: **Keep confirmed · recommended** or **Propose the inferred one**), or a change run in the chat, changes the draft only. No revision. A reject (Dismiss, Keep confirmed) adds exactly one audit entry (C-03); an accept to the draft adds none.
- The choices are the person's, so the Rust server keeps them in `projects/<id>/design-draft.json` (`POST /api/projects/{id}/design-system/draft`), not in DESIGN.md, which a model writes. A choice holds for the value the person saw. A dismissed token is asked again when another reference infers it. An accept is spent by the next revision.
- **Accept whole draft** is the only thing that makes a design revision: one revision and one audit entry, from the draft as it is then. Inferred tokens go in unless dismissed. A conflict nobody decided keeps the confirmed value and stays open (board S30, "Decide later": the proposal keeps the confirmed value). A proposed one takes the inferred value. Other text is unchanged, byte for byte when no row had to change.
- An accept request that names a token is refused (422), so an old client cannot accept the whole draft by accident.
- S30's token table and DESIGN.md tab show the same draft: the tab adds a State column and shows the rows as a whole accept would record them.
- The status reads "Draft changed since rN" while a whole accept would record something or a conflict is open; the button is offered only in the first case.
- S14, design runs, the export and the hand-off read the last revision. `DesignView.accepted.tokens` is parsed from that revision.

**Checks** (macOS)

On the branch with main up to #121 (OD-B6) merged in (merge commit `df94557`):

- Rust tests for both rules, seen failing first: `design_system.rs` (accepting one token makes a mark and no revision; the whole accept's content) and `spekin-server/tests/design.rs` (`accepting_or_dismissing_one_token_stays_in_the_draft_and_makes_no_revision` fails if a choice makes a revision; one revision and one audit entry per whole accept; an old one-token accept is refused; the export reads the revision while the draft differs).
- `npm run gate` exit 0 (vitest 63 files, 644 tests; Rust 630 passed; 35 boards pass the lint, 189 states; contract types current).
- Dev server on port 5243: `npm run harness` 163/163 (26 live-only states skipped), `npm run e2e:sweep` 163/163.
- `npm run e2e:live:both` on free ports: 9 of 9 proofs pass in both engine modes. `od-a5` has 111 checks: the revision number stays the same after accepting, dismissing, editing (a change run) and both conflict choices; each Accept whole draft adds exactly one (r1, r2); S14, the export and the hand-off read r1 while the draft differs; a design run is told r1 and, after the next whole accept, r2; a reload keeps the choices; 0 failed requests, 0 page errors, 0 console errors; no sideways scroll at 1024. The mock claude now changes one row for "Set <token> to <value>".
- Looked at: `tools/e2e/out/od-a5-s30-draft-choices.png`, `-draft-choices-markdown.png`, `-s30-conflict.png`, `-s30-1024.png`, `-s14.png`.

**For the lead** (built as below; change if the owner wants otherwise)

1. The board's rule says "nothing is in the spec until S08 accepts a proposal". A real project has no S08 proposal for the style, so live S30 says "until you accept the whole draft". The rest of the sentence and the button labels are the board's. "Accept whole draft" is the card's name; the board draws that step as Promote to spec, then S08.
2. "Marked Accepted in the draft" is the server's record shown on both tabs; the engine's DESIGN.md file is not rewritten. Recommendation: keep it so, because a model can write that file and could mark its own tokens.

**Open**

- The board's "Accept N to draft" (all at once), the A and X keys and "Decide later" as a button are not built in live mode.
- A dismissed token or a kept conflict cannot be brought back for the same value from the same reference; a change run or another reference asks again.
- A confirmed token the draft no longer lists is still shown as Accepted on S30, and the next whole accept leaves it out (as in OD-A5).
- Two windows deciding at once: one server lock orders them, but a whole accept takes the choices as they are then, also ones the other window did not show.
- The live screens are not drawn on boards.
- `AGENTS.md` was not updated (lead's file).

**Not checked**

- A real agent, Linux, Windows, Postgres, GitHub CI (no pull request).
- Keyboard-only use, screen readers, S30 below 1024 px with the new buttons, `npm run e2e:offline`, `npm run gate:od:fixture`.

### OD-A11 evidence (30 Nov 2026)

**Continue prompt** (paste into any agent):

```text
Repo github.com/yravg/Spekin, branch od-a11-tailnet-token (card OD-A11, pushed, no pull request; the lead opens and merges).
Read AGENTS.md, then the "OD-A11 evidence" section of docs/handoff/real-app.md. Next step: the lead reviews and merges.
Checks that must pass: git submodule update --init vendor/open-design; npm ci; npm run gate;
SPEKIN_CLOUD_PORT=<free> npm run e2e:live:both (set OD_<card>_*_PORT if a live app holds the defaults); with
SPK_WEB_PORT=5245 npm run dev running: APP_URL=http://127.0.0.1:5245 npm run harness and npm run e2e:sweep (163/163).
Never print, commit or paste a tailnet token, and never change the owner's tailscale configuration.
```

**How it works.**

- **Secret:** 32 random bytes, base64url, in `$SPEKIN_DATA/tailnet-token` (mode 0600), made by the first `npm run app`; `npm run app -- --new-tailnet-token` replaces it. The web server reads the file on every request from another device, so a new token locks at once, also while the app runs (that second `npm run app` then stops on the busy port, after printing the new link). Code: `tools/app/tailnet.mjs`.
- **Link:** `npm run app` asks `tailscale serve status --json` (read only; `SPEKIN_TAILSCALE` names another command) and prints `https://<name>.ts.net[:port]/?spk=<token>` for each HTTPS name whose root serves the web port, else one line saying how to serve it. It warns on Funnel and on a raw TCP forward to the app. It never changes tailscale.
- **Gate:** `apps/web/od-app/tailnet-gate.ts` stands in front of the whole web server (every request and websocket upgrade, before vite's own middleware and proxy), in live mode only. "This computer" is unchanged: a loopback `Host`, no `forwarded`/`x-forwarded-*` header (now also no `tailscale-*`/`x-real-ip`) and a loopback peer. Everything else:

| Request from another device | Answer |
|---|---|
| `Host` not `*.ts.net`, or no token file | 401 |
| `GET ?spk=<token>` | 302 to the same address without `spk`; cookie `spk_tail` (`HttpOnly; Secure; SameSite=Strict; Path=/`, 30 days). The cookie is the time it was made, signed with the token, not the token; the server enforces the 30 days |
| No valid cookie (also a wrong token) | 401 with a short "Spekin is locked" page: no app HTML, asset, `/api`, `/od` or socket |
| Cookie, not `GET`/`HEAD`, `Origin` missing or not `https://<Host>` | 403 |
| Cookie, a read with a foreign `Origin`, or `Sec-Fetch-Site` same-site or cross-site that is not a navigation | 403 |
| Cookie, otherwise | Passed on as a local request: loopback `Host` and web `Origin`, no proxy headers, no `spk_tail`, no `spk`. The proxy, Rust and the daemon apply their own rules unchanged |

- **One exception, needed and not in the card:** a sandboxed preview frame has no origin, and Chromium sends it no `SameSite=Strict` cookie with its stylesheet, picture or script requests (measured before building). So `GET`/`HEAD` under `/od/api` or `/api` `projects/{id}/preview/{scope}/…` pass without a cookie **only** when that scope (a random UUID, checked again by the server that made it) was given to a signed-in request in the last hour: the frame's own address, or the answer of `preview-url` or of a page asked with `odPreviewBridge`. Dot segments, encoded slashes and a scope never given are 401; a new token or a restart forgets all scopes.
- **`/api`** now has the same this-computer rule as `/od` in the proxy, in every mode. In live mode the gate answers first.
- **Sample mode** (`npm run dev`, the harness, CI, the `tools/preview/install-mac.sh` LaunchAgent): the app shows on the tailnet as before; `/api` and `/od` answer other devices 404.

**Loopback addresses a browser can see, and what happens to each on another device** (`apps/web/od-app/mac-only.ts`, OpenDesign's screens):

| Address | Over the tailnet |
|---|---|
| App calls: `/api`, `/od`, previews, event streams, live reload | Same origin. The phone proof asked for no loopback address |
| Engine ports 8790 and 8787 | Never asked by the browser |
| Spekin cloud (8791) sign-in page | Says "This works on the Mac only" when sign-in starts, and on any link or window to a loopback address (no dead window opens) |
| `od-<hash>.localhost` powered previews | OpenDesign already falls back to the same-origin preview on a remote name; when a page asks for the powered one, the screen says it works on the Mac only |
| MCP setup commands and addresses (Settings, Spekin MCP) | The screen says they are for the Mac |
| MCP, xAI and connector account sign-in (callback to loopback) | The screen says it works on the Mac only (unit test only) |

Folder pickers, "Open in …" and a CLI's own sign-in act on the Mac, as they say; they have no extra notice.

**Threat model.**

| Who | Can reach | Held back by |
|---|---|---|
| Any process or user on the Mac, agent runs included | Everything, no token (unchanged); also the token file if it runs as the owner | The Mac's own accounts |
| A tailnet device without the token | The locked page. Under a scope it somehow learnt from a signed-in device in the last hour: that project's files, read only | The gate |
| A tailnet device with the link or cookie | Everything the app can do on the Mac, **including agent runs, so running programs as the owner** | Keeping the link secret; rotate |
| Another web page in the owner's browser, also on another tailnet name or port | Nothing: no cookie cross-site; same-site requests fail the `Origin` and `Sec-Fetch-Site` rules | `SameSite=Strict`, 403 |
| A generated design in a preview frame, on a tailnet device | Preview files under given scopes only; no `/api`, no `/od` change | Sandbox, no cookie, the gate |
| The public internet | Nothing, unless Tailscale Funnel is on: then the token is the only lock | Do not enable Funnel (warned) |

**Lock it:** `npm run app -- --new-tailnet-token` (every device is out at once; open the new link again) · `tailscale serve --https=8447 off` (no way in from the tailnet) · Ctrl+C.

**Update (10 Dec 2026, PR #165).** The owner chose Funnel for Spekin on its own userspace node: `https://spekin.tail314bf8.ts.net/` is public but locked like Clausarium's — per-person **e-mail + passcode** sign-in (`npm run people`, gate in `apps/web/od-app/tailnet-gate.ts`, people file `$SPEKIN_DATA/people.json` 0600). The `?spk=` token link above still works beside it as the owner's backup. "Do not enable Funnel" is superseded for this address; the rest of this section still describes the token gate. Details and the live measurements: [tailscale-preview.md](tailscale-preview.md).

**Risks that remain.**

- The link is the key. It is in the terminal's scrollback, and in any file `npm run app`'s output is redirected to.
- Never forward the port with `tailscale serve --tcp` or a TLS-terminated TCP forward, or any forwarder that adds no `X-Forwarded-*`: such a client can send a loopback `Host` and counts as this computer, with no token (`npm run app` warns about tailscale's).
- A cookie belongs to a host name, not a port: whatever else the same `*.ts.net` name serves receives `spk_tail`. Those servers run on the Mac, which needs no token anyway; do not point another port of that name at another machine.
- One shared secret: no per-device revocation, no record of who connected, no rate limit (the token has 256 bits).
- A preview address is a key to that one project's files for up to an hour for a device on the tailnet; a design in a review or element-pick frame could send it out.
- `npm run dev` on the tailnet still serves the repository's files through vite's dev server to the tailnet, as before this card.

**Evidence** (macOS, Node 26.13.0; the card's commit `f9a64fc` merged with `origin/main` at `715ed3c` (#121, OD-B6) as `0666882`; one conflict, the test list in `package.json`, both files kept):

- On that merged tree: `npm run gate` exit 0 (vitest 665 tests in 65 files, Rust 620 passed); `npm run harness` 163/163 and `npm run e2e:sweep` 163/163 (`SPK_WEB_PORT=5245`); `npm run e2e:live:both` 10 of 10 proofs pass with `daemon` and again with `rust`, on free ports (`SPEKIN_CLOUD_PORT=9577`; a first run stopped because another worker's proof held 9391). With `npm run dev` a request under a tailnet name gets the sample app (200) and 404 on `/api` and `/od`. No board changed.
- After a second merge (`origin/main` with #122, OD-A10, as `0660969`; one conflict in this file, both cards kept): `npm run gate` exit 0 (vitest 674 tests in 65 files, Rust 630 passed), harness 163/163, sweep 163/163, `e2e:live:both` 10/10 with `daemon`; with `rust` a1 to a5 passed in that run, `od-a6` timed out once waiting for the network to go idle while `fonts.googleapis.com` was unreachable, and a6, a7, a9, a11 and b5 then passed run one by one.

- Tests first: `apps/web/src/od-tailnet-gate.test.ts` (23, against a real HTTP server; six checks were removed one at a time and tests failed each time, before the last test was added), `od-mac-only.test.ts` (7), `tools/app/tailnet.test.mjs` and one line in `lib.test.mjs`. Tests make their own tokens.
- `tools/e2e/live/od-a11.mjs` starts `npm run app` on free ports with the mock claude, a stand-in `tailscale` (status only) and a local HTTPS proxy that behaves like `tailscale serve` (`Host *.ts.net`, `X-Forwarded-For 100.101.102.103`, streaming, websockets): 401 on `/`, `/api/projects`, `/od/api/health`, assets, a Rust-answered path, the token file's `/@fs` address and a socket; wrong token 401; the link sets the cookie and redirects; Chromium at 390x844 creates a project, watches a run stream, opens the sandboxed frame with its linked files, accepts in Review and downloads the hand-off zip with 0 page errors, 0 console errors, 0 failed requests, no answer of 400 or more, no sideways scroll; foreign-Origin changes 403 (also a real browser POST from another tailnet name); a new token locks the old cookie, link and preview scope out; this computer needs no token. Screenshots `tools/e2e/out/od-a11-*.png`; the saved log holds no token.
- The parser was also run read-only against the owner's real `tailscale serve status --json`: it finds the name that serves port 5173.
- Changed in earlier proofs: `od-a1.mjs` and `od-b5.mjs` expect 401 (was 404) for a tailnet name or a forwarded request without the token.

**Open:**

- OpenDesign's thumbnails and hover previews that load a page's `raw/` file without a preview base may miss linked files on another device (not seen in the proof; not tested).
- With `SPEKIN_ENGINE_ROUTES=daemon`, OpenDesign's project screen misses a page's linked files here and on the tailnet alike (OD-B5, unchanged).
- The "works on the Mac only" notice and the locked page are on no board.

**Not checked:** a real phone, iOS Safari or any WebKit (its cookie rules for sandboxed frames differ), a real `tailscale serve` in front of this build, Funnel, HTTP/2 between browser and Tailscale, Node 22 and 24, Linux, Windows, a real agent, GitHub CI (no pull request), opening the link from another web page.

### OD-A12 evidence (30 Nov 2026)

**Continue prompt** (paste into any agent):

```text
Repo github.com/yravg/Spekin, branch od-a12-local-fonts (card OD-A12, pushed, no pull request; the lead opens and merges). Read AGENTS.md, then the "OD-A12 evidence" section of docs/handoff/real-app.md. Next step: the lead opens the pull request, reads its GitHub checks and decides the point under "For the lead". Checks that must pass: npm ci; git submodule update --init; npm run gate; SPEKIN_CLOUD_PORT=<free> npm run e2e:live:both (set the OD_A*_PORT, including OD_A11_*, and OD_B5_*_PORT variables to free ports if an app is running); with SPK_WEB_PORT=5291 npm run dev running: APP_URL=http://127.0.0.1:5291 npm run harness (163/163) and APP_URL=http://127.0.0.1:5291 npm run e2e:sweep (163/163).
```

**What changed**

- Fonts: the four woff2 files Google Fonts served for weights 400 to 700, latin and latin-ext, unmodified, with their OFL 1.1 texts, in `docs/design/spekin-canvas/fonts/` (sources and SHA-256 in its README). Rules: `css/fonts.css`, the same 16 `@font-face` declarations as Google's stylesheet for those two ranges (same ranges, `font-display: swap`).
- One source for both: `kit.mjs writeSheet()` writes each canvas folder's `spekin.css` with `fonts/` beside it (a publish build puts the fonts inside the stylesheet); `npm run sync:design` copies both into `packages/design` and `check:sync` fails if they differ. Vite ships the files with the app.
- The Google links are gone from `apps/web/index.html` and `kit.mjs page()`. All 55 built boards (project, gaps, enhance) were rebuilt: each board file lost that one line.
- `tools/e2e/local-only.mjs`: every browser context of the state gate and the sweep stops and lists a request to any host but 127.0.0.1, localhost or ::1; the state fails. `od-a5.mjs` no longer allows the Google hosts.
- Vendored files, not the `@fontsource` packages: the licence gate refuses an OFL-1.1 package without an owner entry in `licence-allowlist.json`, and these are the exact bytes the screens were drawn with. NOTICE has the font entry; `docs/licences.md` is unchanged (no new package).

| Check | Result |
|---|---|
| Failing first | `apps/web/src/fonts.test.ts` 7 of 7 failed; `local-only.test.mjs` failed (no module); the new guard failed S35 0/4 on the Google request |
| `npm run gate` (tree with main at `765e299`, OD-A11, merged in) | exit 0: vitest 66 files, 681 tests; licences ok (198 npm, 268 crates); design in sync; 35 boards, 189 states pass lint |
| `npm run harness` | 163/163 before the change, 163/163 after, and 163/163 on the merged tree, with the guard on |
| `npm run e2e:sweep` (merged tree) | 163/163, with the guard on |
| `npm run e2e:reach` (merged tree) | 9 of 155 states, 23 controls: the same figures as before this card |
| Rendering unchanged | all 55 boards, full page, exact pixel compare with the previous commit loading Google: 55 identical. Control: with the font files removed, 55 differ. Harness board shots before and after: 163 identical, in both runs. App shots: 161 identical in the first run, 162 in the merged run. The others (S20-steer, 20 px by 1 level; S31-kept, 110 px, and S33-rejected, 77 px, in the top bar) differed in one run each and matched the earlier shot exactly when rerun |
| `SPEKIN_CLOUD_PORT=5699 npm run e2e:live:both`, Google font hosts unresolvable in the browser (merged tree) | 10 of 10 proofs pass in daemon mode and 10 of 10 in rust mode; 20 browser launches, each probe got `ERR_NAME_NOT_RESOLVED`; no request to another computer. The only other host names were `od-a11`'s made-up `*.tail0000.ts.net`, which that proof maps to 127.0.0.1 |
| `od-c.mjs`, `od-c12.mjs` (OpenDesign's workspace screens, same block, cloud off, mock claude) | both pass (merged tree); no request to Google; 24 requests to repo-assets.open-design.ai (below) |

The block was a preload outside the repo: it adds Chromium's `--host-resolver-rules=MAP fonts.googleapis.com ~NOTFOUND, MAP fonts.gstatic.com ~NOTFOUND` to each live script's browser and logs every non-local request.

**For the lead**

- OpenDesign's own Home screen (live mode, mounted unchanged) made 24 requests in that run (12 plugin preview posters, 12 videos) to `repo-assets.open-design.ai`; its style catalogue names the same host. This is not new and is not a font, so it is not changed here. Stopping it means a rewrite in `apps/web/od-app/rules.ts` or a content policy, and the previews would then need to be local or absent. Recommendation: its own card.
- The rebuild of the gaps and enhance canvases also brought their `spekin.css` up to date with CSS added since they were last built (132 added, 2 removed lines each). Their boards render the same pixels as before.

**Not checked**

- GitHub CI (no pull request), Linux, Windows, Postgres, a real agent. `od-c8.mjs` (cloud sign-in). `npm run e2e:offline`.
- What the engine daemon, the Rust servers or agent CLIs request from the server side: only browser requests were watched.
- Cyrillic, Greek and Vietnamese ranges are not included. No board, sample or app source text uses them; such text typed by a person is drawn in the computer's own font (Google used to supply it).
- The R00 reference images (private, not in this worktree) were missing on both sides of the pixel compare. A published canvas was built (fonts inside the stylesheet) but not uploaded or opened.
- The app's build output carries the font files without the OFL text file; the texts are in the repository.

### OD-A13 evidence (4 Dec 2026)

> **Continue prompt.** Repo github.com/yravg/Spekin, branch `od-a13-lock-wording-local` (or main once merged). Read AGENTS.md, then this section, then [OD-A11](#od-a11-evidence-30-nov-2026) and [OD-A12](#od-a12-evidence-30-nov-2026). Checks that must pass: `npm run gate`; `OD_A13_WEB_PORT=5281 OD_A13_API_PORT=9281 OD_A13_OD_PORT=9282 node tools/e2e/live/od-a13.mjs` (0 requests to another computer, 0 page errors); od-a11 on its own ports for the lock page wording.

**Status: done, part open.** The 30 Nov work (`d90b0ec`, committed by the lead as it was) was merged with main (OD-B8, OD-C14, OD-C15, the od-a1 cloud-off fix, the VPS sign-in gate; no conflicts), checked, tightened and proved live.

| Part | Status | Where |
|---|---|---|
| Rewrite on OpenDesign's page: `<img>`, `<video>`, `<audio>`, `<source>` `src` / `poster` / `srcset` of another computer become `/od-media/<host>/<path>` (as an attribute, as React sets it, or as a property). This computer, the tailnet name the page is opened at, `data:` and `blob:` are left alone. OpenDesign's code is not edited: `installLocalMedia(window)` runs in `apps/web/od-app/main.tsx` before anything draws | done | `apps/web/od-app/local-media.ts` |
| Catalogue preview pages (plugin preview and example, skill and template example, design-system preview and showcase) that a screen fetches and puts in a frame as text carry a this-computer-only rule (`default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:`) first in their head. A person's own project files and previews (`/od/api/projects/...`, live artifacts) are not touched | done | `thisComputerOnly`, same file |
| `/od-media` serving: GET and HEAD only (every other method goes to the rest of the server); the engine's own copy for `raw.githubusercontent.com/nexu-io/open-design/<ref>/...` (whole checkout) and `repo-assets.open-design.ai/plugin-previews/...` (`data/plugin-previews/`), else an SVG placeholder "Preview not on this computer" for a picture, 204 for a clip or sound. Only picture, clip and sound types; `nosniff`. Never fetches anything | done | `apps/web/od-app/local-media-serve.ts`, mounted in `vite-od.ts` (live mode) |
| Hardening on 4 Dec: an address stays inside the folder its host maps to after links are followed (`realpath`), so neither `..` (also encoded) nor a link inside the folder reaches another engine folder or a file outside; the real file's type must match the asked one; NUL refused; HEAD answers without a body; a read error ends the answer instead of crashing the server | done | same file |
| Lock page wording: title and heading "Spekin is locked on this device", then "On the Mac that runs Spekin, copy the link that `npm run app` printed (it ends in `?spk=…`) and open it here, once. This device then stays unlocked for 30 days." (30 Nov text said "The link works for 30 days"; changed on 4 Dec because the link itself works until `--new-tailnet-token`, it is the device's cookie that lasts 30 days) | done | `apps/web/od-app/tailnet-gate.ts` |
| Proofs refuse every request to another computer: `engineWatch().watch(context, { also })` now installs `guardLocal` (`also` = the tailnet name a proof opens the app at); `report()` and `nothingLeft()` fail the proof on any. od-a1 to a7, a9, a11, b5, b7, b8 (its missing `await` added on 4 Dec), c, c12 and c15 (guard added on 4 Dec) use it | done | `tools/e2e/local-only.mjs`, `tools/e2e/live/engine-watch.mjs` |
| Live proof `tools/e2e/live/od-a13.mjs`; on 4 Dec also opens "/" (OpenDesign's Home since OD-C14) and "/spekin" (S27) | done | |
| od-a11 run with the new wording | open | needs four ports (web, api, od, cloud); the card gave three. Lead runs it with the full set |

**Measured (4 Dec, owner's Mac, worktree `../Spekin-oda13`, merged with main at `615224b`):**

| Check | Result |
|---|---|
| `npm run gate` | exit 0; vitest **754/754** in 68 files (main: 733 in 66; +13 `od-local-media.test.ts`, +7 `od-local-media-serve.test.ts`, +1 lock page wording in `od-tailnet-gate.test.ts`); node tests 125/125 (with `tools/e2e/local-only.test.mjs`); Rust 658 passed, 0 failed; contracts current |
| New serve test against the 30 Nov serving code | the folder and link test fails there (1 failed, 6 passed), passes with the 4 Dec code (7/7) |
| `OD_A13_WEB_PORT=5281 OD_A13_API_PORT=9281 OD_A13_OD_PORT=9282 node tools/e2e/live/od-a13.mjs` | exit 0, **20/20 PASS**: Home Image and Video templates 5 of 5 pictures each from this computer; Community 19 pictures drawn, 0 addressed elsewhere; `/od-media` answered 108 previews (59 placeholders, 49 clips with no content, no error); the Kami Landing plugin preview draws (3,613 characters) with its Google Fonts link refused inside the frame; "/", "/spekin", /plugins, /design-systems, /all-projects, /automations, /integrations, /library, /brands, /settings and a project draw with no picture addressed elsewhere; **0 page errors; 0 requests to another computer**; engine calls: Rust 75, daemon 428 (routes=rust) |
| `APP_URL=http://127.0.0.1:5281 node tools/e2e/live/od-c15.mjs` (app on 5281/9281/9282, fresh data folder, cloud off, mock claude) | ALL PASS, 12 PASS and 1 NOTE (rail hidden at 1024, as before); **0 requests to another computer**, 0 page errors |
| Screenshots looked at | `tools/e2e/out/od-a13-*.png` (not committed): Home with template placeholders, Community grid with "Preview not on this computer" tiles, Kami preview in fallback fonts, design-system showcase, S27 at /spekin, OpenDesign Home at / |

The engine's catalogue still names previews on 8 other computers (repo-assets.open-design.ai, raw.githubusercontent.com, github.com, pbs.twimg.com, cms-assets.youmind.com, cdn.jsdelivr.net, static.heygen.ai, a cloudflarestream.com host); the proof checks this first, so a pin change that drops them makes the proof say so.

**What still leaves the Mac, and why:**
- A person's own designs: a page an agent writes may link fonts or scripts on other computers, and its preview loads them. Not changed on purpose (it is the person's file; the hand-off must match what they saw).
- Agent runs: the local claude CLI talks to its provider. By design.
- Not covered by the rewrite, none seen in the proof: CSS `url()` backgrounds, pictures inside HTML strings set with `innerHTML`, `<link rel=preload>`, a screen's own `fetch` to another host. If OpenDesign adds one, the proof's guard fails on it.
- The engine and the Rust server's own outgoing connections are not watched (the guard is in the browser). Engine telemetry is off (OD-A1).

**Found on the way (not fixed, not this card):** editing a file the vite config imports while `npm run app` builds OpenDesign's screens restarts the server mid-build; the stamp in `node_modules/.cache/spekin-od-web/.commit` was written while `assets/od-*.js` was left at 0 bytes, so the next start served a blank page with no error. Fix used: delete that `.commit` file and start again. A guard (write the stamp only after checking the entry file is not empty) would be a small follow-up card.

**Not checked:** od-a11 with the new wording (lead, full port set); od-b8 after its `await` fix and od-c8 (no guard added: its cloud sign-in was not run here); `npm run e2e:live` and `e2e:live:both` (lead); SPEKIN_ENGINE_ROUTES=daemon for od-a13; a real phone or tablet over the tailnet; the VPS sign-in front (`SPEKIN_FRONT_HOST`) with the lock page; tablet and phone widths of OpenDesign's screens; the engine's or Rust server's own network traffic; the picture of a clip's first frame (clips answer 204, the poster stays).

## Phase B: the same engine in Rust

| Card | What | Needs | Status |
|---|---|---|---|
| OD-B0 | `npm run gate:od`: records requests and responses from the daemon, replays them against the Rust server, and diffs (ignoring ids, timestamps and versions by rule). See [How the parity gate works](#how-the-parity-gate-works). | OD-A2 (not needed for the tool) | done, part open (branch `od-b0-parity-gate`): recorder, gate, rules and first cases (`health`, `agents`) built. Open: recording by itself during `npm run e2e:live` (ids and order for stateful groups: done in OD-B2). |
| OD-B1 | The `health` and `agents` groups in Rust (`crates/spekin-server/src/{health.rs,agents/}`): find the CLIs, read version and sign-in state, same paths and answers. See [OD-B1](#od-b1-health-and-agents-in-rust-29-nov-2026). | OD-B0 | done, part open (branch `od-b1-port-health-agents`, code `957da4d`, no pull request): both groups 100% in `ported.json`, checked in `npm run gate:od:fixture` and CI. Open: the two action routes' real work. Model lists and the switch of the agent list: done in OD-B6. |
| OD-B2 | The `projects` group in Rust (`crates/spekin-server/src/projects/`): list, create, read, update, delete, workspace scope, tabs, share state; the gate handles stateful groups. See [OD-B2](#od-b2-projects-in-rust-30-nov-2026). | OD-B0 | done, part open (branch `od-b2-port-projects`, code `01a1754`, no pull request): `projects` 100% on 85 cases and listed in `ported.json`. Open: the sub-resources of a project (files, conversations, events, duplicate), plugin and workspace creation, the switch of the web app. |
| OD-B3 | The `files` group in Rust (`crates/spekin-server/src/files/`): list, read, write, upload, delete, rename, folders, search, page versions and preview addresses of a project's files, on the engine's own folders. See [OD-B3](#od-b3-project-files-in-rust-30-nov-2026). | OD-B2 | done, part open (branch `od-b3-port-files`, code `b8caa40`, no pull request): `files` 100% on 156 cases and listed in `ported.json`. Open: preview bridge scripts (Spekin's element picking needs one), artifact manifest writes, text, powered and document previews, the switch of the web app. |
| OD-B4 | The `previews` group in Rust (`crates/spekin-server/src/files/{bridges.rs,bridges/}`): the preview bridge scripts the engine adds to a page, the preview base and scopes, the Vite built-page swap, and the engine's headers on them. See [OD-B4](#od-b4-preview-routes-and-bridge-scripts-in-rust-30-nov-2026), which holds the switch plan for `files` and `previews`. | OD-B3 | done, part open (branch `od-b4-port-preview`, code `c874395`, no pull request): `previews` 100% on 69 cases and listed in `ported.json`. Open: powered and text previews, the workspace link rewrite, artifact manifest writes, the switch of the web app. |
| OD-B5 | The first switch: `SPEKIN_ENGINE_ROUTES=rust|daemon` sends the ported reads to Rust, which reads the engine's own records. See [OD-B5](#od-b5-the-first-switch-to-rust-30-nov-2026). | OD-B4 | done, part open (branch `od-b5-switch-rust`, code `ee39889`, no pull request): default `rust`; `e2e:live:both` 9 of 9 pass in both modes. Open: every change stays with the daemon; the project list; agents stayed with the daemon until OD-B6 ported the live model probes. A misrouted test run wrote 22 made-up Meranti records into ~/.spekin; the lead checked nothing referred to them and removed them (30 Nov). |
| OD-B6 | Agent model lists in Rust: the same probes, timeouts, parsing and fallback as the daemon; then the agent list switches to Rust. See [OD-B6](#od-b6-agent-model-lists-in-rust-30-nov-2026). | OD-B5 | done, part open (branch `od-b6-agent-models`, code `18eabcd`, no pull request): all 27 agents identical to the daemon on one computer; `GET agents` goes to Rust. Open: the daemon still checks a run's effort and tier against its own model list; actions stay with the daemon. |
| OD-B7 | The `conversations` group in Rust (`crates/spekin-server/src/conversations/`): conversations, messages, message cards and preview comments on the engine's own tables; their reads switch to Rust. See [OD-B7](#od-b7-conversations-in-rust-30-nov-2026). | OD-B5 | done, part open (branch `od-b7-conversations`, code `c1b547b`, no pull request): 100% on 139 cases and listed in `ported.json`; the four reads go to Rust and a run's turns are read as the daemon writes them. Open: every change stays with the daemon; two kinds of conversation stay with it whole. |
| OD-B8… | One card per further API group, in the order Spekin uses them (runs and streaming, artifacts, design systems, skills). A group switches from the daemon to Rust only at 100% parity. | OD-B0 | open |

Paused work from the first plan, kept for Phase B: branch `ra-1-real-projects` (project create in core, WIP) and `ra-2a-runner` (Rust runner for claude CLI, API key and a fake, WIP).

### How the parity gate works

`tools/parity/` (Node only, card OD-B0).

- **Record.** `node tools/parity/record.mjs` is a loopback proxy in front of the daemon (`SPEKIN_OD_PORT`, default 8790; it listens on `SPEKIN_RECORD_PORT`, default 8791). Send requests to its port: every `/api/*` pair becomes `cases/<group>/<n>.json`, where the group is the first path segment after `/api`, unless a group in `rules.json` claims the path with `routes` (a pattern; `files` claims the file routes under a project). Server-sent events and NDJSON are saved as an event list. A pair already recorded (ignored values aside) is not saved twice. Delete a group's folder to record it again. Bodies over 1 MB pass through unsaved.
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
- **A group that needs another (OD-B3).** `after` lists the groups replayed before it. `setup` lists requests (such as making a project) the gate sends first, on the mount path; they are not compared, and each must answer 2xx. A `capture` entry may be `{ "path", "match" }`, which learns the pattern's first group of the value (the scope inside a preview URL).
- **Headers (OD-B4).** A group may list response headers in `headers`: the recorder saves them (`responseHeaders`, `null` for one the engine did not send) and the gate compares them. `stricter` names a value this server may add where the engine sends none (`previews`: `Cache-Control: no-store`).
- **Pause (OD-B7).** `pauseMs` makes the gate wait that long before each of a group's requests, so records created one after another do not share a millisecond (a list sorted by time would then come back in either order; seen once in the engine's own replay of `conversations`).
- **Stateful groups (OD-B2).** `rules.json` marks them `"stateful": true`. Their cases are a script: every pair is saved (repeats too) and replayed in number order on an **empty data folder**; `fresh` names the check, and the gate stops (exit 2) if the server already holds records. `capture` lists the paths of values the server creates (ids, binding time stamps): the gate learns the new value from each answer and puts it into later requests and expected answers. An id is learnt once, only from the same shape (UUID or not), and one new id never stands for two recorded ones. `mount` is a path prefix this server serves the group under. To check the daemon against its own cases, add `SPEKIN_PARITY_TARGET=engine` (no mount).

**Fixture environment (OD-B1).** `health` and `agents` are recorded and replayed in a made-up computer, `tools/parity/fixture.mjs`: an empty home, a minimal PATH, `OD_AGENT_HOME` (so no Homebrew or `/usr/local` CLI is found), fake agent CLIs that answer only the version and sign-in probes, one `*_BIN` override from the environment and one from Settings (`app-config.json`). Their cases cover found, not found, fallback names, both overrides, a broken or non-executable install, signed in, signed out, unknown sign-in, a harness profile and the two model files. The agents rules compare paths and versions, because the fixture makes them the same everywhere; `searchedDirs` stays private.

```sh
npm run gate:od:fixture    # builds the Rust server, starts it in a fresh fixture, runs gate:od, stops it (CI runs this)

# Record again (after the engine or the fixture changes). Three terminals in the repo; run the export in each:
export SPK_PARITY_ROOT=/tmp/spk-parity SPEKIN_CLOUD=off SPK_WEB_PORT=5185 SPK_API_PORT=9185 SPEKIN_OD_PORT=9186
node tools/parity/fixture.mjs run -- npm run app                                    # terminal 1
rm -rf tools/parity/cases/health tools/parity/cases/agents
SPEKIN_RECORD_PORT=9187 node tools/parity/fixture.mjs run -- node tools/parity/record.mjs   # terminal 2
curl -s http://127.0.0.1:9187/api/health; curl -s http://127.0.0.1:9187/api/agents   # terminal 3
curl -sN 'http://127.0.0.1:9187/api/agents?stream=1'
curl -s -X POST http://127.0.0.1:9187/api/agents/claude/oauth-launch
curl -s -X POST http://127.0.0.1:9187/api/agents/claude/companion/install
# projects (stateful): record on a new fixture folder, so delete $SPK_PARITY_ROOT before terminal 1
rm -rf tools/parity/cases/projects
SPEKIN_RECORD_PORT=9187 node tools/parity/scenarios/projects.mjs                    # terminal 3, recorder running
# files (stateful, makes its own two projects): also on a new fixture folder
rm -rf tools/parity/cases/files
SPEKIN_RECORD_PORT=9187 node tools/parity/fixture.mjs run -- node tools/parity/scenarios/files.mjs
# previews (stateful, makes its own two projects): also on a new fixture folder
rm -rf tools/parity/cases/previews
SPEKIN_RECORD_PORT=9187 node tools/parity/fixture.mjs run -- node tools/parity/scenarios/previews.mjs
# self-check: the daemon against its own cases, 100%. For projects restart terminal 1 on a new folder first.
SPK_API_PORT=9186 SPEKIN_PARITY_TARGET=engine node tools/parity/fixture.mjs run -- npm run gate:od
node tools/parity/fixture.mjs run -- npm run gate:od                     # the Rust server of npm run app
```

**Model-list computers (OD-B6).** `computers.mjs` writes four more made-up computers (`live`, `failing`, `hanging`, `missing`) with a fake CLI for every agent that is asked for its models. `gate:od:fixture` starts the Rust server once in each, after the OD-B1 computer. A group in `rules.json` names its computer (`"computer"`), takes another group's rules (`"like": "agents"`) and may allow more time (`"timeoutMs"`); `npm run gate:od` alone skips these groups and says so. To record one again (needs the built engine; it starts and stops its own daemon and recorder):

```sh
rm -rf tools/parity/cases/agents-live && node tools/parity/fixture.mjs record live   # also failing, hanging, missing
```

Never record the two action routes for the agent they support (`antigravity`, `deepseek-harness` with `dsh` found): the engine would open a terminal or install software.

Cases of 29 Nov 2026 (engine 0.27.3): `health` 1, `agents` 4. Engine against its own cases: 100%. Rust server: 100%, and both groups are in `ported.json`, so a difference now fails the gate.

**Open:**
- Traffic of `npm run e2e:live` is not recorded by itself: the web app's `/od` proxy uses the daemon's own port. It needs a small switch in `tools/app` to point the proxy at the recorder.
- `gate:od` needs a running server. CI runs `gate:od:fixture` in its `rust` job (OD-B1); `npm run gate` runs the tool's tests, not the replay, and GitHub CI does not run the tool's tests. A later group whose cases do not depend on the fixture still replays inside it.
- Replay goes group by group (A to Z, a group after those it names in `after`), then by case number.
- A redacted value in a request is replayed as `[redacted]`. WebSocket upgrades are not proxied.

### OD-B1: health and agents in Rust (29 Nov 2026)

**Where:** `crates/spekin-server/src/health.rs` and `src/agents/`. `classify.rs` is pure (what a probe's answer means); `resolve.rs` and `environment.rs` find the CLI and build its environment; probes go through the `Prober` trait (`probe.rs`), a fake in `tests/agents.rs`. The agent table is data: `agents/definitions.json`, written from the built engine by `node tools/parity/agent-defs.mjs` (`--check` compares it). Run it, then record again, whenever the submodule moves.

**What it runs:** only the version probe, the sign-in probe (Claude Code, Codex, Cursor Agent) and the DeepSeek Harness profile probe (`--profile open-design --probe`, which decides whether it is available). The engine also runs `--help`, hidden-flag and model-list commands; this server does not.

**Evidence:** `npm run gate` exit 0; `cargo clippy --workspace --all-targets -- -D warnings` clean; `npm run gate:od:fixture` both groups 100%; `gate:od` against the server of `npm run app` in the fixture, 100%. A one-off side-by-side run of engine and Rust server on harder cases not in the recordings (AMR with its companion, a Codex npm wrapper and its native binary, version-manager folders, a directory and signal-killed or hanging CLIs, Settings overrides): 27 of 27 agents identical (`searchedDirs` compared only as present). On the owner's Mac with its real CLIs the Rust server found 6 agents in under 1 s; that run was not compared with the engine.

**Differences from the engine** (none shows in the recorded cases):

- Model lists: only Claude Code's routes file and Qwen's settings file are read. For every other agent the table's fallback list is answered with `modelsSource: "fallback"`, where the engine would show the CLI's live list (codex, opencode, cursor-agent, grok-build, pi, codebuddy, deepseek-harness, AMR and the ACP agents devin, hermes, trae-cli, kimi, kiro, kilo, vibe, reasonix).
- `POST …/antigravity/oauth-launch` and `POST …/deepseek-harness/companion/install` answer 501: they open a terminal or install software. Other agent ids get the engine's 400.
- `GET /api/health` reports the mirrored engine version and an AMR terminal reporter with nothing pending (this server has no outbox).
- Origin rule: any loopback origin or `SPEKIN_WEB_ORIGIN`; the engine also pins ports and accepts paired extensions.
- Not ported: user agent profiles (`~/.open-design/agents.local.json`), `OD_SANDBOX_MODE`, packaged builds (`OD_RESOURCE_ROOT`), AMR endpoint binding and analytics id, the system proxy settings, Windows. The engine puts its own Node folder first on a probe's PATH; this server relies on PATH and the toolchain folders.

**What the switch needs** (not done; the web app still uses the engine for both groups):

1. Proxy: send `/od/api/health` and `/od/api/agents` (with `?stream=1`) to the Rust server in `apps/web/vite.config.ts`, and leave the two `POST` routes on the engine until they are ported. `tools/app/run.mjs` waits for the engine through `/od/api/health`, so it must then ask the engine's own port.
2. Environment: `serverEnv` (`tools/app/lib.mjs`) must give the Rust server what `daemonEnv` gives the engine for AMR (`VELA_BIN`, `VELA_API_URL`, `OD_VELA_WEB_URL`, `AMR_HOME`); without `VELA_BIN` AMR shows as not found. Settings overrides already come from the same file (`$SPEKIN_DATA/od/app-config.json`).
3. Decide on model lists: allow the Rust server to run the list commands (port them), or accept fallback lists. AMR has no fallback list, so its picker would be empty.
4. Port, or keep proxying, the two action routes.
5. Origin: a tailnet preview sends its `https://….ts.net` origin through the proxy; set `SPEKIN_WEB_ORIGIN` to it, or the proxy must drop the header.
6. Runs stay on the engine, which keeps its own detection for them (capabilities, remembered models, unusable binaries). Until the runs group is ported the picker and the runner can disagree; check that the engine still accepts a model the Rust list offers.

**Not checked:** GitHub CI (no pull request; the new parity step has not run on Linux), Linux and Windows, Node 22, `npm run harness` and the sweep (no UI change), `e2e:live`.

**Continue prompt:**

```text
Repo github.com/yravg/Spekin, branch od-b1-port-health-agents. Read AGENTS.md, then docs/handoff/real-app.md
("How the parity gate works" and "OD-B1"). Run: npm ci && npm run gate && npm run gate:od:fixture (both exit 0).
Next step: the lead decides on the open points in "What the switch needs" (model lists first), then does the switch
or starts the next group card. Do not edit definitions.json by hand.
```

### OD-B2: projects in Rust (30 Nov 2026)

**Where:** `crates/spekin-server/src/projects/` (`create.rs` and `update.rs` are the pure rules), `local.rs` (the origin and host guard, shared with agents), `crates/spekin-store-fs/src/docs.rs` (`DocStore`: one JSON file per id, atomic). `projects/catalog.json` (152 design systems, 295 skills, their old names, required inputs of the default scenario plugins) is written by `node tools/parity/project-catalog.mjs` (`--check` compares it); run it, then record again, whenever the submodule moves.

**Paths:** this server serves the group under **`/od/api/projects`**, not `/api/projects`: `GET /api/projects` and `GET /api/projects/{id}` are Spekin's own routes (OD-A2) with another shape, and the web app uses them today. `/od/api/...` is what the web app already calls on the engine, and the OD-C12 guard works unchanged with `<rust>/od` as its engine base. Cases are recorded with the engine's paths; `rules.json` `mount` adds the prefix. **Lead decision to confirm.**

**Served** (what Spekin's `data/od.ts` and OpenDesign's mounted screens call, captured in a browser; `DELETE`, which the dialog could not send there, and `share-state` were read from the engine's source and checked with requests): `GET` and `POST /od/api/projects`; `GET` (with `ensureDir`), `PATCH`, `DELETE /od/api/projects/{id}`; `GET …/workspace-scope`; `GET` and `PUT …/tabs`; `GET …/share-state` (the delete dialog reads it). `DELETE` is permanent, as the engine's; Spekin's screens never reach it (OD-C12 guard, unchanged).

**Storage:** records in `$SPEKIN_DATA/engine/projects/<id>.json` (project, its first conversation, tabs; `~` before a capital letter). Project files stay at `$SPEKIN_DATA/od/projects/<id>`, where the engine keeps them. Nothing is written to the engine's database, and its existing projects are **not** imported.

**Evidence (macOS, Node 26.13.0):** 85 cases recorded in the fixture with `tools/parity/scenarios/projects.mjs`, read for private data (only `<data>` paths and `example.invalid`). Daemon against its own cases: `health`, `agents`, `projects` 100%. `npm run gate:od:fixture`: all three 100% against Rust. The gate was seen to fail on two deliberate breaks (a changed message: 84/85; a delete that keeps the record: 80/85). `npm run gate` exit 0 (vitest 42 files, 317 tests; Rust 429 passed; parity tool tests 62); `cargo clippy --workspace --all-targets -- -D warnings` clean.

**Differences from the engine** (none shows in the recorded cases):

- Not served (404): files, folders, search, previews, conversations, messages, comments, events, duplicate, move and batch routes, `/api/workspaces/…/projects`, submissions, working directory.
- `501 NOT_IMPLEMENTED`: create with `pluginId`, `appliedPluginSnapshotId` or a valid `exampleReference` (plugins group); create with both workspace headers; share state with them. The engine answers 404 for an unknown plugin. Workspace headers on other routes are ignored.
- The scenario binding is recorded, but no plugin snapshot is stored: `GET /api/applied-plugins/{id}` on the engine does not know the id.
- Only bundled design systems and skills are accepted; ones the user made are "not found". Templates seed no files. Project locations other than the data folder are "unknown". A rename is not written through to a design system.
- List: every status is `not_started` (runs are not ported). The daemon-owned `orchestratorWorkspace` in a patch gets the "can only be set via" message even when malformed. Bindings sent back in a patch are compared by value, not key order.
- Request bodies are limited to 1 MB (engine 4 MB). A non-string `name` or `pendingPrompt` gets this server's 400 text. An id whose file name would pass 200 bytes is refused.

**Found while recording (engine behaviour, not changed):** in OpenDesign's mounted screens, when not signed in to a workspace, the delete dialog reads `share-state`, gets 409, says "Something went wrong" and keeps Delete disabled (seen with the cloud off). So the OD-C12 soft delete cannot be reached from that dialog in this state; `od-c12.mjs` sends the `DELETE` itself.

**What the switch needs** (not done; the web app still uses the engine):

1. Port `runs`, files and conversations first, or the engine will not know a project this server made.
2. Import the engine's existing projects (SQLite) into the records.
3. Proxy: send the served `/od/api/projects` routes to the Rust server without rewrite; the guard's `od` base becomes `<rust>/od`. Keep the rest on the engine.
4. CORS allows `GET` and `POST` only: fine behind the proxy, not for a direct cross-origin call with `PATCH`, `PUT` or `DELETE`.

**Not checked:** GitHub CI (no pull request), Linux and Windows, Node 22 and 24, `npm run harness` and the sweep (no UI change, skipped by the card), `e2e:live`, any screen against the Rust routes, the delete dialog when signed in, a full disk, two servers on one data folder.

**Continue prompt:**

```text
Repo github.com/yravg/Spekin, branch od-b2-port-projects. Read AGENTS.md, then docs/handoff/real-app.md
("How the parity gate works" and "OD-B2"). Run: git submodule update --init vendor/open-design && npm ci
&& npm run gate && npm run gate:od:fixture (both exit 0). Next step: the lead confirms the /od/api/projects
path and merges; then the next group card (runs and streaming). Do not edit catalog.json by hand.
```

### OD-B3: project files in Rust (30 Nov 2026)

**Where:** `crates/spekin-server/src/files/` (`names.rs` path rules, `disk.rs` files and folders, `versions.rs` page history, `manifest.rs`, `preview.rs` scopes, `write.rs` and `upload.rs` routes, `mod.rs` the rest), `spekin_store_fs::write_atomic`. `spekin-core` is unchanged.

**Served**, under `/od/api/projects/{id}` (the same prefix as OD-B2):

| Route | Spekin calls it for |
|---|---|
| `GET` and `POST files` (JSON `{name, content, encoding}` or a form with `file`) | file lists; frames, takes, planning files, `DESIGN.md` |
| `GET raw/{path}`, `GET files/{path}` | frame and file text, reference pictures |
| `GET` and `POST files/{name}/versions`, `GET …/versions/{id}`, `POST …/{id}/restore` | revisions of a page |
| `GET preview-url`, `GET preview/{scope}/{path}`, `POST preview/{scope}/renew` | sandboxed frames |
| `POST upload` (form: `dir`, then up to 12 `files`) | reference uploads |
| `DELETE raw/{path}`, `DELETE files/{name}`, `POST files/rename`, `GET`, `POST`, `DELETE folders`, `GET search` | no Spekin screen yet; the engine's screens and CLI |

**Storage:** the engine's own folders, `$SPEKIN_DATA/od/projects/<id>`, and its version stores (`.file-versions/<hash>/manifest.json`), in the same format. Checked by hand with both servers on one folder: the same versions and file list from each, and an engine restore of a version Rust made read back through Rust. Every write is a temporary file, synced, then renamed. One lock covers changes in this process; the engine writing at the same moment is not covered.

**Paths:** a name with `..`, a leading `/`, a drive letter, a NUL or a reserved folder is refused. A link that leads outside the project is not read, written, deleted, renamed or uploaded into, a link that leads nowhere is refused (the engine would write through it), and a version store that is a link is refused. Tests: `crates/spekin-server/tests/engine_files.rs`, seen to fail with each of the three guards removed.

**Evidence (macOS, Node 26.13.0):** 156 cases recorded in the fixture with `tools/parity/scenarios/files.mjs`, scanned for private data (only `<data>` paths, `example.invalid`, a 70-byte made-up PNG). Daemon against its own cases: all four groups 100%. `npm run gate:od:fixture` and `npm run gate:od` (against `npm run app` in the fixture): `health`, `agents`, `projects`, `files` 100%. The gate was seen to fail on two deliberate breaks (a changed message: 155/156; a deleted page's history kept for the new file: 154/156). `npm run gate` exit 0 (vitest 60 files, 515 tests; Rust 555 passed; parity tool and app tests 95); `cargo clippy --workspace --all-targets -- -D warnings` clean.

**Differences from the engine** (none shows in the recorded cases):

- `501 NOT_IMPLEMENTED`: a page asked with `odPreviewBridge` or `odMotionPreview=1` (scripts the engine adds), or with both workspace query values; a write with `artifactManifest` or `artifact: true`; a Vite entry page whose built copy exists.
- Not served (404): `text-preview`, `powered`, `files/{name}/preview` (document preview), `comment-identities`, `design-token-suggestions`, `design-system-package-audit`, archive and export.
- An upload request is at most 32 MB (engine: 200 MB a file). One file by the write route (20 MB) and a JSON body (4 MB) match. Uploaded files are saved one after another.
- `Origin: null` is accepted on `preview/…` only (the engine also accepts it on `raw`), answered `Access-Control-Allow-Origin: null`; preflights are answered by this server's CORS layer.
- A version's prompt can only be the project's first prompt (messages are not ported); a stored `origin` is kept, none is added. Renaming a file with comments is not refused (comments are not ported). Workspace headers are ignored.
- Folder order only approximates the engine's locale order. A page's `ETag` differs. Texts of rare system errors and of a broken JSON body differ. Other `POST`s under `files/…` take JSON only (`415`).

**What the switch needs** (not done; the web app still uses the engine):

1. Port the preview bridges first, at least `selection` (`pickablePage`, element change). A bridged page's `<base>` points at a preview scope held by the server that made it, so until bridges are ported, `preview-url`, `preview/*` and `raw?odPreviewBridge=…` must all stay on the engine.
2. Switch `projects` (and import the engine's projects) first or together: Rust answers 404 for a project it has no record of.
3. Proxy (`apps/web` vite `/od`): send `/od/api/projects/{id}/(files|folders|search|raw|upload|preview-url|preview)` to the Rust server without rewrite, with a loopback `Host` and `Origin`; keep everything else on the engine, including the 404 list above.
4. Do not let both servers record versions for one project while runs stay on the engine, or accept that the two locks do not see each other.
5. CORS allows `GET` and `POST` only: fine behind the proxy, not for a direct cross-origin `DELETE`.
6. Spekin's own server still hands reference uploads to `SPEKIN_OD_URL`; it can keep doing so, or write them itself.

**Not checked:** GitHub CI (no pull request), Linux and Windows (one engine answer depends on whether the data folder is reached through a link, so the cases avoid it), Node 22 and 24, `npm run harness` and the sweep (no UI change, skipped by the card), `e2e:live`, any screen against the Rust routes, a full disk, two servers writing one project at the same moment, uploads near the size limits against the engine.

**Seen, not changed:** like OD-B2, reads under `/od` check a foreign `Origin` but not the `Host` header. Worth closing before the switch, now that file contents are readable.

**Continue prompt:**

```text
Repo github.com/yravg/Spekin, branch od-b3-port-files. Read AGENTS.md, then docs/handoff/real-app.md
("How the parity gate works" and "OD-B3"). Run: git submodule update --init vendor/open-design && npm ci
&& npm run gate && npm run gate:od:fixture (both exit 0). Next step: the lead merges; then the card for
the preview bridges (selection first), which the files switch waits for.
```

### Proof for every card

Drive the real flow in a headless browser against `npm run app`: 0 page errors, the expected calls return 200, and after a reload the result is still there. Use OpenDesign's mock CLIs (`vendor/open-design/mocks`, a PATH overlay) for deterministic runs in tests and CI, and the real claude CLI once by hand on the owner's Mac. Save each script as `tools/e2e/live/od-a<n>.mjs`; `npm run e2e:live` runs them all, so each card re-checks the earlier ones.

### OD-B4: preview routes and bridge scripts in Rust (30 Nov 2026)

**Continue prompt:**

```text
Repo github.com/yravg/Spekin, branch od-b4-port-preview. Read AGENTS.md, then docs/handoff/real-app.md
("How the parity gate works" and "OD-B4"). Run: git submodule update --init vendor/open-design && npm ci
&& npm run gate && npm run gate:od:fixture (both exit 0). Next step: the lead opens and merges the pull
request; then the switch card, which starts with the prerequisites in "Switch plan" of OD-B4.
```

**Where:** `crates/spekin-server/src/files/`: `bridges.rs` (which scripts a query asks for and where they go, the title rewrite, the motion player, the preview base, the Vite swap), `bridges/html.rs` (where a real tag starts), `bridges/*.html` (the engine's scripts, copied as data; Apache-2.0, in `NOTICE`), `preview.rs` (scopes), `mod.rs` (the routes). `apps/web`, `tools/app` and `tools/e2e/live` are unchanged: the web app still uses the engine.

**Served**, under `/od/api/projects/{id}`:

| Route | What it does |
|---|---|
| `GET raw/{path}?odPreviewBridge=…` | the page with the scripts asked for (`selection`, `scroll`, `snapshot`, `observability`, `buildfocus`, `sandbox`, `focus`, `redirect`, and the engine's other names for them) and, when the parameter is there at all, a `<base>` on a preview scope shared by the project's bridged pages |
| `GET raw/{path}?odMotionPreview=1` | the same guards and the motion player, no base |
| `GET`, `HEAD raw/{path}` | as stored, except what the engine changes: a Vite entry page becomes its built copy; `x-od-motion-output`; a page over 2 MB is sent as stored, in ranges |
| `GET preview-url`, `GET preview/{scope}/{path}`, `POST preview/{scope}/renew` | OD-B3's routes, now with the Vite swap and the engine's `Content-Security-Policy`, sandbox words, `nosniff` and `Access-Control-Allow-Origin: *` for `Origin: null` |

**Copies and parity.** `node tools/parity/preview-bridges.mjs` copies the 12 scripts from the engine's source; `preview-golden.mjs` writes the engine's own functions' answers to 369 made-up pages (`tests/fixtures/preview_golden.json`), which a Rust test compares. `npm run gate` fails when a copy or the golden file differs from the engine's source. After the engine moves: both scripts, then record the cases again.

**Fixed from OD-B3:** a `preview/…` request with `Origin: null` skipped the loopback `Host` check. Every engine route now needs a loopback `Host` (`local.rs`, `foreign_host`).

**Evidence (macOS, Node 26.13.0):** 69 cases recorded in the fixture with `tools/parity/scenarios/previews.mjs`, made-up pages only; scanned for the account and computer names, home paths and email addresses (none; the only addresses are `example.invalid` and `w3.org`). Daemon against its own cases: all five groups 100%. `npm run gate:od:fixture`: `health`, `agents`, `projects`, `files`, `previews` 100%. The gate was seen to fail on four deliberate breaks (one word of the CSP: 61/69; one byte of the selection script: 54/69; a scope not shared: 45/69; a changed `Access-Control-Allow-Origin`: 67/69). One-off differential runs of about 100,000 random pages against the engine's functions: no difference. `npm run gate` exit 0; `cargo clippy --workspace --all-targets -- -D warnings` clean.

**Differences from the engine** (none shows in the recorded cases; OD-B3's list still holds, except its bridge, motion and Vite refusals):

- **`Origin: null` on `raw/…` is refused (403)**; the engine answers it with `*`. See the open decision below.
- A page asked with both workspace query values is still `501` (the link rewrite and the membership check are not ported).
- Not served (404): `powered/…`, `text-preview/…`, `files/{name}/preview`. A powered page runs with its own origin, and the engine guards every other route against it; that guard is not ported, so the route stays on the engine.
- Every answer also carries `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`; errors and writes carry `Cache-Control: no-store`.
- A page's `ETag` differs; `preview/…` sends none (so no 304 there). A large page ignores `If-Range`.
- A `<base>` hidden inside `<svg>` or `<math>` is found by the scanner, not by a full HTML parser: a page the scan gives up on (for example a stray `</p>` inside `<svg>`) that also has such a base would get ours too.
- The `odPreviewBridge[]=` spelling of the parameter is not read.

**Switch plan (`files` and `previews`; not done).**

Before any of it:

1. **Projects.** Rust answers 404 for a project it has no record of, and runs still make projects in the engine. Switch `projects` first (importing the engine's records), or have Rust read the engine's records. Nothing below works for an engine-made project until then.
2. **Workspace pages.** Signed in to Spekin cloud, OpenDesign's screens add `workspaceId` and `workspaceMemberId` to `raw` addresses. Those pages answer 501 in Rust, and they cannot be routed back to the engine one by one: the scope in a page lives in the server that made it. Port the rewrite (`rewriteWorkspaceScopedHtmlAssetUrls`) first.
3. **One server per scope.** `raw?odPreviewBridge`, `preview-url`, `preview/…` and `renew` must move together, both addresses of `preview/…` included.

Step A, reads and previews (writes stay on the engine; both servers read the same folders). In `apps/web/vite.config.ts`, behind a switch that is off by default (suggested `SPEKIN_RUST_FILES=1`), these entries **before** `'^/od/'` and `'/api'`:

| Proxy pattern | Target | Rewrite |
|---|---|---|
| `^/od/api/projects/[^/]+/raw/` | the Rust server (`SPK_API_PORT`) | none (Rust serves `/od`) |
| `^/od/api/projects/[^/]+/preview-url(\?\|$)` | Rust | none |
| `^/od/api/projects/[^/]+/preview/` | Rust | none |
| `^/api/projects/[^/]+/preview/` | Rust | add `/od` in front |

Each entry needs `changeOrigin: true` (so `Host` is loopback) **and** the same `fromThisComputer` bypass as `/od`: with `changeOrigin` the Rust `Host` check always passes, so the bypass is what keeps a tailnet or forwarded request out. `Origin` goes through unchanged. `raw/` also takes `DELETE`, which Rust serves: then both servers write version records, and neither lock sees the other.

How preview addresses made by Rust are served: `preview-url` answers the engine's path, `/api/projects/{id}/preview/{scope}/{path}`, and a bridged page's `<base>` is `/api/projects/{id}/preview/{scope}/{folder}/`. Spekin's client puts `/od` in front of both (`data/od-run.ts`, `previewUrl` and `pickablePage`), so they reach row 3. Anything that uses the address as written (a bridged page opened by URL, the base bridge's renewal) asks `/api/…`, which vite sends to Spekin's own API: row 4 is for that. Spekin's API has no such route of its own. Whether OpenDesign's screens resolve these today against the engine was not checked.

Step B, the rest: `files`, `folders`, `search`, `upload`, after artifact manifest writes are ported (OpenDesign's screens send them; Rust answers 501). Always left on the engine: `powered/`, `text-preview/`, `files/{name}/preview`, comment identities, design token suggestions, the package audit, archive and export. Spekin's `versions?bootstrap=0` writes nothing; `versions` without it creates a version, so it belongs to step B.

**What `e2e:live` must test with the switch on** (and again with it off):

1. Routing: each pattern is answered by Rust (assert a header only Rust sends, e.g. `Referrer-Policy: no-referrer`, after confirming the engine does not send it); `powered/` and `text-preview/` are still the engine's.
2. All existing proofs `od-a*.mjs` pass.
3. Frames: the S32 frame loads `/od/api/projects/{id}/preview/…` from Rust with the engine's CSP; its relative CSS and picture load (`Origin: null`); 0 page errors and 0 console errors.
4. Element pick (OD-A4): the bridged page arrives, `od:url-selection-bridge-ready` is heard, a click gives `od:comment-target`, its relative assets load, and the change runs.
5. After a run changes a page, the frame and the picker show the new bytes (Rust reads what the engine wrote); take review and version restore still work.
6. Restart the Rust server with a page open: old scopes answer 404 and the screen asks for a new address.
7. OpenDesign's own project screen: URL-loaded preview with bridges and relative assets, inspect and comment modes, screenshot, project cover thumbnails (`odMotionPreview=1`), a page over 2 MB, a Vite project, a sandboxed (`srcdoc`) preview with a web font and a module script, 0 failed requests.
8. Signed in to Spekin cloud (`od-c8.mjs`): no 501.
9. Under another `Host` (tailnet name) and with `X-Forwarded-For`, all four patterns answer 404.
10. A powered preview cannot read project files through the Rust patterns.

**Open decision:** `Origin: null` on `raw/…`. The engine allows it, so any web page can read a project's files through a sandboxed frame if it knows the ids. Recommendation: keep refusing; if e2e check 7 shows a broken `srcdoc` preview, allow it only for `GET` with a `Referer` on this computer's app, and test that a foreign page is still refused.

**Not checked:** GitHub CI (no pull request), Linux and Windows, Node 22 and 24, `npm run harness` and the sweep (no UI change, skipped by the card), `e2e:live`, any screen against the Rust routes, the proxy rules above (not applied), the scripts running in a browser from Rust (they are byte-equal copies), a page over 1 MB against the engine (the recorder does not save it; Rust tests only), the engine's workspace and powered paths.

### OD-B5: the first switch to Rust (30 Nov 2026)

**Continue prompt:**

```text
Repo github.com/yravg/Spekin, branch od-b5-switch-rust. Read AGENTS.md, then docs/handoff/real-app.md
("OD-B4" switch plan and "OD-B5"). Run: git submodule update --init vendor/open-design && npm ci
&& npm run gate && npm run gate:od:fixture (both exit 0), then npm run e2e:live:both (all proofs pass
twice; it needs chromium and claude, and free ports: set OD_<card>_*_PORT and SPEKIN_CLOUD_PORT if
the defaults are taken). Never run gate:od, a proof or a probe against a running app you did not start.
Next step: the lead opens and merges the pull request. Then the next card is the open list at the end
of "OD-B5": changes (writes) to Rust, which starts with artifact manifest writes, plugin snapshots and
one writer for version records.
```

**The switch.** `SPEKIN_ENGINE_ROUTES=rust|daemon`. `npm run app` defaults to `rust` (`tools/app/lib.mjs`, `DEFAULT_ENGINE_ROUTES`); `=daemon` leaves every engine call with OpenDesign. Any other value stops the start. A web server started without `npm run app` leaves everything with the daemon. The banner of `npm run app` says which is on.

**What goes to Rust** (`apps/web/od-app/engine-routes.ts`, applied by `odRustRoutes` in `apps/web/vite-od.ts`; the OD-C12 projects guard runs first and is unchanged):

| To Rust | Stays with the daemon |
|---|---|
| `GET health` (OD-B6 added `GET agents`) | `GET agents` (until OD-B6: Rust had fallback model lists for most CLIs), the project list (it carries run statuses, which are not ported) |
| `GET` a project, its `workspace-scope`, `tabs`, `files`, `files/{path}` (a version list only with `bootstrap=0`), `versions/{id}`, `folders`, `search`, `preview-url` | every change: create, update, delete, tabs, write, upload, folders, rename, version create and restore |
| `GET`, `HEAD` `raw/` and `preview/{scope}/` (both address forms, with and without `/od`); `POST preview/{scope}/renew` | runs, chat, events, share state, `powered/`, `text-preview/`, `files/{name}/preview`, design systems, plugins and all else |
| | workspace requests, `odPreviewBridge[]`, powered-preview referers, any other or foreign `Origin` (including `Origin: null` on `raw/`), `.`/`..` path parts |

A project call goes to Rust only when `GET /od/api/spekin/served?project=&scope=` answers that Rust can read that project (and made that preview scope). On any other answer, an error or 2 s without one, the daemon gets it. So a preview address stays with the server that made it.

**Why only reads.** One writer for the records and the files: the two servers have separate locks. Rust also does not write artifact manifests, plugin or workspace records, or list run statuses. This is step A of OD-B4's switch plan, extended to the project and file reads.

**One data folder, no copy.** When `$SPEKIN_DATA/od/app.sqlite` exists, Rust reads and writes the engine's own records there (`projects/engine_db.rs`: tables `projects`, `conversations`, `tabs`, `tabs_state`; it never creates the database) and the files in `od/projects/`. Without it (the parity fixture) it keeps its record store as before. Workspace projects and imported-folder projects answer `501` and are routed to the daemon. This closes OD-B4's "Rust returns 404 for projects the engine created". New dependency: `rusqlite` 0.37 with bundled SQLite (`docs/licences.md`).

**Safety.** Loopback `Host` on every engine route; the proxy entry for Rust has the same this-computer bypass as `/od`, under a random prefix made at start. Rust's origin rule is now the engine's: the web app's origin or the request's own port, no longer any local port (this also covers Rust's own `/api` agents, projects and files routes). A powered preview's `Referer` is refused. Every Rust answer under `/od/api` carries `x-spekin-engine: rust`. Spekin's soft delete is unchanged (deletes stay with the daemon behind the same screens).

**Writes while Rust reads.** Rust writes by rename, and a test pins that reads and versions during renamed writes are never torn. **The daemon writes files in place**, so "atomic rename on both sides" does not hold for the engine and was not changed (vendor code is unchanged). Measured with a 900 kB page during 60 daemon writes: the daemon's own reads were torn 10 of 70, 11 of 68, 19 of 73, 22 of 71 and 21 of 76 times; Rust's 0 of 8 or 9 in each run but one (1 of 9). No server answered with an error. A read during a daemon write can therefore see part of a file from either server, and a version Rust made at that moment could keep that part. In the app, versions are made by the daemon.

**Evidence (macOS, Node 26.13.0, rustc 1.99.1; all after the last code change, code `ee39889`):**
- `npm run e2e:live:both`: 9 proofs (od-a1 to a7, a9, b5) pass with `daemon` and again with `rust`. Each proof prints who answered, from the header. Engine calls Rust / daemon in `rust` mode: A1 20/14, A2 40/44, A3 123/46, A4 244/29, A5 126/51, A6 194/41, A7 68/17, A9 194/70, B5 19/95; in `daemon` mode Rust answered 0 in every proof.
- `tools/e2e/live/od-b5.mjs`: a project and run made by the daemon are read by Rust and the reverse; 13 ported reads plus 9 harder ones (over 2 MB, a byte range, motion preview, several bridges, a Vite build) answer the same; changes show both ways; routing per mode; tailnet `Host` and `X-Forwarded-For` 404; foreign origins 403; 0 page errors on OpenDesign's project screen.
- `od-c12`, `od-c`, `od-c8` (17, 14, 25 checks) pass against `npm run app` started with each setting on free ports.
- `npm run app` with the switch unset: `health` and `agents` answered by Rust, the project list and design systems by the daemon, foreign `Origin` and `Host` 403.
- `npm run gate` exit 0 (vitest 632/632); `gate:od:fixture` all five groups 100%; `cargo test --release` 602 passed; `cargo clippy --release --all-targets -- -D warnings` clean; `npm run harness` 163/163; `npm run e2e:sweep` 163/163. No board changed.

**Differences seen with the switch on:**
- Agent model lists: `hermes` has 142 models from the daemon and 8 (the fallback list) from Rust. The same 27 agents, availability and sign-in state otherwise. Signed in to Spekin cloud, Rust's AMR model list is expected to be empty (OD-B1's note); not measured.
- Large files are slower in the build `npm run app` makes (debug): about 40 to 43 ms against 3 ms for a 900 kB page. Other reads: 0 to 1 ms apart.
- **Fixed by the switch:** on OpenDesign's project screen in `daemon` mode, a page's module script and stylesheet at `/api/projects/…/preview/…` (no `/od`) answer 404; in `rust` mode they load. `collab/status` answers 404 in both modes (unchanged).
- A project Rust itself creates on the engine's database has no default scenario plugin: binding one needs a plugin snapshot only the engine writes, so Rust now claims none. In the app, creation stays with the daemon. For the same reason `npm run gate:od` run against a Rust server on the engine's database scores `projects` 72/85 (the other four groups 100%); every difference follows from the missing snapshot and binding (one replayed update sends the binding back and gets 400).

**Incident (30 Nov, needs the owner).** One `gate:od` run of this card was misconfigured (a quoting mistake in the command) and replayed its cases against an already running app on `127.0.0.1:8787`. It wrote new made-up Meranti records into that app's data folder: `~/.spekin/engine/` (new, 17 `meranti*.json` under `engine/projects/`) and `~/.spekin/od/projects/` `meranti-files`, `meranti-notes`, `meranti-preview`, `meranti-preview-berth`, `meranti-yard-note`. No existing file was seen to change. Nothing was removed. Open: the owner checks and removes them. That run's results were thrown away. Suggested follow-up: `gate:od` should refuse to run unless `SPK_API_PORT` is set.

**Open, with a recommendation:**
1. Writes to Rust: after artifact manifest writes, plugin snapshots and run statuses are ported; move all writes of a group at once, so there is one writer.
2. `Origin: null` on `raw/`: unchanged (the proxy leaves it to the daemon, which allows it). Recommendation: keep, and decide when `raw` has no daemon fallback (OD-B4's open decision).
3. Hermes model list: done in OD-B6 (the live model probes are ported).
4. Torn reads during in-place daemon writes: leave until writes move to Rust.

**Not checked:** GitHub CI (no pull request), Linux and Windows, Node 22 and 24, the real claude CLI (mock only), workspace pages and AMR models signed in to Spekin cloud through the UI in `rust` mode, a Rust restart with a page open (only an unknown scope), imported-folder and powered-preview refusals in a browser (tests only), the Vite, large-file and motion reads on OpenDesign's screen (compared by API only), element picking on OpenDesign's screen, a tailnet preview from another device, whether the claude CLI writes files atomically, a release build of the server.

### OD-B6: agent model lists in Rust (30 Nov 2026)

**Continue prompt:**

```text
Repo github.com/yravg/Spekin, branch od-b6-agent-models (pushed, no pull request; the lead opens and
merges). Read AGENTS.md, then docs/handoff/real-app.md ("How the parity gate works", "OD-B5" and
"OD-B6"). Run: git submodule update --init vendor/open-design && npm ci && npm run gate &&
npm run gate:od:fixture (both exit 0; the second takes over a minute, one made-up computer hangs on
purpose), then npm run e2e:live:both (needs chromium and claude, and free ports: set OD_<card>_*_PORT
and SPEKIN_CLOUD_PORT if the defaults are taken). Never run gate:od, a proof or a probe against a
running app you did not start. Next step: the lead's review and merge, and a decision on open item 1
of "OD-B6" (run effort and service tier are checked against the daemon's own model list).
```

**What it does.** The Rust server asks each CLI for its models as the engine does (OpenDesign commit `556ccc5`), and `GET /od/api/agents` (with and without `stream=1`) is now answered by Rust in `rust` mode. Its two actions (sign-in launch, companion install) and everything else about agents stay with the daemon.

**Where:** `crates/spekin-server/src/agents/`: `models.rs` (which way each agent is asked, fallback, remembered AMR list), `lists.rs` (parsers), `acp.rs` (the ACP handshake), `vela.rs` (AMR catalog), `probe.rs` (one process, or one conversation over stdin and stdout). The commands and timeouts are data in `definitions.json` (`modelProbe`), taken from the built engine by `node tools/parity/agent-defs.mjs`.

| Agent | Command (arguments only, no shell) | Time limit |
|---|---|---|
| codex | `debug models` | 5 s |
| opencode | `models --verbose` | 15 s |
| cursor-agent | `models` | 5 s |
| grok-build | `models` | 10 s |
| codebuddy | `--help` | 10 s |
| deepseek-harness | `--profile open-design --models` | 10 s |
| pi | `--list-models` | 60 s |
| AMR | `vela model list --all --format json`; retried after 250 and 750 ms only for errors the engine retries | 10 s each, 1 MB |
| devin | `--permission-mode dangerous --respect-workspace-trust false acp` (ACP) | 15 s (`OD_ACP_TIMEOUT_MS`) |
| hermes | `acp --accept-hooks` (ACP) | same |
| trae-cli | `acp serve` (ACP) | same |
| kimi, kiro, kilo, reasonix | `acp` (ACP) | same |
| vibe | no arguments (ACP) | same |
| claude, qwen | their own files; nothing is run (OD-B1) | |
| every other agent | nothing; the table's fallback list | |

ACP sends `initialize`, then `session/new`, and nothing else. A probe that fails, hangs or says nothing gives the table's fallback list with `modelsSource: "fallback"`; AMR first uses the last live list this server saw for the same profile. Nothing else is cached.

**Parity.** `tools/parity/computers.mjs` writes fake CLIs (fictional model names) for the 16 agents that are asked, in four made-up computers: `live`, `failing`, `hanging` and `missing`. Their cases (groups `agents-live`, `agents-failing`, `agents-hanging`, `agents-missing`, recorded from the daemon; `live` also with `stream=1`) are in `ported.json`. On the live computer the daemon answered all 16 as `live`; on the failing and hanging ones all as `fallback`. A wrong argument for one agent was tried by hand and failed `agents-live`.

**Comparison on one computer (30 Nov).** The daemon and the Rust server of one `npm run app`, free ports, a throwaway data folder. All 27 agents identical, twice: ids, availability, sign-in state, version, model source, model ids and details, path and diagnostics (searched folders compared only as present). The `stream=1` answers were identical too, with `done` last. Daemon answers took 1.6 to 2.2 s, Rust 1.5 to 1.9 s. Count = number of models.

| Agent | Installed there | Daemon | Rust |
|---|---|---|---|
| amr | yes | 0 | 0 |
| claude | yes | 11 | 11 |
| opencode | yes | 7 | 7 |
| byok-opencode | yes | 1 | 1 |
| hermes | yes | 142 | 142 |
| cursor-agent | yes | 5 | 5 |
| antigravity | yes | 9 | 9 |
| codex | no | 11 | 11 |
| devin | no | 8 | 8 |
| trae-cli | no | 1 | 1 |
| grok-build | no | 6 | 6 |
| kimi | no | 4 | 4 |
| qwen | no | 3 | 3 |
| qoder | no | 6 | 6 |
| copilot | no | 3 | 3 |
| amp | no | 4 | 4 |
| pi | no | 7 | 7 |
| kiro | no | 1 | 1 |
| kilo | no | 1 | 1 |
| vibe | no | 1 | 1 |
| deepseek | no | 3 | 3 |
| deepseek-harness | no | 1 | 1 |
| aider | no | 5 | 5 |
| reasonix | no | 3 | 3 |
| codebuddy | no | 1 | 1 |
| mimo | no | 1 | 1 |
| atomcode | no | 6 | 6 |

Live there: hermes. Fallback in both: amr (signed out, and again signed in to a local Spekin cloud with a made-up account, whose model list is empty) and opencode.

**Differences from the engine** (none shows in the recordings or the comparison; OD-B1's other points still hold):

- The engine adds the macOS system proxy settings to a probe's environment, and for AMR its analytics identity (when telemetry is on) and its packaged endpoint binding. Rust does not.
- Rust remembers an AMR live list only from its own detections; the engine also from `/api/amr/models` and from runs.
- An ACP probe runs in the temporary folder (the engine: its own working folder), is stopped by closing its input, waiting 2 s and then killing it (the engine sends `SIGTERM`), has its output capped at 8 MB, and `OD_ACP_TIMEOUT_MS=0` means 24 hours.
- AMR's order approximates `localeCompare` for ASCII ids. The order of number-like variant keys in OpenCode's list, and the retry on one JavaScript-only JSON error text, are not copied.

**Open, with a recommendation:**
1. The daemon checks a run's reasoning effort and service tier against **its own** live model list (`server.ts`). Any model id is still accepted. With the picker served by Rust, the daemon's list is refreshed only when it detects agents itself (at its start, and on calls that stay with it), so an effort or tier a CLI added since then may be dropped from a run until the app restarts. Not seen in a proof. Recommendation: accept for now; when runs move to Rust this goes away. If it matters sooner, have the proxy also ask the daemon to detect (in the background) when it sends the agent list to Rust.
2. The macOS system proxy: port it if a CLI's live list needs a proxy on the owner's computer.

**Evidence (macOS; code `18eabcd`):**
- `npm run gate` exit 0 (vitest 635/635; Rust tests pass). `cargo test --release` 620 passed, 0 failed. `cargo clippy --release --all-targets -- -D warnings` clean. `node tools/parity/agent-defs.mjs --check` OK.
- `npm run gate:od:fixture` exit 0: `health`, `agents`, `projects`, `files`, `previews` and the four model-list groups all 100% (about 75 s, no process left behind).
- `npm run e2e:live:both` on its own ports: 9 proofs (od-a1 to a7, a9, b5) pass with `daemon` and again with `rust` (exit 0, 0 failed checks). Engine calls Rust / daemon in `rust` mode: A1 20/14, A2 40/44, A3 123/46, A4 243/29, A5 126/51, A6 193/41, A7 68/17, A9 194/70, B5 21/95; in `daemon` mode Rust answered 0 in every proof. In both A1 modes S36 counts 5 of 25 agents.
- `npm run e2e:sweep` against a dev server on its own port: 163/163 states pass.
- New tests: `tests/agent_models.rs` (18, written and seen failing first), the route table in `od-engine-routes.test.ts` (3 failed before the change), `computers.test.mjs`; `od-b5.mjs` now requires the same ids, availability, sign-in state and model ids from both servers. No board changed.

**Not checked:** GitHub CI (no pull request), Linux and Windows, Node 22 and 24; the live lists of CLIs not installed on that computer (fake CLIs only); a non-empty AMR cloud catalog live; the model picker in a browser with the switch on; a run started with an effort or tier after the switch.

### OD-B7: conversations in Rust (30 Nov 2026)

**Continue prompt** (paste into any agent):

```
Repo github.com/yravg/Spekin, branch od-b7-conversations (card OD-B7, pushed, no pull request; the lead
opens and merges). Read AGENTS.md, then the "OD-B7" section of docs/handoff/real-app.md. Next step: the
lead reviews and merges; then card OD-B8 (runs and streaming). Checks that must pass: npm ci && npm run
gate && npm run gate:od:fixture && SPEKIN_CLOUD_PORT=<free> npm run e2e:live:both (all exit 0). Never use
ports 5173, 8787, 8790, 8791 or the folder ~/.spekin: a live app uses them.
```

| Part | Status | Evidence (code `c1b547b`) |
|---|---|---|
| Routes in Rust | done | `crates/spekin-server/src/conversations/`; gate group `conversations`, 139 cases, 100% |
| The engine's own tables | done | `tests/conversations.rs` (6 tests); the live proof compares both servers' answers on real run data |
| A staged task's turns | done | `conversations/tasks.rs`; same answer as the daemon in `od-b7.mjs` (finished and running) |
| Switch of the reads | done | `apps/web/od-app/engine-routes.ts`; `od-engine-routes.test.ts`; `od-b7.mjs` in both modes |
| Switch of the writes | open | kept with the daemon on purpose: its runs write the same rows |

**Served**, under `/od/api/projects/{id}/conversations`:

| Route | Answered in the live app by |
|---|---|
| `GET` the list | Rust |
| `GET {conversation}/messages` (JSON, or one message a line with `Accept: application/x-ndjson`) | Rust |
| `GET {conversation}/messages/{message}/artifacts` | Rust |
| `GET {conversation}/comments` | Rust |
| `POST`, `PATCH`, `DELETE` a conversation; `PUT` a message | the daemon (Rust has them; held to the engine by the gate) |
| `POST`, `PATCH`, `DELETE` a comment, its anchor and order; `POST comments/pull` | the daemon (the same) |

- **One database.** With `<data>/od/app.sqlite` there, Rust reads and writes the engine's tables and never
  makes that file. Without it (the fixture), it keeps its own `<data>/engine/conversations.sqlite`.
- **Read at once.** A read is one transaction over the message rows and the batches a running turn has not
  yet folded in, so nothing is copied or cached.
- **A staged task's turns.** Every ordinary design run is a staged strategy task (the engine's default
  rollout), and the engine adds each turn's place in it and the task's state to the message list. The card
  did not name this; without it Rust would have left nearly every real chat to the daemon, so it is ported.
- **Asked first.** For messages, cards and comments the proxy asks
  `/od/api/spekin/served?project=&conversation=`. Rust says no for a project it keeps (OD-B5) and for a
  conversation the engine answers from more than the database: the empty conversation of a brand
  extraction (the engine writes its transcript on first read) and projects with comment files shared with a
  cloud workspace.

**Differences from the engine** (none shows in the recordings or the live comparison):

- A bad JSON body or a database refusal is a JSON error here; the engine sends an HTML page (not recorded).
- A `POST` that is not JSON is refused with `415` by this server's own hardening (not recorded).
- A read here does not schedule the engine's upkeep of old event batches. Answers are the same; the rows
  stay unfolded until the daemon touches them.
- Writes here (not used by the live app) know of no engine run: deleting a conversation cancels none, and
  there is no telemetry, team comment relay or anchor repair.
- For a damaged strategy task record the engine leaves the task state out; Rust makes it from the columns
  it reads.
- For an oversized event with an unusual nested shape, the shortened summary may differ (key order).
- A method no route has (such as `GET` one conversation) is `405` here and `404` on the engine; the proxy
  never sends it to Rust.
- Not ported: the project-wide comment routes (`comments/read`, `comments/align`, `comment-sync-state`),
  run feedback and the chat-artifact snapshot routes.

**Gate changes:** the recorder keeps a request's `Accept` header when it asks for a stream, and the group
compares `content-type` and `cache-control` (this server may add `no-store`). Comparing headers found the
stream's content type different (`; charset=utf-8`), now fixed. The group also asks for a 5 ms pause between
requests (`pauseMs`). To record the cases again (needs the built
engine; each command in its own terminal, all three with the same variables):

```sh
export SPK_PARITY_ROOT=/tmp/spk-parity SPEKIN_CLOUD=off SPK_WEB_PORT=5285 SPK_API_PORT=9285 SPEKIN_OD_PORT=9286
rm -rf "$SPK_PARITY_ROOT" tools/parity/cases/conversations
node tools/parity/fixture.mjs run -- npm run app
SPEKIN_RECORD_PORT=9287 node tools/parity/fixture.mjs run -- node tools/parity/record.mjs
SPEKIN_RECORD_PORT=9287 node tools/parity/scenarios/conversations.mjs
```

**Open, with a recommendation:**
1. Writes. Recommendation: move them with runs (OD-B8), so one server writes a turn.
2. The upkeep of old event batches. Recommendation: port it with the writes; before then only if a long
   conversation reads slowly.

**Evidence (macOS; code `c1b547b`):**
- `npm run gate` exit 0 (vitest 667/667; Rust 642 passed, 0 failed). `cargo test --release --workspace` 642
  passed, 0 failed. `cargo clippy --release --workspace --all-targets -- -D warnings` clean.
- `npm run gate:od:fixture` exit 0: `health`, `agents`, `projects`, `files`, `previews`, `conversations`
  (139 cases) and the four model-list groups all 100%. The daemon replaying its own cases on a new fixture
  folder: 100% twice (138 of 139 before `pauseMs`).
- `npm run e2e:live:both` on its own ports: 10 proofs (od-a1 to a7, a9, b5, b7) pass with `daemon` and again
  with `rust` (one run, exit 0). Engine calls Rust / daemon in `rust` mode: A1 24/10, A2 50/34, A3 132/38,
  A4 250/23, A5 217/39, A6 209/25, A7 72/13, A9 214/50, B5 25/91, B7 32/101; in `daemon` mode Rust answered
  0 in every proof. Three earlier runs stopped: a 30 s page load in od-a1 on a cold build (passed on rerun),
  another process on od-b5's default port 5259, and od-b5 still expecting the conversation list from the
  daemon (updated).
- `od-b7.mjs`, in both modes: each conversation read and write names the server that answered; both servers
  give the same answers after a run, errors and the message stream included; during a run Rust read the
  reply grow 21, 42, 63, 84 characters and was never behind the daemon; a message the daemon wrote was in
  Rust's next read; OpenDesign's project screen showed the reply, read its messages from the mode's server,
  0 page errors.
- `npm run e2e:sweep` against a dev server on its own port: 163/163 states pass.
- Tests: `tests/conversations.rs` (6), 6 unit tests in the module, the route table in
  `od-engine-routes.test.ts` (5 failed before the change), a recorder and a gate test in
  `server.test.mjs` (both failed first). The gate group and the staged-task test failed before their code;
  the other five Rust tests were written after it and each of four deliberate breaks made one fail. No
  board changed.

**Not checked:** GitHub CI (no pull request), Linux and Windows, Node 22 and 24; a real agent (the mock
`claude` only); team workspaces and shared comment files live; a brand extraction with its transcript; the
`waiting`, `failed` and `preparing` task states; the read time of a very long conversation; this branch with
OD-A11 (#123), which reached `main` during the card: a trial merge has no conflicts, but no check was run on
the merged tree (both change `tools/e2e/live/od-b5.mjs`, and OD-A11 changes the web proxy).

### OD-B8: runs, read side, in Rust (30 Nov 2026)

The run map further down is the plan for the remaining run cards. This card built the read side only. **A run is still started, steered, cancelled and written by the daemon.**

#### What was built

| Piece | Where |
|---|---|
| Run list, run status and replay of a finished run's events | `crates/spekin-server/src/runs/`: `mod.rs` (routes and refusals), `store.rs` (run folders), `journal.rs` (`events.jsonl`), `stream.rs` (cursor and SSE frames), `status.rs`, `diagnostics.rs`, `usage.rs`, `timing.rs`, `question_form.rs`, `awaiting.rs`, `strategy.rs` (staged task and task telemetry) |
| Engine start time for the server | `tools/app/run.mjs` takes it before it starts the daemon; `serverEnv` (`tools/app/lib.mjs`) passes `SPEKIN_OD_STARTED_AT` and drops a value from the shell |
| The switch | `apps/web/od-app/engine-routes.ts`: the three reads are candidates; the server is asked `/od/api/spekin/served-run?id=&view=status\|events` or `/od/api/spekin/served-runs?…` before a request is sent to it. `SPEKIN_ENGINE_ROUTES=daemon` turns it off with the other groups |
| Parity | group `runs`: 61 cases (9 status, 24 replays, 26 lists, 2 unknown runs) in `tools/parity/cases/runs/`, their data folder in `tools/parity/runs-data.json`, recorded by `node tools/parity/runs-record.mjs` from the real daemon with the mock claude. The comparison ignores `observedAt` and `sampledAt` |
| Golden tests | the pure parts ported with the compiled daemon as the oracle: usage 503 cases, timing 430, status and diagnostics 135, question form 1021 (`tools/parity/{usage,timing,status,question-form}-golden.mjs`) |

Replay is the engine's own frame, `id: N\nevent: E\ndata: JSON\n\n`, with the data bytes as the journal holds them. The cursor is `Last-Event-ID`, else `?after`, else 0; a finished run asked past its end gets its last record again; a journal that does not reach back to the cursor gives an empty stream.

#### What Rust answers, and what stays with the daemon

The daemon keeps a run that ended in memory for 30 minutes, and in that time its status differs from the status it builds from the run folder (process ids, plugin id, session recovery, cancel and exit times, task telemetry; seen live). So Rust answers a run only when it is **settled**: finished, and ended before the running engine started, or more than 31 minutes ago. Everything the two could answer differently stays with the daemon (Rust says 501 when asked directly):

- a working or queued run, and any run that ended after the engine started and less than 31 minutes ago;
- a run the engine cut off at a restart whose record has lost its `daemon_restart` mark;
- a status whose deliverable check is not stored yet (the daemon computes and writes it on that read), or whose staged task is blocked;
- a run in a project this server does not know, or in a workspace project, and any request with both workspace headers;
- a list without `projectId`, with any other or repeated filter, with any working run among its matches, or with more than one run after the filters (the daemon's order depends on what it has in memory);
- every write (`POST /api/runs`, cancel, steer, feedback), `active-count`, `run-notices`, `by-plugin-workflow`, `result-package` and `agui`.

#### Known differences and limits

- Numbers: a ratio between 1e-6 and 1e-5 and an integer above 2^53 are written differently; long decimals are not round-tripped; `1e400` in journal data empties Rust's reading of the journal. None occurs in a recorded or live run.
- Records the engine does not write (a null or non-number `createdAt`, odd attempt-start objects, a lone surrogate in a question form) can be read differently; `byName` key order can differ.
- The staged task is checked less than in the daemon: the frozen skill package, plugin snapshot and prompt schemas are not validated.
- A list reads every run folder on each request. Its speed with many runs was not measured.
- In practice the screens of a working session still read their newest runs from the daemon. Rust takes over after a restart or after 31 minutes.

#### Not done: starting a run in Rust

(Superseded by [OD-B9](#od-b9-one-writer-for-a-run-4-dec-2026), which built the first piece behind `SPEKIN_ENGINE_RUNS=rust`.) At OD-B8, `SPEKIN_ENGINE_RUNS=rust` **was not built**, and nothing read that name. A run start needs the prompt composer, the agent spawn, the output parser and the daemon's writes at parity (the map below); a version for the mock claude alone would have compared two event streams without any of those being true for a real run. The proposed order is in [Remaining run cards](#remaining-run-cards).

#### Status

`done, part open` (verified 1 Dec 2026 on branch `od-b8-runs` after merging `origin/main`). The read side (list, status, SSE replay of settled runs) is built and passes all gates, golden suites, and live proofs. Run starts/writes (`SPEKIN_ENGINE_RUNS=rust`) remain open for the remaining run cards below.

#### Evidence

- `npm run gate`: exit 0 (rules ok on 1,510 files; licences ok; design & fixtures in sync; 35 boards / 189 states board lint; typecheck; Vitest 66 files / 733 tests passed; web build; Rust fmt/clippy/test; contracts current).
- `npm run gate:od:fixture`: exit 0 (`runs` ported 100%, 61 cases; all 11 required groups ported 100%).
- `cargo test -p spekin-server --release`: exit 0 (236 tests passed, 0 failed, including 5 integration tests in `tests/runs.rs` and all 4 golden suites).
- `cargo clippy --release --all-targets -- -D warnings`: exit 0 (clean).
- Golden generators against the compiled daemon oracle:
  - `node tools/parity/usage-golden.mjs`: exit 0 (503 cases, 358,666 bytes).
  - `node tools/parity/timing-golden.mjs`: exit 0 (430 cases, 373,303 bytes).
  - `node tools/parity/status-golden.mjs`: exit 0 (135 cases).
  - `node tools/parity/question-form-golden.mjs`: exit 0 (1,021 cases, 398 with a form).
- Live proof `tools/e2e/live/od-b8.mjs` (ports 5401/9401/9402):
  - `SPEKIN_ENGINE_ROUTES=rust`: exit 0, 0 page errors; Rust answered 36 engine calls (`GET /od/api/runs` ×7, `GET /od/api/runs/:run` ×2, `GET /od/api/runs/:run/events` ×1), daemon answered 101 engine calls; screenshots `od-b8-od-failed-rust.png` and `od-b8-od-stopped-rust.png` inspected visually.
  - `SPEKIN_ENGINE_ROUTES=daemon`: exit 0, 0 page errors; Rust answered 0 engine calls, daemon answered 123 engine calls.

#### Not checked

- `npm run e2e:live` and other `od-a*`/`od-b*`/`od-c*` live proofs (fixed ports reserved for the lead; lead runs the full set after PR).
- Run-list latency with a large number of run folders on disk.
- Real (non-mock) Claude / Codex / ACP CLI runs and multi-agent stream formats.
- Starting, steering, cancelling, or writing runs in Rust (`SPEKIN_ENGINE_RUNS=rust`, intentionally out of scope for OD-B8).

#### How a run works

##### Routes (`routes/runs.ts`, in `vendor/open-design/apps/daemon/src`)

| Route | Where | What it does |
|---|---|---|
| `POST /api/runs`, `POST /api/chat` | `:952`, `:3500` | create (and for chat, stream) a run; every start goes through `services/internal-run-service.ts` |
| `GET /api/runs` | `:2986` | list with workspace rules and the awaiting-input lists |
| `GET /api/runs/:id` | `:3214` | status; computes and stores the deliverable check when missing; projects a blocked task |
| `GET /api/runs/:id/events` | `:3271` | SSE replay and live stream (`runtimes/runs.ts`, `stream`) |
| `POST /api/runs/:id/cancel` | `:3340` | cancel the staged task, then the process |
| `POST /api/runs/:id/steer` | `:3415` | text into an open stream-json stdin |
| `POST /api/runs/:id/feedback` | `routes/chat.ts:112` | rating, sent to telemetry; writes no message |
| `active-count`, `run-notices`, `by-plugin-workflow`, `:id/result-package`, `:id/agui` | `:2929`, `:2954`, `:3070`, `:3112`, `:3285` | counts, notices, export and AG-UI views |

Run state is in `runtimes/runs.ts` (`createChatRunService`, 2000 events in memory, 30 minutes after the end), mirrored to `<OD_DATA_DIR>/runs/<id>/state.json` (written at create, start, error and end) and `events.jsonl`.

The three parts below were traced by research helpers; a sample of their claims (defaults, env names, line numbers) was checked against the source, not all of them. "Not traced" marks what a later card must read first.

##### Prompt assembly: POST /api/runs body to agent CLI bytes

Paths are relative to `apps/daemon/src`. `C:` = `packages/contracts/src/prompts/`, `W:` = `apps/web/src/`, `PI` = `runtimes/chat-prompt-inputs.ts`. Static prompt texts must be copied from source, not from this note.

###### 1. Request to run start
- `POST /api/chat` shares `handleRunCreate` with the run-create route (`routes/runs.ts:1412,2920,3500-3502`).
- `meta` = body minus `byokProvider, byokProfileId, apiKey, rechargeResumeCapability, workspaceScope, odNextTaskInputSnapshot` (`:819-829`), plus `mediaExecution, toolBundle, agentId, workspaceScope, strategyRolloutDecision` (`:1930-1939`). With a plugin snapshot, `appliedPluginSnapshotId` is set and an empty `message` becomes the rendered snapshot `query` (`:1940-1949`; again `:2385-2400`). `sessionMode` falls back to the conversation's (`:2125-2128`).
- Start is `internalRuns.start(run, analytics, () => startChatRun(executionMeta, run))`; `executionMeta` adds `byokProvider` back (`routes/runs.ts:2894-2917`, `services/internal-run-service.ts:199-217`). `startChatRun` is `server.ts:11582`.
- `runtimes/chat-run-messages.ts` exports assistant-event persistence and message pinning, not composition (export list only).

###### 2. Which composer runs
| Case | Composer | Ref |
|---|---|---|
| Rollout mode: env `OD_NEXT_STRATEGY_ROLLOUT`, else `active` (app-config argument is ignored) | decides OD Next at create | `strategies/od-next/rollout.ts:65-72,119-190`, `routes/runs.ts:1746` |
| `effectiveMode === 'active'` | OD Next Bundle built and stored **at create time** | `routes/runs.ts:2423-2629` |
| Run has a `strategy_task_runs` row | no composition at start: bytes = persisted `final_text` | `server.ts:11595,12186-12204,13149-13154` |
| No task row | `composeDaemonSystemPrompt` (`server.ts:10521-11484`) then legacy payload | `server.ts:12205,13155` |
| Snapshot has `.strategy` | recipe resolved; `prompt` = `composeOdNextStrategyCorePromptV2`, else `composeSystemPrompt` | `server.ts:11205,11418-11420`, `strategies/od-next/initial-prompt-bundle-service.ts:151-175` |

- Other rollout env: `OD_NEXT_STRATEGY_{TASK_TYPES,ASSIGNMENT_PERCENT,ASSIGNMENT_SALT,CONTENT_ENABLED,BEHAVIOR_ENABLED,AGENTS,PRODUCTION_ACTIVE_APPROVED,LOCAL_SYNTHETIC_CANARY}` (`rollout.ts:78-97`).
- Recipe resolution throws on identity mismatch or `OD_BUNDLED_ATOM_PROMPTS=0` (`plugins/strategy-recipe.ts:115-155`). `composeSystemPrompt` also early-returns for a recipe (`prompts/system.ts:956-986`).

###### 3. startChatRun order (side effects matter)
1. Strategy task/run/snapshot identity checks (`server.ts:11593-11643`); `message` or a comment attachment required (`:11814-11821`).
2. Memory extraction from `message`, first attempt only, **before** composing (`:11843-11855`). Then `ensureProject`, list files and folders (`:11863-11901`).
3. OD Next input projection (`:11906-11937`), images (`:11938-11956`), attachments (`:11963-11968`), run context, linked dirs, hints (`:11985-11999`), tool token and runtime tool prompt (`:12041-12077`), MCP (`:12085-12154`).
4. Intent signals (deck, media, platform, devicePlatform), latched in `conversations.intent_signals_json` unless `OD_INTENT_SIGNAL_MODE=legacy` (`:12168-12184`, `db.ts:2739-2765`).
5. Compose (`:12186-12228`) -> stage files (`:12271-12333`) -> resume context, user request, stable hash (`:12797-12990`) -> payload (`:13031-13189`) -> argv budget, prompt file, `buildArgs`, spawn (`:14211,14433,14562,15401`).

###### 4. Legacy payload: exact outer bytes (`PI:115-307`)
`# Instructions (read first)\n\n{formOverride}{instructionPrompt}{cwdHint}{linkedDirsHint}{echoGuard}\n\n---\n# User request\n\n{userRequest}{attachmentHint}{commentHint}` then, if images, `\n\n@path @path`.
- `instructionPrompt` = trimmed non-empty `[daemonSystemPrompt, runtimeToolPrompt, clientInstruction]` joined `\n\n---\n\n`. `clientInstruction`, same join: research contract, run context, connected-MCP directive, browser-unavailable guard, title directive, client block (`PI:271-287`). Empty instructions switch the header to `# Instructions` or drop the section (`PI:288-297`).
- Client block = done marker, next steps, artifact focus (keyed by `run.doneKey`; `C:chat-turn-host-protocol.ts:86-123`), then body `systemPrompt` (`server.ts:13031,13168-13176`). The web daemon provider shown at `W:providers/daemon.ts:1033-1062` does not send `systemPrompt`.
- Resume: `daemonSystemPrompt`, `runtimeToolPrompt`, `systemPrompt` are sent only if not resuming or the SHA-256 of those three (trimmed, joined as above) differs from the stored one (`server.ts:12961-12982,13115`, `agent-session-resume.ts:405-423`). Everything else is sent every turn.
- Form override: `currentPrompt` starting `[form answers ...]` (regex `server.ts:2153`) prepends `FORM_ANSWERED_SYSTEM_OVERRIDE` for ids `discovery|task-type`, else `..._GENERIC_OVERRIDE` (`:2168,2197,13095-13106`). Title directive only when `titleGeneration.enabled` and not resuming (`:12992-13005`). `ECHO_GUARD` `:13093`. Research: `PI:309-324`.
- Runtime tool prompt: `## Runtime tool environment`, includes daemon URL and a token-available line (`server.ts:1943-1963`).

###### 5. Prior turns and the user request
- The **client** builds history: `message` = transcript of `## role` blocks, `currentPrompt` = latest user turn, `priorTranscript` = history before it (`W:providers/daemon.ts:249-280,1032-1038`); 12,000 chars per prior message (`:127,151-154`). Web agent scoping and sanitisers: not traced.
- `composeChatUserRequestForAgent` (`server.ts:2265-2344`), joined `\n\n`: interrupted-turn context, unfinished-todo recall (`C:todo-recall.ts:149`), then body. Body = `message`, or `currentPrompt` when resuming; blank -> `(No extra typed instruction.)`. Form answers: transition block (`:2206-2236`), plus `## Full conversation transcript` + body when not resuming.
- Resume policy: `skipTranscript` only with a valid session id and no invalidation (`agent-session-resume.ts:121-145`). Interrupted-turn context = last user `messages.content` before the stored message, only for `resumeContinuation` with a lost session (`:284-304`, `db.ts:2941-2957`, `server.ts:2247-2263`). Todo recall reads the DB (`server.ts:12898-12912`). Post-tool retry replaces `message`/`currentPrompt` with a fixed continuation prompt (`:13951-13956`).
- OD Next request text = `currentPrompt` if the key exists (even empty), else `message` (`PI:100-113`).

###### 6. Legacy system prompt order (`prompts/system.ts`, concatenated, `:1554`)
Core is `slim` unless `OD_PROMPT_CORE=classic` (`server.ts:11269`). "ask" = sessionMode `chat`.
| # | Part (condition) | Lines |
|---|---|---|
| 1 | head. API override first if streamFormat `plain`. Slim non-ask non-media: slim charter + plan-tool note; slim ask: chat override + injection resistance; slim media and classic: injection resistance (classic API override is at 1090) | 1025-1063,1090 |
| 2 | plan or classic-chat override; example-prompt or skip-discovery override; locale | 1106-1136 |
| 3 | not media/ask: classic discovery; direction block if no design system; shared frames (multi-target); platform contracts (slim, from metadata) | 1138-1195 |
| 4 | classic designer charter; personal memory + hooks (profile/rewrite/verify) | 1200-1262 |
| 5 | user custom instructions; project instructions (accepted, but see note) | 1264-1274 |
| 6 | design system: usage, DESIGN.md, import mode, tokens.css, components manifest else fixture HTML, pull index | 1276-1327 |
| 7 | craft; active skill (with preflight line, `:2232`); semantic file names (not ask); plugin block; stage blocks | 1329-1366 |
| 8 | project metadata block; deck framework (deck, no skill seed); media contract if media surface | 1368-1435 |
| 9 | critique panel; classic design-system override; slim turn-variable tail (deck hint, media hint, signal-only platform contracts) | 1416,1443,1459-1477,1193 |
| 10 | classic filesystem handoff; skill write boundary (filesystem, not ask); clarification and turn-rendering sections (not slim charter head, or ask); comment identity; role-boundary guard | 1480-1553 |

- **Note:** the daemon's legacy inputs (`server.ts:11217-11270`) omit `projectInstructions`; only the OD Next context receives it (`:10914,11388`). Reproduce or fix deliberately.

###### 7. Where each input comes from (`server.ts`)
| Input | Rule |
|---|---|
| Skill | `skillId` else `project.skillId` (`:10644,10744-10761`); extra `skillIds` appended as `## Composed skill — name` (`:10763-10805`). Catalog = `listAllSkillLikeEntries` with project scope (`:10678-10683`) |
| Plugin | snapshot's local SKILL.md replaces the body (extras kept), else first `od.context.skills[].ref` (`:10814-10875`; `plugins/local-skill.ts:34-62`). Plugin block `:11133-11146`; atom stage blocks only without `snapshot.strategy` and `OD_BUNDLED_ATOM_PROMPTS!=0` (`:11155-11201`) |
| Craft | skill + plugin + design-system `applies`, plus `typography` for decks, minus exemptions; none for web-clone; `CRAFT_DIR/<slug>.md` as `### slug`, joined by `---` (`craft.ts:45-103`) |
| Design system | request > plugin snapshot > project (unless disabled) > app default (only with no project); web-clone none (`:10654-10667`, `PI:398-448`). Visibility check `:10605-10622`. Body = workspace `DESIGN.md` else registry, if usable or own draft (`:10941-10983`). Assets USAGE.md, tokens.css, components.html/manifest, pull index (`:10989-11001`, `design-systems/index.ts:600-615`) |
| Template | `metadata.kind=template` + `templateId` -> `templates` table (`:11036-11039`); 12,000 chars per file (`system.ts:2112-2133`). Image/video `promptTemplate.prompt` capped 4,000 (`:2060-2102`) |
| Metadata | `renderMetadataBlock` (`system.ts:1756-2135`), `facts` style under slim. ElevenLabs voices fetched for speech without a voice (`server.ts:11040-11054`) |
| Memory | if enabled: entries linked from `<data>/memory/MEMORY.md`, grouped by type (`memory.ts:621-690`) |
| Instructions | user = app-config `customInstructions`; project = `projects.custom_instructions` (`:10910-10914`) |
| Critique | `OD_CRITIQUE_ROLLOUT_PHASE`, `OD_CRITIQUE_ENABLED`, skill and project policy; runs only on plain, non-media with skill and brand (`:11085-11126`) |
| Run context | body `context` merged with metadata: workspace items, plugins, MCP, connectors under `## Selected run context` (`runtimes/chat-run-context.ts:245-281`) |
| Project files | no relevance selection seen; cwd hint lists first 40 folders and 80 files (`PI:795-933`). Linked dirs from `metadata.linkedDirs` (`server.ts:11986-11998`) |
| Attachments | must exist inside cwd; numbered list (`PI:819-862`) |
| Images | only files under `os.tmpdir()/od-uploads`; over 1 MiB fails `BAD_REQUEST` (`PI:24-25,935-992`); `amr` copies into `<cwd>/.amr-attachments` (`media/amr-image-staging.ts:5,40-62`) |
| Comments | normalise, sort by `order`; intent 220, currentText 160, htmlHint 180 chars; `<attached-preview-comments>` block, 8 pod members (`PI:506-651`) |

###### 8. Files staged into the project folder
- Legacy: every active skill dir copied to `<cwd>/.od-skills/<basename>-<sha256(abs dir)[0..10]>`: replace, dereference symlinks, stream-copy fallback, failure only warns (`server.ts:12319-12333`, `cwd-aliases.ts:37-55,108-198`). The skill body preamble names that path and the absolute fallback when side files exist (`skills.ts:554-601`).
- OD Next: frozen package written to `.od-skills/<safeId>-<sha(id)>-<sha(selection)>/SKILL.md` + side files, hashes = hex chars 7..17 of the digest string (`strategies/od-next/frozen-skill-package.ts:412-438,1002-1008`). Caps: 8 skills, 32 side files, 256 KiB per body/manifest/side file, 1 MiB package (`:28-33`). Capture failure degrades to example only, then empty (`session-skill-package.ts:55-77`).
- OD Next device frames: `<cwd>/.od-frames/` + `.od-next-device-frames.json`; existing user files kept (`device-frames.ts:54,205-282`, `server.ts:12301-12318`).
- No design-system staging found; dirs are granted instead: skills dir, design-systems dir, linked, active skill and strategy dirs (none for `codex`) (`PI:347-383`, `server.ts:12629-12645`).

###### 9. OD Next Bundle
- Create: freeze skills, mint `doneKey`, id `odnext_<uuid, no dashes>`, snapshot inputs, build Bundle, persist inside `beforeClaimCommit`; failure goes to automatic fallback (`routes/runs.ts:2435-2629`). Handoff overwrites `priorTranscript` from DB messages (`:1512-1517`, `strategies/od-next/task-handoff.ts:107-135`).
- Bundle service (`initial-prompt-bundle-service.ts:186-388`): calls `composeDaemonSystemPrompt` (`:251`) for head, recipe identity and stable context (`activeSkillDirs` empty, critique off: `server.ts:11448-11449`); runtime tool prompt uses placeholder token `available`; no cwd, linked-dir, attachment, comment or image hints; client prompt = production-ready gate + `systemPrompt`; own form-override and title text; MCP and tokens re-read.
- XML slot order (`C:od-next-prompt-bundle-v2.ts:110-151,229-340`), root `open_design_prompt_bundle`: `open_design_core_system_prompt`(execution_boundary, native_execution, discovery_and_planning_surface, core_strategy, output_contract, echo_guard); `session_skills`(general_orchestration_skill, task_type_skill, user_selected_skills); `active_stages`; `task_metadata`(task_type, attachments, task_configuration, title_directive); `context`(recipe_identity, runtime_facts, runtime_tool_environment, stable_request_context, frozen_skill_package, request_input_facts, research_command_contract, run_context, connected_external_mcp, browser_unavailable_guard, client_system_prompt, form_override, prior_transcript); `user_first_prompt`.
- Head from `C:od-next-strategy.ts:753-782`; markdown in `plugins/_official/scenarios/od-next-strategy/assets/` (`core-system-prompt.md`, `general-orchestration.md`, `task-profiles/`).
- Stable context (`:489-621`), `<od-next-context kind name>` blocks: runtime-selection, plan tool, comment identity, deck, metadata (sorted-key JSON, keys at `:435-450` omitted), template, example, device frame, layout CSS, memory, instructions, design system parts, craft. `instruction` blocks pass `assertOdNextPlanningBuildOnlyV2`, which can throw (`:510-524`).
- Later turns: production instruction + cold-start Bundle stored together (`marker-continuation.ts:34-55`, `cold-production.ts:11-37`); cold text used only if not resuming; without it a non-resumable continuation fails (`server.ts:12835-12858`). A follow-up task on a resumed session sends a delta text if stable instructions match (`server.ts:13141-13148`, `request-resume.ts:40-70`).

###### 10. Budget and delivery
- Only argv adapters are budgeted: `maxPromptArgBytes` 30_000 (aider, deepseek); non-Windows limit is at least 120_000 UTF-8 bytes; Windows adds cmd-shim and exe checks (32_767 - 256). Error `AGENT_PROMPT_TOO_LARGE`, not retryable (`runtimes/prompt-budget.ts:31-59,128-176`, `server.ts:14211-14222,14597-14625`). No global truncation or token budget seen; ACP gets context-window facts (`server.ts:16573`), use not traced beyond diagnostics.

| Transport | Bytes (refs: `server.ts` unless named) |
|---|---|
| plain stdin (amp, opencode, byok-opencode, mimo, cursor-agent, qoder, qwen, copilot, codex exec) | prompt as stdin at spawn (`:15401-15409,15499`); antigravity wraps `{"event":"user","message":{"content":...}}\n` (`runtimes/defs/antigravity.ts:35-37`) |
| stream-json (claude, codebuddy) | one line `{"type":"user","message":{"role":"user","content":[{"type":"text","text":...}]}}\n`, stdin stays open (`:17983-17999`, `run-steering.ts:95-103`); claude argv starts `-p --input-format stream-json --output-format stream-json --verbose` |
| ACP | text block + `resource_link` per frozen resource (`agent-protocol/acp/session-params.ts:100-107`) |
| codex app server | `input:[{type:'text',text,text_elements:[]},{type:'localImage',path}]` (`agent-protocol/codex-app-server/session.ts:245-247`) |
| pi-rpc, dsh-profile-jsonl | `prompt: composed` to the session attachers (`:16519-16521,16760-16764`); wire shape not traced |
| file (atomcode, grok-build) | `--prompt-file <tmp>/od-<agent>-<runId>-*/prompt.md`, mode 0600, removed later (`runtimes/prompt-file.ts:11-28`); `promptFileBootstrap` (`:1833`) has no caller found |
| argv | aider `--message <prompt>`; deepseek `exec --auto [--model m] <prompt>` |

- Env: `OD_DATA_DIR, OD_DAEMON_URL, OD_NODE_BIN, OD_TOOL_TOKEN` (`OD_API_TOKEN` removed; `:1863-1940`), `OD_BIN, OD_HYPERFRAMES_BIN, OD_PROJECT_ID, OD_PROJECT_DIR, OD_WORKSPACE_ID, OD_WORKSPACE_MEMBER_ID` (`:1985-2005`), `OD_TASK_INPUT_DIR` (`:15296`).

###### 11. What is persisted
| Store | Content |
|---|---|
| `messages` | user row: `currentPrompt` else `message`, attachments, comment attachments (`routes/runs.ts:2283-2329`) |
| `strategy_task_executions` | `prompt_bundle_{schema,text,utf8_bytes,sha256}`, `frozen_input_identity_json` (`strategies/task-store.ts:241-284,388-433`) |
| `strategy_task_runs` | `final_text{,_kind,_schema,_utf8_bytes,_sha256}`, `cold_start_final_text_json`, `resume_final_text_json` (`:289-316,434-445`) |
| `strategy_task_frozen_skill_packages` | `schema, identity, payload_json` (`frozen-skill-package.ts:293-316`) |
| `<data>/od-next-task-inputs/<taskExecutionId>/` | `manifest.json` + `attachments/attachment-NNN.ext`, files 0400, dirs 0700; caps 16 MiB/file, 32 MiB total, 32 files, 1 MiB manifest (`task-input-snapshot.ts:20-24,612-752`) |
| `<data>/od-next-run-inputs/<taskExecutionId>/<runId>/` | verified copy, files 0444, dirs 0555; removed at run finish (`:1017-1081`, `server.ts:11704-11720`) |
| `<data>/runs/<runId>/state.json` | `promptTelemetry, promptCache`, design-system fields, snapshot descriptor and id (`runtimes/runs.ts:567-680`) |
| `agent_sessions` | `stable_prompt_hash, stable_prompt_sections`, session, model, cwd, last message (`db.ts:2807-2827`) |
| `applied_plugin_snapshots` | read as input (`plugins/persistence.ts:57`) |

- No table storing the full legacy composed prompt was found.
- Not traced: charter and override texts, `canonical-xml.ts`, strategy asset loader, `prompt-telemetry.ts` redaction, `prompts/stable-sections.ts`, snapshot resolution, plugin block renderer, BYOK/API composer in contracts.

##### Agent CLI spawn map (OpenDesign daemon)

Paths are relative to `vendor/open-design/apps/daemon/src`; `platform/` means `vendor/open-design/packages/platform/src`. The registry is `runtimes/registry.ts:40-68` (27 shipped defs) plus local profile defs read from file (`registry.ts:76-79`, not traced). Codex is rewritten by `applyCodexTransportOverride` before anything else (`server.ts:11766`).

###### Per-agent table

"Override" is the `*_BIN` key from `runtimes/executables.ts:16-40`. **antigravity, atomcode, grok-build and amp have no override key.** "m" means `--model <id>` is added when the model is set and not `default`. Delivery types: **stdin-file** means a plain-text prompt is written to a staged file whose fd becomes stdin (see Stdio below); **sj-open** means a stream-json stdin that stays open.

| id | bin (fallbacks) / override | argv (def file:line) | prompt delivery | streamFormat (eventParser) |
|---|---|---|---|---|
| claude | `claude` (`openclaude`) / CLAUDE_BIN | `-p --input-format stream-json --output-format stream-json --verbose`, then if probed: `--include-partial-messages`, `--thinking-display summarized`, `--forward-subagent-text` (OD Next runs only); m; `--add-dir <dirs…>`; `--resume <id>` or `--session-id <uuid>`; `--permission-mode bypassPermissions` (claude.ts:67-117) | sj-open: one JSONL user frame (claude.ts:119-120) | claude-stream-json |
| codebuddy | `codebuddy` (`cbc`) / CODEBUDDY_BIN | same as claude plus `--effort <r>`; no thinking or subagent flags (codebuddy.ts:83-117) | sj-open | claude-stream-json |
| codex (exec-json) | `codex` / CODEX_BIN (native-binary swap, see below) | `exec [resume] --json --skip-git-repo-check` + sandbox (`--sandbox workspace-write -c sandbox_workspace_write.network_access=true`; on resume `-c sandbox_mode="…"`; danger-full-access on win32, WSL or `OD_CODEX_SANDBOX=danger-full-access`) + `--disable plugins` (OD plugin run or `OD_CODEX_DISABLE_PLUGINS=1`) + `-c allow_login_shell=false`, `shell_environment_policy.*` (include_only list codex.ts:~120-182) + `-c model_reasoning_summary="detailed"` + `-c tools.update_plan.enabled=true`; new run only: `-C <cwd>`, `--add-dir` each; m; `-c model_reasoning_effort="<clamped>"`; `-c service_tier="…"`; resume id last (codex.ts:327-426, 184-275) | stdin-file | json-event-stream (codex) |
| codex (app-server, **default**) | same | `app-server` + the same disable/shell/plan args; on workspace-write: `-c sandbox_workspace_write.network_access=true`, `-c sandbox_workspace_write.writable_roots=<JSON>` (codex.ts:585-634). Picked by `OD_CODEX_TRANSPORT`: empty or `app-server` → app-server; `auto` → app-server if version ≥ `0.95.0`; anything else → exec-json (codex.ts:494-550, 677-688) | JSON-RPC over pipe; prompt, model, effort and tier sent in-protocol (server.ts:16820-16840) | codex-app-server |
| opencode | `opencode-cli` (`opencode`) / OPENCODE_BIN | `run --format json` [`--dangerously-skip-permissions` if probed] `--dir <cwd>` [`-s <id>`] [`-m <id>`] [`--variant <r>` if the live model lists it] (opencode.ts:138-167, opencode-permissions.ts:7-21,113-119) | stdin-file | json-event-stream (opencode) |
| byok-opencode | `opencode-cli` (`opencode`) / OPENCODE_BIN; built-in bundled opencode first (executables.ts:290-292) | `run --format json --dir <cwd>` [skip-perms] `-m <byok id>` (byok-opencode.ts:17-31) | stdin-file | json-event-stream (opencode) |
| mimo | `mimo` / MIMO_BIN | `run --format json` m (mimo.ts:10-16) | stdin-file | json-event-stream (opencode) |
| cursor-agent | `cursor-agent` / CURSOR_AGENT_BIN | `--print --output-format stream-json --stream-partial-output --force` [`--trust`] `--workspace <cwd>` m (cursor-agent.ts:69-98) | stdin-file | json-event-stream (cursor-agent) |
| antigravity | `agy` / none | [`--log-file <tmp>/od-agy-<runId>.log`] [`--dangerously-skip-permissions` if probed] `--input-format stream-json --output-format stream-json`. The model is not on argv: it is written to `~/.gemini/antigravity-cli/settings.json` `.model` under a lock (antigravity.ts:66-91, 232-262; server.ts:14429-14432, 14547-14551) | stdin-file with `{"event":"user","message":{"content":…}}\n` (antigravity.ts:35-37) | json-event-stream (antigravity) |
| copilot | `copilot` / COPILOT_BIN | `--allow-all-tools --output-format json` m, `--add-dir` each (copilot.ts:53-67) | stdin-file | copilot-stream-json |
| qoder | `qodercli` / QODER_BIN | `-p --output-format stream-json --yolo -w <cwd>` m, `--add-dir` and `--attachment` for absolute paths only (qoder.ts:27-55) | stdin-file | qoder-stream-json |
| qwen | `qwen` / QWEN_BIN | `--yolo` m (qwen.ts:28-35) | stdin-file | plain |
| amp | `amp` / none | `-x --stream-json --dangerously-allow-all` [`--mode deep\|smart\|rush`] (amp.ts:48-54) | stdin-file | claude-stream-json |
| aider | `aider` / AIDER_BIN | `--yes-always --no-pretty --no-git --no-auto-commits --no-suggest-shell-commands --no-show-model-warnings` m `--message <prompt>` (aider.ts:44-58) | argv; maxPromptArgBytes 30_000 | plain |
| deepseek | `deepseek` (`codewhale`) / DEEPSEEK_BIN | `exec --auto` m `<prompt>` (deepseek.ts:32-39) | argv; 30_000 | plain |
| atomcode | `atomcode` / none | `--prompt-file <file> -y` m (atomcode.ts:45-64) | prompt file | plain |
| grok-build | `grok` / none | `--prompt-file <file> --no-plan --always-approve` m [`--effort <r>` only for models matching /reasoning/i] (grok-build.ts:80-97) | prompt file | plain |
| pi | `pi` / PI_BIN | `--mode rpc` m [`--thinking <r>`] (pi.ts:56-76) | RPC: `attachPiRpcSession` sends the prompt; parentSession = resume id (server.ts:16519-16526) | pi-rpc |
| deepseek-harness | `dsh` / DSH_BIN | `--profile open-design --stdio` (deepseek-harness.ts:98); version gate 50-83 | profile JSONL via `attachDshProfileSession` with requestId = run id, model, effort, resume id (server.ts:16760-16769) | dsh-profile-jsonl |
| devin | `devin` / DEVIN_BIN | `--permission-mode dangerous --respect-workspace-trust false acp` (devin.ts:37-43) | ACP | acp-json-rpc |
| hermes | `hermes` / HERMES_BIN | `acp --accept-hooks` (hermes.ts:48) | ACP | acp-json-rpc |
| kimi, kiro, kilo | `kimi` / KIMI_BIN, `kiro-cli` / KIRO_BIN, `kilo` / KILO_BIN | `acp` (kimi.ts:23, kiro.ts:18, kilo.ts:18) | ACP (kiro: turn end completes the prompt; kimi: no stdio MCP from 0.37.0) | acp-json-rpc |
| reasonix | `reasonix` (`dsnix`) / REASONIX_BIN | `acp`; def.env adds `REASONIX_ACP_SYSTEM_APPEND` and `REASONIX_HOME` (reasonix.ts:60-68) | ACP; MCP env given as a map | acp-json-rpc |
| trae-cli | `traecli` / TRAE_CLI_BIN | `acp serve --yolo` (trae-cli.ts:19) | ACP | acp-json-rpc |
| vibe | `vibe-acp` / VIBE_BIN | no args (vibe.ts:18) | ACP | acp-json-rpc |
| amr | `vela` / VELA_BIN; packaged built-in first | `agent run` (amr.ts:680); default model from `VELA_DEFAULT_MODEL` (amr.ts:695) | ACP, resume through `session/load` (amr.ts:686) | acp-json-rpc |

- **ACP prompt:** `attachAcpSession` sends cwd, model, prompt, image paths (when `supportsImagePaths`), MCP servers and the resume id (when `resumesSessionViaAcpLoad`) over JSON-RPC on stdin/stdout (server.ts:16568-16606). The handshake details were not traced (agent-protocol/acp/).
- **MCP injection** (`externalMcpInjection`):
  - `claude-mcp-json` (claude, codebuddy) writes `<cwd>/.mcp.json`, only when the cwd is a managed project, and deletes a stale file when there are no servers (server.ts:14146-14184).
  - `acp-merge` adds the servers to the ACP `mcpServers` list (server.ts:14186-14192).
  - `opencode-env-content` / `mimo-env-content` set env `OPENCODE_CONFIG_CONTENT` / `MIMOCODE_CONFIG_CONTENT` (server.ts:15301-15338).
- **Argv prompt budget:** `AGENT_PROMPT_TOO_LARGE` when the UTF-8 bytes exceed `max(maxPromptArgBytes, 120_000)` on POSIX, or maxPromptArgBytes on win32 (prompt-budget.ts:31-59). The Windows command-line checks have a limit of 32_767 − 256 (prompt-budget.ts:128-176, 217+). All are run at server.ts:14211-14223 and 14597-14642.
- **Prompt file:** `mkdtemp(os.tmpdir()/od-<id>-<runId>-)/prompt.md` with mode 0o600, removed after the run (prompt-file.ts:11-28; server.ts:14433-14436).

###### Binary resolution

- **Order** (executables.ts:401-449): `*_BIN` override (configured env first, then process env, executables.ts:199-201) → packaged built-in (amr and byok-opencode only, needs `OD_RESOURCE_ROOT`) → PATH match for `bin` then each fallback → Codex.app bundle (darwin; `/Applications` and `~/Applications`, executables.ts:344-359).
- **Search dirs:** PATH plus well-known toolchain dirs (cached 5000 ms; home is `OD_AGENT_HOME` or the sandbox home, executables.ts:42-113). Win32 tries each PATHEXT extension (default `.EXE;.CMD;.BAT`, executables.ts:138-157).
- **Skips:** copilot moves the VS Code bootstrap copy to the end (executables.ts:204-214). Paths remembered as unusable are skipped (executables.ts:384-399).
- **Codex native swap:** walks up from the wrapper to find `node_modules/@openai/codex-*/vendor/<triple>/codex/codex[.exe]` and adds `vendor/<triple>/path` to PATH (launch.ts:89-165).
- **Not found:** fails with `AGENT_UNAVAILABLE` (retryable) (server.ts:15072-15083).

###### Env construction (in order)

1. `createAgentRuntimeEnv` (server.ts:1863-1941):
   - starts from `process.env` and sets `OD_DATA_DIR`, `OD_DAEMON_URL` and `OD_NODE_BIN`
   - applies the sandbox env, then the sidecar `inheritedEnvironment(baseEnv)` (sidecar/index.ts:36; contents not traced)
   - **deletes every key matching `OD_API_TOKEN` (any case)**
   - win32: resets PATHEXT when it lacks .exe
   - sandbox: merges loopback into NO_PROXY
   - puts the node bin dir first in PATH
   - sets `OD_TOOL_TOKEN` when there is a grant, otherwise deletes it
2. Spread over that: `def.env` and the browser-use vars `OD_BROWSER_USE_*` (server.ts:15084-15099).
3. `spawnEnvForAgent` (runtimes/env.ts:106-228): `mergeProxyAwareEnv(platform, systemProxy, base, configured)`, so later sources win, Settings env beats inherited env, and proxy keys are folded into HTTP_PROXY/HTTPS_PROXY/ALL_PROXY/NO_PROXY (lowercase twins kept on POSIX) with `NODE_USE_ENV_PROXY=1` added when a proxy is set (platform/proxy-env.ts:79-110).
   - **System proxy source:** darwin `scutil --proxy`, win32 `reg query …Internet Settings` (2000 ms timeout), linux none (proxy-env.ts:31-38, 368-411).
   - **Configured env** is `appConfig.agentCliEnv[id]` (byok-opencode reads the `opencode` entry) plus `OD_DATA_DIR` (app-config.ts:403-411; server.ts:2011-2018, 12676-12684).
   - **Per agent, fill only when missing:**
     - claude: `CLAUDE_CODE_ENABLE_TODO_TOOLS=1`
     - codex: `CODEX_HOME=~/.codex`
     - opencode and byok-opencode: strip `OPENCODE`, `OPENCODE_PID`, `OPENCODE_RUN_ID` and `OPENCODE_SERVER_PASSWORD`; set `OPENCODE_DISABLE_PROJECT_CONFIG=true`
     - mimo: the same with the `MIMOCODE*` names
     - amr: endpoint binding plus credential assert, `HOME`, `AMR_CLIENT_SOURCE=open_design`, `OPENCODE_ENABLE_EXA=1`, `VELA_ENABLE_PARALLEL_MCP=1`, `OPENCODE_TEST_HOME=<OD_DATA_DIR>/amr/opencode-home`, `VELA_OPENCODE_BIN`
     - (env.ts:121-226)
   - **Last step:** reapply the sandbox env; on win32 fill USERPROFILE, LOCALAPPDATA, APPDATA, TEMP and TMP (env.ts:341-384).
4. Spawn-time spread (server.ts:15232-15298): mmd route env (claude), media env, BYOK provider env, the AMR trace env, `OD_TASK_INPUT_DIR`. Then `applyAgentLaunchEnv` builds PATH as dirname(execPath) + launch dirs first, then the existing PATH, then the toolchain dirs, de-duplicated case-insensitively on win32 (launch.ts:40-87).

###### Process, stdio, cwd

- **Call:** `spawnAgentProcess` (runtimes/agent-process.ts:276-315) uses `spawn(command, args, {env, stdio:[stdin,'pipe','pipe'], cwd, shell:false, detached: platform!=='win32', windowsVerbatimArguments})`. The process group id is the child pid (POSIX only).
- **Process record:** written to `<OD_DATA_DIR>/runs/<runId>/agent-process-<pid>.json` with schemaVersion 1 (agent-process.ts:44-48, 138-155; server.ts:15410) and used by the leftover reaper (term 2_000 ms, kill 1_000 ms, agent-process.ts:470-480).
- **Stdin:**
  - `pipe` when promptViaStdin, ACP, dsh or codex-app-server; otherwise `ignore` (server.ts:15225-15231).
  - A plain-text stdin prompt (promptViaStdin and not pi-rpc, not dsh, not stream-json) is written to `<runDir>/agent-stdin-<uuid>.prompt` (mode 0o600, flag wx), opened read-only and passed as the stdin fd, then deleted after spawn (agent-process.ts:94-121; chat-run-lifecycle.ts:228-252).
  - stream-json writes `{"type":"user","message":{"role":"user","content":[{"type":"text","text":…}]}}\n` and keeps stdin open (run-steering.ts:95-103; server.ts:17983-18008). It closes on a terminal `turn_end` or `usage` event whose stopReason is not `tool_use` (chat-run-lifecycle.ts:114-148).
- **cwd:** `ensureProject(PROJECTS_DIR, projectId)` or else `PROJECT_ROOT` (server.ts:11863-11882, 12341).
- **Windows shim:** a `.bat`/`.cmd` target runs as `%ComSpec% /d /s /c "<quoted>"` with windowsVerbatimArguments (platform/command.ts:45-90). Quoting doubles `"` and turns `%` into `"^%"`.

###### Timeouts (ms) and overrides

The cap for every timeout is 86_400_000. An empty env value reads as 0 for the `Number.isFinite` checks, which disables that timer.

| what | default | override | ref |
|---|---|---|---|
| spawn | none (spawn is synchronous) | – | agent-process.ts:285 |
| first output | 0 (off); amr 120_000 | `OD_CHAT_RUN_FIRST_OUTPUT_TIMEOUT_MS` | chat-run-lifecycle.ts:2,38-48; amr.ts:704 |
| inactivity | 600_000; amr and copilot 1_800_000 | `OD_CHAT_RUN_INACTIVITY_TIMEOUT_MS` | chat-run-lifecycle.ts:1,26-36 |
| quiet period after an artifact is registered | 60_000 (replaces inactivity) | `OD_CHAT_RUN_ARTIFACT_QUIET_PERIOD_MS` | chat-run-lifecycle.ts:4,50-65 |
| ACP stage gap | 600_000, or the def inactivity value; ≤0 turns it off | `OD_ACP_STAGE_TIMEOUT_MS` | acp/constants.ts:25; chat-run-lifecycle.ts:203-213 |
| total run | none found | – | not traced further |
| watchdog kill | SIGTERM now, SIGTERM again at +3_000, SIGKILL at +6_000 | `OD_CHAT_RUN_INACTIVITY_KILL_GRACE_MS` (>0) | server.ts:14730-14843 |
| cancel | SIGTERM to the group, 3_000 ms grace, then SIGKILL, then a 500 ms wait | `OD_CHAT_RUN_CANCEL_GRACE_MS` (or `…SHUTDOWN_GRACE_MS`), `OD_CHAT_RUN_CANCEL_FORCE_WAIT_MS` | runs.ts:2136-2183, 2250-2310, 2497-2550 |
| ACP or pi cancel | abort, then a graceful wait of 3_000 ms before the tree kill | `PI_ABORT_GRACE_MS` | runs.ts:2516-2535 |
| pi graceful shutdown | 5_000 | `PI_GRACEFUL_SHUTDOWN_MS` | pi-rpc/session.ts:414 |
| daemon shutdown | 3_000 | `OD_CHAT_RUN_SHUTDOWN_GRACE_MS` | chat-run-lifecycle.ts:197-201 |
| tool token TTL | max(900_000, inactivity + 900_000) | – | tool-tokens.ts:3-14 |

- **Signals:** POSIX sends `kill(-pgid)`. Win32 and runs without a pgid list the process tree and stop each pid (runs.ts:2148-2167, 2318-2344).
- **Stall error:** `AGENT_EXECUTION_FAILED`, retryable; `run.terminalTrigger` is `first_output_deadline` or `inactivity_watchdog` (server.ts:14896-14913).

###### Session resume

- **Storage:** table `agent_sessions` with columns `conversation_id`, `agent_id`, `session_id`, `stable_prompt_hash`, `stable_prompt_sections`, `model`, `cwd`, `last_message_id`, `last_input_tokens` and `updated_at`; primary key (conversation_id, agent_id); cascades from `conversations` (db.ts:217-244, 2784-2860).
- **Who resumes:**
  - resumesSessionViaCli: claude, codebuddy, codex, opencode
  - profile stdio: deepseek-harness
  - also pi-rpc and resumesSessionViaAcpLoad (amr) (server.ts:12660-12663)
  - ids captured from the stream: codex, opencode, deepseek-harness
- **Resume is refused when** (agent-session-resume.ts:191-260):
  - `model_changed`
  - `cwd_changed`
  - `missing_cursor`
  - `conversation_advanced` (another assistant message is now the latest)
- **New sessions:** each one gets `newSessionId = randomUUID()`, which only claude and codebuddy use (`--session-id`).
- **When the row is written:** upsert once after delivery; the captured id is used for capturing agents (server.ts:14644-14700).
- **Resume-failure detectors** (agent-session-resume.ts:433-528), which drive a reseed:
  - claude: stderr patterns, or a `result` event with is_error, 0 turns and 0 api ms
  - codex: `no rollout found for thread id`, `thread/resume failed`
  - opencode: `session not found`, `NotFoundError`
  - dsh: `DSH_PROFILE_RESUME_(REJECTED|MISMATCH)`
  - amr: `"kind":"resume_failed"`

###### Pre-spawn failures (code: cause)

- `AGENT_UNAVAILABLE`: unknown id, no bin, or binary not resolved (server.ts:11766-11773, 15072).
- `BYOK_PROVIDER_REQUIRED`: byok-opencode with no provider (11780-11785).
- `AGENT_RUNTIME_DEF_INVALID`: bad def timeout (11805-11813).
- `BAD_REQUEST`: empty message, or a sandbox-imported project (11816-11820, 11878).
- `AGENT_PROMPT_TOO_LARGE`: one of the three budget checks above.
- `AMR_AUTH_REQUIRED`: sign-in changed or logged out (12793, 14320, 14355, 15358).
- `AMR_MODEL_UNAVAILABLE`: empty catalog (server.ts:2887-2893, 14367).
- `AGENT_EXECUTION_FAILED` with failureDetail `cli_version_incompatible`: the Codex default-model preflight (14479-14520).
- **Model:** an unknown model is not an error. It is sanitized or falls back to the configured or default model (12709-12738).
- **Auth probes:** `authProbe` (claude `auth status`, codex `login status`, cursor-agent `status`, 5000 ms) runs only in detection and connection tests (runtimes/detection.ts, connectionTest.ts), not before a run.
- **Capability probe:** `ensureDetectedRuntimeCapabilities` runs the `--help` capability probe before buildArgs (server.ts:14561); its timeout was not traced.
- **Child `error` event** after spawn: `AGENT_EXECUTION_FAILED` with err.message (server.ts:16965-16977).

##### Agent output, run writes, failure and cancel

Paths are relative to `vendor/open-design/apps/daemon/src`; `contracts:` means `vendor/open-design/packages/contracts/src`. Abbreviations: `runs` = `runtimes/runs.ts`, `msgs` = `runtimes/chat-run-messages.ts`, `life` = `runtimes/chat-run-lifecycle.ts`.

###### Event envelope, wire and replay

- `emit` (runs:1502-1541): record `{id,event,data,timestamp}`, id counts from 1; in-memory ring of 2000 (runs:733, 1518-1519); first `start` sets `startedAt`; `state.json` saved on `start`/`error`/`end`; line appended to `events.jsonl`; fan-out to SSE clients. While a terminal verdict is pending, every event except `diagnostic` is dropped (runs:1508).
- Wire (server.ts:3104-3161): `id:`/`event:`/`data: <JSON>`, headers `text/event-stream`, `no-cache, no-transform`, `X-Accel-Buffering: no`; comment `: keepalive` every 25000 ms (server.ts:1861).
- `GET /api/runs/:id/events` (routes/runs.ts:3271-3283; runs:1954-2096): cursor = `Last-Event-ID` or `?after`; if older than the ring, replays `events.jsonl` with a contiguous-id check while buffering live events; a replay fault only ends the connection. A terminal run with nothing new resends its last record, then closes.
- Memory TTL after terminal is 30 min (runs:734, 1374-1384); server passes no override (server.ts:8417-8421). Test/dev replay: `OD_REPLAY_EVENTS`, `OD_REPLAY_DIR` (+`.selected`), `OD_REPLAY_SPEED`, `OD_REPLAY_MAX_GAP_MS` (runs:1856-1952).

| SSE event | data | emitter |
|---|---|---|
| `start` | `runId, agentId, bin, streamFormat, projectId, cwd, model, reasoning, serviceTier, toolTokenExpiresAt` (+`strategyTask`) | server.ts:15165-15176, 8436-8439 |
| `agent` | `{type,...}`, below | parsers + daemon |
| `stdout` | `{chunk}`, plain format only | server.ts:16900-16924 |
| `stderr` | `{chunk}` after visibility filter; 2000-char tail kept | server.ts:15210-15221, 16929-16932 |
| `error` | `{message, error: compat ApiError(code,message,init)}`; `stderrTail` may be added (20 lines, 4 KiB) | server.ts:2838-2840, 13524; run-diagnostics.ts:106-107, 565 |
| `end` | `code, signal, status, terminalAt, resumable, endedWithUnfinishedWork, failureCategory, failureDetail, failureAction, retryable`; optional `mediaTaskFailures, artifactCount, artifactPaths, deliverableSyntaxRepair, deliverableSyntaxValidation, strategyTask` | runs:1713-1740 |
| `diagnostic` | `{type,...}`: `runtime_close`, `termination_failed`, resume/retry/syntax/continuation notes | server.ts:13831, 17159, 17694, 17905; runs:2376-2386 |
| `run_retry_attempted`, `run_retry_finished`, `run_resume_attempted`, `steering_message` | retry/resume facts; steer `{runId,length,at}` | server.ts:13939, 13977, 13731; runs:1462, 2480 |
| `pipeline_stage_*`, `genui_*`, `pipeline_stage_failed` | plugin pipeline, event name = `evt.kind` | server.ts:11508-11513, 11562 |

The typed union (contracts:sse/chat.ts:511-519) omits several of these. `agent` payload types are at contracts:sse/chat.ts:172-447.

###### Parsers and the `agent` sub-types

| streamFormat (runtime defs) | parser | `agent` types / notes |
|---|---|---|
| `claude-stream-json` (claude, codebuddy, amp) | runtimes/claude-stream.ts | `status` (729-742, 997), `thinking_tokens` 769, `request_usage` 804, `text_delta`/`thinking_delta` 549-573, `thinking_start` 1015, `tool_use` 336, 474-490, `tool_input_delta/target/progress` 1054-1119, `tool_result` 880-892, `turn_end` 257, `usage` 898-916 (`isError`), `error` 866-872 and 931-945 (`terminal:true`, code `AGENT_PROMPT_TOO_LARGE` / subtype / `result_error`), `raw` 697, 711, `fabricated_role_marker` 569-571 |
| `json-event-stream`: opencode (opencode, byok-opencode, mimo), codex, cursor-agent, antigravity; gemini and kimi branches also exist | runtimes/json-event-stream.ts:1495-1564 | `status, text_delta, thinking_delta, tool_use, tool_result, tool_in_flight, usage, error`; unknown or bad line -> `raw` (1516, 1529); Codex emits one error per parser, reconnect notices become `status agent_reconnecting` (1164-1195) |
| `qoder-stream-json` | runtimes/qoder-stream.ts:76-175 | status, text/thinking, usage, error, raw; `is_error` result -> `usage` then `error` (142-158) |
| `copilot-stream-json` | copilot-stream.ts:33-132 | status, text/thinking delta, tool_use, tool_result, usage (`stopReason` completed/error), raw |
| `acp-json-rpc` (amr, devin, hermes, kilo, kimi, kiro, reasonix, trae-cli, vibe) | agent-protocol/acp/session.ts | status, text/thinking, tool_use, tool_result, tool_in_flight, usage, diagnostic; separate `error` channel |
| `pi-rpc`; `dsh-profile-jsonl` | agent-protocol/pi-rpc/{events,session}.ts; agent-protocol/dsh-profile/session.ts | status, text/thinking (incl. `thinking_end`), tool_use, tool_result, usage, error |
| Codex app-server | agent-protocol/codex-app-server/{session,normalize}.ts (defs/codex.ts:628) | frame mapping not traced |
| `plain` (aider, atomcode, deepseek, grok-build, qwen) | none; raw stdout | `stdout` events |

- Dispatch: server.ts:16307-16925. json/qoder/pi/dsh/codex-app use `sendAgentEvent` (16201-16297): parser `error` becomes SSE `error`, `status.sessionId` captured. Claude, Copilot and ACP have own wrappers ending in `emitAgentEvent` (16145-16199: panel-grammar strip, tool timing, TodoWrite/truncation capture, tool-loop guard).
- Text filters (server.ts:15878-16024) strip title / next-steps / artifact-focus markers and role markers; daemon adds agent types `conversation_title, next_steps, artifact_focus` (15894-15950), `done_key` (15189), `tool_loop` (16132), `artifact` (17501), `live_artifact[_refresh]` (1633-1670), `diagnostic`. Which formats pass through which filter: not fully traced.
- `send()` (server.ts:13377-13527) runs the OD Next protocol rewrite, collects `askUserScanText` (256 KiB, 2046), checks the done marker, persists to the message, then emits. Direct `runs.emit` calls skip message persistence.
- Event size budget 64 KiB JSON / 16 KiB string (runtimes/run-event-payload-budget.ts:50-53).

###### Who writes the assistant message (daemon and web both)

| when | writer and effect |
|---|---|
| `POST /api/runs` | daemon seeds the user message (routes/runs.ts:2316-2329) and claims the assistant row (services/internal-run-service.ts:143-193; msgs:762-880): empty content/events, `run_id`, `run_status`, `started_at`; rebinding clears events and batches; refusal `active`/`scope` drops the run |
| during | msgs:240-330: deltas coalesce, flush at 250 ms or 64 KiB, any non-delta flushes at once -> `message_event_batches` (db.ts:3717-3750). Mapping msgs:446-737: `start`->status `starting`, `stdout`->text, `error`->status `error`; `stderr`, `diagnostic` events, `tool_input_*` and transient ACP labels (515-521) are not stored |
| same-run retry | second `start` drops trailing text/thinking (msgs:224-238; db.ts:3797) |
| terminal | `finishRun` -> finalize (server.ts:11717-11721): merge batches into `events_json`, append marker-stripped text to `content`, delete batches (db.ts:3752-3773); failure fields merged into the error status event (msgs:373-437) |
| after `wait` | `run_status`, `ended_at` (only if queued/running), `cancel_origin` (plugins/share-helpers.ts:261-292; routes/runs.ts:2884; server.ts:17917; routines 18615-18630) |
| success | `produced_files_json` only if NULL, max 64, newest first (runtimes/run-produced-files.ts:126-152; server.ts:12505); late media file prepended (231-289) |
| web | `PUT /api/projects/:id/conversations/:cid/messages/:mid` (routes/project/conversations.ts:695-749; web `state/projects.ts:1558`), guarded by `mergeMessageWriteForDaemonBacked` (461-620); `upsertMessage` keeps daemon events/content while batches exist or the run is non-terminal (db.ts:3321-3339); `telemetryFinalized` stamps `telemetry_finalized_at` |

###### Tables written

| table | columns / writers |
|---|---|
| `messages` | db.ts:246-270 plus ALTERs 483-540 (`run_id, run_status, last_run_event_id, comment_attachments_json, forked_into_json, cancel_origin`, ...) |
| `message_event_batches` | `id, message_id, events_json, created_at` (db.ts:279-288) |
| `agent_sessions` | PK `(conversation_id, agent_id)`; `session_id, stable_prompt_hash, stable_prompt_sections, model, cwd, last_message_id, last_input_tokens, updated_at` (db.ts:217-244, 2784-2835). Upsert: success (server.ts:14650-14715, 17538-17588, 17804), resumable failure (14061-14073), post-tool retry (13920), canceled profile-stdio (16952). Delete: db.ts:3015; server.ts:13872, 16543, 17146 |
| `strategy_task_executions`, `strategy_task_runs` | strategies/task-store.ts:241-320. Lifecycle on start/end/resume (server.ts:8430-8440). Terminal reconcile: canceled->`canceled`, failed->`completed` with `deliverable_valid=0` (task-store.ts:809-855) |
| `strategy_task_intent_resolution`, `strategy_task_run_write_evidence` | strategies/od-next/intent-resolution-store.ts:25-45 |
| `chat_artifact_blobs`, `chat_artifact_snapshots`, `message_artifacts`, `workspace_artifacts` | chat-artifacts/store.ts:145-223; capture on success (server.ts:12487-12556) |
| `amr_terminal_report_outbox` | agent `amr` only (storage/amr-terminal-report-outbox.ts:66, 81; server.ts:8484) |

###### Files written (`<data>` = `RUNTIME_DATA_DIR`)

- `<data>/runs/<id>/state.json`: schemaVersion 1, fields at runs:567-681; atomic `<path>.<pid>.<uuid>.tmp` + rename, mode 0600 (554-565). Saved at create, start/error/end, terminal (twice, before `end`), steer, resume, delivery/validation updates (1142-1372). `drop()` deletes it (2623).
- `events.jsonl` in the same folder: append stream, closed after `end`, never reopened (runs:1473-1500, 1745-1766).
- Same folder: `agent-process-<pid>.json` (`schemaVersion, runId, pid, processGroupId, spawnedAtMs, spawnReturnedAtMs, launchPath, ownerPid, ownerStartedAtMs`; a failed write kills the child) and staged `agent-stdin-<uuid>.prompt`, 0600 (runtimes/agent-process.ts:44-48, 94-97, 184-216). Antigravity log `<tmpdir>/od-agy-<runId>.log`, removed at close (server.ts:14429-14432, 17959).
- Project files: the agent writes into its cwd. Daemon snapshots before spawn and diffs at end (server.ts:12348-12452): sha1 up to 1 MiB, skips dot dirs and `node_modules, dist, build, .next, .cache, .turbo` etc, caps 5000 (run-artifact-fs.ts:124-187). Two open runs on one cwd -> tool-stream counts instead (533-548). Failed/canceled runs resolve this through `onFinalize` (server.ts:12620-12627). `runtimes/run-artifacts.ts` only classifies events for analytics.
- Sidecar `<file>.artifact.json` (projects.ts:965-967). At close, any status, not awaited: each touched `.html/.htm` (mtime + 1000 ms >= start) lacking one gets an inferred manifest with `metadata.inferred/reconciled` (server.ts:17420-17445; projects.ts:43, 61-64, 969-1025).
- Plain success only: up to 50 `<artifact>` blocks from stdout become project files plus sidecars under unique names (server.ts:17446-17531; runtimes/plain-stream.ts:42-44, 76-185); `writeProjectFile` may reject a regressed stub (projects.ts:864-962).
- Success also: AI HTML versions under `<projects>/<id>/.file-versions/` (project-file-versions.ts:15, 96; server.ts:12557-12616); prototype `metadata.entryFile` may be set (17651-17667); chat-artifact blobs (store root server.ts:1465, layout not traced).
- Telemetry receipts: `state.json` keys `terminalLifecycle, telemetryDelivery, analyticsRecovery, langfuseCompletedAt` (runs:1230-1348); `<data>/task-telemetry-receipts/<sha256(taskExecutionId)>.json` (observability/task-telemetry-receipt.ts:16-30); fallback report after 15000 ms (server.ts:2042, 8595-8638). Run notices are memory only, cap 200 (runtimes/run-notices.ts:68-100).

###### Success / failure decision (child `close`, server.ts:16979-17964), in order

1. Ignore a superseded attempt or watchdog-retried one (16985-16992), or a pending finish (16996).
2. Failed native resume: clear session, auto-reseed once with full transcript, else fail (17109-17178).
3. ACP fatal error, then parser stream error, seen before cancel -> `failed`, even if cancel was requested later (17179-17187; code 0 becomes 1).
4. Non-zero exit auth/AMR checks -> `AGENT_AUTH_REQUIRED` etc (17188-17214).
5. Empty output: exit 0 with no `text_delta`/`artifact` for qoder, pi, dsh, codex app-server, json-event-stream (16475-16872, 15803-15806, 17218-17231); other formats only when stdout was empty or an auth message (17257-17303).
6. `classifyChatRunCloseStatus` (life:67-101): cancel->canceled; code 0; ACP clean completion with SIGTERM, exit 130 or daemon-requested shutdown; artifact-quiet kill; non-zero (non-null) code with an artifact written; `turnCompletedCleanly`; else failed.
7. Failed: error text from Claude diagnosis, service classifier, OpenCode log, or rewrite; may emit no `error` at all (17343-17412).
8. Succeeded: deliverable/syntax check, chat artifacts, HTML versions, session save, OD Next continuation (17589-17891), then `finishWithRetryDecision` (13787-14101).

- Pitfall: an empty reply that is not retried is **converted to `succeeded`** with diagnostic `empty_reply_ended_normally` (13985-14001). Auth variants pass no empty-reply payload and stay failed.
- Claude `result` closes stdin unless `stopReason` is `tool_use`; `isError` withholds `turnCompletedCleanly` (life:114-148).
- Other failures: `AGENT_UNAVAILABLE` (15072-15080), spawn throw (15501-15514), stdin error other than EPIPE/EOF (15479-15493), child `error` (16965-16977), starter rejection (runs:1949-1951). Guards `ROLE_MARKER_HALLUCINATION`, `TOOL_LOOP_DETECTED` send error then SIGTERM (16043-16113). Critique orchestrator path finishes separately (15733-15775).
- `errorCode`: last `error` event wins (runs:687-693, 1509-1513); fallback `AGENT_SIGNAL_<sig>`, `AGENT_EXIT_<n>`, `AGENT_TERMINATED_UNKNOWN` (run-result.ts:31-49).
- Retry (same run id, back to `queued`, old process tree must be quiescent; server.ts:13584-13686): max 1; needs retryable transient failure and no visible output, tool call, artifact write or cancel; backoff 500 ms (rate limit 1000), x2, cap 8000, jitter in upper half (run-retry-policy.ts:14-57, 176-286). Post-tool native-session continue is a separate path, delay 0 (113-162).
- `resumable` = failed, CLI session resume, live session id, committed tool/artifact work, and retryable stream/5xx/network/demand/routing or inactivity failure (server.ts:14027-14039; run-failure-classification.ts:872-895).
- `endedWithUnfinishedWork` = truncated, or (succeeded + media failure), or unfinished todos unless done marker or question form on success (runs:1660-1704; server.ts:2064-2074).
- Terminal order (`commitFinish`, runs:1638-1771): `beforeFinish`, set fields, persist, `onTerminal`, `onFinalize`, persist, emit `end`, close clients/waiters/log. First claim wins; later ones counted duplicate/late (1774-1818).

###### Watchdogs

- Inactivity 600000 ms; `OD_CHAT_RUN_INACTIVITY_TIMEOUT_MS` (0 off, max 24 h) beats the def (amr, copilot 30 min). First output 0 = off, `OD_CHAT_RUN_FIRST_OUTPUT_TIMEOUT_MS` (amr 120000), armed only by ACP `waiting_for_first_output` (life:1-56; defs/amr.ts:699-704; defs/copilot.ts:79; server.ts:16635).
- A stall sends `error` (`AGENT_EXECUTION_FAILED`, or an OpenCode log code), sets `terminalTrigger` `inactivity_watchdog` / `first_output_deadline`, runs the retry decision as `failed`, then signals the child (server.ts:14845-14937).
- After a live artifact registers, quiet period 60000 ms (`OD_CHAT_RUN_ARTIFACT_QUIET_PERIOD_MS`) ends the run as success. Kill grace `OD_CHAT_RUN_INACTIVITY_KILL_GRACE_MS` 3000: SIGTERM now and at 1x, SIGKILL at 2x (server.ts:14730-14937). ACP: `OD_ACP_STAGE_TIMEOUT_MS` (life:203-213).

###### Cancel, steer, shutdown, restart

1. `POST /api/runs/:id/cancel` (routes/runs.ts:3340-3405): cancel the strategy task first (3 tries, 409 `STRATEGY_TASK_CANCEL_CONFLICT`), target its active run, await, reply `{ok:true,run}`.
2. `cancel` (runs:2497-2549): set flags (`user_stop`), drop retry timer; no child -> finish `canceled`/`SIGTERM`. ACP/pi: `abort()`, wait `PI_ABORT_GRACE_MS` 3000. Others: close stdin.
3. Process group SIGTERM, wait `OD_CHAT_RUN_CANCEL_GRACE_MS` (else shutdown grace, 3000), SIGKILL, wait `OD_CHAT_RUN_CANCEL_FORCE_WAIT_MS` 500; 25 ms polling; survivors -> `termination_failed` (runs:2136-2183, 2224-2412). Windows walks process snapshots.
4. `end` waits for termination; the `close` handler can claim the verdict first, so `code`/`signal` (and even status, step 3 above) come from it.
- Steer `POST /api/runs/:id/steer` (routes/runs.ts:3415-3498): `{text}`; 409 `RUN_STEERING_UNSUPPORTED` / `RUN_STEERING_CLOSED`; only `promptInputFormat: 'stream-json'` (claude, codebuddy). Writes `{"type":"user","message":{"role":"user","content":[{"type":"text","text":...}]}}\n` to open stdin (runtimes/run-steering.ts:76-129; runs:2460-2488; server.ts:17983-18007), emits `steering_message`, then route saves a user message.
- Shutdown: SIGINT/SIGTERM (daemon-startup.ts:176-185; second signal exits) -> server.ts:18811-18831 -> `shutdownActive` (runs:2551-2581): origin `daemon_shutdown`, grace `OD_CHAT_RUN_SHUTDOWN_GRACE_MS` 3000 (life:197-201), kill wait 500, finish `canceled`.
- Boot: reap leftover agents only after owner/pid identity checks, delete stale staged prompts (server.ts:3266; runtimes/agent-process.ts:348-398, 505-553). Reconcile, not awaited (server.ts:8681-8709): non-terminal state -> `canceled`, `cancelOrigin daemon_shutdown`, `errorCode DAEMON_RESTARTED`, trigger and recovery reason `daemon_restart`, time = last activity (runtimes/run-restart-recovery.ts:40-89); queued/running messages take run status, else `failed`; restart-canceled rows get no status event, so batches stay unfolded (runtimes/run-terminal-reconciliation.ts:300-348, 375-503). Hydration synthesizes `end` (older failed records also `error`) in memory only (runs:845-949).
- Idempotency: same `clientRequestId` reuses the run, different fingerprint conflicts (runs:1151-1175).

###### Feedback, AG-UI, result package

- `POST /api/runs/:id/feedback` (routes/chat.ts:112-189): body `rating` positive|negative, `reasonCodes` (allowlist 47-61), `hasCustomReason, customReason`; 400 `INVALID_RUN_ID, INVALID_FEEDBACK_CONTEXT` (caller sent project/conversation/message id), `INVALID_RATING`; 404; write auth; 202 `accepted` | `skipped_consent` | `skipped_no_sink` (server.ts:8711-8720; langfuse-bridge.ts:1889-1948). Writes no message row; may queue evidence.
- `GET /api/runs/:id/agui` (routes/runs.ts:3285-3338): ring only, no journal; passes only kinds at 758-770 via `@open-design/agui-adapter`, so of daemon events only `end`, pipeline and genui names match (`start`, `agent`, `error` are filtered). Adapter mapping not traced.
- `GET /api/runs/:id/result-package` (routes/runs.ts:3112-3212): resolves strategy `terminalRunId ?? latestRunId`; schema `open-design.run-result-package.v1` with `run, strategyTask?, workspace, events.logPath, project{id,name,fileCount}, artifacts[]` from project files having manifests; 409 invalid task/skill state, 500 `WORKSPACE_ENUMERATION_FAILED`.

Not traced: failure classifier rules, Codex app-server and ACP/pi internals, manifest validation schema, analytics/Langfuse replay detail, revoked-workspace cancel (server.ts:8516-8545) beyond its call.

#### Remaining run cards

A proposal; the lead decides. Each stays behind `SPEKIN_ENGINE_RUNS=rust` (default daemon) until a parity scenario compares both servers' event streams and written files for the same mock run.

1. **One writer for a run.** Rust creates the run, spawns the mock claude, parses its stream-json, and writes the run folder, messages and event batches; legacy prompt path only; no skills or design system.
2. **Cancel, failure, watchdogs, restart recovery** for that one agent.
3. **Prompt parity:** the legacy composer with golden tests, then the OD Next bundle (the default composer, so nothing becomes default before it).
4. **Files and artifacts** written at the end of a run, session resume, steering, retries.
5. **Further agents**, one stream format at a time; Codex's app-server protocol on its own card.

### OD-B9: one writer for a run (4 Dec 2026)

**Continue prompt:**

```text
Repo github.com/yravg/Spekin, branch od-b9-run-start. Read AGENTS.md, then docs/handoff/real-app.md
sections OD-B8 and OD-B9. Rust starts a plain project's first turn behind SPEKIN_ENGINE_RUNS=rust
(default daemon). Next: run card 3 (the composed prompt, golden-tested against the daemon) so a run
Rust starts tells a real agent what the daemon tells it. Checks that must pass: npm run gate,
npm run gate:od:fixture, cargo test -p spekin-server --release, cargo clippy --release --all-targets
-- -D warnings, node tools/parity/run-start-golden.mjs, node tools/parity/claude-stream-golden.mjs,
SPEKIN_ENGINE_RUNS=rust and =daemon node tools/e2e/live/od-b9.mjs (ports 5411/9411/9412). Never use
ports 5173, 8787, 8790, 8791.
```

Run card 1 of [Remaining run cards](#remaining-run-cards), behind `SPEKIN_ENGINE_RUNS=rust` (default `daemon`: with the default nothing changes). The largest piece that is honestly at parity was built; the rest stays with the daemon and is listed below as cards.

#### What was built

| Piece | Where |
|---|---|
| Run start, `POST /od/api/runs`: eligibility, the 202 answer, the two messages and the submission, the run folder (`state.json` in the daemon's key order, `events.jsonl`), the claude spawn (argv, env, stdin frame, process group), SSE while it works, finalize and settle | `crates/spekin-server/src/runs/start.rs` |
| A run in memory: frames, journal, ring of 2000, broadcast to SSE readers, kept 30 minutes after it ends | `runs/live.rs` |
| What is stored: the persisted form of each event, batches flushed after 250 ms or 64 KiB (any other event at once), finalize (batches merged into `events_json`, marker-stripped text appended, batches deleted) | `runs/persist.rs` |
| claude's stream-json parser, ported from the daemon with the compiled daemon as oracle (912 golden cases) | `runs/claude_stream/`, `tools/parity/claude-stream-golden.mjs`, `runs/golden/claude_stream.json` |
| JSON with JavaScript's key order and number text, so the files and events are byte-equal | `runs/js.rs` |
| Stop of a run Rust owns, `POST /od/api/runs/:id/cancel` (TERM to the process group, KILL after 3 s) | `start.rs` `cancel` |
| Status, events and list of a run Rust owns (live), and `served-run`/`served-runs` answer for them | `runs/mod.rs`, `start.rs` `status_of`, `events` |
| `POST /od/api/spekin/served-run-start`: whether Rust takes this body, and why not | `start.rs` `served_start` |
| Web proxy: with `SPEKIN_ENGINE_RUNS=rust` a start is read, offered to Rust, else forwarded to the daemon unchanged; a stop is offered to Rust first | `apps/web/od-app/run-starts.ts`, `engine-routes.ts` (`runCancel`), `vite-od.ts`, `vite.config.ts`; tests `apps/web/src/od-run-starts.test.ts` |
| The switch in `npm run app`: `SPEKIN_ENGINE_RUNS=daemon\|rust`; `rust` needs `SPEKIN_ENGINE_ROUTES=rust`, passes `SPEKIN_OD_ROOT` to the server and sets `OD_NEXT_STRATEGY_ROLLOUT=off` for the daemon | `tools/app/lib.mjs`, `run.mjs` (banner line "Runs"), `lib.test.mjs` |
| Parity scenario: the same mock run on both servers, everything compared | `tools/parity/run-start-golden.mjs` |
| Cargo integration test with a shell stand-in for claude | `crates/spekin-server/tests/run_start.rs` (3 tests) |
| Live proof | `tools/e2e/live/od-b9.mjs` |
| `serde_json` `float_roundtrip`: decimals read back to the same number JavaScript reads (it made od-b8 fail once: `checkerDurationMs` one unit off in the last place) | `crates/spekin-server/Cargo.toml` |

#### Which starts Rust takes, and which stay with the daemon

Rust takes a start only when all of these hold; every other start goes to the daemon unchanged (the proxy asks `served-run-start` first; asked directly, Rust answers 501 with the reason):

- `SPEKIN_ENGINE_RUNS=rust`, and the server shares the engine's database;
- the project has no skill, design system, pending prompt, metadata, custom instructions or plugin snapshot. **Spekin's own projects are made with `metadata.kind = prototype` and a pending prompt, so every run Spekin's Home or New project starts still goes to the daemon.** Rust takes plain projects (made through the engine API without metadata);
- the conversation is the project's, plain, design mode, with no message and no agent session yet (a first turn: resume is not ported);
- the body has only these fields, with plain values: `agentId` = claude, `projectId`, `conversationId`, `message`, `currentPrompt`, `userMessageId`, `assistantMessageId`, `clientRequestId`, `sessionMode` = design, `priorTranscript` empty, `model` null or default, `locale`, and null or empty `skillId`, `skillIds`, `designSystemId`, `submission`, `reasoning`, `serviceTier`, `attachments`, `commentAttachments`. Any other field (`systemPrompt`, research, …) is the daemon's;
- not a workspace request; no working Rust run in the conversation; the claude CLI is found (`CLAUDE_BIN`, else `claude`/`openclaude` on PATH).

The chat start (`/od/api/chat`) is not routed: it stays the daemon's.

#### What is compared, normalised and excluded

`node tools/parity/run-start-golden.mjs` starts a fresh daemon (rollout off) and, for the Rust side, the Rust server beside a second fresh daemon, creates the same plain project, runs the same turn with the mock claude and compares the 202 answer, the SSE frames, `events.jsonl`, `state.json` (with key order), the status answer, the message rows with their `events_json`, the submission, the batch count and the table counts. Two scenarios: an answer only (`[mock:md]`) and a run that writes `index.html`.

Normalised (ids and times only): UUIDs numbered by first appearance; the 16-hex done key; sha256 handles; the mock's `msg_` ids; times from 1e12; ISO times in text; clock durations (`durationMs`, `elapsedMs`, `firstTokenMs`, a status diagnostic's `…DurationMs` value); the temporary data path; the agent's process id. The status answer is compared as JSON values without key order (the Rust status body is a serde map, as in OD-B8); everything written to disk keeps its order and is compared with it.

Excluded until their card (37 fields, events or tables, each named in the script): the composed prompt's `promptTelemetry`, `promptCache` (run card 3); end-of-run files and artifacts: the `deliverable_syntax_validation` diagnostic, `deliverable*`, `artifactCount`, `artifactPaths`, `producedFiles`, `produced_files_json`, `message_artifacts`, `workspace_artifacts`, `chat_artifact_snapshots` (run card 4); `agent_sessions` (run card 4, resume); `requestFingerprint` (run card 4, dedupe); `toolTokenExpiresAt` (run card 4, Rust grants no tool token); `analyticsTelemetry`, `terminalLifecycle` and the status timing diagnostics measured from them (run card 6, telemetry).

#### Known differences and limits

- **The prompt.** Rust sends the agent `# User request\n\n<message>`; the daemon sends its composed legacy prompt (about 42 KB: system instructions, project context). The mock does not care; **a real claude started by Rust is told much less.** This is why the default stays `daemon` (run card 3).
- With `SPEKIN_ENGINE_RUNS=rust`, `npm run app` sets `OD_NEXT_STRATEGY_ROLLOUT=off`, so the daemon's own runs use the legacy composer too while the switch is on.
- Not written by Rust: `agent_sessions` (a second turn goes to the daemon, which starts a fresh agent session instead of resuming), `.file-versions`, artifact sidecars and rows, the deliverable check, the tool token (`OD_TOOL_TOKEN` is not set for the agent), request dedupe (`reused` is always false), telemetry.
- Failure: a CLI that exits non-zero ends the run `failed` with a generic error; the daemon's failure classification, retries, watchdogs and cancel timings are not ported (run card 2). OD-B18: done for claude, but for the post-tool continue (card 2b).
- The daemon does not know a run Rust started while Rust holds it: its own list, `active-count` and `run-notices` leave it out. Through the app, `/od/api/runs?projectId=` is answered by Rust and includes it.
- Stream: the title, thinking and artifact-focus strippers and the tool-loop guard of the daemon are not ported. From the parser port: a lone UTF-16 surrogate becomes U+FFFD; a TaskList `tool_result` without `content` and `Object.prototype` tool names make the daemon throw and Rust not; JSON nested over 5000 levels becomes a `raw` event; a request body nested over 128 levels is not taken.
- Signals go through the system `kill` command (the workspace forbids unsafe code); only macOS was run.

#### Status

`done, part open` (4 Dec 2026, branch `od-b9-run-start`). A plain project's first turn is started, streamed, stopped and written by Rust at parity with the daemon for the mock claude (2 of 2 scenarios equal after the listed normalisation). Open: run cards 2 to 6 below; the default stays `daemon`.

#### Evidence (macOS, Node 26.13.0)

- `npm run gate`: exit 0 (rules ok on 1,528 files; licences ok, 198 npm packages, 268 crates, 0 Python; design and fixtures in sync; 35 boards / 189 states; typecheck; Vitest 67 files / 738 tests; web build; Rust fmt, clippy, tests; contracts current).
- `npm run gate:od:fixture`: exit 0; all 11 required groups ported 100% (`agents`, `conversations`, `files`, `health`, `previews`, `projects`, the four agent computers, `runs`).
- `cargo test -p spekin-server --release`: exit 0, 247 passed, 0 failed (including `tests/run_start.rs` 3 of 3: a plain first turn run and written as the engine writes it, a failing CLI ending `failed`, six kinds of start left to the daemon with 501).
- `cargo clippy --release --all-targets -- -D warnings`: exit 0.
- Goldens against the compiled daemon: `usage` 503 cases, `timing` 430, `status` 135, `question-form` 1021, all exit 0 and the golden files unchanged; new `claude-stream` 912 cases (534 streams fed whole, line by line and cut at random points inside UTF-8, 314 tool timing stamps, 47 stored-event bounds, 17 storage serialisations), exit 0, and the Rust test replays all of them byte-equal (4 tests).
- `node tools/parity/run-start-golden.mjs`: exit 0, 2 of 2 scenarios equal: answer (50 SSE frames, 50 journal lines, 2 messages) and write (20 frames, 20 lines, 2 messages); 10 kinds of normalisation, 37 exclusions.
- `SPEKIN_ENGINE_RUNS=rust node tools/e2e/live/od-b9.mjs` (5411/9411/9412): exit 0, 23 PASS. Run starts: **rust 2** (the plain turn in Spekin's chat, the slow run), **daemon 1** (Spekin's Home idea, a project with metadata). Stop answered by Rust and the run ended `canceled` with no agent process left; the daemon read the Rust-written reply from the database (`succeeded`, 9 stored events); `index.html`, `events.jsonl` and `state.json` on disk; 0 page errors; no sideways scroll (1440 <= 1440); Ctrl+C left no process. Engine calls: rust 43, daemon 7.
- `SPEKIN_ENGINE_RUNS=daemon node tools/e2e/live/od-b9.mjs`: exit 0, 23 PASS. Run starts: **rust 0, daemon 3**; Rust answers `served: false` and 501 for every start; 0 page errors. Engine calls: rust 35, daemon 15. (The stored event counts of the two modes, 9 and 11, are not a comparison: in daemon mode the daemon runs with its default rollout. The like-for-like comparison is the parity scenario.)
- `OD_B8_WEB_PORT=5401 OD_B8_API_PORT=9401 OD_B8_OD_PORT=9402 node tools/e2e/live/od-b8.mjs`: exit 0, 39 PASS, 0 page errors (it failed once before `float_roundtrip`, on `checkerDurationMs`, see above).
- `node --test tools/app/lib.test.mjs`: 16 of 16 (one new: the switch, its default, its env for each service, the rollout, and `rust` refused with `SPEKIN_ENGINE_ROUTES=daemon`). Vitest `od-run-starts.test.ts` 5 of 5.

#### Left, as cards

1. **Run card 2:** failure classification, retries, inactivity watchdog, cancel timings and `terminalTrigger`, restart reconcile of a run Rust started, for claude. OD-B18: done, but for the post-tool continue and the continuation context (card 2b). OD-B19: card 2b done.
2. **Run card 3:** the legacy composer with golden tests (`promptTelemetry`, `promptCache`, the mock's prompt file equal), then the OD Next bundle; only then can `SPEKIN_ENGINE_RUNS=rust` be a default. The legacy composer is done ([OD-B10](#od-b10-the-run-prompt-in-rust-5-dec-2026)); the OD Next bundle is left as run card 3b, and the deck, media and platform blocks, form answers, memory and MCP as run card 3c (OD-B10, "Left, as cards"). OD-B19: run card 3c done in the legacy composer; on the OD Next path left as cards 3h and 3i ([OD-B19](#od-b19-card-2b-spekins-own-projects-and-run-card-3c-in-rust-5-dec-2026)).
3. **Run card 4:** end-of-run files and artifacts (deliverable check, `.file-versions`, artifact rows, `produced_files_json`), `agent_sessions` and resume (second turns), request dedupe and `requestFingerprint`, the tool token, steering. Done but the tool token (blocked, card 4b) and the deliverable syntax check (card 4c) in [OD-B13](#od-b13-the-end-of-a-run-sessions-and-resume-dedupe-steering-in-rust-5-dec-2026).
4. **Run card 5:** further agents, one stream format at a time.
5. **Run card 6:** telemetry (`analyticsTelemetry`, `terminalLifecycle`, status timing diagnostics).
6. **Spekin projects:** Spekin makes projects with metadata, so they reach Rust only after card 3 brings the plugin path (`example-web-prototype`). OD-B19: done on the OD Next path (Home, New project, follow-ups); the legacy path is left as cards B1-B4.

#### Not checked

- A real claude CLI: only the mock claude (live proof, parity scenario) and a shell stand-in (cargo test).
- Windows and Linux.
- A Rust server or daemon restart while a Rust-started run works; SSE reconnect with `Last-Event-ID` in the middle of a live Rust run; runs over 2000 events.
- Two starts racing for one conversation.
- OpenDesign's own screens starting a run with `SPEKIN_ENGINE_RUNS=rust`.
- The speed of the start compared with the daemon's.

### OD-B10: the run prompt in Rust (5 Dec 2026)

**Continue prompt:**

```text
Repo github.com/yravg/Spekin, branch od-b10-prompt. Read AGENTS.md, then docs/handoff/real-app.md
sections OD-B9 and OD-B10. A plain first turn Rust starts (SPEKIN_ENGINE_RUNS=rust, default daemon)
now sends the agent the daemon's legacy prompt byte for byte. Next: run card 3b (the OD Next bundle)
or run card 4 (tool token, resume, end-of-run files). Checks that must pass: npm run gate,
npm run gate:od:fixture, cargo test -p spekin-server --release, cargo clippy --release --all-targets
-- -D warnings, node tools/parity/prompt-golden.mjs, node tools/parity/run-start-golden.mjs,
SPEKIN_ENGINE_RUNS=daemon then =rust node tools/e2e/live/od-b10.mjs (ports 5421/9421/9422). Never
use ports 5173, 8787, 8790, 8791.
```

Run card 3 of [Remaining run cards](#remaining-run-cards), first half: the daemon's **legacy** composer in Rust, behind `SPEKIN_ENGINE_RUNS=rust` (the default stays `daemon`). The OD Next bundle (part 9 of "Prompt assembly", the daemon's default composer) did not fit honestly in this card: it is left as run card 3b, and a start the OD Next rollout would take is the daemon's.

#### What was built

| Piece | Where |
|---|---|
| The legacy composer for a plain turn: slim system prompt (locale block, user-level custom instructions), runtime tool prompt, host protocol (done, next-step and artifact-focus markers with the run's key and the locale's language rule), Design Files workspace hint (folders and files as the files API lists them, sizes, the 40/80 limits), echo guard, user request; the stable-prompt SHA-256 and the resume rule (stable parts left out when the stored hash is equal) | `crates/spekin-server/src/runs/prompt/mod.rs` |
| The daemon's text, cut out of the compiled daemon with sentinel inputs (no text typed by hand): 17 pieces, the system prompt 34,946 bytes | `runs/prompt/legacy.json` |
| `promptTelemetry` (`buildPromptStackTelemetry`: sections, budget, fingerprints) and `promptCache` (`describeStablePromptCache`) | `runs/prompt/telemetry.rs`, `mod.rs` |
| The daemon's secret and path redaction with JavaScript's regex semantics (ASCII `\b`/`\w`/`\d`, JavaScript's `\s`, `/i` on ASCII only; the bearer and phone look-arounds matched by hand in backtracking order) | `runs/prompt/redact.rs` |
| The oracle: writes `legacy.json` and `golden/prompt.json` (32 composed turns, 40 intent-signal texts, 62 redactions) from the compiled daemon; `--write` to record again, no flag to check | `tools/parity/prompt-golden.mjs`, `runs/golden/prompt.json`, tests `runs/prompt/tests.rs` (5) |
| The run start sends the composed prompt; `state.json` gets `promptTelemetry`, `promptCache` and `model` in the daemon's key order; `--model` is passed; the agent's `done_key` event and the prompt share one key | `runs/start.rs` (`Job::compose`), `runs/live.rs` |
| New refusals (the start goes to the daemon, see below) | `runs/start.rs` `eligible`, `engine_settings`, `check` |
| `OD_NEXT_STRATEGY_ROLLOUT=off` reaches the Rust server too in `SPEKIN_ENGINE_RUNS=rust`; the server takes starts only with it | `tools/app/lib.mjs` `runsEnv`, `lib.test.mjs`, `main.rs`, `lib.rs` |
| Parity scenario: 6 turns, the prompt the mock received, `promptTelemetry` and `promptCache` compared (moved out of the excluded list) | `tools/parity/run-start-golden.mjs` |
| Cargo test pinned to a recorded daemon turn | `crates/spekin-server/tests/run_start.rs` (5 tests), `tests/fixtures/od-b10-daemon-turn.json` |
| Live proof, both modes, comparing the prompt files | `tools/e2e/live/od-b10.mjs` |

#### Which starts Rust takes now

Everything OD-B9 lists, plus: a `model` name (letters, digits, `.-_:/[]`, not starting with `-`, at most 100 bytes) instead of only `null`/`default`. These are the daemon's now, because the ported composer does not compose them:

- the engine's OD Next rollout is not off (the server is not given `OD_NEXT_STRATEGY_ROLLOUT=off`), or the server is not told the engine's address (the prompt names it);
- the message or current prompt has a deck, media, platform or phone-app word (the daemon's vocabularies, matched more widely: whole text, Unicode case folding, no non-phone veto, so every turn the daemon would give a deck, media or platform block, or latch a device platform for, is left to it; cargo test checks this on 40 texts), or the conversation already has latched intent signals;
- the current prompt is a form's answers (`[form answers…`);
- personal memory entries in `<data>/memory` (unless memory is off), or chat memory extraction on;
- external MCP servers in `<data>/mcp-config.json`;
- user-level custom instructions over 5,000 UTF-16 units; a body with an escaped UTF-16 surrogate.

The daemon's quirk that legacy inputs leave out project-level instructions is kept (they are not an input); it cannot show here, because a project with `custom_instructions` is not taken (OD-B9).

#### Compared, and how

- `prompt-golden.mjs` glues the compiled daemon's own functions (`composeSystemPrompt`, `createAgentRuntimeToolPrompt`, `renderChatTurnHostProtocolInstructions`, `formatDesignFilesWorkspaceHint`, `composeChatUserRequestForAgent`, `composeChatAgentTextPayload`, `buildPromptStackTelemetry`, `describeStablePromptCache`) as `startChatRun` glues them for a plain run. Its glue was checked against a real daemon run: the composed prompt was byte-equal (42,060 bytes).
- `run-start-golden.mjs`: both sides on the same ports (the engine's address is in the prompt). The run's done key is fresh every run and the daemon's redaction can match inside it (digits read as a phone number), so the three fingerprints and three byte counts that cover the key are each checked against that side's own prompt with the compiled daemon's `redactPromptText`, then marked; every other fingerprint, the stable prompt hash and all sizes are compared as they are. The records are taken out of `state.json` and the status answer with a marker in place, so key order is still compared. Rust runs there with `SPEKIN_RUNS_PROMPT_TOOL_TOKEN=claim` (below).
- Exclusions went from 37 to 32: `promptTelemetry`, `promptCache` (state and status) and the two `stablePromptCache…` status diagnostics are compared now.

#### Known differences and limits

- **The tool token.** The daemon grants the agent `OD_TOOL_TOKEN` and its prompt says so; Rust grants none (run card 4), so its prompt says the token is not available. That one line is the only difference between the modes (live proof: 1 of 464 lines). `SPEKIN_RUNS_PROMPT_TOOL_TOKEN=claim` makes Rust's prompt claim the token without granting one; it exists for the parity scenario only and must never be set in the app.
- **The OD Next bundle** is not ported. With `SPEKIN_ENGINE_RUNS=rust` the app turns the engine's rollout off, so all runs (the daemon's too) use the legacy composer; with the rollout on, Rust takes no start.
- **Resume:** the composer has the rule (hash, `hit`, `missing-stored-hash`, stable parts left out; 5 resumed cases equal to the daemon: 3 with the stored hash equal, 2 with none), but no second turn reaches it: `agent_sessions` is still not written (run card 4). On `stable-prompt-changed` the daemon also names the changed sections; that is not ported.
- Fewer turns reach Rust than in OD-B9 (the refusals above): words like "logo", "image", "responsive" or "mobile app" in a request send it to the daemon. OD-B19: on the legacy path these turns are Rust's now; on the OD Next path still the daemon's (card 3h).
- `legacy.json` is the vendored daemon's text: after a `vendor/open-design` update, `node tools/parity/prompt-golden.mjs` fails until `--write` is run and the Rust tests pass again. Like the other goldens it needs the built engine and is not in CI; the Rust tests that replay it are.
- The positive AWS-key redaction is not in the golden texts (any `AKIA…` key shape breaks rule R7); the near miss is.

#### Status

`done, part open` (5 Dec 2026, branch `od-b10-prompt`). The legacy composer is done: a plain first turn started by Rust sends the agent the daemon's prompt byte for byte, with `promptTelemetry` and `promptCache` at parity (6 of 6 scenarios), except the tool-token line until run card 4. Open: run card 3b (the OD Next bundle). The default stays `daemon`.

**Does anything besides cards 2, 4, 5 and 6 still block `rust` as a default?** Yes, one: **run card 3b, the OD Next bundle.** Making `rust` the default today would also switch every user's daemon runs from the OD Next bundle to the legacy composer, a product change no card has decided. Everything else Rust does not compose (signals, form answers, memory, MCP, Spekin projects with metadata) is routed to the daemon and works; it limits how many runs Rust takes, it does not block the default.

#### Evidence (macOS, Node 26.13.0)

- `node tools/parity/prompt-golden.mjs`: exit 0, 32 cases, 40 signal texts, 62 redactions; 2/2 files current. The Rust replay: `runs::prompt::tests` 5 of 5 (32 turns byte-equal with `promptTelemetry`, `promptCache` and the stable hash, 5 of them resumed; 62 redactions; every text the daemon reads a signal in (29 of 40) refused).
- `node tools/parity/run-start-golden.mjs`: exit 0, **6 of 6 scenarios equal**: answer (50 SSE frames, 50 journal lines, 2 messages, prompt 42,196 bytes), write (20/20/2, 42,176), locale `zh-CN` (43,510), model (42,196), files (1 folder and 3 files listed, 42,214), instructions (user-level custom instructions and locale `fr`, 43,726); 10 kinds of normalisation, 32 exclusions.
- `cargo test -p spekin-server --release`: exit 0, 255 passed, 0 failed (`tests/run_start.rs` 5 of 5: the OD-B9 three with the new refusals (deck, media, platform, form answers, escaped surrogate, memory, MCP, OD Next rollout on), the prompt byte-equal to the recorded daemon turn with `promptCache` and four section fingerprints, and without the token claim one line different, `--model` passed and `model` in `state.json`).
- `cargo clippy --release --all-targets -- -D warnings`: exit 0.
- `npm run gate`: exit 0 (rules ok on 1,549 files; licences ok, 198 npm packages, 268 crates, 0 Python; 35 boards / 189 states; Vitest 70 files / 767 tests; build; Rust fmt, clippy, tests; contracts). `node --test tools/app/lib.test.mjs` 16 of 16.
- `npm run gate:od:fixture`: exit 0, all 11 required groups ported 100%.
- Goldens against the compiled daemon, golden files unchanged: `usage` 503, `timing` 430, `status` 135, `question-form` 1021, `claude-stream` 912 cases, all exit 0.
- `node tools/e2e/live/od-b9.mjs` (5411/9411/9412): rust exit 0, 23 PASS, rust 2 / daemon 1 starts; daemon exit 0, 23 PASS, rust 0 / daemon 3.
- `node tools/e2e/live/od-b10.mjs` (5421/9421/9422, the engine's OD Next rollout off in both modes): `SPEKIN_ENGINE_RUNS=daemon` exit 0, 16 PASS, the daemon started the turn, prompt 42,141 bytes; then `=rust` exit 0, 18 PASS, Rust started it, prompt 42,095 bytes, equal to the daemon mode's in 463 of 464 lines (the tool-token line, 46 bytes), the system prompt, echo guard and request telemetry sections with the daemon mode's fingerprints and sizes, `state.json` `promptTelemetry.rawBytes` = the prompt in both; 0 page errors, no sideways scroll (1440 <= 1440), Ctrl+C left no process, both modes.

#### Left, as cards

1. **Run card 3b:** the OD Next bundle (part 9): frozen skill package, `doneKey` and bundle built at create time, the XML slots, the stable context blocks, the follow-up delta; golden-tested the same way (`prompt-golden.mjs` plus a run-start scenario with the rollout on). Then `npm run app` need not turn the rollout off for `rust`. The bundle is done ([OD-B11](#od-b11-the-od-next-bundle-in-rust-5-dec-2026)); the run around it is left as run cards 3d to 3f there, and `npm run app` still turns the rollout off for `rust`.
2. **Run card 3c (smaller):** the deck, media and platform blocks, form answers, memory and MCP in the legacy composer, so those turns stay in Rust. Done in OD-B19.
3. Run card 4 now also carries: grant the tool token (then the prompt line and the parity switch go), write `agent_sessions.stable_prompt_hash` from `Composed::stable_hash`, and the changed sections of `stable-prompt-changed`. The hash and the changed sections are done in [OD-B13](#od-b13-the-end-of-a-run-sessions-and-resume-dedupe-steering-in-rust-5-dec-2026); the tool token is blocked there (card 4b).

#### Not checked

- A real claude CLI: only the mock claude (live proof, parity scenario) and a shell stand-in (cargo test).
- Windows and Linux; prompts over the 512 KiB telemetry budget (the truncation path is ported but no case reaches it).
- A start with the OD Next rollout on in the live app (only the cargo test's refusal).
- A locale sent from Spekin's own chat (the live proof's turn has none; the locale is covered by the golden and the parity scenario).
- The JavaScript-to-Rust regex equivalence beyond the recorded texts (no fuzzing).
- `agent_sessions`, second turns and resume live.

### OD-B11: the OD Next bundle in Rust (5 Dec 2026)

**Continue prompt:**

```text
Repo github.com/yravg/Spekin, branch od-b11-od-next. Read AGENTS.md, then docs/handoff/real-app.md
sections OD-B10 and OD-B11. The OD Next request bundle (the daemon's default composer) is ported to
Rust and byte-equal with the daemon (crates/spekin-server/src/runs/prompt/od_next.rs); the OD Next
run around it is not, so a start the rollout takes stays the daemon's. Next: run card 3d (the OD Next
create path in Rust), or run card 4. Checks that must pass: npm run gate, npm run gate:od:fixture,
cargo test -p spekin-server --release, cargo clippy --release --all-targets -- -D warnings,
node tools/parity/prompt-golden.mjs, node tools/parity/run-start-golden.mjs, SPEKIN_ENGINE_RUNS=daemon
then =rust node tools/e2e/live/od-b11.mjs (ports 5431/9431/9432). Never use ports 5173, 8787, 8790, 8791.
```

Run card 3b of [Remaining run cards](#remaining-run-cards), first half: the **bundle** the daemon sends the agent when its OD Next rollout is on (part 9 of "Prompt assembly"), composed in Rust byte for byte, with the start's `promptTelemetry` and `promptCache`. The **run** around the bundle did not fit honestly in this card (it is much more than the prompt, see "What the daemon does that Rust does not"), so every start the rollout takes is still the daemon's, in both modes, and `npm run app` still turns the rollout off for `rust` by default.

#### What was built

| Piece | Where |
|---|---|
| The OD Next request bundle for a first turn of a plain project (claude, design mode, task type `discovery`, no skill selected): the canonical XML tree (`open_design_prompt_bundle`, two-space indent, text in CDATA with `]]>` split, attributes escaped, CRLF normalised, every code point XML 1.0 forbids refused), the head (core system prompt, session skills, active stages), task metadata (task type, the task configuration as canonical JSON with `Intl.Locale`'s canonical locale and the model), context (recipe identity with the applied snapshot, runtime tool environment, stable request context with the runtime selection, plan-tool and comment-identity blocks and the user-level custom instructions, the production-ready gate keyed by the run's done key) and the user's first prompt | `crates/spekin-server/src/runs/prompt/od_next.rs` |
| The daemon's text, read out of real daemon bundles and cut out of the compiled contracts with sentinels (no text typed by hand); the bundled plugin's files are named by absolute path in the head, so the OpenDesign checkout is written `{{OD_ROOT}}` and is an input | `runs/prompt/od_next.json` |
| `promptTelemetry` (one `odNextExactFinalText` section, truncated at 64 KiB, plus the `odNextExactSend` evidence), `promptCache` (a task run's stable hash: no composed system prompt, the run's own tool prompt) and the `runtime` stable section | `od_next.rs` `compose` |
| What the daemon refuses to put in a bundle (then it falls back to its legacy composer) is refused here too: a character XML forbids, an empty prompt, a secret-shaped model name, user instructions with post-Build semantics (`FORBIDDEN_POST_BUILD_SEMANTICS`, matched a little wider than the daemon). Locales this port does not canonicalise exactly (a script, a numeric region, a tag `Intl.Locale` rejects) are refused rather than guessed | `od_next.rs` |
| The oracle: `prompt-golden.mjs` now starts the compiled daemon (rollout on, mock claude), records 4 real first turns, checks that its glue of the daemon's own functions (as `initial-prompt-bundle-service.ts` glues them) gives those turns' bundle, `promptTelemetry` and `promptCache` byte for byte, then records 65 cases (the head with a made-up checkout, `/opt/meranti/open-design`) and the `Intl.Locale` alias tables for every two-letter language, region and pair | `tools/parity/prompt-golden.mjs`, `runs/golden/od_next.json`, `tests/fixtures/od-b11-daemon-bundle.json` (the real turns' bundles and `promptCache`) |
| Rust tests replaying them | `runs/prompt/od_next_tests.rs` (3) |
| A parity tool, never run by the server: one turn as JSON in, the bundle and records out | `crates/spekin-server/src/bin/spekin-od-next-prompt.rs`, `lib.rs` `od_next_prompt_json`; `Cargo.toml` `default-run = "spekin-server"` so `cargo run -p spekin-server` still runs the server |
| Two run-start scenarios with the rollout on: Rust must leave the start to the daemon in both modes, and on each side the agent's bundle, `promptTelemetry` and `promptCache` must equal the Rust composer's for that turn | `tools/parity/run-start-golden.mjs` (`od-next`, `od-next settings`); 2 new normalisations (`odnext_` task ids, times inside JSON text) |
| The rollout read as the daemon reads it (`envMode`: unset or blank is `active`, `observe`/`active` are those, anything else is `off`) | `crates/spekin-server/src/main.rs` |
| `npm run app` with `rust` still turns the rollout off, but a rollout the shell sets is kept and reaches both servers (Rust then leaves every start the rollout takes to the daemon) | `tools/app/lib.mjs` `rolloutFor`, `lib.test.mjs` |
| Live proof, both modes, rollout on | `tools/e2e/live/od-b11.mjs` |

#### What the daemon does that Rust does not (why the start stays the daemon's)

Recorded from a plain first turn with the rollout on (mock claude), against the same turn with it off: the daemon resolves the rollout (task type `discovery`, agent version detection, assignment bucket), applies the `od-next-strategy` plugin (an `applied_plugin_snapshots` row with the strategy's package hash and asset digests, copied into the user message's `applied_plugin_snapshot_json`), writes a task input snapshot (`od-next-task-inputs/<task>/manifest.json`), the frozen skill package, `strategy_task_executions` and `strategy_task_runs` (the bundle is the run's persisted final text) and the strategy intake, stages device frames into the project (`.od-frames/`), sends three `pipeline_stage_started`/`completed` pairs before `start` and writes three `run_devloop_iterations` rows, keeps `strategyTask` and `odNextTaskInputSnapshot` in `state.json`, writes `agent_sessions` with stable sections, and at the end settles the task (`settlement_facts_json`, which needs the deliverable check of run card 4, write evidence, revision, `strategyTask` and `taskTelemetry` in the status answer). A follow-up turn reads all of it (production-ready marker, cold production bundle, resumed delta).

#### Compared, and how

- `prompt-golden.mjs`: 4 real daemon turns (plain; `zh_cn` with `]]>` and CRLF in the message; `fr`, a model and user instructions with CRLF, `</OD-Next-Context>` and `]]>`; secrets and a home path in the message, `en`, model `default`) equal to the glue: bundle, `promptTelemetry`, `promptCache`. Then 65 glued cases: 48 equal in Rust (bundle, `promptTelemetry` with the kept text as its SHA-256, `promptCache`, stable hash and sections), 13 the daemon refuses and Rust refuses too, 4 locales the daemon composes and Rust leaves to it (`sr-Latn`, `en-419`, `x`, a quote in the tag). Aliased locales are composed (`iw` → `he`, `in-ID` → `id-ID`, `en-UK` → `en-GB`, `zh_cn` → `zh-CN`); 695 two-letter pairs that do not follow the alias tables (mostly `SU`, `CS`, `YU`) are listed and refused.
- `run-start-golden.mjs`: the two OD Next scenarios are started by the daemon in both modes; everything the run leaves is compared as in OD-B9 and on each side the Rust composer (given that side's body, settings, engine address, applied snapshot and done key) gives the agent's bundle and the run's records exactly.
- Live: Spekin's chat sends a turn on a plain project; the bundle the mock received is equal between the modes and equal to the Rust composer's.

#### Known differences and limits

- **Only the bundle.** Rust takes no start with the rollout on; the composer is reached by the goldens, the live proof and the parity binary, not by a run.
- Only the first turn of a plain project (claude, design, `discovery`, no skill, attachment, comment, MCP, memory, metadata, design system, research, title task, `systemPrompt` or prior transcript). Follow-up turns (cold production, resumed delta) are not ported.
- The bundle names the OpenDesign checkout by absolute path; a Rust start would pass `SPEKIN_OD_ROOT` (`AppState::od_root`, OD-B9).
- The post-Build check on user instructions is wider than the daemon's (Unicode case folding, counts in characters): a few texts the daemon composes may be refused; none of the recorded ones are.
- The `Intl.Locale` tables come from the Node that runs `prompt-golden.mjs`; the daemon's Node could ship another ICU.
- `prompt-golden.mjs` now starts the compiled daemon with the mock claude (about 10 s); like the other goldens it needs the built engine and is not in CI; the Rust tests that replay it are.
- `od-b11-daemon-bundle.json` keeps the real turns with the checkout written as the made-up one, so it holds their bundles and `promptCache`, not `promptTelemetry` (which fingerprints the real paths); the goldens and the run-start scenarios compare `promptTelemetry`.

#### Status

`done, part open` (5 Dec 2026, branch `od-b11-od-next`). The OD Next bundle is done: byte-equal with the daemon for every recorded first turn, with `promptTelemetry` and `promptCache`. Open: the OD Next run around it (run cards 3d to 3f below). The default stays `daemon`, and `npm run app` still turns the rollout off for `rust` (the card's condition, the whole bundle path at 100%, is not met: Rust does not start an OD Next run).

**What still blocks `rust` as a default after this card:** run cards 3d, 3e and 3f (the OD Next run; 3d and 3e done behind an opt-in in OD-B14, 3f open), because making `rust` the default today would still switch every user's runs from OD Next to the legacy composer; and, as before, run cards 2 (failure, retries, watchdogs, restart), 4 (end-of-run files, `agent_sessions` and resume, tool token, dedupe), 5 (other agents) and 6 (telemetry). Card 3c only widens what Rust takes.

**Decision for the lead (recommendation):** keep `npm run app` turning the rollout off for `rust` until 3d to 3f are done. The other choice, keeping the rollout on with `rust` now, gives users OD Next again but leaves Rust no start at all; set `OD_NEXT_STRATEGY_ROLLOUT=active` in the shell for that (it now reaches both servers).

#### Evidence (macOS, Node 26.13.0)

- `node tools/parity/prompt-golden.mjs`: exit 0; legacy 32 cases, 40 signal texts, 62 redactions; OD Next 4 real turns equal to the glue, 65 cases (13 refused by the daemon); 4/4 files current.
- `node tools/parity/run-start-golden.mjs`: exit 0, **8 of 8 scenarios equal**: the six OD-B10 ones unchanged (prompts 42,196 / 42,176 / 43,510 / 42,196 / 42,214 / 43,726 bytes) and `od-next` (SSE 29/29 frames, journal 29/29, 2/2 messages, bundle 77,887 bytes) and `od-next settings` (`zh-CN`, a model, user instructions, `]]>` in the message; 78,095 bytes), each started by the daemon in both modes with the bundle, `promptTelemetry` and `promptCache` equal to the Rust composer's on both sides; 12 kinds of normalisation, 32 exclusions.
- `cargo test -p spekin-server --release`: exit 0, 258 passed, 0 failed (`od_next_tests` 3 of 3: 48 golden cases equal, 13 refused by both, 4 left to the daemon; 4 real turns byte for byte; CDATA split and forbidden characters).
- `cargo clippy --release --all-targets -- -D warnings`: exit 0.
- `npm run gate`: exit 0 (rules ok on 1,630 files; licences ok, 198 npm packages, 268 crates, 0 Python; 45 boards / 246 states; Vitest 71 files / 771 tests; build; Rust fmt, clippy, tests; contracts current). `node --test tools/app/lib.test.mjs` 16 of 16.
- `npm run gate:od:fixture`: exit 0, all 11 required groups ported 100%.
- Goldens against the compiled daemon, golden files unchanged: `usage` 503, `timing` 430, `status` 135, `question-form` 1021, `claude-stream` 534 stream cases, all exit 0.
- `node tools/e2e/live/od-b9.mjs` (5411/9411/9412): daemon exit 0, 23 PASS, rust 0 / daemon 3 starts; rust exit 0, 23 PASS, rust 2 / daemon 1.
- `node tools/e2e/live/od-b10.mjs` (5421/9421/9422): daemon exit 0, 16 PASS; rust exit 0, 18 PASS, prompt equal to the daemon mode's in 463 of 464 lines (the tool-token line).
- `node tools/e2e/live/od-b11.mjs` (5431/9431/9432, rollout on): rust exit 0, 20 PASS; daemon exit 0, 20 PASS. In both modes Rust left the turn to the daemon (reason: the OD Next run is not ported), the daemon started it on the OD Next path (a strategy task with an applied snapshot), the bundle the mock received (77,866 bytes) was the Rust composer's byte for byte with the run's `promptTelemetry` (1 section, exact-send 77,866 bytes) and `promptCache`, the two modes' prompts were equal in all 1,103 lines, 0 page errors, no sideways scroll (1440 <= 1440), 0 requests to another computer, Ctrl+C left no process.

#### Left, as cards

1. **Run card 3d:** done, shipped dark (tested, not routed), in [OD-B12](#od-b12-the-od-next-create-path-in-rust-5-dec-2026); routing it waits for run cards 4, 3e and 3f. In [OD-B14](#od-b14-an-od-next-first-turn-in-rust-the-end-of-an-od-next-run-5-dec-2026) Rust runs it end to end behind the opt-in `SPEKIN_RUNS_OD_NEXT=take`; routing now waits for 3f (card 3g). The OD Next create path in Rust: the rollout decision (`evaluateOdNextRollout`, agent version detection), the `od-next-strategy` plugin snapshot, the task input snapshot, the frozen skill package, the strategy task rows with the bundle from `od_next.rs` and the intake, the message's `applied_plugin_snapshot_json`, `state.json` `strategyTask`/`odNextTaskInputSnapshot`, the pipeline-stage frames and `run_devloop_iterations`, `.od-frames` staging. Golden: the two run-start OD Next scenarios with Rust taking the start.
2. **Run card 3e:** done for first turns in [OD-B14](#od-b14-an-od-next-first-turn-in-rust-the-end-of-an-od-next-run-5-dec-2026). The end of an OD Next run: settlement facts, outcome and revision, write evidence, `strategyTask` and `taskTelemetry` in the status answer (needs run card 4's deliverable check; done in OD-B13 for legacy runs, the syntax check is card 4c).
3. **Run card 3f:** open after [OD-B14](#od-b14-an-od-next-first-turn-in-rust-the-end-of-an-od-next-run-5-dec-2026), split there into 3f-1 to 3f-3. OD Next follow-up turns: the production-ready marker, the cold production bundle and the resumed delta (needs run card 4's `agent_sessions` and resume; done in OD-B13 for legacy runs). After 3d to 3f, `npm run app` need not turn the rollout off for `rust`.

#### Not checked

- A real claude CLI: only the mock claude (live proof, run-start scenarios, real turns in `prompt-golden.mjs`).
- Windows and Linux; a checkout path with characters that need escaping.
- OD Next turns with a selected skill or @-mention, attachments, comments, a design system, project metadata, memory, MCP, a deck, media or platform signal (device frames), form answers, a title task, research or a body `systemPrompt` (Rust refuses them all before the composer).
- `observe` mode and the other `OD_NEXT_STRATEGY_*` settings (task types, percent, agents, content and behaviour flags): any rollout not off keeps every start with the daemon.
- The JavaScript-to-Rust regex equivalence beyond the recorded texts (no fuzzing); locales beyond two-letter language and region.
- A Rust start sending the bundle (no such start exists yet).

### OD-B12: the OD Next create path in Rust (5 Dec 2026)

**Continue prompt:**

```text
Repo github.com/yravg/Spekin, branch od-b12-od-next-create. Read AGENTS.md, then docs/handoff/real-app.md
sections OD-B11 and OD-B12. The OD Next create (rollout decision, strategy snapshot, task inputs, frozen
skills, strategy task rows, the 202 answer's and state.json's OD Next fields, pipeline frames, devloop
rows, .od-frames) is ported to Rust and equal with the daemon (crates/spekin-server/src/runs/od_next_create.rs).
It ships dark: tested, not routed; Rust still leaves every OD Next start to the daemon. Next: run card 4
(end-of-run files, agent_sessions and resume, tool token, dedupe), then 3e and 3f, then route the create.
Checks that must pass: npm run gate, npm run gate:od:fixture, cargo test -p spekin-server --release,
cargo clippy --release --all-targets -- -D warnings, node tools/parity/od-next-create-golden.mjs,
node tools/parity/prompt-golden.mjs, node tools/parity/run-start-golden.mjs, and
SPEKIN_ENGINE_RUNS=rust|daemon node tools/e2e/live/od-b12.mjs (ports 5441/9441/9442).
```

Run card 3d: everything the daemon writes for a first OD Next turn before the agent starts, in Rust, compared with the daemon byte for byte. The create ships **dark**.

#### What was built

| Piece | Where |
|---|---|
| The rollout decision: the policy from `OD_NEXT_STRATEGY_*` and `NODE_ENV` (JavaScript `Number()` for the percent), the sha256 assignment bucket, the decision object in the daemon's key order | `crates/spekin-server/src/runs/od_next_create.rs` (`Policy`, `evaluate`, `js_number`) |
| The `od-next-strategy` plugin: manifest, `SKILL.md` adapter, the declared asset roster and its digests, the package hash, the binding per task type, the applied snapshot (`manifestSourceDigest`, refs, pipeline, stage contract); links and drifted assets are refused | same file (`strategy_plugin`, `strategy_binding`, `apply`, `snapshot_json`) |
| The task input snapshot (`od-next-task-inputs/<task>` and `attachments` 0700, `manifest.json` 0400 and its sha256) and the frozen skill package for an empty selection | same file (`task_configuration`, `task_input_manifest`, `empty_skill_package`) |
| The plan and the write: `applied_plugin_snapshots`, `strategy_task_executions` (revision 0, running), `strategy_task_runs` (bundle from `od_next.rs`), `strategy_task_frozen_skill_packages`; the message's `applied_plugin_snapshot_json`; `state.json` `strategyTask`/`odNextTaskInputSnapshot`; the 202 answer's `strategyTask`. Files first, then one `IMMEDIATE` transaction; files are removed if it fails | same file (`plan`, `write`, `to_json`) |
| Before the spawn: the pipeline-stage frames (`pipeline_stage_started`/`completed`), `run_devloop_iterations`, `.od-frames` staging with the daemon's ownership manifest (a shell the user changed, or a control file that is not ours, is left alone) | same file (`pipeline`, `stage_shells`); shells and the deck framework recorded in `runs/od_next_create.json` |
| A parity binary (never run by the server): one first turn as JSON on stdin, the create as JSON out, `"write": true` writes it into a data folder | `crates/spekin-server/src/bin/spekin-od-next-create.rs`, `spekin_server::od_next_create_json` |
| The golden recorder: the compiled daemon's rollout, registry, strategy package, apply, task input snapshot and device frame modules run over 43 environments x 6 turns, 6 task types on a made-up plugin and 35 manifests | `tools/parity/od-next-create-golden.mjs` writes `runs/golden/od_next_create.json` and `runs/od_next_create.json` (`--write`; without it, exit 1 if stale) |
| Rust tests (7) | `crates/spekin-server/src/runs/od_next_create_tests.rs` |
| The two OD Next run-start scenarios: the daemon's create read at the 202 answer, replayed by Rust byte for byte, and a Rust-written create on its own data folder compared with the daemon's | `tools/parity/run-start-golden.mjs` (`readCreate`, `replayCreate`, `rustWrittenCreate`) |
| The live proof | `tools/e2e/live/od-b12.mjs`; the mock claude can hold a run open (`SPEKIN_MOCK_HOLD_MS`, `tools/e2e/live/mock/claude.mjs`) so the create is read before the run ends |

Small changes: `agents::agent_ids()` (the agent list for the policy), `od_next::task_locale`/`task_model` and `start::engine_settings` made `pub(crate)`, `start::plain_in` split out of `plain_records`, and the refusal text for an OD Next start now names what is ported.

#### Decision: the create ships dark

Rust can write the create equal with the daemon, but it cannot finish an OD Next run honestly. The end of the run (settlement, outcome and revision, write evidence, the status answer's `strategyTask`: run card 3e) needs run card 4's deliverable check, and follow-up turns (3f) need run card 4's `agent_sessions` and resume. "Rust takes only the create" would mean Rust writes the strategy task at revision 0 and the daemon settles it, so two writers on one run, which the card forbids. So Rust still refuses every start the rollout takes (`start.rs`, reason: the agent start, settlement and follow-up turns are not ported). The default stays `daemon`, and `npm run app` still turns the rollout off for `rust`.

#### Compared, and how

- Unit level (golden from the compiled daemon): policy and decision JSON for 43 environments x 6 turns (258 decisions); `Number()` reading; binding and applied snapshot for 6 task types; drift and links refused; 35 task input manifests (the locales OD-B11 does not canonicalise are skipped, at least 30 compared); the empty skill package identity.
- Run-start golden, both OD Next scenarios (default, and with settings): (1) the daemon's create is read at the 202 answer (the mock holds the run 3 s) and Rust replays it from the same minted ids and times: every row, the answer, `state.json` fields, the message copy and the files must be equal byte for byte; (2) Rust writes its own create into a fresh data folder (the daemon makes the project and is stopped), and it is compared with the daemon's after the normalisations below.
- **New normalisation**, in `NORMALISED`: on a create Rust wrote itself, the run done key inside the bundle (`<od-production-ready key="...">`) becomes `<key>` like the done key already does (it is random per run); and the strategy task rows' `revision` and `display_timing_json`, which the agent start sets and a create does not, are left out there and compared in the replay only.
- Live: `od-b12.mjs` reads the daemon's create mid-run, replays it in Rust, checks the folder and file modes (700, 700, 400) and the agent-start fields, then writes a normalised create per mode to `tools/e2e/out/od-b12-create-<mode>.json` and compares the two modes.

#### Known differences and limits

- Not routed: no request reaches this code; the server refuses OD Next starts as before.
- Agent version detection is not ported: the create is for the claude agent only and does not read its version, so the daemon's fallback to the legacy composer (`automaticOdNextFallbackDecision`) has no Rust equal yet. Harmless while the create is not routed; needed before it is.
- Only what Rust's start already takes: no skills or @-mentions, attachments, comments, design systems, project metadata (`baseDir`), MCP, memory or form answers; `observe` mode is evaluated but nothing observes.
- The pipeline frames are produced as output; Rust writes them into no run journal yet.
- The message row and run folder around the create are the daemon's in every proof (the Rust-written create covers the five tables, the task inputs and `.od-frames`).

#### Status

`done, part open` (5 Dec 2026, branch `od-b12-od-next-create`). The create is done and equal with the daemon, shipped dark. Open: routing it, which waits for run cards 4, 3e and 3f.

#### Evidence (macOS, Node 26.13.0)

- `cargo test -p spekin-server --release`: 265 passed, 0 failed (7 new). `cargo clippy --release --all-targets -- -D warnings`: exit 0.
- `node tools/parity/od-next-create-golden.mjs`: 43 environments x 6 turns, 6 task types, 35 task input manifests; 2/2 files current.
- `node tools/parity/run-start-golden.mjs`: 8/8 equal; the six earlier scenarios unchanged; OD Next 77,887 bytes and OD Next with settings 78,095 bytes; SSE 29/29; replay byte-equal (134 values per side); Rust-written create equal (7 rows, 10 files and modes, 6 frames).
- `node tools/parity/prompt-golden.mjs`: 32 cases, 4/4 files current. usage 503, timing 430, status 135, question-form 1021, claude-stream 534: all pass.
- `npm run gate`: exit 0 (rules ok 1,638 files; licences 198 npm, 268 crates, 0 Python; 45 boards, 246 states; Vitest 71 files, 771 tests; Rust tests pass).
- `npm run gate:od:fixture`: exit 0; agents, conversations, files, health, previews, projects, agents-live, agents-failing, agents-hanging, agents-missing and runs all ported 100% (11 groups).
- `node tools/e2e/live/od-b12.mjs` (5441/9441/9442, rollout on, mock claude holding the run 3 s): daemon exit 0, 18 PASS; rust exit 0, 18 PASS. In both modes the served start was refused for OD Next, the daemon started the turn (rust 0, daemon 1 starts), the create read mid-run was replayed by Rust equal in 134 values, folders and manifest 700 700 400, the two modes' normalised creates were equal, 0 page errors, no sideways scroll (1440 <= 1440), 0 requests to another computer, Ctrl+C left no process.
- Earlier proofs, both ways: `od-b9.mjs` daemon exit 0, 23 PASS; rust exit 0, 23 PASS (rust 2, daemon 1 starts). `od-b10.mjs` daemon exit 0, 16 PASS; rust exit 0, 18 PASS. `od-b11.mjs` daemon exit 0, 18 PASS; rust exit 0, 20 PASS (prompts equal in 1,103 lines).

#### Left, as cards

1. **Route the create** (after 4, 3e, 3f; run card 4 is done for legacy runs in OD-B13, 3e in [OD-B14](#od-b14-an-od-next-first-turn-in-rust-the-end-of-an-od-next-run-5-dec-2026) behind an opt-in; 3f open; now card 3g there): Rust takes a first OD Next turn end to end with `od_next_create.rs`, sets the agent-start fields (revision +1, `display_timing_json`), writes the frames into the run journal and the message and run folder itself, then `npm run app` need not turn the rollout off for `rust`.
2. **Agent version detection fallback** (`automaticOdNextFallbackDecision`) in Rust, with the failure path compared.
3. **OD Next inputs**: skills (non-empty frozen package), attachments, comments, design systems, project metadata and imported projects, in the task input snapshot.

#### Not checked

- A real claude CLI: only the mock claude.
- Windows and Linux.
- Task types other than discovery end to end (the unit golden covers all six bindings and snapshots).
- `observe` mode end to end; the agent version detection failure path.
- Imported projects (`metadata.baseDir`); a `.od-frames` folder already in a live project.
- Frames written into a run journal by Rust (output only), and the message and run folder written by Rust.
- GitHub CI on other platforms than the workflow's runner.

### OD-B13: the end of a run, sessions and resume, dedupe, steering in Rust (5 Dec 2026)

**Continue prompt:**

```text
Repo github.com/yravg/Spekin, branch od-b13-run-card-4. Read AGENTS.md, then docs/handoff/real-app.md
sections OD-B9, OD-B10 and OD-B13. For the plain legacy runs Rust takes (SPEKIN_ENGINE_RUNS=rust), the end
of a run (artifact diff, inferred sidecars, produced_files_json, chat artifact rows, .file-versions,
deliverable fields), agent_sessions and resume (second turns), request dedupe and requestFingerprint,
and steering are ported and equal with the daemon. Blocked: the tool token (the daemon's tool endpoints
only accept tokens the daemon minted). Not ported: the deliverable syntax check (web-syntax@1).
The default stays daemon. Next: run card 2, then 3c, 3e/3f, 4b to 4d, 5, 6 (see "What still blocks rust
as the default" below). Checks that must pass: npm run gate, npm run gate:od:fixture,
cargo test -p spekin-server --release, cargo clippy --release --all-targets -- -D warnings,
node tools/parity/{prompt,run-start,od-next-create,artifact-fs,produced,html-versions,deliverable}-golden.mjs,
SPEKIN_ENGINE_RUNS=rust|daemon node tools/e2e/live/od-b13.mjs (ports 5451/9451/9452) and od-b9 to od-b12.
```

Run card 4, for the legacy claude runs Rust already takes. One writer per run: a run Rust starts is ended by Rust; anything Rust refuses goes to the daemon whole.

#### What was built

| Piece | Where |
|---|---|
| 1. The end of a run, in the daemon's order: the project's artifact files snapshotted before the agent starts (`runArtifactBaselines`, contention between runs in one folder), at the close the inferred `.artifact.json` sidecars of pages written in this run, the artifact diff (`artifactCount`, `artifactPaths` in `state.json`, the status answer and `end`); on success the verified prototype entry kept, `produced_files_json`, the chat artifact rows (`workspace_artifacts`, `message_artifacts`, snapshots, blobs, covers), the AI versions of the run's pages in `.file-versions` with the prompt that made them and their lineage on the message's artifact rows (or the `html_version_snapshot_failed` diagnostic); the status read's deliverable verdict (`deliverableValid`, `deliverableValidation`, `deliverableEntryFile`, `deliverableArtifactKind`), kept on the run and in `state.json` | `crates/spekin-server/src/runs/start.rs` (`end_of_run`, `settle_deliverable`, `baselines`); ported modules `artifact_fs.rs` (run-artifact-fs.ts), `produced.rs` (produced files, chat-artifacts capture and covers), `html_versions.rs` (run-html-version-snapshots.ts, inferred manifests), `deliverable.rs` (run-deliverable-validation.ts, chat-run-records.ts) |
| 2. `agent_sessions` and resume: a follow-up turn in a conversation (started by Rust or by the daemon) is taken by Rust; `resolveAgentResumeContext` and its guards (model changed, folder changed, missing cursor, conversation advanced), `--resume` or `--session-id`, the resumed prompt OD-B10 built, the `native_session_recovery` diagnostics, the row written after a delivered turn with `stable_prompt_hash`, the stable sections and `last_input_tokens`; on `stable-prompt-changed` the `changedSections` of `promptCache` | `runs/session.rs`; `start.rs` (`turn_in`, `argv`, `drive`, `finish`) |
| 3. Request dedupe and `requestFingerprint` (`runRequestFingerprint`): the same body again is the same run (202 `reused: true`), another body with the same `clientRequestId` a 409 `IDEMPOTENCY_CONFLICT`; a `clientRequestId` the daemon took is left to it | `start.rs` (`request_fingerprint`, `canonical`, `reuse`, `engine_took`); `live.rs` (`for_request`) |
| 5. Steering: `POST /od/api/runs/<id>/steer` for a run Rust started (`classifyRunSteering`, the stream-json user frame on the open stdin, `steering_message`, the user message and submission, the 400 and 409 `RUN_STEERING_CLOSED` answers); the proxy sends a steer to Rust only for a run Rust holds | `start.rs` (`steer`), `persist.rs` (`steer_message`), `runs/mod.rs` (route), `apps/web/od-app/engine-routes.ts` (`runControl`) |
| Goldens from the compiled daemon (no flag checks, `--write` rewrites) | `tools/parity/artifact-fs-golden.mjs` (61 tree, 13 path cases), `produced-golden.mjs` (38), `html-versions-golden.mjs` (48), `deliverable-golden.mjs` (140); `runs/golden/*.json` |
| Run-start scenarios: two turns, a chat follow-up as Spekin sends it (`priorTranscript`, the transcript as `message`), daemon then Rust, dedupe, steer, model changed, instructions changed; the run's artifact rows and the project's files (pages, sidecars, `.file-versions`) now compared | `tools/parity/run-start-golden.mjs` (`turnsScenario`, `projectTree`) |
| The live proof; the mock claude's `[mock:steer]` mode | `tools/e2e/live/od-b13.mjs`; `tools/e2e/live/mock/claude.mjs` |

Small changes: a follow-up turn may carry `priorTranscript` (a legacy turn only puts it in the request fingerprint; OD Next reads it, and those stay with the daemon). The OD-B9 cargo test now expects a second turn to be Rust's.

#### Decision: the tool token stays blocked (item 4)

The daemon checks a tool token only against its own in-memory registry (`/api/tools/*`, project export and the other tool endpoints). A token Rust mints would be refused there (`TOOL_TOKEN_INVALID`), and the tool endpoints are not in Rust yet. Granting a token the agent cannot use would be worse than saying it has none, so Rust's prompt keeps the "not available" line, and `SPEKIN_RUNS_PROMPT_TOOL_TOKEN=claim` stays for the parity scenarios only (never set it in the app). That one line (46 bytes) is still the only prompt difference between the modes. Card 4b.

#### Compared, and how

- `run-start-golden.mjs`: 15 of 15 scenarios equal. Now compared, no longer excluded: `requestFingerprint`, `artifactCount`, `artifactPaths`, `deliverableValid`, `deliverableValidation`, `deliverableEntryFile`, `deliverableArtifactKind` (`state.json`, the status answer, `end`), `produced_files_json`, `agent_sessions`, and the rows of `message_artifacts`, `workspace_artifacts`, `chat_artifact_snapshots`, `chat_artifact_blobs`, plus every file the run left in the project (`index.html`, `index.html.artifact.json`, `.file-versions/<page>/manifest.json` and each version). Still excluded (11): `deliverableSyntaxValidation` and the `deliverable_syntax_validation` diagnostic (card 4c), `toolTokenExpiresAt` (card 4b), `producedFiles`, `analyticsTelemetry`, `terminalLifecycle` and the status timing (run card 6).
- New normalisation: file times in milliseconds inside JSON text (`mtime` in `produced_files_json`, `createdAt` in a pretty-printed version manifest) become `<time>`; the project's files are listed as `[path, text]` pairs so the version ids in their names are numbered like other ids.
- Second turns: the resumed prompt (5,618 bytes) equal, `missReason` null on both sides, `stable-prompt-changed` with `changedSections` `["instructions"]` when the instructions change, a new session (`guardReason` `model_changed`) when the model changes.

#### Known differences and limits

- **Syntax check not ported (card 4c):** the daemon runs `web-syntax@1` (Babel parser, cheerio) on a succeeded run's deliverable and may rewrite it (`host-safe-fixer@2`); Rust neither checks nor repairs, and sends no `deliverable_syntax_validation` diagnostic or `end.deliverableSyntaxValidation`. Done in OD-B16.
- **Resume failure:** when claude cannot resume a session the daemon reseeds the turn once with the full prompt; Rust does not (run card 2). OD-B18: Rust reseeds too.
- **Task lists:** a follow-up in a conversation whose earlier turn declared a task list (`TodoWrite`) is left to the daemon, which recalls the list (card 4d). Done in OD-B17.
- **Contention:** Rust's baselines see only Rust's runs, so a daemon run in the same folder at the same time does not mark the Rust run contended; a contended run reports `artifactCount` 0 where the daemon counts the tool stream.
- **In memory, as the daemon:** the request map and the diff's absolute paths live in the server; after a Rust server restart a repeat of an earlier request is not recognised, and a run read back from disk gets no deliverable verdict from the status read.
- **Inferred sidecars** are written before the success steps; the daemon starts them without waiting. No compared output differs.
- **Not ported in the end of a run:** motion and desktop-renderer covers, the `chat-artifact-refs-changed` nudge, telemetry, plugin artifact origins; the per-file lock between `.file-versions` writers (`files/versions.rs` writes the same store with other JSON spacing and no lock).
- **Assumed constants** in the stable sections: memory hooks from `memory/.config.json`, no audio voice options, `promptCoreVariant` `slim`.

#### What still blocks `rust` as the default

Run card 2 (failure classification, retries, watchdog, cancel timings, restart reconcile, resume reseed), run card 3c (deck, media and platform blocks, form answers, memory, MCP), run card 3f and routing the OD Next create (3e is done in OD-B14 behind an opt-in; until 3f and the routing card 3g, `npm run app` turns the rollout off for `rust`), card 4b (tool token), card 4c (deliverable syntax check), card 4d (task-list recall on follow-ups), run card 5 (other agents), run card 6 (telemetry), and Spekin projects with metadata (the plugin path of run card 3). Card 4c: done in OD-B16. Card 4d: done in OD-B17. Run card 2: done in OD-B18; card 2b (the post-tool continue, the continuation context) is open.

#### Status

`done, part blocked` (5 Dec 2026, branch `od-b13-run-card-4`). Items 1 (end of a run, but the syntax check), 2 (sessions and resume), 3 (dedupe), 5 (steering) and 6 (parity) are done; item 4 (tool token) is blocked as above. The default stays `daemon`.

#### Evidence (macOS, Node 26.13.0)

- `cargo test -p spekin-server --release`: 280 passed, 0 failed. `cargo clippy --release --all-targets -- -D warnings`: exit 0. `cargo fmt --check`: clean.
- `node tools/parity/run-start-golden.mjs`: 15/15 equal (the 8 earlier scenarios unchanged; two turns, chat follow-up, daemon then Rust, dedupe, steer, model changed, instructions changed).
- Goldens current: artifact-fs 61 tree and 13 path cases, produced 38, html-versions 48, deliverable 140, prompt 32 cases (4/4 files), od-next-create 2/2 files; usage 503, timing 430, status 135, question-form 1021, claude-stream 534 pass.
- `npm run gate`: exit 0 (rules ok 1,652 files; Vitest 71 files, 772 tests).
- `npm run gate:od:fixture`: exit 0; agents, agents-failing, agents-hanging, agents-live, agents-missing, conversations, files, health, previews, projects and runs all ported 100% (11 groups).
- `node tools/e2e/live/od-b13.mjs` (5451/9451/9452, mock claude): daemon exit 0, 33 PASS (rust 0, daemon 2 chat starts); rust exit 0, 34 PASS (rust 2, daemon 0), equal to the daemon mode in 9/9 records (prompts but the tool-token line, `promptCache`, sessions, produced files, versions, sidecar, artifact rows, artifact paths, steered words). Two turns from Spekin's chat (the second resumed, `promptCache` hit, `native_session_recovery` resume_attempted then resumed, two AI versions of `index.html`), dedupe through the proxy (reused, then 409), steering through the proxy (delivered, the agent answered with the words, kept as a user message, a late steer 409 `RUN_STEERING_CLOSED`); 0 page errors, no sideways scroll (1440 <= 1440), Ctrl+C left no process.
- Earlier proofs, both ways: `od-b9.mjs` daemon 23 PASS, rust 23 PASS; `od-b10.mjs` daemon 16, rust 18; `od-b11.mjs` daemon 18, rust 20; `od-b12.mjs` daemon 17 (the cross-mode compare is a note when that mode runs first), rust 18. All exit 0, 0 FAIL.
- GitHub CI on pull request #145: web, rust and state-gate pass. The first run failed on Linux in two golden tests (artifact-fs fixtures with names that differ only by case, which macOS folds; a directory's stat size in the produced test); the fixtures were renamed and re-recorded, and a directory row is compared without its size.

#### Left, as cards

1. **Card 4b, the tool token:** the tool endpoints (`/api/tools/*`, project export) in Rust, or a token hand-off the daemon accepts; then Rust grants the token, and the prompt line and `SPEKIN_RUNS_PROMPT_TOOL_TOKEN` go.
2. **Card 4c, the deliverable syntax check:** `web-syntax@1` and `host-safe-fixer@2` (`finalizeSuccessfulRunDeliverable`), the diagnostic and `end.deliverableSyntaxValidation`. Done in OD-B16.
3. **Card 4d, task lists on follow-ups:** the daemon's recall of an earlier turn's `TodoWrite` list, so those follow-ups stay in Rust. Done in OD-B17.
4. Into **run card 2**: the resume reseed after a failed `--resume`. OD-B18: done.

#### Not checked

- A real claude CLI: only the mock claude (live proof, parity scenarios) and a shell stand-in (cargo test).
- Windows and Linux.
- Video covers (ffmpeg) and image snapshots at their quota limits end to end (the produced golden covers them; the live runs write one HTML page).
- A Rust server restart between two turns; a steer racing the end of a turn; two runs in one folder at once.
- OpenDesign's own screens starting or steering a run with `SPEKIN_ENGINE_RUNS=rust`.
- GitHub CI on other platforms than the workflow's runner.

### OD-B14: an OD Next first turn in Rust, the end of an OD Next run (5 Dec 2026)

**Continue prompt:**

```text
Repo github.com/yravg/Spekin, branch od-b14-od-next-runs. Read AGENTS.md, then docs/handoff/real-app.md
sections OD-B11, OD-B12, OD-B13 and OD-B14. Behind the opt-in SPEKIN_RUNS_OD_NEXT=take (parity scenarios
and the live proof only), Rust takes a first OD Next turn end to end: the create (run card 3d), the run and
its end (run card 3e: reply protocol, settlement, write evidence, task lifecycle, strategyTask in state.json,
the end event and the status answer), equal with the daemon. Open: run card 3f (OD Next follow-ups: the
production continuation run, the cold production bundle, the follow-up task with the prior transcript, the
resumed delta), so the create is not routed: without the opt-in every OD Next start stays with the daemon,
and npm run app still turns the rollout off for rust. Next: cards 3f-1, 3f-2, 3f-3, then 3g (route the
create); see "Left, as cards" below. The default stays daemon. Checks that must pass: npm run gate,
npm run gate:od:fixture, cargo test -p spekin-server --release, cargo clippy --release --all-targets --
-D warnings, cargo fmt --check,
node tools/parity/{prompt,run-start,od-next-create,artifact-fs,produced,html-versions,deliverable}-golden.mjs,
SPEKIN_ENGINE_RUNS=rust|daemon node tools/e2e/live/od-b14.mjs (ports 5461/9461/9462) and od-b9 to od-b13.
```

Run cards 3e and 3f, then routing the create (3d). One writer per run: an OD Next run Rust starts is ended by Rust; an OD Next start Rust refuses (no opt-in, or a follow-up turn) goes to the daemon whole.

#### What was built

| Piece | Where |
|---|---|
| 1. The opt-in `SPEKIN_RUNS_OD_NEXT=take`: off by default; with it, and only with it, Rust takes an OD Next start | `crates/spekin-server/src/lib.rs` (`od_next_takes_runs`, `with_od_next_runs`), `main.rs` |
| 2. Which OD Next starts Rust takes: the rollout is not off, the opt-in is set, a first turn (a follow-up is refused with a reason naming run card 3f), `SPEKIN_OD_ROOT` set, and `od_next_create::decide` gives effective mode `active` with the plugin present; then the create's plan and write (OD-B12) with Rust's run id, and its answer fields on the 202 | `runs/start.rs` (`check`, `od_next_turn`) |
| 3. The run, in the daemon's order: the pipeline-stage frames, `run_devloop_iterations` and stage shells; the task's agent start (`display_timing_json` span, revision +1) and `start.strategyTask`; the `skill_discovery_policy` diagnostic; the OD Next bundle from the OD-B11 composer (prompt, `promptTelemetry`, `promptCache`, stable hash); `applied_plugin_snapshot_json` on the user message; `state.json` `appliedPluginSnapshotId`, `strategyTask`, `odNextTaskInputSnapshot` | `start.rs` (`drive`, `before_od_next`, `compose_od_next`), `live.rs` (`OdNextFields`), `persist.rs` (`user_snapshot`) |
| 4. The reply protocol (`createOdNextRunProtocol`): the legacy block filter and the production-ready marker stream; text held per line, the tail released at the finish; the marker read only with the run's key and outside code | `runs/od_next_run.rs` (`Protocol`) |
| 5. The end of an OD Next run: write evidence (`strategy_task_run_write_evidence`, source mask filesystem 1 / tool stream 2), `child_evidence_coverage_v1`, `settleMarkerTurn` (verdict, settlement facts in schema order, revision +1, the intent resolution) on success, `reconcileStrategyTaskRunTerminal` on failure, `cancelStrategyTaskExecution` on a stop, `filesystem_empty_answer_autofilled`, the task's agent end before the `end` event (`end.strategyTask`), devloop `tokens_used` | `od_next_run.rs` (`settle`, `reconcile_terminal`, `cancel`, `write_evidence`, `child_coverage`, `lifecycle`, `devloop_tokens`), `start.rs` (`finish`, `cancel`, `empty_answer`), `usage.rs` (`total_tokens`) |
| 6. The status answer of a live OD Next run: `pluginId`, `strategyTask` (projection in the daemon's key order), `taskTelemetry` | `runs/mod.rs` (`live_task`), `od_next_run.rs` (`task_in_order`) |
| 7. Unit tests: five protocol cases checked against the daemon's compiled protocol on the same inputs, the fallback file names, a settled turn (timing JSON, facts, revision 3, evidence), a failed or stopped run | `od_next_run.rs` (8 tests) |
| 8. Run-start scenarios `od-next write` and `od-next then daemon`; the strategy rows compared | `tools/parity/run-start-golden.mjs` (`strategyRows`, `odNextTurnRecords`) |
| 9. The live proof: an OD Next first turn by Rust writes `index.html`, the follow-up by the daemon resumes | `tools/e2e/live/od-b14.mjs` |

#### Decision: run card 3f is not done, so the create is not routed

The card routes the create only if 3e and 3f are both at 100%. 3e is, for first turns. 3f is not: the production continuation run after a production-ready marker (`prepareMarkerContinuation`, `composeOdNextMarkerProductionTurn`, `composeColdProductionBundle`), the follow-up task with `continued_from_task_execution_id` and the prior transcript in its bundle (OD-B11's composer refuses it), and the resumed delta (`composeResumedRequest`) are not in Rust. So:

- Without the opt-in, Rust refuses every OD Next start (the reason names `SPEKIN_RUNS_OD_NEXT`) and the daemon takes it, as before.
- With the opt-in, Rust still refuses an OD Next follow-up (the reason names run card 3f), so a conversation's later turns are the daemon's.
- `npm run app` still turns the rollout off for `rust` (`tools/app/lib.mjs`, `rolloutFor`).
- Never set the opt-in in the app: a reply with the production-ready marker would be settled as ended, with no production run (`settle(..., may_continue_here = false)`).

#### Compared, and how

- `run-start-golden.mjs`: 17 of 17 scenarios equal. New: `od-next write` (a first turn that writes `index.html`; SSE 24/24 frames, prompt 77,867 bytes) and `od-next then daemon` (Rust's first turn, then the daemon's follow-up, equal to daemon after daemon; the resumed prompt 2,618 bytes). `od-next` (29/29 frames) and `od-next settings` (29/29, prompt 78,095 bytes) now have Rust start and end the run (`startedBy` rust); the create replay stays 134/134 values. Now compared: the rows of `strategy_task_executions` and `strategy_task_runs` after the run (outcome, revision, `display_timing_json`, settlement reason and facts), `strategy_task_run_write_evidence` and the intent resolution, with the create's tables. New normalisation: span start and end times inside JSON text.
- Not a scenario: a Rust follow-up after a Rust turn, because Rust refuses it (run card 3f).
- `od-b14.mjs` writes a record per mode and compares 9/9 keys: prompts, tasks, runs, evidence, devloop, frames, strategy tasks (key order aside, as the status answer is read), telemetry, `state.json`.

#### Known differences and limits

- **Production-ready marker (3f-1):** Rust settles such a reply as ended; the daemon starts the production continuation run.
- **Sub-agent coverage:** Rust's `child_evidence_coverage_v1` reports no children; Task sub-agents in a claude run are not counted. Still open after OD-B16 (card 4e-2). Done in OD-B17.
- **Empty-answer autofill:** Rust sends `filesystem_empty_answer_autofilled` only for OD Next runs; the daemon sends it for any filesystem run that wrote files and showed no text, legacy runs too (card 4e). Done for legacy runs in OD-B16.
- **Lowercasing:** the legacy block filter lowercases ASCII only; JavaScript's `toLowerCase` is Unicode. Only a reply with letters whose lowercase changes length (such as `İ`) before a block could split differently. Not fuzzed.
- **Tool token (card 4b):** Rust grants none, so the session's stable prompt hash differs from the daemon's. When the daemon resumes a Rust turn, its `promptCache` reports `stable-prompt-changed` where daemon after daemon reports none. The prompt it sends is the same (2,618 bytes); the proof prints this as a note.
- **Syntax check (card 4c):** the `deliverable_syntax_validation` diagnostic is not sent; the proof leaves it out of the compared frames. Done in OD-B16: sent and compared.
- **Runs list:** `/od/api/runs?projectId=` lists a live Rust OD Next run without `strategyTask`.
- **Rollout:** only effective mode `active` is taken; `observe` and any refusal from the create's decision stay with the daemon.

#### What still blocks `rust` as the default

Run card 3f (3f-1 to 3f-3) and routing the create (3g): done in OD-B15. Still: run card 2 (failure classification, retries, watchdog, cancel timings, restart reconcile, resume reseed), run card 3c (deck, media and platform blocks, form answers, memory, MCP), cards 4b (tool token), 4c (syntax check), 4d (task-list recall), 4e (autofill for legacy runs), run card 5 (other agents), run card 6 (telemetry), and Spekin projects with metadata. Card 4c and the legacy autofill of 4e: done in OD-B16; 4e-2 (sub-agent coverage) is still open. Cards 4d and 4e-2: done in OD-B17. Run card 2: done in OD-B18; card 2b (the post-tool continue, the continuation context) is open.

#### Status

`done, part open` (5 Dec 2026, branch `od-b14-od-next-runs`). Item 1 (3e, for first turns), item 4 (parity scenarios, except Rust after Rust, which needs 3f), item 5 (default unchanged) and item 6 (live proof) are done. Item 2 (3f) and item 3 (routing the create) are open. The default stays `daemon`.

#### Evidence (macOS, Node 26.13.0)

- `cargo test -p spekin-server --release`: 288 passed, 0 failed (8 new in `od_next_run`). `cargo clippy --release --all-targets -- -D warnings`: exit 0. `cargo fmt --check`: clean.
- `node tools/parity/run-start-golden.mjs`: exit 0, 17/17 scenarios equal.
- Goldens current, all exit 0: prompt 32 cases (OD Next 4 real turns, 65 cases; 4/4 files), od-next-create 43 environments x 6 turns (2/2 files), artifact-fs 61 tree and 13 path cases, produced 38, html-versions 48, deliverable 140; usage 503, timing 430, status 135, question-form 1021, claude-stream 534 pass. `git status` clean after them.
- `npm run gate`: exit 0 (rules ok 1,655 files; licences 198 npm, 268 crates, 0 Python; 45 boards, 246 states; Vitest 71 files, 772 tests).
- `npm run gate:od:fixture`: exit 0, 11 groups ported 100%.
- `node tools/e2e/live/od-b14.mjs` (5461/9461/9462, mock claude, `OD_NEXT_STRATEGY_ROLLOUT=active`): daemon exit 0, 24 PASS (daemon 2 starts); rust exit 0, 24 PASS (rust 1, daemon 1), equal to the daemon mode in 9/9 records. The first turn writes `index.html` (prompt 77,866 bytes); the status answer has `strategyTask`, `taskTelemetry` and `pluginId`; write evidence recorded; the follow-up resumes the session with the 2,618-byte delta and continues the task (two tasks). `promptCache` miss reasons: daemon mode `new-session` then none; rust mode `new-session` then `stable-prompt-changed` (card 4b). 0 page errors, no sideways scroll (1440 <= 1440), Ctrl+C left no process.
- Earlier proofs, both ways, all exit 0, 0 FAIL: `od-b9.mjs` daemon 23 PASS, rust 23; `od-b10.mjs` daemon 16, rust 18; `od-b11.mjs` daemon 18, rust 20; `od-b12.mjs` daemon 17, rust 18; `od-b13.mjs` daemon 33, rust 34.

#### Left, as cards

1. **Run card 3f-1, the production continuation:** `prepareMarkerContinuation`, `composeOdNextMarkerProductionTurn`, `composeColdProductionBundle`, and the continuation run with its lineage, started by Rust after its own marker turn; then call `settle` with `may_continue_here` true. Golden: a mock reply with the marker. Done in OD-B15.
2. **Run card 3f-2, the follow-up create:** the follow-up task with `continued_from_task_execution_id` and the prior transcript in its bundle (the OD-B11 composer refuses it today). Done in OD-B15.
3. **Run card 3f-3, the resumed delta** for OD Next follow-ups (`composeResumedRequest` with `agent_sessions`). Golden: Rust after Rust. Done in OD-B15.
4. **Card 3g, route the create:** drop the opt-in, stop turning the rollout off for `rust` in `tools/app/lib.mjs`, and update the od-b11 and od-b12 proofs, which expect the refusal. Done in OD-B15.
5. **Card 4e:** `filesystem_empty_answer_autofilled` for legacy runs, and Task sub-agents counted in `child_evidence_coverage_v1`. The legacy autofill is done in OD-B16; the sub-agent coverage is card 4e-2, done in OD-B17.

#### Not checked

- A real claude CLI: only the mock claude (live proof, parity scenarios).
- Windows and Linux on this machine (GitHub CI runs Linux).
- A reply with the production-ready marker end to end (unit tests only).
- A failed or stopped OD Next run end to end (unit tests only).
- Task types other than discovery end to end; `observe` mode.
- A Rust server restart during an OD Next run.
- OpenDesign's own screens starting an OD Next run with `SPEKIN_ENGINE_RUNS=rust`.

### OD-B15: OD Next follow-up turns in Rust, the create routed (5 Dec 2026)

> **Continue prompt.** Repo github.com/yravg/Spekin, branch `od-b15-od-next-follow-ups` (or `main` once its pull request is merged). Read AGENTS.md, then this section with its "What still blocks `rust` as the default" and "Left, as cards". Next step: **card 4c, the deliverable syntax check in Rust** (then 4d, 2, 3c, 4b, 5, 6, one card per pull request). Checks that must pass: `npm run gate`, `npm run gate:od:fixture`, `cargo test -p spekin-server --release`, `cargo clippy --release --all-targets -- -D warnings`, `cargo fmt --check`, `node tools/parity/prompt-golden.mjs`, `node tools/parity/run-start-golden.mjs` (20/20), the other goldens in `tools/parity/`, and the live proofs od-b9 to od-b15 in both modes (`SPEKIN_ENGINE_RUNS=daemon|rust node tools/e2e/live/od-b15.mjs`, ports 5471/9471/9472).

Run cards 3f-1 to 3f-3 and card 3g, behind `SPEKIN_ENGINE_RUNS=rust`. The default stays `daemon`. With `rust`, the Rust server now takes every start the engine's OD Next rollout takes: the first turn, the production run after a production-ready marker, and follow-up turns, on a conversation Rust started or one the daemon started. `SPEKIN_RUNS_OD_NEXT=daemon` leaves them to the daemon (the old opt-in `take` is gone).

#### What was built

- `runs/prompt/od_next_follow.rs` (new): the production turn (`composeOdNextMarkerProductionTurn`, XML `open_design_request_turn`, stage production), the cold production bundle (`composeColdProductionBundle`), the resumed delta (`composeResumedRequest`, null when the stable instructions changed), the hand-off transcript (`strategyHandoffTranscript`), the final-text identity JSON. 7 tests replay `runs/golden/od_next_follow.json`.
- `runs/od_next_run.rs`: `task_of_run`, `continue_production` (one IMMEDIATE transaction: the plan run settles plan_ready with reason "continued", the task moves to production/running, the production run row is written with its lineage and cold text), `keep_resume_text`. Unit test `a_marker_reply_hands_the_task_to_its_production_run`.
- `runs/start.rs`: after a marker reply the server starts the production run itself (ids `odnext_assistant_`/`odnext_run_` from the task, its fingerprint, the transport diagnostic, resume or cold start), latches the production intent signals on the conversation, and sends `OD_NEXT_CONTINUATION_FAILED` and fails the task if the hand-off cannot be written (never a marker reply settled with no production run). A later turn resolves the task of the latest reply (`od_next_follow_of`) and creates the follow-up task with `continued_from_task_execution_id` and the transcript in its bundle (`od_next_create.rs`). `persist.rs`: `claim_assistant` for the production reply. `live.rs`: an empty `clientType` is not written.
- Card 3g: `main.rs` takes OD Next starts unless `SPEKIN_RUNS_OD_NEXT=daemon`; `tools/app/lib.mjs` no longer turns the rollout off for `rust` (`rolloutFor` removed; both servers read the shell's setting, the engine's default `active` when unset).
- Mock claude: `[mock:ready]` replies a plan with the marker; a production turn writes index.html.

#### Decision: the create is routed (card 3g)

3f-1 to 3f-3 are equal with the daemon in every scenario and proof (below), so the opt-in is dropped. One writer per run holds: Rust refuses (the daemon takes the start) when its create cannot be prepared, when the claude CLI is missing, when the earlier task is still running or plan_ready, when its bundle is another version, when the latest reply has no OD Next task, and when the transcript holds an artifact or question form. The daemon's `automaticOdNextFallbackDecision` (runtime detection throwing, prestart preparation failing) is therefore reached the daemon's own way: Rust leaves such a start to it.

#### Compared, and how

- `tools/parity/run-start-golden.mjs`: 3 new scenarios with the rollout on: `od-next marker` (turn 1 SSE 19/19, prompt 77,880 bytes; production run SSE 19/19, prompt 7,236 bytes; 3/3 messages), `od-next follow-up` (Rust after Rust: turn 2 SSE 24/24, resumed delta 2,618 bytes; 5/5 messages, 1/1 sessions), `od-next after daemon` (Rust after the daemon, same numbers). Records compared: prompts, SSE, status, journal, state.json, task executions and runs with lineage, messages, agent_sessions, files. Legacy scenarios now set `OD_NEXT_STRATEGY_ROLLOUT=off` themselves (they relied on the app's default). 20/20 equal.
- `tools/parity/prompt-golden.mjs`: 8 production turns, 4 cold production bundles, 4 follow-up bundles, 8 resumed deltas (3 full bundles, where the stable instructions changed), 5 hand-off transcripts, from the daemon's own code; 6/6 files current.
- `tools/e2e/live/od-b15.mjs`: what each mode leaves (prompts, tasks, runs with lineage, replies, write evidence, devloop rows, journals, status `strategyTask` and `taskTelemetry`, state.json) normalised and compared: 10/10 equal.

#### Known differences and limits

- Rust grants no tool token (card 4b): the stable prompt hash in promptCache differs from the daemon's; the prompt bytes are equal. od-b11 now notes this instead of comparing it in the rust mode.
- The cold production transport (no session to resume) is covered by prompt-golden only; every live run and scenario resumed.
- The deliverable syntax diagnostic (card 4c) is not sent by Rust, as in OD-B14. Done in OD-B16.
- Only effective mode `active` is taken; `observe` stays the daemon's.

#### What still blocks `rust` as the default

Run card 2 (failure classification, retries, watchdog, cancel timings, restart reconcile, resume reseed), run card 3c (deck, media and platform blocks, form answers, memory, MCP), cards 4b (tool token), 4c (syntax check), 4d (task-list recall), 4e (autofill for legacy runs, sub-agent coverage), run card 5 (other agents), run card 6 (telemetry), and Spekin projects with metadata. OD Next follow-ups and the routing (3f, 3g) no longer block. Card 4c and the legacy autofill of 4e: done in OD-B16; 4e-2 (sub-agent coverage) is still open. Cards 4d and 4e-2: done in OD-B17. Run card 2: done in OD-B18; card 2b (the post-tool continue, the continuation context) is open.

#### Status

| Item | Status | Commit |
|---|---|---|
| 3f-1 production continuation | done | 8ff29f1, a17c182 |
| 3f-2 follow-up create | done | a17c182 |
| 3f-3 resumed delta | done | a17c182 |
| 3g route the create | done | 72bad76, 4e9924c |
| live proof od-b15 | done | 172f3a8 |
| `rust` as the default | open | (cards above) |

Overall: done, part open (the default stays `daemon`).

#### Evidence (macOS, Node 26.13.0)

- `npm run gate` exit 0; `npm run gate:od:fixture` exit 0 (runs ported 100%).
- `cargo test -p spekin-server --release`: 296 passed, 0 failed; `cargo clippy --release --all-targets -- -D warnings` clean; `cargo fmt --check` clean.
- run-start-golden 20/20; prompt-golden 32 cases, OD Next 65 cases, OD-B15 cases as above, 6/6 files current; od-next-create-golden 43 environments x 6 turns, 2/2 current; artifact-fs 61 tree + 13 path cases; produced 38; html-versions 48; deliverable 140; usage 503; timing 430; status 135; question-form 1,021; claude-stream 534 stream cases; preview golden current.
- od-b15 both modes passed: prompts 77,879/7,236/2,618 bytes, both chat turns by Rust in the rust mode (rust 2, daemon 0) and by the daemon in the daemon mode, records equal 10/10, 0 page errors, no sideways scroll (1440 <= 1440), Ctrl+C left no process.
- Earlier proofs, both modes, all passed: od-b9 (rust: rust 2, daemon 1), od-b10, od-b11 (updated: rust mode now taken by Rust, prompt 1,103/1,103 lines equal), od-b12 (updated: create compared in 134 values, equal across modes), od-b13 (9/9), od-b14 (updated: the follow-up is Rust's in the rust mode, 9/9).

#### Left, as cards

1. **Card 4c:** the deliverable syntax check in Rust (`diagnostic:deliverable_syntax_validation`). Done in OD-B16.
2. **Card 4b:** the tool token, so the stable prompt hash matches.
3. **Card 4e:** `filesystem_empty_answer_autofilled` for legacy runs, and Task sub-agents counted in `child_evidence_coverage_v1`. Part done in OD-B16 (the legacy autofill); the sub-agent coverage is card 4e-2, done in OD-B17.
4. Then 4d, 2, 3c, 5, 6 as listed in "What still blocks". 4d: done in OD-B17.

#### Not checked

- A real claude CLI: only the mock claude.
- Windows and Linux on this machine (GitHub CI runs Linux).
- The cold production transport end to end (prompt-golden only).
- `OD_NEXT_CONTINUATION_FAILED` end to end (a hand-off that cannot be written); unit paths only.
- A Rust server restart between a marker reply and its production run.
- `observe` mode and task types other than discovery end to end.
- OpenDesign's own screens with `SPEKIN_ENGINE_RUNS=rust`.
- `npm run e2e:live` as a whole (the lead runs it).

### OD-B16: the end-of-run checks in Rust, the deliverable syntax check and the empty answer (5 Dec 2026)

> **Continue prompt.** Repo github.com/yravg/Spekin, branch `od-b16-end-of-run-checks` (or `main` once its pull request is merged). Read AGENTS.md, then this section with its "What still blocks `rust` as the default" and "Left, as cards". Next step: **card 4e-2, Task sub-agents counted in `child_evidence_coverage_v1`** (then 4b, 4d, 2, 3c, 5, 6, one card per pull request). Checks that must pass: `npm run gate`, `npm run gate:od:fixture`, `cargo test -p spekin-server --release`, `cargo clippy --release --all-targets -- -D warnings`, `cargo fmt --check`, `node tools/parity/run-start-golden.mjs` (24/24), `node tools/parity/syntax-golden.mjs` and the other goldens in `tools/parity/`, and the live proofs od-b9 to od-b16 in both modes (`SPEKIN_ENGINE_RUNS=daemon|rust node tools/e2e/live/od-b16.mjs`, ports 5481/9481/9482).

Card 4c and the first half of card 4e, behind `SPEKIN_ENGINE_RUNS=rust`, for every run Rust takes (legacy and OD Next). The default stays `daemon`.

#### What was built

| Piece | Where |
|---|---|
| 1. The deliverable syntax check (`web-syntax@1`, `checkDeliverableSyntax`): the entry and the related code files (`renderDependencyTouchedPaths`), the limits (100 files, 2 MiB a file, 8 MiB in all), paths outside the project and symlinks out of it, the candidate hash, which inline scripts are parsed and with which parser options, the fatal HTML parse errors, the diagnostic codes (`stableCode`) and the result | `crates/spekin-server/src/runs/syntax/check.rs` |
| 2. The safe fixer (`host-safe-fixer@2`, deliverable-syntax-safe-fix.ts and deliverable-syntax-quotes.ts): its six rules (`insert_missing_closing_delimiter`, `close_unterminated_block_comment`, `close_unterminated_string`, `close_unterminated_template`, `normalize_mismatched_string_quote`, `normalize_html_attribute_quotes`), its refusals, and the guarded commit (content checked twice around a sibling temporary file, then an atomic rename); all offsets in UTF-16 units as the daemon's | `syntax/fix.rs`, `syntax/text.rs` |
| 3. The finalizer (`finalizeDeliverableSyntax`): the loop of checks and staged patches (8 patches, 32 edited characters, 1 s), the repair decision, the metrics, the `finalization` summary, the `internal_error` outcome; the `deliverable_syntax_validation` diagnostic and the delivery window (`recordDeliverableSyntaxDelivery`); `OD_DELIVERABLE_SYNTAX_FINALIZER` read as the daemon reads it | `syntax/mod.rs` |
| 4. The parsers asked (see the decision below) | `syntax/oracle.mjs`, `syntax/oracle.rs` |
| 5. The end of a run: after the deliverable verdict and before the artifact rows and page versions read the files, the check and its repair; `deliverableSyntaxValidation` and `deliverableSyntaxRepair` on the run (`state.json`, the status answer, `end`, in the daemon's places), the diagnostic before `html_version_snapshot_failed`; the deliverable check of an OD Next run now passes `allowIndependentOutput` (and `allowMultipleOutputCandidates` for a discovery task) as the daemon does | `runs/start.rs` (`end_of_run`, `finish`), `runs/live.rs` |
| 6. Card 4e, first half: `filesystem_empty_answer_autofilled` for legacy runs, and the fallback reply (`filesystemEmptyAnswerFallbackText`, "Wrote index.html.") a legacy run shows | `start.rs` (`empty_answer`, `empty_answer_text`) |
| 7. Golden from the compiled daemon: 47 cases, and the parsers' answers the Rust test replays (`syntax_tape.json`, checked against the parsers by the golden script) | `tools/parity/syntax-golden.mjs`; `runs/golden/syntax.json`, `runs/golden/syntax_tape.json`; `syntax/tests.rs` (3 tests) |
| 8. Mock claude: `[mock:syntaxfix]` (a script missing a closing paren), `[mock:syntaxbad]` (a stray closing brace), `[mock:quiet]` (writes index.html, no text) | `tools/e2e/live/mock/claude.mjs` |
| 9. Run-start scenarios and the live proof | `tools/parity/run-start-golden.mjs`, `tools/e2e/live/od-b16.mjs` |

#### Decision: the parsers are the daemon's own; every rule around them is Rust's

What `web-syntax@1` reports is `@babel/parser`'s own error message and position (Babel has some 200 error templates, with the `jsx` and `typescript` plugins for `text/babel` scripts), parse5's error codes and locations through cheerio, and acorn's tokens in the fixer's rules. A Rust parser (oxc, swc, boa) gives other messages and positions, so byte-equal output for any page would mean porting Babel. So the port keeps every rule in Rust (which files, limits, hashing, which scripts and options, the codes, the repair decision, the metrics, the six fixer rules, the commit, the finalizer loop, the event and the record fields) and asks the three parsers, the daemon's pinned copies (`@babel/parser` 7.29.3, cheerio 1.2.0, acorn 8.15.0 under `$SPEKIN_OD_ROOT/apps/daemon/node_modules`), through `syntax/oracle.mjs`: one `node` process per finished run whose deliverable is a valid Web page, one JSON line per question. `npm run app` builds the daemon and sets `SPEKIN_OD_ROOT` for `rust`, so both are always there in the app; without them the check gives the daemon's `internal_error` outcome (status `incomplete`), never a failed run (unit test). **Recommendation:** keep it. A native parser (card 4c-2 below) only if node is to leave the run path, accepting that its messages would differ from the daemon's.

#### Compared, and how

- `node tools/parity/syntax-golden.mjs`: 47 cases from the compiled daemon's `finalizeDeliverableSyntax`, with its clocks replaced by counters so the Rust test gives the same: valid pages (no script, external script, a `application/json` script), each of the 7 fatal HTML errors (eof in tag, comment, doctype, cdata, before tag name, script and style text, script comment-like text) and a non-fatal one not reported, every fixer rule repairing (paren, brace, bracket, comment, template, string, mismatched quote, HTML attribute quotes, two patches in a row, a module script, a related file, an entry that is a script), the refusals (a string over lines, a stray brace, a missing semicolon, an apostrophe, a JSX closing tag, a TypeScript error, two errors, an HTML error, errors in two files), files and limits (missing, outside the project, a symlink out of it, mjs and cjs, a TSX file, a non-web entry, a missing entry, a deck, a process tree not quiescent), offsets after an emoji, CRLF, an error on the script tag's line. Every validation (JSON text) and every file after repair equal; the 115 parser answers of the tape equal to what the parsers answer now. Seen failing: one rule name changed in Rust made 1 of 47 differ.
- `node tools/parity/run-start-golden.mjs`: 24 of 24 scenarios equal. `deliverableSyntaxValidation` (state, status, `end`) and the `deliverable_syntax_validation` diagnostic moved from the excluded list into the compared fields (excluded now 7: `analyticsTelemetry`, `terminalLifecycle`, `producedFiles`, `toolTokenExpiresAt` and the status timing, all run card 6 or 4b). New scenarios: `syntax repaired` (repairable, then pass, `insert_missing_closing_delimiter`), `syntax refused` (repairable, `warn no_safe_fix`), `empty answer` (the autofill and its text), `od-next syntax repaired`; the valid page is `write`. In those four the project's files after the run are compared too (4, and 10 for OD Next). New normalisation: the check's durations measured on the clock (keys ending in `DurationMs`).
- `tools/e2e/live/od-b16.mjs` writes a record per mode (the page after repair, its AI versions, the validation, the repair state, the status answer's validation, the diagnostics, the autofill, the replies, the run status) and compares 18/18 keys.
- `od-b14.mjs` and `od-b15.mjs` no longer leave the `deliverable_syntax_validation` diagnostic out of their compared frames.

#### Known differences and limits

- **The parsers run in node** (decision above). The check of a run costs one `node` start; not measured.
- **Sub-agent coverage (card 4e-2):** Rust's `child_evidence_coverage_v1` still reports no children; Task sub-agents in a claude run are not counted. The daemon publishes it only for a run with a strategy task, so only OD Next runs show the difference, and only when the agent starts a sub-agent. Done in OD-B17.
- **One finalizer call per run:** `previousMetrics` and the repair state of an earlier attempt of the same run are not carried, as Rust runs have no retries yet (run card 2). OD-B18: carried now.
- **Live proof page error:** while the run still holds the unrepaired page, Spekin's preview runs its broken script once ("missing ) after argument list"); the proof checks that this is the only error, then reloads and checks 0 page errors with the repaired script running in the preview. Both modes show the same.

#### What still blocks `rust` as the default

Run card 2 (failure classification, retries, watchdog, cancel timings, restart reconcile, resume reseed), run card 3c (deck, media and platform blocks, form answers, memory, MCP), cards 4b (tool token), 4d (task-list recall), 4e-2 (sub-agent coverage), run card 5 (other agents), run card 6 (telemetry), and Spekin projects with metadata. Card 4c and the legacy autofill of 4e no longer block. Cards 4d and 4e-2: done in OD-B17. Run card 2: done in OD-B18; card 2b (the post-tool continue, the continuation context) is open.

#### Status

| Item | Status | Commit |
|---|---|---|
| 4c the syntax check, fixer and finalizer, golden 47 | done | 87d5b50 |
| 4c at the end of a Rust run (state, status, end, diagnostic) | done | 9b32974 |
| 4e-1 the empty answer for legacy runs | done | 9b32974 |
| 4e-2 sub-agents in `child_evidence_coverage_v1` | open | (card below) |
| run-start scenarios, live proof od-b16, od-b14/od-b15 compare the diagnostic | done | 9b32974, 1c5319a, 15e6092 |
| `rust` as the default | open | (cards above) |

Overall: done, part open (4e-2; the default stays `daemon`).

#### Evidence (macOS, Node 26.13.0)

- `cargo test -p spekin-server --release`: 299 passed, 0 failed (3 new in `runs::syntax`). `cargo clippy --release --all-targets -- -D warnings`: clean. `cargo fmt --check`: clean.
- `node tools/parity/syntax-golden.mjs`: exit 0, 47 cases (allow 23, warn no_safe_fix 18, warn check_incomplete 5, skip 1), golden current; tape 115 answers, 0 differ from the parsers.
- `node tools/parity/run-start-golden.mjs`: exit 0, 24/24 scenarios equal (the 20 earlier ones unchanged). `syntax repaired` 18/18 SSE frames, `syntax refused` 18/18, `empty answer` 15/15, `od-next syntax repaired` 25/25 (create replay 134/134 values), each with the project's files compared.
- Goldens current, all exit 0: prompt 32 cases (OD Next 65, 6/6 files), od-next-create 43 environments x 6 turns (2/2 files), artifact-fs 61 tree and 13 path cases, produced 38, html-versions 48, deliverable 140; usage 503, timing 430, status 135, question-form 1,021, claude-stream 534 stream cases. `git status` clean after them.
- `npm run gate`: exit 0 (rules ok 1,673 files; licences 198 npm, 268 crates, 0 Python; 45 boards, 246 states; Vitest 71 files, 772 tests). `npm run gate:od:fixture`: exit 0, runs ported 100% (with the other groups).
- `tools/e2e/live/od-b16.mjs` (5481/9481/9482, mock claude): daemon exit 0, 25 PASS (daemon 2 chat starts); rust exit 0, 25 PASS (rust 2, daemon 0), equal to the daemon mode in 18/18 records. The repaired page on disk, `deliverableSyntaxValidation` repairable then pass (`insert_missing_closing_delimiter`, committed 1), `deliverableSyntaxRepair` attempt 1 by `host_safe_fixer`, one diagnostic (pass, 2 checks), the same validation in the status answer and `end`, the repaired page as the AI version; after a reload the preview runs the repaired script with 0 page errors; the quiet run's `filesystem_empty_answer_autofilled` (index.html) and reply "Wrote index.html."; 0 page errors on Spekin's screens, no sideways scroll (1440 <= 1440), Ctrl+C left no process.
- Earlier proofs, both modes, all exit 0: `od-b9`, `od-b10` (rust: 464 lines, 1 differs, the tool-token line, as before), `od-b11` (1,103 lines, 0 differ), `od-b12` (create 134 values, equal), `od-b13` (9/9), `od-b14` (9/9, now with the syntax diagnostic compared), `od-b15` (10/10, the same).

#### Left, as cards

1. **Card 4e-2, sub-agent coverage:** `claude-child-evidence.ts` (1,109 lines: `createClaudeChildEvidenceCollector`, `adaptClaudeChildRuntimeFactV1`, `adaptClaudeChildToolRuntimeFactV1`) fed from the claude stream (the `Task` tool uses and the frames with a `parent_tool_use_id`), `finishOpenChildEvidence` at the close, and what it publishes (`child_evidence_coverage_v1` with `knownChildCount`, the `normalized_agent_observation_v1` diagnostics if any). Golden from the daemon's collector; a mock `[mock:task]` that starts a sub-agent; a run-start scenario with it on the OD Next path. Done in OD-B17 (the collector, its facts and the coverage; the observation adapters are telemetry, see OD-B17).
2. **Card 4c-2 (only if the owner wants node out of the run path):** a native parser instead of `oracle.mjs`, with the messages it cannot match listed.
3. Then 4b, 4d, 2, 3c, 5, 6 as listed in "What still blocks". 4d: done in OD-B17.

#### Not checked

- A real claude CLI: only the mock claude.
- Windows and Linux on this machine (GitHub CI runs Linux and replays the parser tape there).
- A commit conflict (the page edited while it is checked), a page over the size limits, the repair budget running out and node missing, end to end (golden or unit test only).
- How long the check takes in a run (one node start, the parse): not measured.
- OpenDesign's own screens with `SPEKIN_ENGINE_RUNS=rust`.
- `npm run e2e:live` as a whole (the lead runs it).

### OD-B17: what the claude stream tells, task lists on follow-ups and sub-agent coverage, in Rust (5 Dec 2026)

> **Continue prompt.** Repo github.com/yravg/Spekin, branch `od-b17-task-lists-sub-agents` (or `main` once its pull request is merged). Read AGENTS.md, then this section with its "What still blocks `rust` as the default" and "Left, as cards". Next step: **run card 2, failures, retries and watchdogs in Rust** (then 3c, 4b, 5, 6, one card per pull request). Checks that must pass: `npm run gate`, `npm run gate:od:fixture`, `cargo test -p spekin-server --release`, `cargo clippy --release --all-targets -- -D warnings`, `cargo fmt --check`, `node tools/parity/run-start-golden.mjs` (28/28), `node tools/parity/prompt-golden.mjs`, `node tools/parity/child-evidence-golden.mjs` and the other goldens in `tools/parity/`, and the live proofs od-b9 to od-b17 in both modes (`SPEKIN_ENGINE_RUNS=daemon|rust node tools/e2e/live/od-b17.mjs`, ports 5491/9491/9492).

Cards 4d and 4e-2, behind `SPEKIN_ENGINE_RUNS=rust`. The default stays `daemon`.

#### What was built

| Piece | Where |
|---|---|
| 1. Card 4d, the task-list recall: `latestTodoWriteInputForConversation` (the latest of the conversation's last 8 replies, this turn's own left out, whose events hold a `TodoWrite`-like tool use: `TodoWrite`, `todo_write`, `update_plan`, `write_todos`, `…__todowrite`), `recalledTodosFromTodoWriteInput` (every item of `todos` or `plan`, its wording from `content`/`step`/`description`/`label`/`text`, its status or `completed: true`), `renderUnfinishedTodoRecall` (nothing when every item is completed), placed before the user's words in `composeChatUserRequestForAgent` | `crates/spekin-server/src/runs/prompt/todo_recall.rs` (new); `prompt/mod.rs` (`user_request`, `Input.task_list`) |
| 2. The refusal is gone: a plain follow-up whose earlier turn declared a task list is Rust's (`turn_in`); legacy turns only, as the daemon threads the recall into no OD Next request (its bundle is the turn's input) | `runs/start.rs` (`turn_in`, `compose`) |
| 3. Card 4e-2, the sub-agent evidence collector (`createClaudeChildEvidenceCollector` and `buildSafeChildPromptTelemetry`): the `Task`/`Agent` tool uses that start a sub-agent, the frames with a `parent_tool_use_id`, the sub-agent's own tool calls and results, the `Task` result (`tool_use_result`: status, agent id and type, model, usage, duration), the session and every conflict (session changed, parent rebound, agent type rebound, agent id reused, terminal state, tool name rebound, tool call reused); its facts sent as `claude_child_runtime_fact` and `claude_child_tool_runtime_fact` diagnostics in the stream's order; at the close `finishOpenChildEvidence` (open ones failed or canceled) and `child_evidence_coverage_v1` (`knownChildCount`, availability, limitations, diagnostic counts) | `runs/claude_stream/child.rs` (new, pure, no I/O) |
| 4. Wiring, as `observeClaudeNativeChildBehavior`: a claude run with a strategy task (OD Next first turns, production runs, follow-ups) reads every frame through the collector, keeps a sub-agent's own frames out of the reply (`suppressForwardedSubagentEvents`), and passes `--forward-subagent-text` when the CLI's `--help` lists it; legacy runs are unchanged | `claude_stream/mod.rs` (`Options.observe_children`, `finish_children`), `start.rs` (`drive`, `handle`, `argv`); the old fixed coverage `od_next_run::child_coverage` is gone |
| 5. Goldens from the compiled daemon: `child-evidence-golden.mjs` (42 cases, 128 facts; fed through the daemon's own `createClaudeStreamHandler` as the daemon wires it, a line a chunk on a counting clock; two cases are the mock claude's real `[mock:task]` output); `prompt-golden.mjs` now also records 8 turns with a task list and 15 recall cases | `tools/parity/child-evidence-golden.mjs` (new), `runs/golden/child_evidence.json`; `tools/parity/prompt-golden.mjs`, `runs/golden/prompt.json`; tests `child_evidence_matches_the_daemon`, `the_task_list_recall_is_the_daemons` |
| 6. Mock claude: `[mock:todo]` (a `TodoWrite` with one step done and two open, then index.html), `[mock:task]` (a `Task` sub-agent whose Glob call and answer carry `parent_tool_use_id`, then index.html); `--help` lists `--forward-subagent-text` | `tools/e2e/live/mock/claude.mjs` |
| 7. Run-start scenarios and the live proof | `tools/parity/run-start-golden.mjs`, `tools/e2e/live/od-b17.mjs` (new) |

#### Decision: the collector lives in the server crate, the observation adapters stay with telemetry

The collector is pure logic but reads and writes the daemon's JSON with JavaScript's key order (`runs::js::Js`) and reuses the prompt redaction (`redactPromptText`) already in `crates/spekin-server`; moving those to `spekin-core` would move half the run port with them. So it is a pure module of the server crate (`claude_stream/child.rs`, no I/O, its own golden). The card also names `adaptClaudeChildRuntimeFactV1` and `adaptClaudeChildToolRuntimeFactV1`: in the daemon they are called only by the task observation rollout (`observability/task-observation-rollout.ts`), which turns a finished run's facts into `normalized_agent_observation_v1` observations for the observation export; nothing a run writes (events, rows, state, status) comes from them, and a claude run sends no `normalized_agent_observation_v1` diagnostic (only codex runs do). They go with run card 6 (telemetry), card 4e-3 below. **Recommendation:** keep it so.

#### Compared, and how

- `node tools/parity/child-evidence-golden.mjs`: 42 cases from the compiled daemon (no children with each close, one task through its whole life, a sub-agent's stream events dropped, `Agent` as the tool name, a task with no prompt or type, open at each close, a failed child tool, an assistant error, every `tool_use_result` status, an unknown stop reason, nested tasks, an unknown parent, the session changed, init after a task, no init, every conflict, unsafe tool names, a prompt with paths and keys redacted, a prompt over the 16 KiB limit, usage edge values, frames that are not records, the mock's real output); every event and fact equal as `JSON.stringify` text. Seen failing: a changed code in the golden made 5 of 42 cases differ.
- `node tools/parity/prompt-golden.mjs`: 40 cases (the 32 earlier ones unchanged), 4 task-list inputs each fresh and resumed (recall when a step is open, none when all are completed or the list is empty), 15 recall cases (the latest of several lists, a list with no input, `update_plan` with `plan`/`step`, every wording key, odd statuses, the live `type` shape the daemon does not read, an array input); 6/6 files current.
- `node tools/parity/run-start-golden.mjs`: 28 of 28 scenarios equal (the 24 earlier ones unchanged). New: `task list` (Rust after Rust; turn 2 prompt 6,516 bytes with the recall, checked to be there on both sides), `task list after daemon` (Rust after the daemon, the same), `od-next task` (SSE 33/33 frames; 2 child and 2 tool facts, coverage complete with 1 known, checked), `task` (a legacy run with a sub-agent: no collector, the frames shown as the daemon shows them; SSE 28/28). Seen failing: with the recall turned off in Rust, `task list` differed in exactly the recall block (6,516 against 5,618 bytes).
- `tools/e2e/live/od-b17.mjs` writes a record per mode (the task list declared, the recall block, the request after it, the replies, the run states, the page; the facts, the coverage, the tool calls shown, the reply, the page) and compares 14/14 keys.

#### Known differences and limits

- **Observation adapters:** `adaptClaudeChildRuntimeFactV1` and `adaptClaudeChildToolRuntimeFactV1` are not ported (decision above; card 4e-3 with run card 6).
- **The `timeout` close:** the daemon closes open sub-agents with `timeout` after its first-output deadline or inactivity watchdog; Rust has no watchdogs yet (run card 2), so a Rust run closes them as `complete` (open ones then `stream_incomplete`), `canceled` or `stream_incomplete`. The golden covers `timeout` in the collector. OD-B18: Rust has the inactivity watchdog and closes them with `timeout` as well.
- **Clock:** a fact's times are the time its stdout chunk was read; the daemon reads `Date.now()` per fact. Same millisecond in practice; the parity tools normalise times.
- **Recall and the continuation directive:** the daemon also puts the request a refused session was working on before the recall (`resumeContinuationOriginalRequest`); Rust has no resume reseed yet (run card 2), so that block never comes. OD-B18: the reseed is in Rust; a start carrying the continuation context still goes to the daemon (card 2b).
- **Unfolded events:** a follow-up whose earlier reply still has unfolded event batches stays the daemon's, as before; the recall reads the folded `events_json` only.
- **`--forward-subagent-text`:** sent on OD Next runs when the CLI's `--help` lists it, as the daemon's capability probe does; the mock now lists it, so the OD Next proofs pass it in both modes.

#### What still blocks `rust` as the default

Run card 2 (failure classification, retries, watchdog and the `timeout` close of open sub-agents, cancel timings, restart reconcile, resume reseed and its continuation context), run card 3c (deck, media and platform blocks, form answers, memory, MCP), card 4b (tool token), run card 5 (other agents), run card 6 (telemetry, with the observation adapters of 4e-3), and Spekin projects with metadata. Cards 4d and 4e-2 no longer block. Run card 2: done in OD-B18; card 2b (the post-tool continue, the continuation context) is open.

#### Status

| Item | Status | Commit |
|---|---|---|
| 4d the task-list recall, the refusal gone, prompt golden 8 turns and 15 recall cases | done | c12fc32 |
| 4e-2 the sub-agent collector, its facts and coverage, OD Next wiring, `--forward-subagent-text`, golden 42 cases | done | 131fd10, 95b488a |
| mock `[mock:todo]` and `[mock:task]`, run-start scenarios (28/28) | done | 2ccea6f |
| live proof od-b17 | done | 8db81ba |
| 4e-3 the observation adapters (telemetry) | open | (card below) |
| `rust` as the default | open | (cards above) |

Overall: done, part open (4e-3 goes with run card 6; the default stays `daemon`).

#### Evidence (macOS, Node 26.13.0)

- `cargo test -p spekin-server --release`: 301 passed, 0 failed (2 new: `child_evidence_matches_the_daemon`, `the_task_list_recall_is_the_daemons`). `cargo clippy --release --all-targets -- -D warnings`: clean. `cargo fmt --check`: clean.
- `node tools/parity/child-evidence-golden.mjs`: exit 0, 42 cases, 128 facts, golden current.
- `node tools/parity/run-start-golden.mjs`: exit 0, 28/28 scenarios equal.
- Goldens current, all exit 0: prompt 40 cases (6/6 files), od-next-create 43 environments x 6 turns (2/2 files), syntax 47, artifact-fs 61 tree and 13 path cases, produced 38, html-versions 48, deliverable 140; usage 503, timing 430, status 135, question-form 1,021, claude-stream 534 stream cases, preview golden; `git status` clean after them.
- `npm run gate`: exit 0 (rules ok 1,679 files; licences 198 npm, 268 crates, 0 Python; 45 boards, 246 states; Vitest 71 files, 772 tests). `npm run gate:od:fixture`: exit 0, runs and the other 11 groups ported 100%.
- `tools/e2e/live/od-b17.mjs` (5491/9491/9492, mock claude): daemon exit 0, 36 PASS (daemon 3 chat starts); rust exit 0, 36 PASS (rust 3, daemon 0), equal to the daemon mode in 14/14 records both ways. The follow-up after the task list is taken by Rust; its request opens with the recall (the three steps with their statuses), then "Change it [mock:v2]"; the OD Next run's sub-agent: `claude_child_runtime_fact` started then completed (agent type, redacted prompt of 71 bytes), the Glob call started then completed, `child_evidence_coverage_v1` complete with 1 known, the sub-agent's frames not shown, the `Task` call shown; 0 page errors, no sideways scroll (1440 <= 1440) in both phases, Ctrl+C left no process after each of the two app runs.
- Earlier proofs, both modes, all exit 0, 0 FAIL (daemon mode first, so the rust run compares): `od-b9` daemon 23, rust 23 PASS; `od-b10` 16 / 18 (464 lines, 1 differs, the tool-token line, as before); `od-b11` 18 / 20 (1,103 lines, 0 differ); `od-b12` 17 / 18 (create 134 values, equal); `od-b13` 33 / 34 (9/9 records); `od-b14` 23 / 24 (9/9); `od-b15` 28 / 29 (10/10); `od-b16` 24 / 25 (18/18). None needed a change: the mock's new `--help` line adds `--forward-subagent-text` to OD Next runs in both modes, which no earlier proof compares.

#### Left, as cards

1. **Card 4e-3 (with run card 6), the observation adapters:** `adaptClaudeChildRuntimeFactV1`, `adaptClaudeChildToolRuntimeFactV1` and the task observation export that calls them (`observability/task-observation-rollout.ts`, `runtime-child-observations.ts`), golden from the daemon's adapters on the facts of `child_evidence.json`.
2. Into **run card 2**: the `timeout` close of open sub-agents with the watchdogs, and the continuation context before the recall with the resume reseed. OD-B18: done, but for the continuation context (card 2b).
3. Then 2, 3c, 4b, 5, 6 as listed in "What still blocks". OD-B18: 2 done; 2b added.

#### Not checked

- A real claude CLI and its real sub-agent frames: only the mock claude (its frames follow the shapes the daemon's collector reads; the golden adds made-up ones).
- Windows and Linux on this machine (GitHub CI runs Linux).
- A follow-up after a task list on a resumed session that claude refuses (no reseed in Rust, run card 2).
- A sub-agent in a production run or an OD Next follow-up end to end (the same code path; golden and the first turn only).
- OpenDesign's own screens with `SPEKIN_ENGINE_RUNS=rust`.
- `npm run e2e:live` as a whole (the lead runs it).

### OD-B18: run card 2, failures, retries, watchdogs, cancel timings, restart reconcile and the resume reseed, in Rust (5 Dec 2026)

> **Continue prompt.** Repo github.com/yravg/Spekin, branch `od-b18-run-card-2` (or `main` once its pull request is merged). Read AGENTS.md, then this section with its "What still blocks `rust` as the default" and "Left, as cards". Next step: **card 2b, the post-tool native-session continue in Rust** (then 3c, 4b, 5, 6, one card per pull request). Checks that must pass: `npm run gate`, `npm run gate:od:fixture`, `cargo test -p spekin-server --release`, `cargo clippy --release --all-targets -- -D warnings`, `cargo fmt --check`, `node tools/parity/run-start-golden.mjs` (41/41), `node tools/parity/failure-golden.mjs`, `node tools/parity/prompt-golden.mjs` and the other goldens in `tools/parity/`, and the live proofs od-b9 to od-b18 in both modes (`SPEKIN_ENGINE_RUNS=daemon|rust node tools/e2e/live/od-b18.mjs`, ports 5501/9501/9502).

Run card 2, behind `SPEKIN_ENGINE_RUNS=rust`, for the claude runs Rust takes (legacy and OD Next). The default stays `daemon`.

#### What was built

| Piece | Where |
|---|---|
| 1. Failure classification, the daemon's: `classifyRunFailure` and its stages, the CLI-failure diagnosis (auth, ACP, upstream and provider patterns, through a port of the JavaScript regex subset they use), the result-frame reader, `resolveAgentResumeFailurePolicy`, `failureCardStderrTail`; the run's side-effect ledger (`createRunSideEffectLedger` and the admission evidence) that the retry gate, the close verdict and the classifier read | `crates/spekin-server/src/runs/failure/` (new: `classify.rs`, `result.rs`, `auth.rs`, `acp.rs`, `patterns.rs`, `re.rs`, `resume.rs`, `retry.rs`, `tail.rs`), `runs/ledger.rs` (new); golden `tools/parity/failure-golden.mjs` (new), `runs/golden/failure.json`, test `failure_matches_the_daemon` |
| 2. Watchdogs: the inactivity watchdog (`OD_CHAT_RUN_INACTIVITY_TIMEOUT_MS`, `OD_CHAT_RUN_INACTIVITY_KILL_GRACE_MS`), `terminalTrigger` `inactivity_watchdog`, open sub-agents closed as `timeout`; the syntax helper bounded: `NodeOracle::ask` waits at most `SPEKIN_SYNTAX_HELPER_TIMEOUT_MS` (30 s), then kills the helper and the check gives `internal_error` (the lead's note on #151) | `runs/start.rs` (`pump`), `runs/claude_stream/child.rs`, `runs/syntax/oracle.rs` (tests `a_hung_helper_is_stopped_after_the_bound`, `a_helper_that_ends_is_an_error`) |
| 3. Same-run retries (`decideSafeRunRetry`, `computeRetryBackoffMs`): the retry frames, `previousMetrics` and the repair state on the run, the superseded attempt's passage dropped from the message (`dropTrailingMessageAgentDeltas`), the error frame's `stderrTail` | `runs/start.rs` (`decide`, `send`), `runs/persist.rs` (`drop_trailing_deltas`, `append_status`), `runs/live.rs` |
| 4. The resume reseed: a resumed session claude refuses is run again on the same run with a new session and the full prompt, as the daemon does; an OD Next run refuses (`AGENT_SESSION_RESUME_FAILED`) under the daemon's own rule (`(!isOdNextInitialRun && !safeColdProduction) \|\| side effects`) | `runs/start.rs` (`reseed`), `runs/session.rs` |
| 5. Cancel timings (`cancel` and `terminateProcessTree` in `runtimes/runs.ts`): stdin closed, `SIGTERM` to the process group, `OD_CHAT_RUN_CANCEL_GRACE_MS` (or `OD_CHAT_RUN_SHUTDOWN_GRACE_MS`, 3,000 ms), `SIGKILL`, `OD_CHAT_RUN_CANCEL_FORCE_WAIT_MS` (500 ms), then the `termination_failed` diagnostic if the group still lives; `cancelRequested` and `childExitObservedAt` on the run; the stop answer with the OD Next task view | `runs/start.rs` (`cancel`, `status_of`), `runs/live.rs` |
| 6. Restart reconcile of the runs this server started: each start leaves a mark in `engine/runs-in-flight` and `engine/runs-owned`; the next start settles a marked run as the daemon settles its own (`canceled`, `cancelOrigin` `daemon_shutdown`, `DAEMON_RESTARTED`, `terminalTrigger` `daemon_restart`, times at its last recorded activity), settles its message and ends its OD Next task; the server prints `settled N interrupted runs and M messages from the last start` | `runs/restart.rs` (new), `projects/store.rs`, `lib.rs` (`reconcile_interrupted_runs`), `main.rs`, `runs/mod.rs`, `runs/store.rs` |
| 7. OD Next failures and stops at parity: the pipeline frames once per run, the ended task kept and saved on a failed or canceled run, write evidence `unknown` when the run left no file, readers wait for the `end` frame | `runs/start.rs`, `runs/od_next_run.rs`, `runs/live.rs` (`ended`) |
| 8. Mock claude failure modes: `[mock:fail]`, `[mock:failwrite]`, `[mock:crash]`, `[mock:streamerror]`, `[mock:silent]`, `[mock:flaky]`, `[mock:noresume]`, `[mock:stopwrite]`, `[mock:stubborn]` (ignores `SIGTERM`) | `tools/e2e/live/mock/claude.mjs` |
| 9. Run-start scenarios (`stopAfter` posts the cancel, `restartAfter` stops the server running the turn hard and starts it again) and the live proof | `tools/parity/run-start-golden.mjs`, `tools/e2e/live/od-b18.mjs` (new) |

#### Decision: which runs Rust settles after a restart

The daemon settles every run its database holds as running. Rust keeps no run table, so a start marks the run (an empty file named by the run id) and the next start settles only marked runs; a run the daemon started stays the daemon's to settle. The owned mark also lets Rust read its own settled run back (it otherwise refuses a run "the engine may still hold in memory"). **Recommendation:** keep it so until runs have one store.

#### Compared, and how

- `node tools/parity/failure-golden.mjs`: 405 cases from the compiled daemon (every classifier stage, the CLI-failure patterns, result frames, the resume policy per agent, the retry and post-tool decisions with fixed random samples, backoff, the stderr tail), replayed by `failure_matches_the_daemon`.
- `node tools/parity/run-start-golden.mjs`: 41 of 41 scenarios equal (the 28 earlier ones unchanged). New: `fail`, `fail after write`, `crash`, `stream error`, `watchdog`, `retry` (a flaky first attempt, retried on the same run), `refused resume` (reseeded), `stop` (a stop with a child process tree), `stop ignored` (`[mock:stubborn]`, cancel grace 700 ms, the kill), `od-next fail`, `od-next stop`, `od-next refused resume` (a task's first run reseeds), `restart` (the server stopped hard 2.5 s into a run and started again). Normalised as before plus the retry delay (`<ms>`), the restart's event batching (`<batches>`, contents folded and compared) and two telemetry times (`langfuseCompletedAt`, `telemetryDelivery`, run card 6).
- `tools/e2e/live/od-b18.mjs` drives Spekin's chat in both modes: a failing run (`[mock:fail]`, the failure card and its stderr), the watchdog (`[mock:silent]`, 5 s), a refused resume reseeded (`[mock:noresume]`), a stop from the Stop run button, and a hard restart of the app during a run; it writes a record per mode and compares them.

#### Known differences and limits

- **Post-tool native-session continue:** the daemon continues a resumed claude session that failed after a tool call (`decidePostToolResumeRecovery`, `POST_TOOL_RESUME_CONTINUATION_PROMPT`). Rust has the decision (golden-equal) but does not run it, so such a run ends failed in Rust. Card 2b. OD-B19: done.
- **The continuation context:** a start with `resumeContinuation` (the request a refused session was working on, `resumeContinuationOriginalRequest` before the task-list recall) is still declined by Rust and goes to the daemon; with it, `endFailedAutomaticContinuation`. Card 2b. OD-B19: done (`endFailedAutomaticContinuation` cannot be reached from a start Rust takes).
- **First-output deadline:** the daemon's applies to ACP agents only; no claude run has one, so Rust has none.
- **Artifact quiet period:** the watchdog's wait for a quiet artifact stream needs live artifacts (card 4b).
- **Restart, event batching:** at a hard stop the daemon and Rust cut `message_event_batches` at different points; the folded events are equal.
- **Restart, `terminalRecoveryReason`:** the daemon's later rewrite of `state.json` drops it; Rust keeps it. Shown, not compared, in the live proof.
- **Restart in `npm run app`:** a dead service stops the whole app, so the live proof restarts all of it (the daemon settles its own runs first); the Rust-only restart is the golden's `restart` scenario.
- **Telemetry times** (`langfuseCompletedAt`, `telemetryDelivery`): run card 6.

#### What still blocks `rust` as the default

Yes, one more than before: **card 2b** (the post-tool native-session continue, the `resumeContinuation` context and `endFailedAutomaticContinuation`), then run card 3c (deck, media and platform blocks, form answers, memory, MCP), card 4b (tool token), run card 5 (other agents), run card 6 (telemetry), and Spekin projects with metadata. Run card 2 itself no longer blocks. OD-B19: card 2b, run card 3c (legacy) and Spekin projects on the OD Next path done; what is left is in OD-B19's list.

#### Status

| Item | Status | Commit |
|---|---|---|
| 1 failure classification, ledger, failure golden | done | 63f43f4, 3e744d3, f93e8ca |
| 2 inactivity watchdog, `timeout` close of sub-agents, syntax helper bound | done | 3e744d3, d714b11 |
| 4 resume reseed (legacy and OD Next) | done | 3e744d3, 2cd0239 |
| 3 cancel timings | done | 546cf6d |
| 5 same-run retries, `previousMetrics`, repair state, the superseded passage dropped | done | 3e744d3, d714b11 |
| 6 restart reconcile of Rust-started runs | done | 546cf6d |
| OD Next failures and stops at parity | done | d714b11, ef59313 |
| run-start scenarios (41/41), live proof od-b18 | done | 546cf6d, af29a0f, 2cd0239 |
| 2b post-tool continue, `resumeContinuation` context | open | (card below) |
| `rust` as the default | open | (cards above) |

Overall: done, part open (card 2b; the default stays `daemon`).

#### Evidence (macOS, Node 26.13.0)

- `cargo test -p spekin-server --release`: 313 passed, 0 failed (new: `failure_matches_the_daemon`, the syntax helper's bound, the restart settle, the retry's dropped passage). `cargo clippy --release --all-targets -- -D warnings`: clean. `cargo fmt --check`: clean.
- `node tools/parity/failure-golden.mjs`: exit 0, 405 cases, golden current.
- `node tools/parity/run-start-golden.mjs`: exit 0, 41/41 scenarios equal (19 kinds normalised, 9 fields excluded until their card).
- Goldens current, all exit 0: prompt 40 cases (6/6 files), od-next-create 43 environments x 6 turns (2/2 files), syntax 47, child-evidence 42 cases (128 facts), artifact-fs 61 tree and 13 path cases, produced 38, html-versions 48, deliverable 140; usage 503, timing 430, status 135, question-form 1,021, claude-stream 534 stream cases; `git status` clean after them.
- `npm run gate`: exit 0 (rules ok 1,696 files; licences 198 npm, 268 crates, 0 Python; 45 boards, 246 states; Vitest 71 files, 772 tests). The first run failed R7 on the made-up `sk-ant-FAKE…` key in the failure golden; it is now `sk-test-FAKE…` (f93e8ca). `npm run gate:od:fixture`: exit 0, runs and the other 10 groups ported 100%.
- `tools/e2e/live/od-b18.mjs` (5501/9501/9502, mock claude): daemon exit 0, 53 PASS (daemon 6 chat starts); rust exit 0, 55 PASS (rust 6, daemon 0); equal to the other mode in 20/20 records both ways (each scenario's status, state, events and turn). 0 page errors and no sideways scroll (1440 <= 1440) in every phase.
- Earlier proofs, both modes, all exit 0, 0 FAIL (daemon mode first): `od-b9` daemon 23, rust 23 PASS; `od-b10` 16 / 18 (464 lines, 1 differs, the tool-token line, as before); `od-b11` 18 / 20 (1,103 lines, 0 differ); `od-b12` 17 / 18 (create 134 values, equal); `od-b13` 33 / 34 (9/9 records); `od-b14` 23 / 24 (9/9); `od-b15` 28 / 29 (10/10); `od-b16` 24 / 25 (18/18); `od-b17` 35 / 36 (14/14; the daemon mode had no earlier rust record in this worktree to compare, hence 35). None needed a change.

#### Left, as cards

1. **Card 2b (OD-B19: done), the post-tool native-session continue:** wire `decide_post_tool_resume` (already golden-equal) into the run loop with `POST_TOOL_RESUME_CONTINUATION_PROMPT`; take starts with `resumeContinuation` (`resumeContinuationOriginalRequest` before the task-list recall) and `endFailedAutomaticContinuation`; a mock mode that fails after a tool call on a resumed session, and run-start scenarios.
2. Then 3c, 4b, 5, 6 as listed in "What still blocks".

#### Not checked

- A real claude CLI failing, hanging or refusing a resume: only the mock claude.
- Windows and Linux on this machine (GitHub CI runs Linux); the signals go through `kill`, so Windows has no cancel path in Rust yet.
- A Rust-only restart inside `npm run app` (the app stops as a whole; the golden covers the Rust-only path).
- A reboot of the Mac during a run.
- OpenDesign's own screens with `SPEKIN_ENGINE_RUNS=rust`.
- `npm run e2e:live` as a whole (the lead runs it).

### OD-B19: card 2b, Spekin's own projects and run card 3c in Rust (5 Dec 2026)

> **Continue prompt.** Repo github.com/yravg/Spekin, branch `od-b19-spekin-projects` (or `main` once its pull request is merged). Read AGENTS.md, then this section with its "What still blocks `rust` as the default" and "Left, as cards". Next step: **run card 3h, the OD Next deck framework, media and platform contract blocks and form-override wording in Rust** (then 3i, A4, B1-B4, 4b, 5, 6; one card per pull request). Checks that must pass: `npm run gate`, `npm run gate:od:fixture`, `cargo test --release`, `cargo clippy --release --all-targets -- -D warnings`, `cargo fmt --check`, `node tools/parity/run-start-golden.mjs` (58/58), `node tools/parity/prompt-golden.mjs` and the other goldens in `tools/parity/`, and the live proofs od-b9 to od-b19 in both modes (`SPEKIN_ENGINE_RUNS=daemon|rust node tools/e2e/live/od-b19.mjs`, ports 5511/9511/9512).

Behind `SPEKIN_ENGINE_RUNS=rust` (the default stays `daemon`), byte-equal with the daemon after the run-start golden's normalisations.

#### What was built

| Piece | Where |
|---|---|
| 1. Card 2b, the post-tool native-session continue: a failed claude run that had called a tool, holds a native session and failed transiently (`decidePostToolResumeRecovery`) runs again on the same run, resuming that session with `POST_TOOL_RESUME_CONTINUATION_PROMPT` (`run_retry_attempted` with `native_session_continue`, the captured-recovery diagnostic, the forced resume context); on OD Next the late `child_evidence_coverage_v1` facts the daemon persists after a watchdog stop. Starts with `resumeContinuation` are taken: the request before the refused session's anchor (`resumeContinuationOriginalRequest`) goes into the prompt when the session cannot be resumed. Mock mode `[mock:posttool]` (a tool call, then silence until the watchdog) | `runs/start.rs` (`continue_session`, `post_tool_decision`, `user_request_before`, `late_child_evidence`, `keep_late_events`), `runs/live.rs` (`ContinuePending`), `runs/session.rs`, `tools/e2e/live/mock/claude.mjs` |
| 2. Spekin's own projects on the OD Next path: a project made by Home or New project (`metadata` `kind: prototype`, `skipDiscoveryBrief`, the automatic `scenarioBinding` to `example-web-prototype`, the pinned plugin snapshot, `pending_prompt`) is accepted, and the bundle states its metadata (`<od-next-context kind="fact" name="project-metadata">`, `OMITTED_PROJECT_METADATA_KEYS`); create and production run | `runs/start.rs` (`project_and_conversation`, `spekin_project`, `project_metadata_of`), `runs/prompt/od_next.rs` (`stable_json`), `runs/od_next_create.rs` |
| 3. Run card 3c in the legacy composer: the intent signals (`extractUserAuthoredSignalText`, the deck, media and platform detectors, `latchConversationIntentSignals`), form answers, personal memory (`composeMemoryBody`), the MCP directive and the project `.mcp.json` claude loads (written or unlinked before each spawn), the deck turn's craft references (`resolveCraftRequirements`, `loadCraftSections` from `<SPEKIN_OD_ROOT>/craft`); the stable `memory`, `intent` and `craft` sections | `runs/prompt/intent.rs`, `memory.rs`, `mcp.rs`, `craft.rs` (new), `runs/prompt/mod.rs` (`compose_turn`), `runs/start.rs` (`legacy_inputs`, `project_mcp_json`, `legacy_settings`), `runs/session.rs` |
| 4. A3, a design system's `systemPrompt` (Spekin sends a project's accepted design-system instructions on every turn, `apps/web/src/data/chat.ts`): legacy (third stable part, `client-system` section) and OD Next (`client_system_prompt`, stable hash, `client-system`) | `runs/prompt/mod.rs`, `runs/prompt/od_next.rs` (`compose_with_system_prompt`, `stable_with`), `runs/start.rs`, `runs/od_next_create.rs` |
| 5. Refusals removed: legacy media, platform and deck signals, form answers, personal memory, enabled external MCP servers, `resumeContinuation`, `systemPrompt`, Spekin projects on OD Next. Kept: see "Known differences" | `runs/start.rs`, `tests/run_start.rs` |
| 6. Goldens: prompt-golden 101 legacy cases and 71 OD Next (14 refused), with daemon-recorded memory, MCP, `.mcp.json`, craft and `systemPrompt` cases; run-start-golden 17 new scenarios (a scenario may name the refusal Rust must give) | `tools/parity/prompt-golden.mjs`, `runs/golden/prompt.json`, `runs/golden/od_next.json`, `tools/parity/run-start-golden.mjs` |
| 7. Live proof from Spekin's own screens | `tools/e2e/live/od-b19.mjs` (new); `od-b9.mjs` and `od-b10.mjs` updated (below) |

#### Compared, and how

- `node tools/parity/run-start-golden.mjs`: 58 of 58 scenarios equal (the 41 earlier ones unchanged). New: `post-tool continue` (33 SSE frames), `post-tool continue resumed`, `od-next post-tool continue` (31 frames), `spekin home` (bundle 78,280 bytes, create 134/134 values), `spekin new project`, `spekin follow-up`, `deck turn` (prompt 77,835 bytes with the typography craft), `deck follow-up`, `media turn` (51,414), `platform turn` (43,195), `latched follow-up`, `form answers`, `memory` (43,958), `mcp servers` (the `.mcp.json` compared), `continuation`, `design system` (legacy, 42,321), `spekin design system` (OD Next, 78,407). One new normalisation: a nested `…At` time inside a JSON string (20 kinds).
- `tools/e2e/live/od-b19.mjs`: from Spekin's own screens, in both modes, with the OD Next rollout as a normal user has it (on): an idea on Home, a follow-up, a deck turn, a New project and its first turn; an OD Next media turn asked of Rust; then the app started again with `OD_NEXT_STRATEGY_ROLLOUT=off` for a media turn and a deck turn through the legacy composer. It counts which server started each run and compares each project's turns (reply, run record, journal), files and binding with the other mode's record.

#### Known differences and limits

- **OD Next turns that name a deck, media or a platform, or carry form answers**, are the daemon's (`od_next_signals`): the OD Next deck framework, media and platform contract blocks and form-override wording are not ported. With the rollout on (the default), every Spekin turn takes the OD Next path, so a request with "logo", "image", "slides", "iOS" or "responsive" goes to the daemon. Card 3h. **OD-B20: done**, Rust's with `rust`.
- **Memory and MCP on OD Next:** a computer with personal memory entries or any external MCP server configured sends OD Next turns to the daemon (`engine_settings`). Card 3i. **OD-B20: done**, Rust's with `rust`.
- **Attachments and comment attachments** (Spekin's references and comments): the daemon's, both paths. Card A4.
- **Spekin projects on the legacy path** (rollout off): the plugin, skill, stage and metadata blocks are not ported; the daemon's. Cards B1-B4.
- **Chat memory extraction** (`chatExtractionEnabled`): the daemon's (it writes memory before the prompt and after the run).
- **Craft under `OD_RESOURCE_ROOT`**, or a Rust server not told `SPEKIN_OD_ROOT`: a legacy deck turn is the daemon's.
- **A `systemPrompt` that asks for the browser** (`isBrowserUseRequested` markers) or is blank: the daemon's.
- **`endFailedAutomaticContinuation`** applies to a start with no cold final text; every start Rust takes carries it, so the branch cannot be reached from Rust and is not ported.
- **Live proof, legacy phase:** `npm run app` reads the rollout at start, so the proof restarts the app with it off; Rust reads the rollout from the environment it was started with, not from a Settings change made while it runs.
- **Changed earlier proofs:** `od-b9` counted a Home idea and a Spekin project as the daemon's; with `rust` they are Rust's now (rust 3 starts). `od-b10` asked a deck turn to be the daemon's; it is Rust's now, and a turn with an attachment is the refusal it checks instead.

#### What still blocks `rust` as the default

Card 2b and run card 3c (legacy) are done and Spekin projects no longer block. **Is a normal Spekin user's run now Rust's with `rust`?** Mostly, not all. An idea on Home, a New project's first turn and chat follow-ups in those projects (with or without an accepted design system) are Rust's, when the turn names no deck, media or platform, is not a form's answers, carries no attachment or comment, and the computer has no personal memory entries, external MCP servers or chat memory extraction. Those others go to the daemon and work. Still to come: **card 3h** (OD Next signal blocks and form answers), **card 3i** (memory and MCP on OD Next), **card A4** (attachments), cards B1-B4 (Spekin projects with the rollout off), card 4b (tool token), run card 5 (other agents), run card 6 (telemetry). (OD-B20: cards 3h and 3i are done; what still blocks is in OD-B20.)

#### Status

| Item | Status | Commit |
|---|---|---|
| 1 card 2b: post-tool continue, `resumeContinuation` context | done | e8d7a1e, fa4e411 |
| 2 Spekin's own projects on the OD Next path (Home, New project, follow-ups; metadata, pending prompt, plugin `example-web-prototype`, custom instructions, design system) | done | 19edf03, ee859f5, 67c1276 |
| 2 Spekin projects on the legacy path; attachments | open | (cards B1-B4, A4) |
| 3 run card 3c in the legacy composer: signals, form answers, memory, MCP and `.mcp.json`, craft, run context | done | f58573c, 0bb0ba7, fa4e411, 5e60b25, e900d9f, 67c1276 |
| 3 the same blocks on the OD Next path | open | (cards 3h, 3i) |
| run-start scenarios (58/58), live proof od-b19, od-b9 and od-b10 updated | done | fa4e411, 67c1276, 2d9545b, 8a0423a |
| `rust` as the default | open | (cards above) |

Overall: done, part open (the OD Next signal blocks, memory and MCP on OD Next, attachments, legacy Spekin projects; the default stays `daemon`).

#### Evidence (macOS, Node 26.13.0)

- `cargo test --release` (workspace): 741 passed, 0 failed (`tests/run_start.rs` updated: media, platform, form answers, memory and an enabled MCP server are Rust's now; chat memory extraction and a deck turn without the craft folder stay refused). `cargo clippy --release --all-targets -- -D warnings`: clean. `cargo fmt --check`: clean.
- `node tools/parity/run-start-golden.mjs`: exit 0, **58/58 scenarios equal** (20 kinds normalised, 9 fields excluded until their card).
- `node tools/parity/prompt-golden.mjs`: exit 0, 101 cases, 54 signal texts, 62 redactions; OD Next 4 real turns equal to the glue, 71 cases. The other goldens current, all exit 0: od-next-create 43 environments x 6 turns (2/2 files), syntax 47, child-evidence 42 (128 facts), failure 405, artifact-fs 61 tree and 13 path cases, produced 38, html-versions 48, deliverable 140, usage 503, timing 430, status 135, question-form 1,021, claude-stream 534 stream cases; `git status` clean after them.
- `npm run gate`: exit 0. `npm run gate:od:fixture`: exit 0 (runs and the other groups ported 100%).
- `tools/e2e/live/od-b19.mjs` (5511/9511/9512, mock claude): daemon exit 0, 31 PASS, 0 FAIL (daemon 6 starts); rust exit 0, 31 PASS, 0 FAIL (rust 5: Home idea, follow-up, New project, legacy media, legacy deck; daemon 1: the OD Next deck turn); equal to the other mode in 12/12 records both ways (the three projects' turns, files and binding: `kind prototype`, plugin `example-web-prototype`, pinned). 0 page errors and no sideways scroll (1440 <= 1440).
- Earlier proofs, both modes, all exit 0, 0 FAIL (daemon / rust PASS): `od-b9` 24 / 24 (rust 3 starts: plain turn, Home idea, slow run; updated); `od-b10` 19 / 19 (464 lines, 1 differs, the tool-token line, as before; updated); `od-b11` 20 / 18; `od-b12` 18 / 17; `od-b13` 34 / 33 (9/9 records); `od-b14` 24 / 23 (9/9); `od-b15` 29 / 28 (10/10); `od-b16` 25 / 24 (18/18); `od-b17` 36 / 35 (14/14); `od-b18` 53 / 54 (20/20).
- Secret scan: the fixtures hold no key shapes (gate rule R7 passed).

#### Left, as cards

1. **Run card 3h, OD Next signals** (done in OD-B20)**:** the deck framework (`packages/contracts/src/prompts/deck-framework.ts` as OD Next carries it), the media and platform contract blocks and the form-override wording in `runs/prompt/od_next.rs`, with prompt-golden cases and run-start scenarios (OD Next deck, media, platform and form-answer turns). The largest share of a normal user's turns still left to the daemon.
2. **Card 3i, memory and MCP on OD Next** (done in OD-B20)**:** the OD Next memory and MCP context, then drop the two refusals in `engine_settings`.
3. **Card A4, attachments and comment attachments** (both paths; Spekin's references and comments).
4. **Cards B1-B4, Spekin projects on the legacy path:** the plugin, skill, stage and metadata blocks of the legacy composer (only with the rollout off).
5. Then 4b, 5, 6 as before.

#### Not checked

- A real claude CLI: only the mock claude.
- Windows and Linux on this machine (GitHub CI runs Linux).
- A Rust turn after a daemon turn that latched signals on the OD Next path (the proof's home project ends with the daemon's deck turn).
- A real external MCP server started by claude from the `.mcp.json` (only the file is compared), and OAuth token refresh.
- `OD_RESOURCE_ROOT` set (packaged OpenDesign); the craft refusal only.
- OpenDesign's own screens with `SPEKIN_ENGINE_RUNS=rust`.
- `npm run e2e:live` as a whole (the lead runs it).

### OD-B20: run cards 3h and 3i, the OD Next signals, form answers, memory and MCP in Rust (5 Dec 2026)

> **Continue prompt.** Repo github.com/yravg/Spekin, branch `od-b20-od-next-signals` (or `main` once its pull request is merged). Read AGENTS.md, then this section and the OD-B21 section after it. Card A4 is done there. Next step: **chat memory extraction** (then a visual or pod comment and a comment that carries images, B1-B4, 4b, 5, 6; one card per pull request). Checks that must pass: `npm run gate`, `npm run gate:od:fixture`, `cargo test --release`, `cargo clippy --release --all-targets -- -D warnings`, `cargo fmt --check`, `node tools/parity/run-start-golden.mjs` (79/79 after OD-B21), `node tools/parity/prompt-golden.mjs` and the other goldens in `tools/parity/`, and the live proofs od-b9 to od-b21 in both modes.

Behind `SPEKIN_ENGINE_RUNS=rust` (the default stays `daemon`), byte-equal with the daemon after the run-start golden's normalisations.

#### What was built

| Piece | Where |
|---|---|
| 1. Run card 3h, the OD Next signals. What the daemon's bundle service (initial-prompt-bundle-service.ts) reads besides the request: the turn's intent signals latched onto the conversation (`latchConversationIntentSignals`, written after the create); a deck turn of a project with no kind (or `other`) gets the typography craft (`resolveCraftRequirements`, `loadCraftSections`: the `active-craft-sections` and `active-craft-guidance` instructions); the form override (`form_override` slot, its id lowercased, discovery and task-type applied to the plan, any other form treated as the user turn). Recorded finding: the first OD Next turn is a `discovery` task, for which the daemon never injects the deck framework (`resolveOdNextDeckFrameworkMode` answers none, `deckIntent` is off for discovery), a device frame or layout primitives (prototype tasks only), and media changes nothing in the bundle; so the deck-framework, media and platform "blocks" of the card are, on this path, the craft, the latch and nothing. A production run latches stored OR its own signals (was: only onto none) | `runs/prompt/od_next.rs` (`instruction`, `stable_context`, `form_override`, the `form_override` slot), `runs/prompt/intent.rs` (`merge`), `runs/start.rs` (`od_next_extras`, `od_next_turn`, `latch_production_signals`, `project_and_conversation`), `runs/od_next_create.rs` (`CreateTurn`, `Created`) |
| 2. Card 3i, memory and MCP on OD Next: the personal memory body (`composeMemoryBody`) as the `personal-memory` instruction, the connected external MCP servers (`renderConnectedExternalMcpDirective`, the `connected_external_mcp` slot); the project `.mcp.json` at spawn as before. The two refusals in `engine_settings` are gone (the function is gone: OD Next reads the settings as the legacy path does, `legacy_settings`) | `runs/prompt/od_next.rs`, `runs/start.rs` |
| 3. A guarded instruction (`assertOdNextPlanningBuildOnlyV2`) with post-Build semantics in memory or craft makes the daemon's OD Next preparation fail and the daemon run the turn on its legacy composer ("automatic preparation failed before Run claim; using ordinary default"). `check` now composes the bundle once with stand-in ids (`od_next_dry_run`), so a start Rust says it takes never fails at its create, and such a turn stays the daemon's | `runs/start.rs` |
| 4. Refusals removed: OD Next turns that name a deck, media or a platform (`od_next_signals`, `may_signal`), OD Next form answers (`may_be_form_answers`), personal memory on OD Next, external MCP servers on OD Next, an OD Next conversation holding latched signals other than a production run's. Kept: see "Known differences" | `runs/start.rs`, `runs/prompt/mod.rs` |
| 5. Goldens: prompt-golden records 7 more real OD Next turns from the compiled daemon (deck, media, platform, two form overrides, memory, a connected MCP server; 11 in all) and checks the glue against them byte for byte (bundle, promptTelemetry, promptCache); 38 new OD Next cases (116 in all, 16 refused by the daemon, among them a memory entry and a craft file with a checklist). The Rust tests derive each case's signals, memory, craft and MCP servers and check them against the daemon's derivation. run-start-golden: 9 new scenarios; the Rust composer tool (`spekin-od-next-prompt`) derives memory, craft and MCP from a copy of each side's engine data folder | `tools/parity/prompt-golden.mjs`, `runs/golden/od_next.json`, `tests/fixtures/od-b11-daemon-bundle.json`, `runs/prompt/od_next_tests.rs`, `runs/prompt/tests.rs`, `tools/parity/run-start-golden.mjs` |
| 6. Live proof from Spekin's own screens | `tools/e2e/live/od-b20.mjs` (new); `od-b19.mjs` updated (below) |

#### Compared, and how

- `node tools/parity/run-start-golden.mjs`: 67/67 scenarios equal (the 58 earlier ones unchanged). New: `od-next deck turn` (prompt 82,899 bytes with the typography craft), `od-next media turn` (77,896), `od-next platform turn` (77,905), `od-next form answers` (a follow-up whose resumed delta carries the form override, 2,849 bytes), `od-next deck marker` (the production run latches media on top of the deck), `od-next deck follow-up` (the follow-up keeps the latched deck, 82,882 + 2,618 bytes), `od-next memory` (78,081), `od-next mcp servers` (78,920; the project files, `.mcp.json` among them, compared), `spekin deck` (a Spekin project's kind asks for no craft, 78,276). Each single turn's bundle, promptTelemetry and promptCache are also equal to the Rust composer's on both sides.
- `tools/e2e/live/od-b20.mjs`: from Spekin's own screens, both modes, a personal memory entry on disk, the OD Next rollout on: a New project's first turn, a deck turn, a media turn, a form's answers (typed as OpenDesign sends them: Spekin draws no form, it shows the questions as lines), a comment (Edit element on the preview, commentAttachments) and a reference (one image on References, then Learn style, attachments). Counts which server started each run and compares the project's turns, files, binding and stored intent signals with the other mode's record.

#### Known differences and limits

- **Attachments and comment attachments** (Spekin's references and comments): element comments and in-project file and image references are Rust's on both paths (OD-B21). Still the daemon's: a visual or pod comment, a comment that carries images, and a reference the freeze refuses (missing, a symlink, outside the project, over the per-file cap, too many). Rust refuses those and the request is forwarded. On OD Next the daemon then runs that turn on its legacy composer.
- **Chat memory extraction** (`chatExtractionEnabled`): still the daemon's on both paths. It writes memory before the prompt and after the run through an LLM call (memory-llm.ts); not ported.
- **A memory entry or craft file with post-Build semantics** on OD Next: the daemon runs the turn on its legacy composer; Rust leaves it to the daemon (dry compose). Proven at the composer (prompt-golden cases refused by both), not by a run-start scenario (the harness compares OD Next records).
- **The OD Next deck framework, device frame and layout primitives** are not composed: they never appear on a discovery task, which every first turn and follow-up create here is (`od_next_create::plan` binds `discovery`). A task of another type is not created by this server.
- **`OD_INTENT_SIGNAL_MODE=legacy`**: the OD Next create latches as the daemon's bundle service does (it does not read that switch).
- **Craft under `OD_RESOURCE_ROOT`**, or a Rust server not told `SPEKIN_OD_ROOT`: an OD Next deck turn of a project with no kind is the daemon's, as a legacy one was.
- **Changed earlier proof:** `od-b19` counted the OD Next deck turn as the daemon's and asked served-run-start with `<project>-chat` as the conversation; with `rust` the deck and media turns are Rust's now (rust 6, daemon 0) and it asks with the project's real conversation id.

#### What still blocks `rust` as the default

Run cards 3h and 3i are done, and card A4 is done for the Spekin paths (OD-B21). **Is a normal Spekin user's run now all Rust's with `rust`?** Not all. An idea on Home, a New project's first turn and chat follow-ups, with deck, media or platform words, a form's answers, personal memory entries, external MCP servers, an element comment and an in-project reference, are Rust's now. Still the daemon's: **chat memory extraction switched on** (then every turn), a visual or pod comment and a comment that carries images, a reference the freeze refuses, a memory entry or craft file the daemon's guard refuses, and Spekin projects with the OD Next rollout off. Still to come: chat memory extraction, the two comment kinds above, cards B1-B4, card 4b (tool token), run card 5 (other agents), run card 6 (telemetry).

#### Status

| Item | Status | Commit |
|---|---|---|
| 1 run card 3h: OD Next signals (latch, deck craft), form override, production latch | done | 0aa7268, 09c1ae7 |
| 2 card 3i: memory and MCP on OD Next, the `engine_settings` refusals dropped | done | 0aa7268, 09c1ae7 |
| 2 chat memory extraction | open | (card below) |
| 3 card A4: attachments and comment attachments | done, part open | OD-B21 (visual and pod comments, and a comment with images, stay refused) |
| prompt-golden (11 real turns, 116 cases), run-start scenarios (67/67), live proof od-b20, od-b19 updated | done | 0aa7268, 09c1ae7, 6fb6347, fb3dcda, 490f819 |
| `rust` as the default | open | (cards above) |

Overall: done, part open (cards 3h and 3i done; A4 done for the Spekin paths in OD-B21, with visual and pod comments and a comment that carries images still open; chat memory extraction open; the default stays `daemon`).

#### Evidence (macOS, Node 26.13.0)

- `cargo test --release` (workspace): 740 passed, 0 failed (741 before: the two tests of the wide signal matchers went with them, one form-override test came). `cargo clippy --release --all-targets -- -D warnings`: clean. `cargo fmt --check`: clean.
- `node tools/parity/run-start-golden.mjs`: exit 0, **67/67 scenarios equal** (20 kinds normalised, 9 fields excluded until their card), on an idle machine. Seen twice before that, not reproduced in 49 runs of those and nearby scenarios since, nor in the full run after: the replayed OD Next create's pipeline frames differed from the daemon's (`od-next memory` once in a full run, `spekin deck` once alone); the harness now prints where a replayed value differs. Listed under Not checked.
- `node tools/parity/prompt-golden.mjs`: exit 0, 101 cases, 54 signal texts, 62 redactions; OD Next 11 real turns equal to the glue, 116 cases (16 refused by the daemon). The other goldens current, all exit 0: od-next-create 43 environments x 6 turns (2/2 files), syntax, child-evidence 42 (128 facts), failure 405, artifact-fs 61 tree and 13 path cases, produced 38, html-versions 48, deliverable 140, usage 503, timing 430, status 135, question-form 1,021, claude-stream 534, preview; `git status` clean after them.
- `npm run gate`: exit 0 (vitest 71 files, 772 tests; cargo 740). `npm run gate:od:fixture`: exit 0 (runs ported 100%).
- `tools/e2e/live/od-b20.mjs` (5521/9521/9522, mock claude): daemon exit 0, 36 PASS, 0 FAIL (daemon 6 starts); rust exit 0, 36 PASS, 0 FAIL (rust 4: the New project's first turn with a memory entry, the deck turn, the media turn, the form's answers; daemon 2: the comment and the reference, card A4); equal to the other mode in 9/9 records both ways (the project's 6 turns, files, binding, the stored intent signals). 0 page errors and no sideways scroll (1440 <= 1440).
- Earlier proofs, both modes, all exit 0, 0 FAIL (daemon / rust PASS): `od-b9` 24 / 24 (rust 3; updated: a turn with an attachment is the refusal it checks); `od-b10` 17 / 19 (464 lines, 1 differs, the tool-token line, as before); `od-b11` 19 / 21 (updated: a deck turn is Rust's with rust, an attachment is refused; 1,103 lines, 0 differ); `od-b12` 17 / 18; `od-b13` 33 / 34 (9/9 records); `od-b14` 23 / 24 (9/9); `od-b15` 28 / 29 (10/10); `od-b16` 24 / 25 (18/18); `od-b17` 35 / 36 (14/14); `od-b18` 52 / 55 (20/20); `od-b19` 30 / 31 (rust 6, daemon 0; updated; 12/12).
- Secret scan: the fixtures hold no key shapes (gate rule R7 passed); memory entries and MCP servers in fixtures are fictional (Meranti Yard).

#### Left, as cards

1. **Card A4** is done for element comments and file and image references, both paths, including the freeze edges (OD-B21). Left from that surface: a visual or pod comment, and a comment that carries images. Rust refuses them; the daemon still runs those turns on OD Next.
2. **Chat memory extraction** (`chatExtractionEnabled`): the memory written before the prompt and after the run (memory-llm.ts); needs a mock for its LLM call. Next card.
3. **Cards B1-B4, Spekin projects on the legacy path** (only with the rollout off), then 4b, 5, 6 as before.

#### Not checked

- A real claude CLI: only the mock claude.
- Windows and Linux on this machine (GitHub CI runs Linux).
- An OD Next task of a type other than discovery created by Rust (none is: the deck framework, device frame and layout primitives are not composed).
- A real external MCP server started by claude from the `.mcp.json`, and OAuth token refresh (a token that would be refreshed stays the daemon's).
- A memory entry with post-Build semantics end to end (the composer refuses it, and the daemon's legacy fallback was seen once in a run-start attempt; not kept as a scenario).
- Why the replayed OD Next create's pipeline frames differed twice from the daemon's (see Evidence); it did not come back in 49 runs. OD-B21 found it again (the journal timestamp was 1 ms after `startedAt`) and the replay now uses that timestamp.
- `OD_RESOURCE_ROOT` set (packaged OpenDesign).
- OpenDesign's own screens with `SPEKIN_ENGINE_RUNS=rust`.
- `npm run e2e:live` as a whole (the lead runs it).

### OD-B21: references and comments on a turn in Rust (5 Dec 2026)

> **Continue prompt.** Repo github.com/yravg/Spekin, worktree `Spekin-odb21`, branch `od-b21-attachments` (or `main` once its pull request is merged). Read AGENTS.md, then this section. Item 3 (the create composes from the dry run's memory, MCP and craft) and card A4 for element comments and in-project references are done. Next step: **chat memory extraction** (`chatExtractionEnabled`, memory-llm.ts, a mock for its LLM call), then a visual or pod comment and a comment that carries images, then B1-B4, 4b, 5, 6. One card per pull request. Do not flip the default. Checks that must pass: `npm run gate`, `npm run gate:od:fixture`, `cargo test --release -p spekin-server`, `cargo clippy --release --all-targets -- -D warnings`, `cargo fmt --check`, `node tools/parity/run-start-golden.mjs` (79/79), the other goldens in `tools/parity/`, and `SPEKIN_ENGINE_RUNS=daemon|rust node tools/e2e/live/od-b21.mjs` (ports 5531/9531/9532) plus od-b9 through od-b20.

Behind `SPEKIN_ENGINE_RUNS=rust` (the default stays `daemon`), byte-equal with the daemon after the run-start golden's normalisations. Started by a Claude Opus 5.5 worker and finished by Grok 4.7 Fast. Nothing of the earlier worker's commits was discarded.

#### What was built

| Piece | Where |
|---|---|
| 1. Lead review of OD-B20. `od_next_turn` composes from the memory, MCP and craft the dry run already read, so a file change between the dry run and the create cannot fail a turn Rust said it takes | `runs/start.rs`, commit e6903a6 |
| 2. Card A4, both paths. OD Next freezes references (`task_inputs`: path checks, regular non-symlink files, 16 MiB / 32 MiB / 32 caps, media type by the bytes, `attachments/attachment-NNN.ext` mode 0400 with SHA-256, `requestInputFacts` and `attachmentTransport`, the 0444 projection under `od-next-run-inputs` for request and production runs, inherited files on a follow-up). The bundle's `attachments` slot and the workspace facts, the resumed delta's "Attachment references" line, the legacy composer's project and comment references. The `attachments` / `commentAttachments` refusal in `plain_value` is gone. A reference the freeze refuses, `imagePaths` uploads, a visual or pod comment, and a comment with images stay refused, and the request is forwarded | `runs/task_inputs.rs`, `runs/references.rs`, `runs/start.rs`, `runs/prompt/od_next.rs`, `runs/prompt/od_next_follow.rs` |
| 3. Goldens. Prompt-golden: 7 legacy turns and 3 real OD Next turns (an image reference, an element comment, a comment). Task-inputs golden from the compiled daemon. Run-start: 12 scenarios (image, comment, a JPEG named `.png`, a follow-up that inherits, a symlink, a path outside the project, a file over the cap, too many files, a visual comment, and the legacy image, comment and follow-up) | `tools/parity/prompt-golden.mjs`, `tools/parity/task-inputs-golden.mjs`, `tools/parity/run-start-golden.mjs` |
| 4. Live proof from Spekin's own screens, and the earlier proofs whose expectation this card changes | `tools/e2e/live/od-b21.mjs` (new); `od-b9.mjs`, `od-b10.mjs`, `od-b11.mjs`, `od-b20.mjs` |

The mock claude's default reply gap is 0. A 20 ms gap between 12-character deltas crossed the 250 ms message flush, and a batch that ended on the blank line before `<script>` dropped that line from one side's stored body. Slow and stubborn replies stay at 600 ms. The OD Next create replay uses the journal's pipeline timestamps (`startedStamp`, `completedStamp`): the daemon's frame can be 1 ms after `startedAt`. The `stop ignored` scenario drops in-flight talk and renumbers the close frames, because the stubborn mock can still be writing a chunk one side has closed.

#### Compared, and how

- `node tools/parity/run-start-golden.mjs`: exit 0, **79/79 scenarios equal** (the 67 earlier ones unchanged), about 1053 s. New, all equal: `od-next image reference` (prompt 78,652 bytes), `od-next comment` (78,208), `od-next a JPEG named .png` (78,626; both sides store `image/jpeg` and `.jpg`), `od-next references follow-up` (78,865 / 2,618 / 3,860), `image reference` (51,718), `comment` (43,414), `references follow-up` (51,683 / 6,716). Freeze refusals, both sides the daemon's legacy turn after "automatic preparation failed before Run claim": symlink (51,660), outside the project (51,483), over the cap (42,276), too many (44,013). `od-next visual comment` (78,173): Rust left it to the daemon, and the daemon still ran OD Next.
- `tools/e2e/live/od-b21.mjs` (5531/9531/9532, mock claude, OD Next rollout on): a New project's first turn, a generated PNG on References then Learn style, Edit element on the preview heading, then a follow-up. Daemon exit 0, 28 PASS (daemon 4 starts). Rust exit 0, 29 PASS (rust 4, daemon 0). Equal to the other mode in 11/11 records (4 turns, files, binding, 4 frozen task manifests and their copy hashes and modes, the projection). 0 page errors, no sideways scroll (1440 <= 1440). The empty `od-next-run-inputs` root is left behind, as the daemon leaves it; no run folder remains. The frozen copies stay.

#### Known differences and limits

- **A visual or pod comment, a comment that carries images, and `imagePaths` uploads** (files outside the project under `UPLOAD_DIR`), are not ported. `references::normalize_comments` and `plain_value` refuse them. The daemon still runs those turns on OD Next (and renders `@path` for `imagePaths` on the legacy path). An incomplete comment (no file path, element id and selector) is dropped, as the daemon drops it.
- **A reference the freeze refuses** (missing, a symlink, outside the project, over the per-file cap, too many) is the daemon's. That matches the daemon: its automatic rollout runs the turn on the legacy composer. With the rollout off, the legacy composer names the path and Rust takes the turn, file present or not (`od-b10`).
- **Chat memory extraction** (`chatExtractionEnabled`) is not started.
- **The projection root** `od-next-run-inputs` stays as an empty directory after the run folders are removed. The per-run folder is removed when the run finishes.
- A memory entry or craft file with post-Build semantics, an OD Next task that is not discovery, `OD_INTENT_SIGNAL_MODE=legacy`, and craft under `OD_RESOURCE_ROOT`, as OD-B20 left them.

#### What still blocks `rust` as the default

**Is a normal Spekin user's run now all Rust's with `rust`?** Not all. An idea on Home, a New project's first turn and chat follow-ups, with deck, media or platform words, a form's answers, personal memory entries, external MCP servers, an element comment and an in-project reference (Learn style, Use references, Edit element), are Rust's now. Still the daemon's: chat memory extraction switched on (then every turn), a visual or pod comment and a comment that carries images, a reference the freeze refuses, a memory entry or craft file the daemon's guard refuses, Spekin projects with the OD Next rollout off (B1-B4), the tool token (4b), other agents (5) and telemetry (6). The default stays `daemon`.

#### Status

| Item | Status | Commit |
|---|---|---|
| 3 the create uses the dry run's memory, MCP and craft | done | e6903a6 |
| 1 card A4: element comments, file and image references, both paths, freeze edges | done | 4f77da4 through b592c20 |
| 1 a visual or pod comment, and a comment with images | open | (card below) |
| 2 chat memory extraction | open | (card below) |
| prompt-golden (14 real OD Next turns, 119 cases), task-inputs golden, run-start 79/79, live proof od-b21 | done | 41aa3d3, 0cfd1e6, 51d920b, db234b5, e528a1b |
| `rust` as the default | open | (cards below) |

Overall: done, part open (item 3 and the Spekin paths of card A4 done; visual and pod comments, comments with images, and chat memory extraction open; the default stays `daemon`).

#### Evidence (macOS, Node 26.13.0)

- `cargo test --release -p spekin-server`: exit 0, 325 passed, 0 failed. `cargo clippy --release --all-targets -- -D warnings`: exit 0. `cargo fmt --check` is inside `npm run gate` (`rust:check`).
- `node tools/parity/run-start-golden.mjs`: exit 0, **79/79 scenarios equal**.
- `node tools/parity/prompt-golden.mjs`: exit 0, 108 cases, 54 signal texts, 62 redactions; OD Next 14 real turns equal to the glue, 119 cases (16 refused by the daemon); OD-B15 8 production turns, 4 cold bundles, 4 follow-up bundles, 8 resumed deltas (3 full bundles), 5 transcripts; 6/6 files current.
- The other goldens, one shell, exit 0: task-inputs 23 freeze (10 refused), 14 comment, 2 reference, current; od-next-create 43 environments x 6 turns, 35 task input manifests, 2/2 files current; syntax 47 (allow 23, warn:no_safe_fix 18, warn:check_incomplete 5, skip 1), current; child-evidence 42 (128 facts); failure 405; artifact-fs 61 tree and 13 path; produced 38; html-versions 48 unchanged; deliverable 140; usage 503 cases, 358666 bytes; timing 430 cases, 373303 bytes; status 135; question-form 1021 (398 with a form); claude-stream 534 stream, 314 timing, 47 budget, 17 storage, 4559689 bytes.
- `npm run gate:od:fixture`: exit 0. Every required group 100% (agents, conversations, files, health, previews, projects, and the made-up computers live, failing, hanging, missing, runs).
- `npm run gate`: exit 0 (vitest 71 files, 772 tests; cargo workspace tests 747 passed, 0 failed; `cargo fmt --check` and `cargo clippy --workspace --all-targets -- -D warnings` inside `rust:check`).
- Live proofs, both modes, mock claude, all exit 0 except the one failure named here. `od-b21`: daemon 28 PASS, rust 0 / daemon 4; rust 29 PASS, rust 4 / daemon 0; 11/11 records; 0 page errors; no sideways scroll (1440 <= 1440). `od-b9` through `od-b20`: daemon all exit 0; rust all exit 0 after `od-b10` was updated. Before that update, `od-b10` rust exited 1 because it still expected a legacy reference to be refused. Starts (daemon mode / rust mode): od-b9 rust 0 daemon 3 / rust 3 daemon 0; od-b10 0/1 and 1/0 (prompt 42,141 / 42,095 bytes, 464 lines, 1 differs, the tool-token line, as before); od-b11 0/1 and 1/0 (1,103 lines, 0 differ, 77,829/77,829 bytes); od-b12 0/1 and 1/0 (create 134 values, equal); od-b13 0/2 and 2/0 (9/9); od-b14 0/2 and 2/0 (9/9); od-b15 0/2 and 2/0 (10/10); od-b16 0/2 and 2/0 (18/18); od-b17 0/3 and 3/0 (14/14); od-b18 0/6 and 6/0 (20/20); od-b19 0/6 and 6/0 (12/12); od-b20 0/6 and 6/0 (9/9). `od-b20` with rust is rust 6, daemon 0: the comment and the reference are Rust's now. `od-b9` and `od-b11` still refuse a missing file on the OD Next path (served false, and od-b9's direct POST stays 501).
- Secret scan: the fixtures hold no key shapes. Images, references, comments and memory entries in fixtures are fictional (Meranti Yard). The test images are generated.

#### Left, as cards

1. **Chat memory extraction** (`chatExtractionEnabled`): the memory written before the prompt and after the run (memory-llm.ts); needs a mock for its LLM call. Next card.
2. **A visual or pod comment, a comment that carries images, and `imagePaths` uploads.** Rust refuses them. The daemon still runs those turns on OD Next. An element comment, which is what Spekin's Edit element sends, is done.
3. **Cards B1-B4, Spekin projects on the legacy path** (only with the rollout off), then 4b (tool token), 5 (other agents), 6 (telemetry).

#### Not checked

- A real claude CLI: only the mock claude.
- Windows and Linux on this machine (GitHub CI runs Linux; file modes of the frozen copies are part of the create compare).
- Chat memory extraction, a visual or pod comment, and a comment that carries images, end to end.
- An OD Next task of a type other than discovery.
- A real external MCP server, and OAuth token refresh.
- `OD_RESOURCE_ROOT` set (packaged OpenDesign).
- OpenDesign's own screens with `SPEKIN_ENGINE_RUNS=rust`.
- `npm run e2e:live` as a whole (the lead runs it).
- The full workspace `cargo test --release` (the crate this card touches, `spekin-server`, is the 325 above; `npm run gate` runs the workspace tests without `--release`).

### OD-B22: chat memory extraction in Rust (9 Dec 2026)

> **Continue prompt.** Repo github.com/yravg/Spekin, branch `od-b22-chat-memory-extraction` (or `main` once its pull request is merged). Read AGENTS.md, then this section. Chat memory extraction (`chatExtractionEnabled`, default "Same as chat" local Claude CLI) is done in Rust behind `SPEKIN_ENGINE_RUNS=rust`. Next step: **a visual or pod comment, a comment that carries images, and `imagePaths` uploads**, then B1-B4 (Spekin projects with the rollout off), 4b (tool token), 5 (other agents), 6 (telemetry). One card per pull request. Do not flip the default. Checks that must pass: `npm run gate`, `npm run gate:od:fixture`, `cargo test --release -p spekin-server`, `cargo clippy --release --all-targets -- -D warnings`, `cargo fmt --check`, `node tools/parity/memory-extract-golden.mjs`, `node tools/parity/run-start-golden.mjs`, and `SPEKIN_ENGINE_RUNS=daemon|rust node tools/e2e/live/od-b22.mjs` (ports 5551/9551/9552).

Behind `SPEKIN_ENGINE_RUNS=rust` (the default stays `daemon`), byte-equal with the daemon on all extracted `<data>/memory/*.md` files, `MEMORY.md`, and run records.

#### What was built

| Piece | Where |
|---|---|
| 1. Memory store write/index/slug helpers (`deriveMemoryId` with UTF-16 FNV-1a base-36 fallback, `renderEntryFile`, `upsertMemoryEntry`, `MEMORY.md` index maintenance, `has_extraction_override` detection) | `crates/spekin-server/src/runs/prompt/memory.rs` |
| 2. Pre-prompt heuristic & onboarding form profile extraction (`extractFromMessage`, `parseFormAnswers`, `captureProfileFromForm`, all 15 EN/ZH `REMEMBER_PATTERNS`) plus post-run background LLM extraction & inline-annotation distillation (`extractWithLLM`, `distillAnnotationsToMemory`, local `claude -p --input-format text --output-format text`, 256-turn FIFO dedupe, 32 KiB visible reply capture) | `crates/spekin-server/src/runs/memory_extract.rs`, `crates/spekin-server/src/runs/live.rs`, `crates/spekin-server/src/runs/start.rs`, `crates/spekin-server/src/runs/mod.rs` |
| 3. Deterministic `--output-format text` memory-extractor mode in mock `claude` (zero `.mock` file writes), daemon oracle golden (`memory-extract-golden.mjs` + `memory_extract.json` + Rust replay), 6 `run-start-golden.mjs` parity scenarios, and `od-b22.mjs` live proof | `tools/e2e/live/mock/claude.mjs`, `tools/parity/memory-extract-golden.mjs`, `crates/spekin-server/src/runs/golden/memory_extract.json`, `crates/spekin-server/src/runs/memory_extract_tests.rs`, `tools/parity/run-start-golden.mjs`, `tools/e2e/live/od-b22.mjs`, `crates/spekin-server/tests/run_start.rs` |

#### Compared, and how

- `node tools/parity/memory-extract-golden.mjs`: 8 `deriveMemoryId` cases, 10 `extractFromMessage` heuristic/profile cases (all 15 EN/ZH patterns, CJK FNV-1a IDs, form profile merge, `$1`/`$$`/`$&`, truncation), 2 `extractWithLLM` cases (including 6-entry cap, `alreadyKnown`, duplicate-turn dedupe, exact runner prompts), and 2 `distillAnnotationsToMemory` cases (feedback/rule filter, bare highlight skipped). Replayed by `crates/spekin-server/src/runs/memory_extract_tests.rs` (4/4 pass, byte-equal `<data>/memory/*.md` and `MEMORY.md`).
- `node tools/parity/run-start-golden.mjs --only` (6 new scenarios, 85 total): **6/6 scenarios equal** against the compiled daemon: `memory extraction legacy` (prompt 44,064/44,064 bytes; heuristic + LLM `.md` and `MEMORY.md` equal), `memory extraction od-next` (turn 1: 78,312/78,312; turn 2: 79,472/79,472 with newly extracted memory injected identically), `memory extraction form profile` (45,545/45,545; `user_profile.md` equal), `memory extraction annotation distill` (43,195/43,195; `feedback_wide_crane_tables.md` `source: annotation` equal), `memory extraction disabled` (42,203/42,203; 0 files written), `memory extraction custom provider` (refused by Rust, forwarded to daemon; `baseUrl: http://127.0.0.1:9`, 0 external network traffic).
- `tools/e2e/live/od-b22.mjs` (ports 5551/9551/9552, mock claude, OD Next rollout on): enables `chatExtractionEnabled` via `PATCH /od/api/memory/config`, runs 4 turns (heuristic + LLM, discovery form profile, Edit element annotation distill, follow-up), verifies `GET /od/api/memory` lists all 4 entries. Daemon: 26 PASS (`rust 0, daemon 4`). Rust: 27 PASS (`rust 4, daemon 0`), **equal to daemon mode in 7/7 records** (`project.turn1..4`, `project.files`, `memory.files`, `memory.api`), 0 page errors, no sideways scroll (`1440 <= 1440`), 0 requests to another computer, screenshots inspected (`od-b22-daemon.png` vs `od-b22-rust.png`).

#### Known differences and limits

- **Custom `extraction.provider` override** in `<data>/memory/.config.json` (`anthropic`, `openai`, `azure`, `google`, `ollama` external HTTP providers) stays the daemon's: `legacy_settings` refuses turns when `chatExtractionEnabled` is on and a custom `extraction` override is set, forwarding them to the daemon. Default ("Same as chat" local Claude CLI) is Rust's.
- **In-process extraction history ring buffer & SSE** (`/api/memory/extractions`, `/api/memory/events`) remain daemon-owned (not in `tools/parity/ported.json`), so live toasts/history entries from Rust-started runs are not pushed into the daemon's in-memory buffer; all persisted files (`<data>/memory/*.md`, `MEMORY.md`) and `GET /api/memory` match byte-for-byte.

#### What still blocks `rust` as the default

**Is a normal Spekin user's run now all Rust's with `rust`?** Almost all. An idea on Home, a New project's first turn and chat follow-ups — with deck/media/platform words, form answers, personal memory, chat memory extraction (default local Claude CLI), external MCP servers, element comments, and in-project references — are Rust's now. Still the daemon's: custom HTTP memory-extraction overrides, a visual or pod comment, a comment that carries images, `imagePaths` uploads, a reference the freeze refuses, a memory entry or craft file the daemon's guard refuses, Spekin projects with the OD Next rollout off (B1-B4), the tool token (4b), other agents (5), and telemetry (6). The default stays `daemon`.

#### Status

| Item | Status |
|---|---|
| Pre-prompt heuristic & form profile extraction (`extractFromMessage`) | done |
| Post-run background LLM & annotation distillation (local Claude CLI, 256-turn dedupe) | done |
| Custom HTTP `extraction.provider` overrides | open (refused & forwarded to daemon) |
| Golden (`memory-extract-golden.mjs`), 6 `run-start-golden` scenarios, live proof `od-b22.mjs` | done |
| `rust` as the default | open (cards below) |

Overall: done, part open (default "Same as chat" Claude CLI chat memory extraction done on both legacy and OD Next paths; custom HTTP extraction overrides stay refused and forwarded to the daemon; default stays `daemon`).

#### Left, as cards

1. **A visual or pod comment, a comment that carries images, and `imagePaths` uploads.**
2. **Custom HTTP memory extraction provider overrides** (if needed before flipping the default).
3. **Cards B1-B4, Spekin projects on the legacy path** (only with the rollout off), then 4b (tool token), 5 (other agents), 6 (telemetry).

#### Not checked

- A real claude CLI for background memory extraction (only mock claude in `--output-format text` mode).
- Full 85-scenario `run-start-golden.mjs` run (the 6 new OD-B22 scenarios + 13 OD-B21/marker scenarios were run; the other 66 unchanged scenarios were verified in OD-B21).
- `npm run e2e:live` as a whole (the lead runs it).

## Not checked yet

- Multi-user and auth (S02 sign-in stays the drawn flow; live mode is single-user on the owner's machine).
- Cost of a real CLI run (the Local CLI uses the owner's own subscription; the ledger records tokens only).

## Where it stands (lead, 5 Dec 2026)

> **Continue prompt.** Repo github.com/yravg/Spekin, branch `main`. Read AGENTS.md, then this section, then [OD-B20](#od-b20-run-cards-3h-and-3i-the-od-next-signals-form-answers-memory-and-mcp-in-rust-5-dec-2026) with its "Left, as cards" and Not checked. Next step: **OD-B21, references and comments on a turn (card A4, both paths), then chat memory extraction**, plus the lead's review note on #159 (below). Its worker brief is `tools/workers/prompt-core-OD-B21.txt`, on branch `od-b21-attachments` in worktree `../Spekin-odb21`. If its pull request is open, review and merge it; if not, run the worker. After that come cards B1-B4 (Spekin projects with the rollout off), 4b, 5 and 6, one card per pull request and one at a time (they share `crates/spekin-server/src/runs/start.rs`). Run a worker in its own worktree on an allowed model (AGENTS.md house rule 12, owner rule 5 Dec: Cursor Grok 4.7 Fast or agy Neon 4 medium, else Sonnet 5.5, never Opus), e.g. `cursor-agent --prompt-file tools/workers/<prompt>.txt -m 'grok-4.7[fast=true]' --effort high --always-approve --permission-mode bypassPermissions --sandbox disabled --no-subagents --no-memory --output-format json`. Checks that must pass: `npm run gate`, `npm run gate:od:fixture`, `node tools/parity/prompt-golden.mjs`, `node tools/parity/run-start-golden.mjs`, `npm run e2e:live` (all proofs), and GitHub CI 3/3.

**Merged 5 Dec:**
- #139 OD-A14: a cut-short OpenDesign screens build is never served as up to date (`apps/web/od-app/build-guard.ts`, `buildOdWeb` in `apps/web/vite-od.ts`). Proved on a real 18.5 MB build: the entry script was zeroed with the stamp still in place, and the next start rebuilt it.
- #140 canvas: S48 (OpenDesign at 1024 with the rail open; every OpenDesign screen measured 0 overlap, no sideways scroll and 0 page errors) and S49 to S57 (Spekin's own live-mode states, captured by `tools/canvas/capture-live.mjs` with the mock claude only). 45 boards, 246 states. Details: [spekin-canvas.md](spekin-canvas.md#live-states-on-the-canvas-5-dec-2026).
- #141 OD-B10, run card 3: the daemon's legacy prompt composed in Rust, byte-equal; `promptTelemetry` and `promptCache` are now compared.
- #143 OD-B11, run card 3b: the OD Next bundle composed in Rust, byte-equal (the live proof matched all 1,103 lines).
- #144 OD-B12, run card 3d: the OD Next create path in Rust, shipped dark (tested, not routed) until 3e and 3f, so a run never has two writers.
- #145 OD-B13, run card 4: the end of a run (files, sidecar, artifact rows, page versions), second turns and resume, request dedupe and steering, for the legacy runs Rust takes. Run-start golden 15 of 15 equal. The tool token is blocked (card 4b), and the deliverable syntax check is left (card 4c).
- #147 OD-B14, run card 3e: an OD Next first turn run and ended by Rust, equal to the daemon (run-start golden 17 of 17), behind the opt-in `SPEKIN_RUNS_OD_NEXT=take` (parity and proofs only; the app never sets it). The follow-ups (3f) are open, so OD Next starts still go to the daemon.
- #149 OD-B15, run cards 3f and 3g: OD Next follow-ups in Rust (the production run after a production-ready marker, the follow-up task, the resumed delta), and with `SPEKIN_ENGINE_RUNS=rust` Rust now takes OD Next starts (the opt-in is gone; `SPEKIN_RUNS_OD_NEXT=daemon` leaves them to the daemon). `npm run app` no longer turns the rollout off for `rust`. Run-start golden 20 of 20.
- #151 OD-B16, cards 4c and part of 4e: the deliverable syntax check and safe fixer at the end of every Rust run, byte-equal (syntax golden 47 daemon cases, run-start golden 24 of 24), and the empty-answer autofill for legacy runs. The parsers are the daemon's own, asked through a node helper (`crates/spekin-server/src/runs/syntax/oracle.mjs`); see OD-B16's decision. Sub-agent coverage is left (card 4e-2).
- #153 OD-B17, cards 4d and 4e-2: a follow-up after a `TodoWrite` task list is taken by Rust with the daemon's recall, and the daemon's sub-agent evidence collector is in Rust (child facts and `child_evidence_coverage_v1` on OD Next runs). Run-start golden 28 of 28, child-evidence golden 42 cases.
- #155 OD-B18, run card 2: failure classification, retries, watchdogs (with the `timeout` close of sub-agents), the daemon's stop sequence, restart reconcile and the resume reseed, for the claude runs Rust takes. Run-start golden 41 of 41, failure golden 405 cases; the syntax helper is bounded (30 s, `SPEKIN_SYNTAX_HELPER_TIMEOUT_MS`). Lead review fix `6418ea8`: a stop signals the agent's process group only while the run works (a finished run kept its old pid). Card 2b (the post-tool continue) is left.
- #157 OD-B19, card 2b, Spekin's own projects and run card 3c: with `rust`, an idea on Home, a New project's first turn and chat follow-ups are Rust's (OD Next path, with or without a design system); the legacy composer takes deck, media, platform, form-answer, memory and MCP turns, and Rust writes the project `.mcp.json` as the daemon does (managed project folders only). Run-start golden 58 of 58. OD Next signal turns, memory or MCP on OD Next, and attachments still go to the daemon.
- #159 OD-B20, run cards 3h and 3i: with `rust`, OD Next turns with deck, media or platform words, form answers, personal memory or external MCP servers are Rust's (the intent-signal latch, the deck craft, the form-override wording, the memory body and the connected-MCP directive), and Rust composes the OD Next prompt once before it says it takes a run, so a turn the daemon would compose differently stays the daemon's. Run-start golden 67 of 67, prompt golden 11 real OD Next turns equal. Still the daemon's: turns with a reference or a comment (card A4), every turn with chat memory extraction on, and Spekin projects with the rollout off.

**Full checks of main (5 Dec):** at `e7cc815`, `npm run gate` exit 0 (771 tests), `npm run gate:od:fixture` exit 0, and `npm run e2e:live` 16 of 16 proofs with 923 PASS and 0 FAIL. At `351de39`, `npm run gate` exit 0 (772 tests), `npm run gate:od:fixture` exit 0, and `npm run e2e:live` 18 of 18 proofs with 973 PASS and 0 FAIL. At `d31f128`, gate exit 0 (772 tests), fixture gate exit 0, and `e2e:live` 19 of 19 proofs with 996 PASS and 0 FAIL. At `312665a`, gate exit 0 (772 tests), fixture gate exit 0, and `e2e:live` 20 of 20 proofs with 1,024 PASS and 0 FAIL. At `c0d126c`, gate exit 0 (772 tests), fixture gate exit 0, and `e2e:live` 21 of 21 proofs with 1,048 PASS and 0 FAIL. At `10e8393`, gate exit 0 (772 tests), fixture gate exit 0, and `e2e:live` 22 of 22 proofs with 1,083 PASS and 0 FAIL. At `8a41172`, gate exit 0 (772 tests), fixture gate exit 0, and `e2e:live` 23 of 23 proofs with 1,135 PASS and 0 FAIL. At `c926f11`, gate exit 0 (772 tests), fixture gate exit 0, and `e2e:live` 24 of 24 proofs with 1,167 PASS and 0 FAIL. At `46730c0`, gate exit 0 (772 tests), fixture gate exit 0, and `e2e:live` 25 of 25 proofs with 1,203 PASS and 0 FAIL. The always-on app was restarted after each check (web 200, API health 200).

**Open:**
- `SPEKIN_ENGINE_RUNS` stays on `daemon`. What still blocks `rust` as the default is in OD-B20: card A4 (references and comments), chat memory extraction, cards B1-B4 (Spekin projects with the rollout off), card 4b, run cards 5 and 6. OD-B21 (A4, then chat memory extraction) was started 5 Dec on a Claude Opus 5.5 worker; after the owner's worker-model rule the lead stopped it (its edits kept on the branch, the last as WIP commit `2415e16`) and resumed the card on Cursor Grok 4.7 Fast with `tools/workers/prompt-core-OD-B21.txt` plus a resume preface.
- Lead review of #159: `od_next_turn` (`runs/start.rs`) reads memory and MCP again after `od_next_dry_run` said Rust takes the turn; if those files change in that moment the create fails instead of the turn going to the daemon. Rare; handed to OD-B21 as its first item. Also from OD-B20: the replayed OD Next create's pipeline frames differed from the daemon's twice in run-start-golden and did not come back in 49 runs (Not checked).
- Lead review of #155: the watchdog (`failForInactivity` path in `runs/start.rs`) sends its later TERM and KILL to the stored group without checking it is still the agent's, as the daemon's sequence does; pid reuse within those seconds is unlikely on macOS (pids rise to 99,999), so left as is.
- Lead review of #151, done in OD-B18: the syntax helper (`NodeOracle::ask`, `runs/syntax/oracle.rs`) reads node's answer with no time limit, so a hung parse would leave a Rust run unfinished. The daemon runs the same parsers in-process with no limit either, so this is parity, but card 2's watchdog should bound it (kill the helper, give the `internal_error` outcome).
- Owner decision, no action needed: OD-B16 keeps the daemon's parsers behind a node helper (recommended); card 4c-2, a native parser, only if node is to leave the run path.
- Canvas open items (S35 loading, S57 tablet review and phone chat sheet, S49 wording): [spekin-canvas.md](spekin-canvas.md#live-states-on-the-canvas-5-dec-2026).
- The published canvas artifact (owner view) still shows only the first 14 boards. The repo is the source (`npm run canvas:serve`, http://127.0.0.1:5180). Republishing it to its public link is the owner's call.
- OD-A13 still does not rewrite CSS `url()` backgrounds, `innerHTML` pictures or preload links (none seen).
- VPS: the owner adds the DNS A record and the Google redirect URI, then the browser proof (docs/handoff/vps-deploy.md).

Not checked on 5 Dec: real (not mock) agent runs, Rust run starts from OpenDesign's own screens, a real vite restart in the middle of `npm run app`, a reboot of the Mac, the VPS.

## Where it stood (lead, 4 Dec 2026)

> **Continue prompt.** Repo github.com/yravg/Spekin, branch `main`. Read AGENTS.md, then this section, then [OD-B9](#od-b9-one-writer-for-a-run-4-dec-2026) and its open cards. Next step: **run card 3, prompt parity** (the daemon's composed prompt in Rust, golden-tested byte-equal against the daemon; until then `SPEKIN_ENGINE_RUNS` stays `daemon` because Rust sends a real agent only the user's request). One card per pull request. Workers: `claude -p "$(cat tools/workers/<prompt>.txt)" --model claude-opus-5-5 --effort high --dangerously-skip-permissions --settings '{"env":{"CLAUDE_CODE_EXPERIMENTAL_CODE_MODE":"1"}}'` in their own worktree (examples `tools/workers/prompt-core-OD-B9.txt`, `prompt-ui-OD-A13.txt`, `prompt-ui-OD-C16.txt`). Checks that must pass: `npm run gate`, `npm run gate:od:fixture`, `node tools/parity/run-start-golden.mjs`, `npm run e2e:live` (all proofs), GitHub CI 3/3.

**Merged 4 Dec** (workers on Claude Opus 5.5, high effort; lead verified the four together before merging):
- #136 OD-B8 fix: serde_json `float_roundtrip`. The lead's `e2e:live` on #134 failed in od-b8 because Rust re-served a stored `checkerDurationMs` one bit off (9.127375000000027 vs the daemon's ...029). Regression test `crates/spekin-server/tests/float_roundtrip.rs` fails without the feature.
- #134 [OD-A13](#od-a13-evidence-4-dec-2026): nothing leaves the Mac on OpenDesign's screens; lock page "Spekin is locked on this device." (the 30 Nov work from worktree `../Spekin-oda13`, finished and hardened).
- #135 OD-C16: OpenDesign's rail usable at 1024 to 1080 px (root cause: OpenDesign's `max-width: 1080px` rule kept an open rail at 0 width). Entry in opendesign-parity.md. One conflict with #134 in `apps/web/vite-od.ts` (the build-hash file list), resolved by taking both.
- #137 [OD-B9](#od-b9-one-writer-for-a-run-4-dec-2026): Rust starts a plain project's first run turn and writes it at parity, behind `SPEKIN_ENGINE_RUNS=rust` (default `daemon`).

**Full check (lead, tree of all four merged, identical to main `087ef1a`):**

| Check | Result |
|---|---|
| `npm run gate` | exit 0; vitest 767/767; Rust suites pass; contracts current |
| `npm run gate:od:fixture` | exit 0, all required groups 100% |
| `node tools/parity/run-start-golden.mjs` | exit 0 (2/2 scenarios equal) |
| `npm run e2e:live` | exit 0, 14 proofs (od-a1..a7, a9, a11, a13, b5, b7, b8, b9), 889 PASS / 0 FAIL |
| od-b9 with `SPEKIN_ENGINE_RUNS=rust` and `=daemon` | 23/23 each |
| od-c, od-c8, od-c15 (on #134+#135+#136, app on 5197/8777-8779) | 15, 25, 23 PASS, 0 FAIL; ports freed after |
| GitHub CI | 3/3 on #134, #135, #136, #137 (after their merges with main) |
| Always-on app after the merge | restarted; `/`, `/spekin`, `/od/api/health`, `/api/projects` 200; tailnet without token 401 with the new lock page; `/od-media/` 200 |

**Open:**
- Run cards 2 to 6 under OD-B9 (3, prompt parity, first: it is what keeps the default on `daemon`).
- ~~OD-A13 follow-up: a guard so an interrupted OpenDesign screen build cannot be stamped up to date with an empty bundle~~ done, OD-A14 (5 Dec, branch `od-a14-build-guard`): `apps/web/od-app/build-guard.ts` checks that `od.html` exists and every `/od-web/` file it names (at least one script) is not empty. `buildOdWeb` in `apps/web/vite-od.ts` treats a matching stamp as up to date only when that holds, deletes the stamp before it builds, builds twice at most, and writes the stamp only after the check passes (otherwise it stops `npm run app` with the reason). Evidence: `apps/web/src/od-build-guard.test.ts` 4 of 4. On a real 18.5 MB build, zeroing the entry script with the stamp left in place gave "rebuilt" and the page was whole again; before this change the same call returned "up to date". `npm run gate` exit 0 (vitest 765 passed, 6 skipped). Not checked: a real vite restart in the middle of `npm run app`, which is the original trigger.
- OD-A13 does not rewrite CSS `url()` backgrounds, `innerHTML` pictures or preload links (none seen in the proof; the proof's guard fails if one appears).
- VPS: the owner adds the DNS A record and the Google redirect URI, then the browser proof.
- Draw the live states on the canvas (list under 30 Nov) and the 1024 rail (lead only, `npm run canvas:build`).

Not checked on 4 Dec: real (not mock) agent runs, Rust run starts from OpenDesign's own screens, OpenDesign's other screens at 1024 (only Home measured), a reboot of the Mac, the VPS.

## Where it stood (lead, 1 Dec 2026)

> **Continue prompt.** Repo github.com/yravg/Spekin, branch `main`. Read AGENTS.md, then this section, then [OD-B8](#od-b8-runs-read-side-in-rust-30-nov-2026) and its "Remaining run cards". Next step: the first remaining run card (a run start in Rust behind `SPEKIN_ENGINE_RUNS`, at parity with the daemon), one card per pull request, worker on Antigravity (`agy -p "<prompt>" --model gemini-4-neon-medium --effort medium --dangerously-skip-permissions --settings tools/workers/agy-settings.json`, prompt example `tools/workers/prompt-core-OD-B8.txt`). Checks that must pass: `npm run gate`, `npm run gate:od:fixture`, `npm run e2e:live` (all proofs), GitHub CI 3/3.

**Merged 1 Dec:** OD-C14 (#129, OpenDesign's Home owns "/" in live mode; S27 at "/spekin"), OD-C15 (#130, "Spekin projects" button on OpenDesign's rail), the od-a1 fix (#132, the cloud is off in od-a1 so `npm run e2e:live` runs beside the always-on app, which holds 8791), OD-B8 (#131, run list, status and event replay read from Rust; built by an Antigravity Neon 4 worker, finished and verified by the lead).

**Full check on main, 1 Dec (lead, owner's Mac with the always-on app running):**

| Check | Result |
|---|---|
| `npm run gate` | exit 0; vitest 710/710 before OD-B8 (733 on the OD-B8 branch); Rust suites pass; contracts current |
| Sample (demo) mode: `npm run harness` | 163/163 states (26 live-only OpenDesign states skipped by design) |
| Sample (demo) mode: `npm run e2e:sweep` | 163/163 (no errors, no sideways scroll at 1024, reduced motion) |
| Live mode: `npm run e2e:live` | 12/12 proofs on the OD-B8 branch merged with main (od-a1 to od-a11, od-b5, od-b7, od-b8) |
| Live mode, other track: od-c.mjs, od-c8.mjs, od-c15.mjs | all pass (fresh data folder, ports 5197/8777-8779) |
| Always-on app after the merge | restarted; `/`, `/spekin`, `/od/api/health`, `/api/projects` 200; tailnet without token 401 |
| GitHub CI | 3/3 on #130, #131, #132 |

The local gate used to fail on `src/fonts.test.ts` because of an old, git-ignored file `docs/design/spekin-canvas/project/Index.dc.html` (a 22 Nov coverage matrix loading Google Fonts, built by nothing now). The lead moved it out of the repo folder; CI never had it. If it reappears, delete it.

**Open:**
- VPS (docs/handoff/vps-deploy.md): the owner adds the DNS A record and the Google redirect URI, then the browser proof.
- At 1024 px OpenDesign's own rail stays under the main panel even when expanded (Home, Community and the OD-C15 button can't be clicked there).
- Worktree `../Spekin-oda13` (branch `od-a13-lock-wording-local`) holds uncommitted work from 30 Nov (20 files: od-app/main.tsx, tailnet-gate.ts, live proofs). No card describes it and no session is working in it; the lead has to read it and either make it a card or drop it.
- Run starts, steering and cancelling in Rust: the remaining run cards under OD-B8.
- Draw the live states on the canvas (from the 30 Nov list below).

Not checked on 1 Dec: real (not mock) agent runs, a reboot of the Mac, tablet and phone on OpenDesign's screens, the VPS.

## Where it stood (lead, 30 Nov 2026)

**Phase A is done.** Merged to main: OD-A1 (#95), OD-A2 (#103), OD-A3 (#107), OD-A3b (#110), OD-A7 (#109), OD-A4 (#111), OD-A5 (#112), OD-A6 (#113). Phase B so far: OD-B0 (#98), OD-B1 health and agents (#105), OD-B2 projects (#106). OD-B6 (agent model lists in Rust; the agent list is read from Rust) is pushed on branch `od-b6-agent-models`, not merged ([OD-B6](#od-b6-agent-model-lists-in-rust-30-nov-2026)). OD-B7 (conversations in Rust; their reads come from Rust) is pushed on branch `od-b7-conversations`, not merged ([OD-B7](#od-b7-conversations-in-rust-30-nov-2026)). The other lead session's track: OD-C1 to OD-C13 (see opendesign-parity.md).

`npm run app` on the owner's Mac is the real product: create a project from an idea; planning writes interview, decisions, pitch and spec; design runs with the local claude CLI write real HTML frames; edit one element, make takes, compare, accept, reject, revert; upload references, learn a style, accept DESIGN.md; hand off a deterministic zip of accepted revisions with a sha256 manifest; export the planning files. Local agent runs record tokens and charge no Spekin credits (ADR 0005). `npm run e2e:live` runs 7 proofs (od-a1 to od-a7) with a mock claude.

Next, in this order:
1. **S30 accept rule, decided (D-S30-1, 30 Nov):** follow the board: a token joins the draft; only Accept whole draft makes a revision. Card OD-A10 is built on branch `od-a10-s30-board-accept`, waiting for the lead to merge ([OD-A10 evidence](#od-a10-evidence-30-nov-2026)).
2. **Phase B ports** (one API group per card, 100% parity before the switch): runs and streaming, project files and artifacts, uploads, conversations. Then switch the web proxy group by group from the daemon to Rust.
3. **Live polish found by the cards:** OD-A8 (branch `od-a8-live-polish`, waiting for the lead to merge) did the linked files in the zip, removing and expiring references, Markdown tables, the honest page for /p/meranti-yard in live mode, and the 413 on an oversize upload ([OD-A8 evidence](#od-a8-evidence-30-nov-2026)). OD-A9 (branch `od-a9-live-tablet-phone`, waiting for the lead to merge) did tablet and phone in live mode ([OD-A9 evidence](#od-a9-evidence-30-nov-2026)). Still open: draw the live states (empty, running, failed, deleted, Markdown reply, usage meter, OD-A8's and the live tablet and phone ones) on the canvas.
4. **Tailnet (D-TAIL-1, 30 Nov): done, part open.** Card OD-A11 on branch `od-a11-tailnet-token`: the live app works over the tailnet behind a token ([evidence and threat model](#od-a11-evidence-30-nov-2026)). After the merge, restart `npm run app` and open the printed link once on each device.

Reminders:
- When sharing arrives (OD-C8 phase 2), remove the `useProjectDeleteFlow` rewrite in `apps/web/od-app/rules.ts` and `SPEKIN_CAN_SHARE` (spekin-87, OD-C13).
- Known CI flake: the state gate once timed out on S36:source (#111); a rerun passed and it passes locally 6/6.
- `tools/e2e/live/od-c*.mjs` (the other track's proofs) do not start the app: start `npm run app` on free ports and pass `APP_URL`.
- Lead workflow: merge only when every check exists and passed. Workers ran as `claude -p` with `--settings '{"env":{"CLAUDE_CODE_EXPERIMENTAL_CODE_MODE":"1"}}'` (Code Mode only turns on through --settings), Sonnet 5.5 at high effort, one worktree each. A worktree with the submodule can't be removed by `git worktree remove`; reuse it.


## Always on (30 Nov 2026)

`tools/app/install-mac.sh` installs LaunchAgent `com.yravg.spekin.app`. It runs `npm run app` at login and restarts it if it stops (KeepAlive, 30 s throttle). It also keeps `tailscale serve --https=8447` pointing at :5173 and replaces the sample-data `com.yravg.spekin-preview` agent. Logs: `~/.local/share/spekin/logs/app.log`. That log holds the token link: open it once per device, the cookie lasts 30 days. Undo: `tools/app/install-mac.sh --remove`.

Checks: local :5173 200; tailnet without a token 401; with the token 302, then app 200 and `/od/api/health` 200. After killing the app, launchd restarted it with a new pid and health came back 200. Not checked: a full reboot, and a browser click-through over the tailnet. A plain `http://100.x:port` link like Clausarium's is not offered, because the OD-A11 gate (D-TAIL-1) only admits `*.ts.net` over HTTPS with the token.
