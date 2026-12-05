# Spekin: start here (every agent)

Spekin takes an idea through eight stages to working software, using one living spec. Apache-2.0, public repository (owner, 23 Nov 2026). Everything you commit is public: no secrets, no client data, no private paths.

## Where the work stands

- **Canvas:** done. 14 boards, 81 states, 212 features (`docs/design/spekin-canvas`). S40 Skills library was added 23 Nov; the S35 offline state (F378) brought the count to 81.
- **PRD:** canonical v0.2.3 (`inputs/Spekin-PRD-v0.2.3.md`). The latest review is triaged in `docs/handoff/incoming/2026-11-23-review-supplement-v1.0.md`.
- **Build (verified 23 Nov):** every screen on the canvas is built and matches its board: 14 boards, **81/81 states pass the state gate**, with tablet and phone (T01) compared as device frames (`npm run harness`, exit 0, `tools/harness/out/report.md`). `npm run gate` also exits 0 (vitest 21 files / 142 tests; Rust 153 core tests plus workspace suites). The core (Rust) has 307 tests: proposals, ledger, GenUI validation and fuzzing, skills, handoff manifest, contracts and evidence, audit and restore, and a hardened API. **All of it is merged into main (final docs merge #47 at `0aba2c5`):** #22, #37 and #38–#45, as merge commits; #1–#36 show as merged through them. #43 needed one fix: a conflict in the generated `docs/licences.md`, regenerated with `node tools/checks/licences.mjs`, and the gate passed. No pull request and no worker card is open.
- **Gap build (28 Nov):** the 13 gap boards and S41 (cards IMP-54 to IMP-67, PRs #71–#84) are built and merged into main through integration PR #85. 28 boards, **160/160 states pass**; `npm run gate` exit 0. The five Planning boards share `/p/:project/planning` and are picked by `?artifact=` (S04 when bare). D-PLAN-1 is built: S04 links to S05, S06 and S15 (F540).
- **1024 px band (28 Nov, IMP-68 to IMP-70):** `npm run e2e:sweep` passes **160/160** (errors, no sideways scroll at 1024, reduced motion). Report-only `npm run e2e:reach`: 23 controls in 9 states remain covered at 1024, all by design (open popovers, canvas content, the transient copied toast on S34).
- **T02 Desktop at 1024 (29 Nov, IMP-71):** the 1024 band is a container query (`@container spk`: `#root` in the app, `.sp-dframe` on a board). Board-class rules live in `docs/design/spekin-canvas/css/zz-band-1024.css`. T02 draws S30, S32 and S34 at 1024. **29 boards, 163/163 states** (harness and sweep). IMP-73 (Back on the T01 header) is done, #91.
- **OpenDesign screens on the canvas (29 Nov, OD-C9):** boards S42 to S47 (35 boards, 189 states, F545 to F572) show OpenDesign's own screens as captured from live mode, not drawn: Create, Design systems, Plugins, Settings (2 boards), Community and search. Capture: `tools/canvas/capture-od.mjs` (isolated HOME, privacy scan on every PNG). The 26 states are live-only: `tools/harness/live-only.json` makes the sample-mode state gate skip them (the harness still checks 163).
- **Live states on the canvas (5 Dec, merged #140):** S48 draws OpenDesign at 1024 with the rail open (measured: rail 236 px, 0 overlap, no sideways scroll); S49 to S57 draw Spekin's own live-mode states (Phase A) captured with `tools/canvas/capture-live.mjs` (mock claude only). 45 boards, 246 states, F573 to F618, all new states live-only. [docs/handoff/spekin-canvas.md](docs/handoff/spekin-canvas.md#live-states-on-the-canvas-5-dec-2026).
- **Real app (D-OD-1, ADR 0009):** Phase A is done (30 Nov): `npm run app` is the working product, with OpenDesign's daemon as the engine: projects, planning, design runs with the local claude CLI, element edit, takes, review, references, style, hand-off zip and export. `npm run e2e:live` proves it (14 proofs, 889 checks, on 4 Dec). Phase B ports the engine to Rust behind a 100% parity gate (health, agents, projects, files, previews, conversations and run reads done; their reads come from Rust, every change stays with the daemon; latest: [OD-B9](docs/handoff/real-app.md#od-b9-one-writer-for-a-run-4-dec-2026), a run start in Rust behind `SPEKIN_ENGINE_RUNS=rust`, default still `daemon`, merged 4 Dec). Full check of main on 4 Dec: gate, fixture gate, e2e:live 14/14, od-c proofs ([Where it stands](docs/handoff/real-app.md#where-it-stood-lead-4-dec-2026)). OD-A13 (4 Dec): nothing on OpenDesign's screens is fetched from another computer (`/od-media/`), and a clearer lock page. Status, decisions and next steps: [docs/handoff/real-app.md](docs/handoff/real-app.md) "Where it stands". OD-C14 (1 Dec): OpenDesign's Home owns / in live mode; Spekin's S27 is at /spekin. OD-C15 (1 Dec): OpenDesign's rail has a "Spekin projects" button to /spekin; OD-C16 (4 Dec) makes the expanded rail usable from 1024 px (`apps/web/od-app/rail-1024.css`). **5 Dec:** run cards 3 (OD-B10, #141, the legacy prompt), 3b (OD-B11, #143, the OD Next bundle), 3d (OD-B12, #144, the OD Next create, shipped dark), 4 (OD-B13, #145, the end of a run, second turns, dedupe, steering), 3e (OD-B14, #147, an OD Next first turn), 3f/3g (OD-B15, #149, OD Next follow-ups; with `rust`, Rust now takes OD Next starts) and 4c (OD-B16, #151, the deliverable syntax check) are in Rust, byte-equal with the daemon; OD-A14 (#139) stops a cut-short OpenDesign screens build being served as up to date. `SPEKIN_ENGINE_RUNS` still defaults to `daemon`; OD-B17 (cards 4d and 4e-2) is next. Full check of main `c0d126c`: gate, fixture gate, `e2e:live` 21 of 21 proofs (1,048 PASS, 0 FAIL). Runs stay on `daemon` until run card 3b (the OD Next bundle) is done: [Where it stands (5 Dec)](docs/handoff/real-app.md#where-it-stands-lead-5-dec-2026).
- **OpenDesign screens Spekin is missing (29 Nov):** Design systems, Plugins, Settings, Community, composer kinds, Working directory and more, copied from OpenDesign on top of ADR 0009. Gap list and cards: [docs/handoff/opendesign-parity.md](docs/handoff/opendesign-parity.md). What we cannot copy and why: [docs/research/opendesign-copy-audit.md](docs/research/opendesign-copy-audit.md).
- **Spekin cloud, OD-C8 phase 1 (29 Nov):** OpenDesign's unmodified Settings signs in (device flow) and shows a credits balance against Spekin's own cloud: `crates/spekin-cloud` (service) and `crates/spekin-vela` (stand-in for OpenDesign's closed vela CLI, set as `VELA_BIN`). Never open-design.ai. Live proof `tools/e2e/live/od-c8.mjs`. Phase 2 and the protocol map: [docs/handoff/opendesign-parity.md](docs/handoff/opendesign-parity.md#od-c8-spekin-cloud-phase-1-29-nov-2026).
- **Read first:** [docs/handoff/implementation.md](docs/handoff/implementation.md). It has the continue prompts, the file ownership, the canvas-to-app contract and the task cards.
- Then read [docs/GLOSSARY.md](docs/GLOSSARY.md), the [ADRs](docs/adr/README.md), [docs/DECISIONS.md](docs/DECISIONS.md) and your lane file in `docs/handoff/lanes/`.
- The canvas history and how to restore reference images are in [docs/handoff/spekin-canvas.md](docs/handoff/spekin-canvas.md). Work handed in from other agents or studies goes to [docs/handoff/incoming/](docs/handoff/incoming/README.md).

## Run and check

```sh
npm ci                     # Node 22+, Rust stable. No Python.
npm run dev                # app  http://127.0.0.1:5173   (SPK_WEB_PORT to change)
npm run server             # API  http://127.0.0.1:8787
npm run app                # live mode: OpenDesign engine :8790, API :8787, app :5173 (api mode); Ctrl+C stops all three
                           # SPEKIN_OD_PORT, SPK_API_PORT, SPK_WEB_PORT change ports; data in $SPEKIN_DATA/od (default ~/.spekin/od)
                           # and $SPEKIN_DATA/projects (Spekin's stages, state and ledger). `npm run server` needs SPEKIN_DATA set for real projects.
                           # Also Spekin cloud :8791 (SPEKIN_CLOUD_PORT; SPEKIN_CLOUD=off turns it off; SPEKIN_VELA_OPEN_BROWSER=0 keeps sign-in from opening your browser).
                           # The first run builds vendor/open-design (needs network; uses npx pnpm@10.33.2). Engine telemetry is off.
                           # SPEKIN_ENGINE_ROUTES=rust (default, OD-B5): ported engine reads (health, the agent list since OD-B6, conversations, messages and comments since OD-B7, project, file and preview reads) come from the Rust server; every change and the agent actions stay with the daemon; =daemon is the fallback; npm run e2e:live:both proves both.
npm run e2e:live           # live proofs tools/e2e/live/od-a*.mjs: they start the app themselves (od-a1 5179/9179/9180, od-a2 5189/9189/9190/9191; needs chromium and claude)
tailscale serve --bg --https=8447 http://127.0.0.1:5173   # owner's Mac: https://<mac>.ts.net:8447. With npm run app, other devices open the link it prints (?spk=…; token in $SPEKIN_DATA/tailnet-token; npm run app -- --new-tailnet-token locks old ones; never --tcp or Funnel); npm run dev shows sample data only. OD-A11, docs/handoff/real-app.md
# VPS: https://spekin.yraveragehub.io behind Google sign-in (oauth2-proxy -> SPEKIN_FRONT_HOST/EMAILS gate). docs/handoff/vps-deploy.md
tools/app/install-mac.sh    # owner's Mac: keep the real app (npm run app) always on via launchd (com.yravg.spekin.app, login + restart), served at https://enricos-mac-mini.tail314bf8.ts.net:8447; link with ?spk= token in ~/.local/share/spekin/logs/app.log; --remove undoes
npm run canvas:serve       # boards http://127.0.0.1:5180
npm run gate               # rules, design/fixture sync, board lint, types, tests, build, Rust fmt/clippy/test, contracts
npm run gate:od:fixture    # OD-B1: the API groups ported to Rust (tools/parity/ported.json) against the engine's recorded answers, with fake agent CLIs; CI runs it
npm run harness -- S35     # state gate for one board (app must be running; npx playwright install chromium once)
npm run canvas:build       # lead only: rebuild boards from the generators (SPK_OUT / SPK_ONLY as before)
npm run canvas:states      # lead only: rewrite canvas-states.json after a board change
npm run sync:design && npm run sync:fixtures   # lead only: copy the canvas CSS, icons and sample into the app and fixtures
```

## House rules

1. **Own your files.** Edit only what your lane owns (table in the implementation handoff). Ask the lead for anything else.
2. **Build the same as drawn.** Copy the board's markup, classes, text, order and ids. Don't paste board HTML, don't redesign, and never edit a board to fit your code.
3. **Every control is built or later.** No "not built yet" anywhere. Never remove a working control.
4. **Done = gate + harness + you looked at the PNGs.** Use only these status words: `done`, `done, part open`, `done, part blocked`, `open`, `blocked`. Always list what you did not check.
5. **Test first. One board or one module per pull request.** Workers never push to main and never merge. **Owner rule (23 Nov 2026):** the lead commits, says what it will merge, and merges to main by itself if the owner has not replied within 1 minute. Use merge commits, not squash, for stacked pull requests.
6. **Rust core, TS UI, no Python.** Business rules live in `crates/spekin-core`. The Rust types are the source of the TS contracts.
7. **References:** reuse OpenDesign and Onlook (Apache-2.0) only with a NOTICE entry. Momo: patterns only. Paraframe: behaviour only. Skills from mattpocock/skills (MIT) keep their notice and pinned commit (ADR 0007).
8. **No secrets and no real client data.** Fixtures use the fictional Meranti Yard only. No deployment, purchase or outside message without the owner.
9. **The repo is the memory.** Before you stop, update your lane file (status, evidence, next step, not checked) and push your branch.
10. **Owner's Mac only:** a hook may summarise long reads. Never write back text you read through it. Edit with exact-match patches or node scripts.
11. **End every session with a link** the owner can open: the pull request, the artifact or a Tailscale URL.

### Mistakes we already made (24 Nov 2026). Do not repeat them

12. **Workers never push to main, not even a docs fix.** Commit `a556960` went straight to main from a worker session. Push your branch and open a pull request. Only the lead merges.
13. **Green means GitHub CI green, not only your local gate.** Before you say "done", run `gh pr checks <n>` and read every job. "Unstable", "failure" or "cancelled" is not green: open the failed log (`gh run view <id> --log-failed`), say which job failed and why, and fix it or list it as open. Main was red from #45 to #47 because only the local gate was checked.
14. **The local harness and CI must test the same build.** The harness drives the dev server (`npm run dev`). A state that needs a dev-only switch (S35 offline uses `?sim=offline`) can never pass on `vite preview`. If you add a dev-only path, say so in the harness path note and check that CI still reaches it.
15. **Fresh checkout or new branch: run `npm ci` before `npm run gate`.** An old `node_modules` without a newly declared dev dependency (`jsdom`) makes vitest fail with `ERR_MODULE_NOT_FOUND`. That is your setup, not a code failure.
16. **Don't edit another session's files while it is working.** Before you edit a shared doc (AGENTS.md, implementation.md, lane files) in the main checkout, run `git status`. If it shows changes you didn't make, stop and ask the lead. Work in your own worktree (`../Spekin-core`, `../Spekin-ui`).
