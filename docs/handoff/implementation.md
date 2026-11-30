# Implementation handoff: canvas to app

Owner: Enrico (lead, with Claude Code). Last updated 29 Nov 2026 (IMP-71: T02 Desktop at 1024; earlier IMP-54 to IMP-67 merged via #85, IMP-68 1024 px band). Baseline commit: see `git log -1 --format=%h docs/handoff/implementation.md`.

## Current state (verified 28 Nov 2026, lead)

**28 Nov 2026:** IMP-54 to IMP-67 (PRs #71–#84, one board each) are merged into main through the integration PR #85 (branch `merge-imp-54-67`): 14 merge commits plus one lead integration commit. On that tree `npm run gate` exits 0 (vitest 35 files / 249 tests, Rust, contracts) and `npm run harness` passes **160/160 states on 28 boards**. The integration commit routes the five Planning boards by query, as their "Where it lives" cards say: bare `/p/:project/planning` is S04 (interview), `?artifact=decisions` S05, `pitch` S06, `tickets` S15, `ticket-<id>` S16 (`apps/web/src/routes.tsx` `PlanningRoute`). S02 and S04 click paths are now `checked` (`APP_ROOT` includes `.gpa-pub` and `.gpa-iv`). "Part open" items per card are in each PR body. The 23 Nov text below is the earlier snapshot.

**28 Nov 2026, later (IMP-68, lead):** the 1024 × 768 sweep (`npm run e2e:sweep`) was run on all 160 states for the first time since the gap boards landed: 151/160. Fixed in `apps/web/src/app.css` (1024–1439 band only, so 1440 and T01 pixels are untouched) and one wrapper span in `apps/web/src/shell/TopBar.tsx`: S02 legal pages ran 114 px past the edge; the top-bar project group overflowed under the busy chip, so S07's Spec chip could not be clicked; S07's PRN-4 hunk was squeezed to 0 px because `.gpb-page` clipped instead of scrolling; S15's ticket-title column was 0 px. A new report-only check, `npm run e2e:reach` (`tools/e2e/reach.mjs`), compares every control at 1440 and 1024: it found 304 controls in 78 states; after the band fixes (panes scroll, toolbars wrap, S15 popovers and the S41 sheet stay inside the work area) the new boards are clear and 79 remain (12 on S15 are rows under an open popover, by design; 67 on older boards, card IMP-69). Result: sweep **160/160**, harness **160/160**, `npm run gate` exit 0.

**29 Nov 2026 (IMP-71, lead, branch `imp-71-band-1024-board`):** the 1024 band is now a container query (`@container spk`), not a media query. Board-class rules moved to the canvas (`docs/design/spekin-canvas/css/zz-band-1024.css`, synced into `@spekin/design`); app-only `.ap-*` rules stay in `apps/web/src/app.css`. The container is `#root` in the app and `.sp-dframe` on a board. A board may hold 6 states, so the drawn 1024 states live on a new device board **T02 Desktop at 1024** (`boards-devices-1024.mjs`, states s30, s32, s34, story F543). It reuses the S30 review, S32 applied and S34 copied html through `K.RAW`, so it never drifts from those boards. Harness paths `tools/harness/paths/T02.json` name the app screen with `"screen"` and use `"frame"`; the gate now finds `.mod-dsc` or `.sp-dframe`, and the sweep waits for the named screen. Drawing it found two more band fixes: the board top bar now clips like the app's, and inspector bodies (`.sp-ib`) scroll at 1024 instead of cutting off S32's last controls (`render.mjs` accepts a deliberate vertical scroll inside a 1024 frame). Checks: gate exit 0, harness **163/163 on 29 boards**, sweep 163/163, reach 23 controls in 9 states (unchanged, all by design).

**Next step:** the real app, cards OD-A1 to OD-A7 in [real-app.md](real-app.md) (owner, 29 Nov 2026). IMP-73 is done (#91). OD-A1 is merged (#95). OD-A2 is merged (#103). OD-A3 is merged (#107). OD-C13 is merged (#108). OD-A3b is on `od-a3b-credits-markdown`, waiting for the lead to merge; OD-A4 follows.


The historical tables and lane files below are a record of the build, not the current status. This section is authoritative: `main` is clean at `0aba2c5`, all pull requests #1–#47 are merged, and there is no open worker card. The older "waiting for owner merge" and `part blocked` wording is superseded by it.

- `npm run harness`: **81/81 states pass**, exit 0, on all 14 boards (S27, S28, S29, S30, S31, S32, S33, S34, S35, S36, S37, S38, S40, T01). Report: `tools/harness/out/report.md`. This clears the S29/S32/S33 1 px pixel states and the T01 tablet frames that the lane files still call blocked.
- `npm run gate`: exit 0, measured 23 Nov 2026 after a fresh `npm ci` (the previous local `node_modules` predated the `jsdom` dev dependency and made vitest fail). Evidence from that run: `rules ok (460 files)`, `licences ok (198 npm packages, 246 crates, 0 Python)`, `14 boards pass the board lint, 81 states`, vitest `21 passed (21)` files / `142 passed (142)` tests, Rust 153 core tests plus the workspace suites, `contracts current`. The CI state gate is required, not report-only (`GATE=checked` in `.github/workflows/ci.yml`).
- Canvas regeneration is done: F00 height `12300` in `docs/design/spekin-canvas/heights.json` and `docs/design/spekin-canvas/project/canvas.json`.
- What remains is deferred or unverified scope, not unbuilt screens: real integrations, sample-only reads, writes with no drawn control, and the not-checked list in `lanes/ui.md` (viewports, keyboard, reduced motion, long text, EN/ID copy). See [AGENTS.md](../../AGENTS.md) for the short project brief.

## Continue prompts (paste one into the agent)

**Lane ui: Antigravity, Gemini Neon 4 (medium effort)**

```text
Repo: github.com/yravg/Spekin, branch from origin/main. You are the UI lane.
Read, in order: AGENTS.md, docs/handoff/implementation.md (all of it), docs/GLOSSARY.md, docs/adr/0003-canvas-is-the-ui-source.md, docs/handoff/lanes/ui.md.
Your next card is the first "open" ui card in the status table. While earlier ui pull requests are still open, branch from the top of the open ui stack (see docs/handoff/workers.md), not from main.
Work in your own worktree: git worktree add ../Spekin-ui -b imp-01-shell-work-area origin/main ; cd ../Spekin-ui ; npm ci
Only edit files the ui lane owns. Open the board with npm run canvas:serve (http://127.0.0.1:5180/S35-project-shell.dc.html) and build it EXACTLY as drawn: same classes, labels, order, data-feature ids, same sample data. No redesign, no "not built yet", no pasted board HTML.
Write the failing test first. Done means: npm run gate passes AND npm run harness -- S35 passes for the card's states AND you looked at tools/harness/out/*-board.png, *-app.png, *-diff.png.
Commit one board per pull request (gh pr create), never push to main, never merge your own PR. Update docs/handoff/lanes/ui.md before you stop: status word, evidence, what you did not check.
If anything is unclear or needs a file you don't own, write it under "Requests to lead" in lanes/ui.md and stop that part. Don't guess.
```

**Lane core: Antigravity, Gemini Neon 4.** OpenCode with the free DeepSeek V4.1 Flash ran IMP-03 and IMP-04, then hit the free usage limit on 23 Nov. The same prompt works in OpenCode once OpenCode Go is signed in.

```text
Repo: github.com/yravg/Spekin, branch from origin/main. You are the core lane (Rust and contracts).
Read, in order: AGENTS.md, docs/handoff/implementation.md (all of it), docs/GLOSSARY.md, docs/adr/0002-stack.md, docs/handoff/lanes/core.md.
Your next card is the first "open" core card in the status table. If it depends on a card whose pull request is still open, branch from that card's branch (stacked), as in docs/handoff/workers.md.
Work in your own worktree: git worktree add ../Spekin-core -b imp-03-api-source origin/main ; cd ../Spekin-core ; npm ci
Only edit files the core lane owns. Business rules live in crates/spekin-core (pure, no IO, unit and property tests). The server only loads data and calls the core. Every type the UI needs derives ts_rs::TS; run cargo test --workspace and commit packages/contracts/src/generated.
Write the failing test first. Done means: npm run gate passes (it includes cargo fmt --check, clippy -D warnings, cargo test, contracts current) and the card's acceptance list is met with test names as evidence.
One card per pull request (gh pr create), never push to main, never merge your own PR. Update docs/handoff/lanes/core.md before you stop: status word, evidence, what you did not check.
No Python, no new crate without naming its licence in the PR. If unclear, write it under "Requests to lead" in lanes/core.md and stop that part.
```

## Where things stand (23 Nov 2026 — historical build snapshot)

Superseded by **Current state** above. Kept as the per-branch build record.

| Area | Status | Evidence |
|---|---|---|
| Canvas: 14 boards, 81 states, 212 features, F00 map, R00 references (S40 Skills library added 23 Nov) | done | `npm run canvas:lint`: 14 boards pass, 81 states (measured in the current gate) |
| Build: all pull requests #1–#47 merged into `main` (last merge `0aba2c5`). Core: IMP-03, 04, 09–12, 22, 24–26, 28–35, 38, 40, 42. UI: IMP-01, 02, 05–08, 13–23, 36, 37, 39, 41. | done (merged) | `git log --oneline`; no open pull request or worker card. See [Current state](#current-state-verified-23-nov-2026-lead). |
| CI state gate | done (required) | `.github/workflows/ci.yml` runs `GATE=checked npm run harness`; the report-only wording above was superseded when PR #29 merged. Current measured result: 81/81. |
| DPAI addendum v1.0 | triaged | [incoming/2026-11-23-dpai-addendum-v1.0.md](incoming/2026-11-23-dpai-addendum-v1.0.md). Its checks are in cards IMP-07, 13, 14, 16, 24 and 25. |
| Review supplement v1.0 and PRD v0.2.3 | triaged | [incoming/2026-11-23-review-supplement-v1.0.md](incoming/2026-11-23-review-supplement-v1.0.md). Canonical PRD is `inputs/Spekin-PRD-v0.2.3.md` (v0.2.2 kept for history). |
| Repo standards: licence, NOTICE, README, CONTRIBUTING, SECURITY, glossary, ADRs, decisions, roadmap | done | this commit |
| App skeleton: Vite, React, TS strict, router `/p/:project/:stage`, per-stage view store | done | `npm run build`, `npm test` |
| S35 header (top bar and stage bar), same markup as the board | done, part open | Header text matches the board line for line in the harness. The pixel diff is the unbuilt work area. The `.ap-todo` stand-in is IMP-01. |
| Rust core (Project, Stage, fixture check) and Axum server (`/api/health`, `/api/projects/:id`, `/stages`) | done | `cargo test`: 8 tests, including "API stages equal the sample the boards draw" |
| Contracts: ts-rs to `packages/contracts` | done | `node tools/check-contracts.mjs` |
| State gate harness | done | Baseline was 0/3 on S35 by design. Current: `npm run harness` → **81/81 states pass** on all 14 boards, exit 0 (`tools/harness/out/report.md`). |
| CI (rules, sync, board lint, types, tests, build, Rust, contracts; state gate as report) | done | GitHub Actions run since the repo went public (23 Nov). Run 45046818401 on 1750598: web ✓, rust ✓, state gate reports 0 passing as expected. |

## Lanes and file ownership

Only the owner of a file edits it. If you need a change elsewhere, ask under "Requests to lead" in your lane file. This is the main defence against the Clausarium problem of parallel agents overwriting each other.

| Lane | Agent | Owns (may create and edit) |
|---|---|---|
| **ui** | Antigravity, Gemini Neon 4 | `apps/web/src/**` except `apps/web/src/data/api*.ts` · `apps/web/package.json` · `package-lock.json` · `packages/sample/index.d.ts` (types only) · `tools/harness/paths/<board>.json` for its boards · `docs/handoff/lanes/ui.md` |
| **core** | OpenCode, DeepSeek V4.1 Flash | `crates/**` · `Cargo.toml` · `Cargo.lock` · `packages/contracts/**` · `apps/web/src/data/api*.ts` (API client and its tests) · `tools/checks/licences.mjs` (IMP-12) · `docs/handoff/lanes/core.md` |
| **lead** | Owner with Claude Code | Everything else: root `package.json`, configs and CI, `docs/design/**` (the canvas), `packages/design`, `packages/sample/index.js`, `fixtures/`, `tools/harness/state-gate.mjs`, `tools/checks/rules.mjs`, `tools/canvas/**`, `AGENTS.md`, this file, `docs/adr`, `docs/DECISIONS.md`, `docs/GLOSSARY.md` (agents may *propose* terms in their lane file) |

Ports on one machine: ui uses 5173 (`npm run dev`). Core runs the API on 8787 (`npm run server`). If a second web server is needed, use `SPK_WEB_PORT=5174 npm run dev` and `APP_URL=http://127.0.0.1:5174 npm run harness`.

## The canvas-to-app contract (read this twice)

From the canvas-to-app method, rules 12, 15, 16 and 17, and the Clausarium lessons.

1. **Build the same as drawn (rule 12).** Open the board. Its markup is generated by `docs/design/spekin-canvas/kit.mjs` (shared helpers: `top`, `stagebar`, `chatPanel`, `btn`, `ib`, `pill`) and `boards-<group>.mjs` (each board's own parts). Each helper that returns HTML becomes one React component with the **same elements, classes, text and order**. `apps/web/src/shell/TopBar.tsx` and `StageBar.tsx` show how. Don't paste board HTML (`dangerouslySetInnerHTML` is blocked by rule R10), and don't import from `docs/design`.
2. **States have an entry and data (rule 15).** Each state's entry click path and data source are listed in `docs/design/spekin-canvas/canvas-states.json` and on the board's state strip. The app must reach the state by those clicks and show that data from `@spekin/sample`.
3. **Every control is real or later (rule 9).** Use `Btn` and `IconBtn` (`apps/web/src/ui/Button.tsx`). The types allow only two kinds: built (`does`, `feature`, `onClick`) or later (`later`: disabled, with the reason). A control is later in the app only if the board marks it later. Opening a panel, menu or dialog that the board draws is part of the card. If the board doesn't draw what a control opens, the control opens nothing yet: set `onClick` to record the intent in the view store, and list it under "part open" in your lane file.
4. **The state gate decides (rule 16).** `npm run harness -- <board>`. A state passes only with all of these: reached by real clicks (no URL jumps after the first step), text equal to the board's, pixel difference of 1 % or less, no `data-todo` stand-ins, and no more later controls than the board has. The click path must also be `checked`. Click paths go in `tools/harness/paths/<board>.json`. Write them as `draft` from the board's entry text, try them, then mark them `checked` after you've **looked at** the PNGs.
5. **Ids in both places (rule 17).** `data-screen="S35"` on the screen root and `data-feature="F1nn"` on each control, exactly as on the board.
6. **Board-only marks are never built.** NEW, PART and LATER tags, outlines and callout notes are canvas language.
7. **Never change a board to fit the code.** If the board is wrong or impossible, write it under "Requests to lead". The lead fixes the generator and rebuilds.
8. **Never remove a working control for looks** (owner, 18 Nov). Never exclude a region from the pixel score unless the owner has decided it in DECISIONS.md.

### Clausarium lessons, each turned into a rule here

| What went wrong in Clausarium | Rule here |
|---|---|
| 3,849 drawn controls said "Not built yet" | Control types allow only built or later. Rules R3 and R4 block fake controls. The gate counts later controls against the board's. |
| Drafted click paths were wrong in the app (a row needed a double-click, a state needed a selection first) | Paths start as `draft`, become `checked` only after the harness reached them, and a person viewed the PNGs. |
| `?view=` URL shortcuts hid states nobody could reach | No `goto` after the first step. The harness rejects it. |
| "Done" claimed from code alone | Done = gate plus harness plus PNGs viewed. Exact status words, and "not checked" is always listed. |
| Demo data and canvas data drifted | One sample module for boards, app and Rust. `check:sync` fails on drift. |
| Many parallel worktrees overwrote shared files | Two lanes with owned files. Shared files belong to the lead. One board per pull request. |
| Working legacy controls removed to match a drawing | Never remove a working control. Ask instead. |

## How to do a card (both lanes)

1. On main, run the **baseline**: `npm ci && npm run gate`. If main is red, stop and tell the lead in your lane file.
2. Make a branch and worktree (see the continue prompt). Write your name and card in your lane file. Commit that first.
3. **Write the failing test**: a vitest unit test for ui, a Rust test for core, or a harness path for a board state. Run it and see it fail.
4. Build until it passes. Commit in small steps, and name the files in each message.
5. Run `npm run gate`. For ui cards, also run `npm run harness -- <board>`, look at every PNG, then check 1024 px, 390 px, keyboard only, reduced motion, long text, and EN and ID.
6. Update your lane file: status word, evidence (test names, harness table), what you did not check. Open the pull request with the template.

**Definition of done for a card:** every acceptance line below is met with evidence. A card that has any line not met is `done, part open` at best.

**Stop and ask (write in your lane file, then work on something else):** the board is unclear or contradicts the PRD · you need a file you don't own · main is red · a new dependency has a licence that isn't permissive · anything needs a secret, a deployment, a payment or a message to someone outside · a test can't be made to fail first.

## Task cards

Status words: `done`, `done, part open`, `done, part blocked`, `open`, `blocked`. The lead updates this table when a pull request merges.

| Card | Lane | Title | Depends on | Status |
|---|---|---|---|---|
| IMP-01 | ui | S35 work area: chat, artifact tabs, canvas pane and inspector for the design and backend states | – | done, part open: PR #3. Lead re-ran the gate: design PASS 0.41 %, backend PASS 0.47 %. The conflict state is IMP-02. |
| IMP-02 | ui | S35 conflict state, save states (F112), per-stage memory across switches | IMP-01 | done: PR #6, stacked on #3 (lead re-ran: S35 3/3 PASS) |
| IMP-05 | ui | S27 Projects home (6 states), and "/" becomes S27 | IMP-01, C-01 | done, part open: PR #11, stacked on #9 (lead re-ran with the harness fixes: S27 6/6, S35 3/3, S40 6/6 PASS; C-01 create redraw matched in 271558a) |
| IMP-03 | core | API source: typed client for the Rust API, equal to the sample | – | done: PR #1 (lead review: approve) |
| IMP-04 | core | Proposals and revisions in the core (accept, reject, revert, stale) | – | done: PR #2 (lead review: approve; merge after #1) |
| IMP-12 | core | No-Python and licence inventory check | – | done: PR #4 (lead review: approve; one small follow-up on workspace links) |
| IMP-09 | core | Ledger: estimate, reserve, settle, caps | IMP-04 | done: PR #10, stacked on #2 |
| IMP-11 | core | Model sources and capability registry | – | done: PR #5 (lead review: approve) |
| IMP-10 | core | GenUI schema validation, fail closed | – | done: PR #7 (lead review: approve) |
| IMP-22 | core | Skills core: SkillManifest, versions, update policy and update checks | IMP-04 | done: PR #8 (lead review: approve) |
| IMP-24 | core | Handoff manifest core (S34): accepted revisions, hashes, missing inputs, deterministic | IMP-04 | done: PR #13, stacked on #2 |
| IMP-25 | core | Next-request context builder (S29, S35): only the listed chips, pure | – | done: PR #12 |
| IMP-26 | core | API routes for the core (all core cards) + web client | IMP-03…IMP-25 | done: PR #15 (merge last) |
| IMP-27 | core | GitHub skill source adapter: pin to SHA, fetch with limits, update check | IMP-22 | done: PR #17, stacked on #8 |
| IMP-29 | core | Recently deleted and restore: 30-day window, pure | – | done: PR #20 |
| IMP-31 | core | Audit and restore in the API (routes, one audit entry per action, head kept apart) | IMP-26, IMP-29, IMP-30 | done: PR #23, stacked on #22 |
| IMP-32 | core | Server hardening: body limit, JSON only, timeout, CORS, headers, loopback bind | IMP-31 | done: PR #24, stacked on #23 |
| IMP-33 | core | Build contracts and evidence core (S37): not run is never passed | IMP-32 | done: PR #26, stacked on #24 |
| IMP-34 | core | Skills library API (S40): copies, versions, GitHub sources, update history and rollback | IMP-22, 27, 31 | done: PR #27, stacked on #26 |
| IMP-35 | core | Review follow-ups: chunked 413, skills audit chain, licences in gate, audit head | IMP-34 | done: PR #28, stacked on #27 (allow-list empty; SPDX classifier) |
| IMP-30 | core | Audit log core: append-only, hash-chained, verify | – | done: PR #21 (follow-up: store the head hash apart from the log) |
| IMP-28 | core | GenUI validation fuzzing (never panics, never partial) | IMP-10 | done: PR #18, stacked on #7 (the fuzzer found and fixed a data: URL hole) |
| IMP-23 | ui | S40 Skills library (6 states) | IMP-01, IMP-22 types | done: PR #9, stacked on #6 (S40 6/6 PASS after the harness fix) |
| IMP-06 | ui | S28 Reference intake | IMP-01 | done, part open: PR #31, stacked on #30 (lead re-ran: S28 6/6 PASS; uploads, PII detector and job cancel record intent only) |
| IMP-07 | ui | S29 Frames canvas | IMP-01 | done: PR #14, stacked on #11 (lead re-ran: S29 6/6 PASS) |
| IMP-08 | ui | S30 Style review | IMP-01 | done, part open: PR #30, stacked on #25 (lead re-ran: S30 6/6 PASS; links to later boards record intent only) |
| IMP-13 | ui | S31 Alternatives | IMP-01 | done: PR #25, stacked on #19 (lead re-ran: S31 6/6 PASS) |
| IMP-14 | ui | S32 Targeted change | IMP-01 | done: PR #19, stacked on #16 (lead re-ran: S32 6/6 PASS) |
| IMP-15 | ui | S33 Review and accept | IMP-01 | done: PR #16, stacked on #14 (lead re-ran: S33 6/6 PASS) |
| IMP-16 | ui | S34 Coding handoff | IMP-01 | done, part open: PR #32, stacked on #31 (lead re-ran: S34 6/6 PASS; zip download and clipboard record intent only) |
| IMP-17 | ui | S36 Models and usage | IMP-01 | done, part open: PR #33, stacked on #30 (lead re-ran: S36 6/6 PASS; ledger and model actions record intent only) |
| IMP-18 | ui | S37 Build contracts | IMP-01 | done, part open: PR #36, stacked on #33 (lead re-ran: S37 6/6 PASS; some board copy still to move into sample data) |
| IMP-19 | ui | S38 GenUI panel | IMP-01 | done, part open: PR #34, stacked on #32 (lead re-ran: S38 6/6 PASS; a TS mirror of the Rust validator is used until IMP-21) |
| IMP-20 | ui | T01 Tablet and phone | IMP-01 | done, part open: PR #35, stacked on #34 (lead re-ran: T01 5/5 PASS with device frames; real upload, zip download and keyboard-only traversal not checked) |
| IMP-21 | ui | Screens read through one data source (sample default, API mode); S38 stops validating in the browser | IMP-26, PR #37 | done, part open: PR #38, stacked on #37 (lead re-ran: 80/80 sample mode; API mode S27, S35, S36, S40 pass per worker; project, stages, usage only so far) |
| IMP-37 | ui + core | API mode for models, skills and history, contracts, audit, deleted projects | IMP-21 | done, part open: PR #39, stacked on #38 (lead re-ran 80/80 sample mode; worker: API mode S27, S35, S36, S37, S40 pass; some fields still sample-only) |
| IMP-39 | ui | Build the S35 offline state (F378, drawn 23 Nov): in API mode a failed read keeps the last loaded copy with the banner and the Offline save chip; never sample data. Harness path S35 offline | IMP-37 | done, part open: PR #42, stacked on #40 (lead re-ran 81/81; real-server stop test and banners on other boards open) |
| IMP-38 | core | Store trait, memory store, Postgres store (ADR 0008) | PR #37 | done, part open: PR #41, stacked on #37 (lead ran the Postgres stage on Postgres 16 in Docker: shared suite passes; concurrent writers not tested) |
| IMP-40 | core | PgStore under concurrency: two connections race one revision, exactly one wins, the other gets the stale error; audit chain stays valid | IMP-38 | done: PR #44, stacked on #41. The hang was test isolation (two race tests truncating one database). Memory and Postgres stores now refuse a stale state; accept and revert write the revision and the audit entry in one transaction. The lead re-ran the Postgres stage (3 races × 50 rounds plus the shared suite), two mutation checks and the gate. Follow-up: StaleState maps to proposal_stale for reserve and reject too |
| IMP-42 | core | The API on Postgres end to end: route tests on both backends, a live server smoke over HTTP, concurrent HTTP accepts | IMP-40 | done: PR #45, stacked on #44 (lead re-ran the Postgres stage: route, audit and contract tests on both backends, a live server smoke over HTTP, 20 concurrent HTTP accept rounds; gate passes) |
| IMP-41 | ui | Screens write through the data door (accept, revert, reserve and settle, skill copy, edit and rollback, delete and restore) | IMP-39 | done, part open: PR #43, stacked on #42 (lead re-ran 81/81; lead fix: browser never settles; revert, delete and source rollback have no drawn control yet) |
| IMP-36 | core | GenUI sample verdicts equal the Rust validator | IMP-21 | done: PR #40, stacked on #39 (lead re-ran 80/80; Rust test pins verdicts) |
| IMP-43 | core | Skills audit client for `GET /api/skills/audit` | – | done (#52, merged; status corrected 28 Nov) |
| IMP-44 | core | Stage id and tone values generated from Rust, api.ts mirrors removed | – | done (#51, merged; status corrected 28 Nov) |
| IMP-45 | ui | Skills audit in the data door; S35 offline proven with a real server stop | IMP-43 | done (#58, merged; status corrected 28 Nov) |
| IMP-46 | ui | Sweep: 0 page errors, no sideways scroll at 1024 px, reduced motion, on every checked state | – | done (#56, merged; status corrected 28 Nov) |
| IMP-47 | ui | S28 parity: F145, F147, F153, F154 | – | done (#59, merged; status corrected 28 Nov) |
| IMP-48 | ui | S29 and S32 parity: F165, F173, F231, F234, F235 | – | done (#60, merged; status corrected 28 Nov) |
| IMP-49 | ui | S33 parity: F244, F248, F250, F253, F255 | – | done (#61, merged; status corrected 28 Nov) |
| IMP-50 | ui | S34, S37, S38, T01 parity: F275, F314, F321, F322, F329, F352 | – | done (#62, merged; status corrected 28 Nov) |
| IMP-51 | ui | Every state reachable at 1024 × 768 (overlays in the 1024–1439 band) | – | done (#66, merged; status corrected 28 Nov) |
| IMP-52 | lead-assist | Classify the 80 PRD requirements no canvas feature maps to | – | done (#67, merged; status corrected 28 Nov) |
| IMP-53 | lead | Approved gap boards and S41 moved into the main canvas (28 boards, 160 states) | – | done |
| IMP-54 | ui | S02 Sign-in and legal pages (F401-F409) | – | done (#74, merged via #85) |
| IMP-55 | ui | S04 Interview (F411-F419) | – | done (#80, merged via #85) |
| IMP-56 | ui | S05 Decision log (F421-F429) | – | done (#73, merged via #85) |
| IMP-57 | ui | S06 Pitch (Simple) (F431-F439) | – | done, part open (#78, merged via #85) |
| IMP-58 | ui | S07 Spec document at every depth (F441-F449) | – | done (#72, merged via #85) |
| IMP-59 | ui | S19 ADRs and glossary (F461-F469) | – | done, part open (#79, merged via #85) |
| IMP-60 | ui | S14 Design system: kit and GAP register (F451-F459) | – | done (#71, merged via #85) |
| IMP-61 | ui | S21 Canvas step and sandboxed preview (F491-F499) | – | done, part open (#81, merged via #85) |
| IMP-62 | ui | S15 Ticket board (F471-F479) | – | done (#75, merged via #85) |
| IMP-63 | ui | S16 Ticket detail and criteria (F481-F489) | – | done (#82, merged via #85) |
| IMP-64 | ui | S18 Verification and review report (F501-F509) | – | done (#76, merged via #85) |
| IMP-65 | ui | S20 Agent inbox (F511-F519) | – | done, part open (#83, merged via #85) |
| IMP-66 | ui | S25 Export (Markdown, zip, yravgbuilder) (F521-F529) | – | done (#77, merged via #85) |
| IMP-67 | ui | S41 Enhance prompt (F531-F539) | – | done, part open (#84, merged via #85) |
| IMP-68 | lead | 1024 px band on the 28 Nov boards: sweep 151 → 160/160 (S02 legal overflow, S07 Spec chip under the busy chip, S07 PRN-4 hunk squeezed to 0 px, S15 title column 0 px) and the new reach check (`npm run e2e:reach`): every control clickable at 1440 stays clickable at 1024 on S02–S41 | – | done (PR for branch `fix-sweep-1024-gaps`) |
| IMP-69 | ui | Reach at 1024 on the older boards: 67 controls in 16 states (S29, S30, S31, S32, S33, S34, S35, S36, S38, S40) are covered at 1024 although clickable at 1440 (`npm run e2e:reach`, report `tools/e2e/out/reach.md`) | IMP-68 | done, part open (lead, branch `imp-69-reach-1024-older`): chat messages scroll and suggestions stay inside the chat; S36 side column stacks (all 6 states clear); S30 token columns stack; S31 takes 2 per row; S34 file list gives way; S29 bottom edge marker clears the composer. 57 controls in 16 states remain: S15 12 and S40 2 sit under an open popover or menu (by design); S29 8 are canvas content or an open zoom menu; S30 12, S32 20 and S34 3 need a 1024 layout (IMP-70, D-RESP-1) |
| IMP-70 | lead | S30, S32 and S34 at 1024 (D-RESP-1) and the S04 planning artifacts row (D-PLAN-1, F540) | IMP-69, D-RESP-1, D-PLAN-1 | done (lead, branch `imp-70-resp-plan`): S30 module stack scrolls and the sample controls wrap; S32 frame fits the canvas (no sideways canvas scroll), edit bar spans above the tool dock, zoom moves top right, inspector 264 px; S34 list 300 px, copied toast over the right column. S04 grounded state draws Decision log, Pitch, Tickets (F540); the S05 Pitch tab and S06 Decision log tab switch `?artifact=`; S05, S06, S15 harness paths start from S04 by click. Reach: 57 to 23 controls in 9 states (S15 12 and S40 2 under an open popover by design, S29 8 canvas content or open zoom menu, S34:copied 1 under the transient copied toast, which has Close). Gate exit 0, harness 160/160, sweep 160/160 |
| IMP-71 | lead | Drawn 1024 board states for S30, S32 and S34. Board CSS reacts to the 1440 page, not the frame, so first move the 1024 band rules in apps/web/src/app.css from @media to @container on the app root, sync them to the canvas, then add one device-frame state per board (the T01 frame mechanism in tools/harness/state-gate.mjs) | IMP-70 | done (lead, branch `imp-71-band-1024-board`): band is `@container spk` (canvas `css/zz-band-1024.css` plus app.css for `.ap-*`); the three states are on the new board T02, because a board holds 6 states at most; harness 163/163, sweep 163/163, reach 23 in 9 (unchanged) |
| IMP-72 | lead | Motion and navigation pass (tastestack design review, owner 28 Nov): buttons had no hover or press feedback (1 hover rule and 0 transitions in the design CSS) and no screen had Home or Back | IMP-70 | done (lead, branch `imp-72-motion-nav`): kit `navMark(f)` and app `NavMark`: the Spekin mark opens Projects home, a Back button returns to the previous screen (first visit: home), on the project top bar (F103), S02 public pages (F541) and the S04 interview (F542). app.css motion layer: hover on icon buttons, chips, tabs, stages; 120-160 ms transitions and a 0.96 press scale; menus, dialogs and toasts rise in; all movement off under Reduce Motion (transition 0 s measured). Slop scan 99 (A), 0 errors. Not done: the T01 phone and tablet header (boards-models topBar) has no Back yet |
| IMP-73 | lead | T01 tablet and phone header (boards-models topBar and the app mobile shell): add Back, as IMP-72 did on the desktop headers | IMP-72 | done (worker, branch `imp-73-t01-back`): the T01 tablet header and phone list header carry the Spekin mark as a Home link plus Back, each 44 x 44 (story F544; kit `navMark(f, { touch: true })`, app `NavMark` with `touch`, CSS `.mod-nav` in `css/models.css`). Phone chip and usage button have tighter side padding so "Meranti Yard" fits at 390 px on Design. The phone review header has no mark and keeps its own Back to frames (F347). vitest: F544 cases in `mobile.test.tsx` (seen failing first); the file now runs under jsdom. `npm run gate` exit 0 (vitest 35 files / 258 tests, 29 boards, 163 states); `harness -- T01` 5/5 on port 5174. Playwright at 390 and 820: mark and Back 44 x 44, no sideways scroll, no header overlap, 0 page or console errors; first-visit Back and the mark open `/`, Back after a stage change returns to Design. Part not fitted: at 390 px the longer stage chips (Specification, Frontend, Backend, Integration, Deployment) shorten the project name with an ellipsis; the header does not overflow. Not checked: full harness, e2e sweep and reach, a real touch device, GitHub CI (no PR opened) |
| IMP-74 | lead (worker) | C-01 part open: S27 first-run cards and Home "Start from" chips show the four domain choices | C-01 | done (branch `imp-74-s27-four-starts`, not merged): board and app draw Dashboard, Engineering, Project control and Finance and stock in the create dialog, the first-run cards and the Home chips, from one list on each side (R-ONB-1). A card opens Create with its domain chosen; a chip and the dialog hold the same new-project domain. All projects "New project" tile no longer says "Name it … pick a start". At 1024 the 940 px first-run block cut off the fourth card; fixed in `zz-band-1024.css`. S27 harness 6/6, sweep 163/163, gate exit 0. Not checked or not built: the Home composer send does not pass the domain on (sample mode only navigates); "reference screenshots" is now only the composer plus button and "an existing spec" has no start control on S27 (F123); Bahasa copy; tablet and phone; API mode; keyboard and screen reader pass; GitHub CI |
| IMP-75 | lead (worker) | C-03 part open: S30 local accept and S34 re-finalize wording | C-03 | done (branch `imp-75-c03-wording`, no pull request yet): S30 accept labels read "to draft"; data-does, rule text, notes, must list and F186 say no revision and nothing in the spec until S08 accepts a proposal; S34 Re-finalize data-does, panel text, note, must list and F271 say a new fixed manifest from accepted revisions only, never changes a revision; same text in the app, no new feature id. New vitest cases seen failing first. Harness S30 6/6, S34 6/6, T02 3/3; sweep 163/163; gate exit 0 (vitest 35 files, 253 tests; Rust 321 passed). Not checked: GitHub CI, 390 px, keyboard-only (A and X keys), screen reader, long text, EN/ID. Not changed: these app buttons only record intent (no draft write or manifest build behind them); no toast changed (S30 draws none, the S34 toast is about Copy). Seen, outside this card: S30 Revert says it creates a new revision, but R-EDT-7 says a revert creates a Proposal; REV-08 also asks for a reviewed proposal when a rebuilt guide differs, which S34 does not draw |
| OD-A1 | worker | Engine runs: OpenDesign's daemon as the live-mode engine, `npm run app`, `/od` proxy, typed client, S36 lists the detected agents ([real-app.md](real-app.md)) | – | done (branch `od-a1-engine`): `npm run gate` exit 0, `npm run harness` 163/163, sweep 163/163, `e2e:live` and `e2e:offline` pass. Known: the engine's terminal cannot start (node-pty helper not executable). Not checked: cold machine, default `~/.spekin`, Node 24, Windows and Linux, live S36 at 1024 and phone widths, reach, GitHub CI (no PR opened). Detail: [OD-A1 evidence](real-app.md#od-a1-evidence-29-nov-2026) |
| OD-A2 | worker | Projects are real: live S27 lists, creates, deletes and restores engine projects; the Rust server keeps stages, state and ledger per project on disk; live S35 with empty states ([real-app.md](real-app.md)) | OD-A1 | done, part open (branch `od-a2-projects`, no pull request): `npm run gate` exit 0, `npm run harness` 163/163, sweep 163/163, `e2e:live` and `e2e:offline` pass. Open: live states not drawn on boards; `/p/meranti-yard/…` is still the sample in live mode; OpenDesign's All projects also lists projects deleted in Spekin; no purge after 30 days. Not checked: live screens at 1024 and phone widths, keyboard and screen reader, `od-c.mjs`, `od-c8.mjs`, `gate:od`, reach, PgStore on a real Postgres, Node 24, Windows and Linux, GitHub CI. Detail: [OD-A2 evidence](real-app.md#od-a2-evidence-29-nov-2026) |
| OD-A3 | worker | Chat and generation: the Home composer starts a design run, the live chat streams, stops and rejoins engine runs, the Rust ledger holds and settles credits, HTML files show as sandboxed frames with Preview and Document views ([real-app.md](real-app.md)) | OD-A2 | done, part open (branch `od-a3-generation`, no pull request): `npm run gate` exit 0, `npm run harness` 163/163, sweep 163/163, `e2e:live` (od-a1, od-a2, od-a3) and `e2e:offline` pass; one real claude run succeeded in 143 s. Open (charging Local CLI runs and plain-text Markdown: fixed in OD-A3b): live chat and frame states not drawn on boards; attach, mention, history, Compare and board tools not in live mode. Not checked: real Stop, failure or second turn, other agents, 1024 and phone widths, keyboard and screen reader, `od-c` proofs, `gate:od`, reach, PgStore on a real Postgres, Node 24, Windows and Linux, GitHub CI. Detail: [OD-A3 evidence](real-app.md#od-a3-evidence-30-nov-2026) |
| OD-A3b | worker | Follow-ups to OD-A3: local CLI and API provider runs record tokens and cost no Spekin credits (ADR 0005); the live chat draws Markdown safely; a run stopped or failed after writing a file leaves the frame at the revision on disk ([real-app.md](real-app.md)) | OD-A3 | done, part open (branch `od-a3b-credits-markdown`, code `6cb1dc1`, no pull request): `npm run gate` exit 0, `npm run harness` 163/163, sweep 163/163, `e2e:live` passes (od-a3 80 checks). Open: no live screen starts an API provider run yet; live meter, usage card and Markdown reply not drawn on boards; Markdown tables show as lines. Not checked: a real claude run, other agents, two tabs, Vite-style or many-file projects, Design at 1024, phone, keyboard and screen reader, `e2e:offline`, `gate:od`, `od-c` proofs, reach, real Postgres, Node 24, Windows and Linux, GitHub CI. Detail: [OD-A3b evidence](real-app.md#od-a3b-evidence-30-nov-2026) |
| OD-A4 | worker | Edit, alternatives, review: live S32 element change (engine selection bridge, Apply or Dismiss), S31 takes beside the page, S33 compare with Accept, Reject and Revert as Rust frame revisions ([real-app.md](real-app.md#od-a4-evidence-30-nov-2026)) | OD-A3 | done, part open (branch `od-a4-edit-review`, no pull request): `npm run gate` exit 0, `npm run e2e:live` 5 proofs, od-a4 66 checks, harness 163/163, sweep 163/163. Open: board-drawn extras of S31 to S33 are not built, Design stage bar still Not started. Not checked: a real agent, 1024 px, keyboard-only |
| OD-A6 | worker | Hand off and export: live S34 bundles accepted frames (zip with a Rust manifest and guide, copy for a coding agent, re-finalize) and live S25 exports the accepted Markdown ([real-app.md](real-app.md#od-a6-evidence-30-nov-2026)) | OD-A4 | done, part open (branch `od-a6-handoff`, no pull request): `npm run gate` exit 0 (477 vitest, 500 Rust), harness 163/163, sweep 163/163, `e2e:live` 6 proofs, od-a6 73 checks. Open: relative assets, screenshots and a secret check are not in the bundle; no yravgbuilder format; accepted DESIGN.md needs OD-A5. Not checked: a real agent, Linux, keyboard and screen readers, GitHub CI |
| OD-A5 | worker | References, style, design system: live S28 uploads real images, S30 learns a DESIGN.md draft through a run, a person accepts a token or the draft as a Rust revision, S14 shows it, design runs follow it ([real-app.md](real-app.md#od-a5-evidence-30-nov-2026)) | OD-A3 | done, part open (branch `od-a5-refs-style`, main with OD-A4 merged in at `6641fc5`, no pull request): gate exit 0 (503 vitest, 500 Rust), harness 163/163, sweep 163/163, e2e:live all 6 proofs (a1, a2, a3, a4, a5, a7). Not checked: a real agent, an element edit with an accepted design system in a browser, Linux, Windows, Postgres, keyboard and screen readers, GitHub CI. Open: no remove, retention or personal-data check for references; board F186 differs on whether accept makes a revision |
| OD-A7 | worker | Planning stages: Start planning runs the agent, four Markdown drafts show on S04 to S07 in live mode, a person accepts each as a Rust revision, the stage bar follows ([real-app.md](real-app.md#od-a7-evidence-30-nov-2026)) | OD-A3 | done, part open (branch `od-a7-planning`, no pull request yet): gate exit 0 (388 vitest, 448 Rust), harness 163/163, sweep 163/163, e2e:live od-a1, a2, a3, a7 pass. Not checked: a real agent, Postgres, Linux, keyboard and screen readers. Open: the Design chat shows the whole planning prompt; no reject, revert or diff in live mode |
| OD-A8 | worker | Live polish: linked local files in the hand-off zip, remove and 30-day expiry for references, Markdown tables, sample ids refused in live mode, typed 413 for an oversize upload ([real-app.md](real-app.md#od-a8-evidence-30-nov-2026)) | OD-A4, OD-A5, OD-A6 | done, part open (branch `od-a8-live-polish`, code `e747ff1`, main merged in `0061059`, no pull request): `npm run gate` exit 0 (544 vitest, 582 Rust), parity fixture 4 groups 100%, `e2e:live` 7 of 7; harness 163/163, sweep 163/163 and `e2e:offline` pass (before the merge, which changed no web file). Open: linked files are not accepted revisions; some link kinds are not followed; the new live states are not drawn. Not checked: a real agent, screen readers, tablet and phone, `od-c*` proofs, live `gate:od`, PgStore, Node 22 and 24, Linux, Windows, GitHub CI |
| OD-A9 | worker | Live mode on tablet and phone: below 1024 px the T01 layouts over the live stores (home, frames, chat sheet, review, hand off) ([real-app.md](real-app.md#od-a9-evidence-30-nov-2026)) | OD-A4, OD-A6 | done, part open (branch `od-a9-live-tablet-phone`, no pull request): gate exit 0, `e2e:live` 8/8 (one flaky `od-a3` failure on the first run), harness and sweep 163/163. Not checked: real devices and iOS Safari, widths other than 390 and 820, keyboard and screen reader, a real agent, GitHub CI. Open: canvas, element edit, new takes and Document view stay on desktop; live tablet and phone states are not on a board |
| OD-A11 | worker | Live app over the tailnet, behind a token (D-TAIL-1): a gate in front of the web server, `$SPEKIN_DATA/tailnet-token`, the printed link, "works on the Mac only" notices ([real-app.md](real-app.md#od-a11-evidence-30-nov-2026)) | OD-A9 | done, part open (branch `od-a11-tailnet-token`, code `f9a64fc`, merged with main up to #122 as `0660969`, no pull request): gate exit 0, harness and sweep 163/163, `e2e:live:both` all 10 pass in both modes (`od-a6` needed a second run in `rust` mode: a web font host was unreachable). Not checked: real phone and iOS Safari, a real `tailscale serve` in front of this build, a real agent, Linux, Windows, GitHub CI. Open: one cookie-less exception for sandboxed preview files (documented); OpenDesign thumbnails from `raw/` on other devices untested; the notices are on no board |
| OD-B0 | worker | Parity gate tool: recorder proxy, replay and diff against the Rust server, `npm run gate:od` ([real-app.md](real-app.md#how-the-parity-gate-works)) | OD-A1 | done, part open (branch `od-b0-parity-gate`): 46 node tests (in `npm run gate`, exit 0); first cases `health` and `agents` replay 100% against the daemon; against Rust: `agents` not ported, `health` 0/1; a required group below 100% exits 1; `ported.json` empty, exit 0. Open: no automatic recording during `e2e:live`; stateful groups. Not checked: `npm run harness` and the sweep (no UI change), `e2e:live`, a live streaming endpoint, recording a POST from the daemon, Node 22, Linux, GitHub CI. |
| OD-B1 | worker | `health` and `agents` ported to Rust at parity: CLI detection, version and sign-in probes, recorded cases in a fixture environment ([real-app.md](real-app.md#od-b1-health-and-agents-in-rust-29-nov-2026)) | OD-B0 | done, part open (branch `od-b1-port-health-agents`, code `957da4d`, no pull request): `npm run gate` exit 0; `npm run gate:od:fixture` `health` and `agents` 100% (both in `ported.json`, and a CI step); engine self-check 100%; engine and Rust identical on 27 of 27 agents in a one-off harder scenario; clippy clean. Open: model lists that need the CLI run; the two action routes answer 501 for their supported agent; the web app still uses the engine. Not checked: `npm run harness` and the sweep (no UI change), `e2e:live`, Linux, Windows, Node 22, GitHub CI (no pull request) |
| OD-B2 | worker | `projects` ported to Rust at parity, stateful parity gate ([real-app.md](real-app.md#od-b2-projects-in-rust-30-nov-2026)) | OD-B0 | done, part open (branch `od-b2-port-projects`, code `01a1754`, no pull request): `npm run gate` exit 0; `npm run gate:od:fixture` `health`, `agents`, `projects` (85 cases) 100%; clippy clean. Served under `/od/api/projects` (Spekin owns `/api/projects`; lead to confirm). Open: files, conversations, events, duplicate, plugin and workspace creation, the web switch. Not checked: GitHub CI, Linux, Windows, harness, sweep, `e2e:live`, screens against Rust |
| OD-B3 | worker | project files ported to Rust at parity ([real-app](real-app.md#od-b3-project-files-in-rust-30-nov-2026)) | OD-B2 | done, part open (branch `od-b3-port-files`, code `b8caa40`, no pull request): `npm run gate` exit 0; `gate:od` and `gate:od:fixture` `health`, `agents`, `projects`, `files` (156 cases) 100%; clippy clean. Open: preview bridge scripts (element picking), artifact manifest writes, text, powered and document previews, the web switch. Not checked: GitHub CI, Linux, Windows, harness, sweep, `e2e:live`, screens against Rust |
| OD-B4 | worker | the engine's preview routes and bridge scripts ported to Rust at parity, and the switch plan for files and previews ([real-app](real-app.md#od-b4-preview-routes-and-bridge-scripts-in-rust-30-nov-2026)) | OD-B3 | done, part open (branch `od-b4-port-preview`, code `c874395`, no pull request): `npm run gate` exit 0; `gate:od:fixture` `health`, `agents`, `projects`, `files`, `previews` (69 cases) 100%; daemon against its own cases 100%; clippy clean. Open: powered and text previews, the workspace link rewrite, artifact manifest writes, `Origin: null` on `raw` (decision), the web switch. Not checked: GitHub CI, Linux, Windows, harness, sweep, `e2e:live`, screens against Rust |
| OD-B6 | worker | agent model lists in Rust (the daemon's probes, timeouts, parsing and fallback) and the agent list read from Rust ([real-app](real-app.md#od-b6-agent-model-lists-in-rust-30-nov-2026)) | OD-B5 | done, part open (branch `od-b6-agent-models`, code `18eabcd`, no pull request): `e2e:live:both` 9 of 9 pass in both modes; sweep 163/163; `gate` exit 0; `gate:od:fixture` 100% incl. four model-list computers; one-off comparison 27 of 27 agents identical. Open: the daemon checks run effort and tier against its own model list; macOS system proxy not ported. Not checked: GitHub CI, Linux, Windows, Node 22 and 24, live lists of CLIs not installed, a non-empty AMR catalog, the model picker in a browser |
| OD-B5 | worker | first switch to Rust: ported reads go to the Rust server on the engine's own records, switch `SPEKIN_ENGINE_ROUTES` ([real-app](real-app.md#od-b5-the-first-switch-to-rust-30-nov-2026)) | OD-B4 | done, part open (branch `od-b5-switch-rust`, code `ee39889`, no pull request): default `rust`, `daemon` fallback; `e2e:live:both` 9 of 9 pass in both modes; od-c12, od-c, od-c8 pass in both; `gate` exit 0; `gate:od:fixture` 100%; harness 163/163; sweep 163/163. Open: changes (writes) stay with the daemon; Hermes model list differed (fixed in OD-B6); a misrouted `gate:od` run wrote made-up records into the running app's data (owner removes). Not checked: GitHub CI, Linux, Windows, Node 22 and 24, real claude CLI, signed-in cloud pages in `rust` mode |
| OD-B7 | worker | conversations ported to Rust at parity (conversations, messages, message cards, preview comments and a staged task's turn state, on the engine's own tables) and their reads sent to Rust ([real-app](real-app.md#od-b7-conversations-in-rust-30-nov-2026)) | OD-B5 | done, part open (branch `od-b7-conversations`, code `c1b547b`, no pull request): `npm run gate` exit 0 (667 vitest, 642 Rust); `gate:od:fixture` 100% (`conversations` 139 cases); `e2e:live:both` 10 of 10 in both modes; sweep 163/163. No board generator changed. Open: every change stays with the daemon; the empty brand-extraction conversation and shared comment files stay with it whole; project-wide comment routes, run feedback and chat-artifact snapshots not ported. Not checked: GitHub CI, Linux, Windows, Node 22 and 24, a real agent, team workspaces and shared comment files live, the waiting, failed and preparing task states |
| OD-A10 | worker | S30 accept follows the board (D-S30-1): one token accepted, dismissed or edited stays in the style draft with no revision; only Accept whole draft makes one; S14, design runs and the hand-off read the last revision ([real-app.md](real-app.md#od-a10-evidence-30-nov-2026)) | OD-A5 | done, part open (branch `od-a10-s30-board-accept`, main with OD-B6 merged in at `df94557`, no pull request): `npm run gate` exit 0 (644 vitest, 630 Rust), harness 163/163, sweep 163/163, `e2e:live:both` 9 of 9 in both modes (od-a5 111 checks). No board generator changed. Not checked: a real agent, Linux, Windows, Postgres, GitHub CI, keyboard-only and screen reader, S30 below 1024 px with the new buttons, `e2e:offline`, `gate:od:fixture`. Not built in live mode: "Accept N to draft", keys A and X, "Decide later" as a button |
| OD-A12 | worker | Fonts from this computer, not Google: Inter and JetBrains Mono served from the repo to the app and the boards; the state gate and sweep fail on any request to another computer | done, part open (branch `od-a12-local-fonts`, no pull request). On the tree with OD-A11 merged: gate exit 0, harness 163/163, sweep 163/163, 10/10 live proofs in both modes with Google blocked. Open: OpenDesign's workspace screens load previews from open-design.ai. Not checked and evidence: [OD-A12 evidence](real-app.md#od-a12-evidence-30-nov-2026) |

### IMP-21 · Screens read through one data source; API mode (ui)

Base: `integration-2-2026-11-23` (PR #37). Branch `imp-21-data-source`.

1. **One door.** No screen imports `@spekin/sample` any more (tests may). Every read goes through `apps/web/src/data/source.ts`, through a `DataSource` interface with two implementations: `sampleSource` (today's data, the default) and `apiSource` (`apps/web/src/data/api.ts`). Pick it with `VITE_SPK_DATA=api`; the default stays `sample`, so the boards and the harness keep comparing against the same data. Screens get data from a React context (`DataSourceProvider`, `useData()`); loading shows the board's skeleton or nothing, never a spinner that the boards do not draw.
2. **What the API serves now**: project, stages, usage, models, skills (list, history), contracts, audit, deleted projects. Everything else (frames, findings, alternatives, delivery, intake, device frames) stays sample-only in both modes. List those under "Still sample-only" in ui.md, one line each, with the screen.
3. **S38 GenUI.** Delete `apps/web/src/genui/validate.ts` and its imports: the browser never validates. In api mode a card goes through `validateGenUi()` (POST /api/genui/validate) before it renders; a refusal or a network error shows the fallback card, never part of the card. In sample mode the sample cards carry the verdict (`valid` or the refusal reason) recorded from the Rust validator, and the screen renders on that verdict. Add the verdict fields to `packages/sample/index.d.ts` and write under "Requests to lead": the lead adds the verdicts to `sample/parts` and IMP-36 adds a Rust test that keeps them equal to `genui::validate`.
4. **Tests (write them first):** a vitest that `apiSource` and `sampleSource` return deep-equal project, stages and usage for meranti-yard, with `fetch` mocked from `fixtures/meranti-yard.json`; a vitest that S38 with a mocked refusal shows the fallback and no part of the card; a vitest that no file under `apps/web/src` other than `data/source.ts` and `*.test.tsx` imports `@spekin/sample`.
5. **Checks:** `npm run gate` passes. In sample mode all 14 boards still pass (80/80). In api mode (`cargo run -p spekin-server` on 8787, then `VITE_SPK_DATA=api SPK_WEB_PORT=5174 npm run dev`): S27, S35, S36 and S40 still pass. Report any that do not, with the reason, rather than changing the board.

Not in scope: writes from the screens (accept, reserve, copy skill and so on stay recorded intent), auth, persistence.

### IMP-36 · GenUI sample verdicts equal the Rust validator (core)

A Rust test reads the GenUI sample cards (exported to `fixtures/genui-cards.json` by `npm run sync:design`) and checks each card's recorded verdict equals `genui::validate`. Depends on IMP-21 and the lead adding the verdicts to the sample.

### IMP-37 · API mode for the remaining reads (core then ui, one worker)

Base: `imp-21-data-source` (PR #38). Branch `imp-37-api-reads`.
1. Core part (`apps/web/src/data/api*.ts`): add `fetchContracts(projectId)` for GET /api/projects/{id}/contracts, with a test like the others (mocked fetch, typed error on bad JSON, null on 404).
2. UI part: add models, skills (list and history), contracts, audit and deleted projects to the `DataSource` interface, both `sampleSource` and `apiSource`. S36, S40, S37 and S27 (Recently deleted) read them through `useData()`. Where the API shape differs from the sample shape, map it in `apiSource`, not in the screen. Anything the API cannot supply yet keeps the sample value and is listed in ui.md under "Still sample-only".
3. Tests first: `apiSource` and `sampleSource` agree for each new read on the Meranti Yard fixture, or the test names the field that differs and why.
4. Checks: `npm run gate`; sample mode all 14 boards 80/80; API mode (server on 8787) S27, S35, S36, S37, S40 pass or each failure is explained.

### IMP-38 · Store trait, memory store, Postgres store (core)

Read docs/adr/0008-persistence.md (short). Base: `origin/integration-2-2026-11-23` (PR #37). Branch `imp-38-store`.
1. In `crates/spekin-core`: a `Store` trait covering what the server keeps today (projects, stages, revisions and proposals, ledger entries, skills and versions, audit entries plus the audit head kept apart, deleted projects). No database code in core.
2. `MemoryStore` implements it; the server uses it by default, so every existing test passes unchanged.
3. New crate `crates/spekin-store-pg` with `sqlx` (postgres, runtime-tokio, rustls; no default features you do not need) and plain SQL migrations in `crates/spekin-store-pg/migrations`. Revisions update under a row lock; a stale write returns the same typed conflict error the memory store returns.
4. The server picks `PgStore` when `DATABASE_URL` is set. A command `cargo run -p spekin-server -- seed-sample` seeds Meranti Yard; it refuses unless `--yes` is given.
5. Tests: one shared test suite run against `MemoryStore` always, and against `PgStore` only when `TEST_DATABASE_URL` is set; without it print "postgres stage skipped" (never claim it passed). Licence check (`node tools/checks/licences.mjs --check`) must pass with the new crates.
6. Checks: `npm run gate` passes. Say in the PR whether the Postgres stage ran.

### Rules for IMP-47 to IMP-52 (parity cards, 24 Nov 2026)

Goal: every cell on the live parity page (`node tools/live/parity-export.mjs`) is proven. A canvas feature is proven only when its `data-feature="F…"` id is on the element in `apps/web/src` that does what the board draws (not in a comment, not in a test) and every state of its board passes the harness. Five workers run in parallel, so:
- Do not edit `docs/handoff/lanes/*.md`, `docs/handoff/implementation.md`, `AGENTS.md`, boards, `tools/harness/**` or CI. Put status, evidence and "not checked" in the PR body. Requests to the lead go in the PR body under "Requests to lead".
- Edit only the screen files of your boards (and their tests). If you must touch a shared file (`app.css`, `source.ts`, `ProjectShell.tsx`), keep the change small and say so in the PR.
- Build exactly what the board draws (open it with `npm run canvas:serve`; the annotation text for each F-id is in `docs/design/spekin-canvas/boards-*.mjs`). A control the board marks LATER is drawn disabled with its LATER tag and carries the id.
- Done = `npm run gate` passes, `npm run harness` 81/81, `node tools/live/parity-export.mjs` shows your F-ids proven, and `gh pr checks` all green.

### IMP-47 · S28 reference intake: F145, F147, F153, F154 (ui)

Branch `imp-47-s28-parity`. F145 paste an image on the board with Cmd/Ctrl+V (it arrives as a preview); F147 reference frames titled by source (ID, file name, kind, size); F153 Capture from a live page (shown, disabled, tagged LATER); F154 Send frames from an editor over MCP (shown, disabled, tagged LATER). Tests first in `intake.test.tsx`. This also proves R-WS-3 and R-WS-12.

### IMP-48 · S29 frames canvas and S32 targeted change: F165, F173, F231, F234, F235 (ui)

Branch `imp-48-s29-s32-parity`. F165 selection ring and handles that keep their size at any zoom, Shift and box multi-select; F173 zoomed-out overview keeps rounded frames and fixed-size titles; F231 "Also changed" lists related values with before and after; F234 part inspector with a parts list (keyboard pick, Enter selects); F235 credit estimate and model source shown before Send. Tests first in `canvas.test.tsx` and `targeted.test.tsx`.

### IMP-49 · S33 review and accept: F244, F248, F250, F253, F255 (ui)

Branch `imp-49-s33-parity`. F244 footer counts what is left ("7 changes · 1 needs a look"); F248 Apply to other frames is a separate reviewed change set; F250 linked requirements, tests, tasks and sources with what will be marked; F253 stale proposal guard (a proposal whose base is no longer current cannot be accepted; the core already refuses it, the screen must show and block it); F255 follow-up tickets from a gap check sit in the same diff. Tests first in `review.test.tsx`. This also proves R-EDT-6.

### IMP-50 · S34, S37, S38, T01: F275, F314, F321, F322, F329, F352 (ui)

Branch `imp-50-s34-s38-parity`. F275 LATER one expiring link instead of the long text (disabled, tagged LATER); F314 S37 is read-only (no deploy, retry or merge control; viewers cannot change); F321 provenance label on every GenUI card (Accepted artifact, Model proposal, Imported ...); F322 closed registry of card families, unknown components rejected (the IMP-10 validator; the fallback shows it); F329 evidence honesty (untested and failed never green, a missing figure says so); F352 touch rules on T01 (44 px targets, safe areas, 16 px text, no hover-only actions). Tests first in the boards' test files. This also proves R-ARC-5, R-DEL-2 and R-GUI-12.

### IMP-51 · Every state reachable at 1024 × 768 (ui)

Branch `imp-51-band-1024`. Lead decision (24 Nov 2026): 1024 px and wider is the desktop layout; T01 (below 1024) covers tablet and phone. `npm run e2e:sweep` fails 11 states at 1024×768 because floating overlays cover the button the click path needs: `S28:drop/imported/rejected/pii` (`.sp-chat`/`.sp-msgs` over "Choose files" F143), `S31:grid` (`.can-vb .ut` over "Grid" F204), `S32:select/working/applied/compare/variations/clip` (`.sp-zoom` over the canvas). In the `@media (min-width:1024px) and (max-width:1439px)` band only, make those overlays smaller or move them so no control is covered. Nothing may change at 1440×900. Checks: `npm run e2e:sweep` 81/81 exit 0, `npm run harness` 81/81, gate.

### IMP-52 · Map the 80 unmapped PRD requirements (lead-assist, read-only plus one file)

Branch `imp-52-req-map`. `node tools/live/parity-export.mjs` lists 80 requirements of `inputs/Spekin-PRD-v0.2.3.md` that no canvas feature maps to (`docs/design/spekin-canvas/maps-reqs.mjs`). For each one, write one row in a new file `docs/handoff/req-map-2026-11-24.md` (table: R-id, the requirement in short, verdict, evidence):
- `map` — an existing F-id already does it: name the F-id and the board element (file:line in `apps/web/src`);
- `core` — it is a server or core rule, not a screen: name the Rust or JS test that proves it (file and test name), or say "no test";
- `later` — the PRD itself puts it in a later increment or slice: quote the PRD line;
- `gap` — nothing does it yet: say what is missing.
Do not edit `maps-reqs.mjs` or boards; the lead applies the `map` rows. Done = 80 rows, each with evidence a reader can check.

### Rules for IMP-54 to IMP-67 (gap and enhance boards, 24 Nov 2026)

The owner approved the 13 gaps-canvas boards and S41 on 24 Nov 2026. IMP-53 (lead) moved them into the main canvas: `docs/design/spekin-canvas/project/` now has 28 boards and `canvas-states.json` 160 states, so the harness, the board lint and the parity page cover them. Several Neon 4 workers build in parallel, one board per pull request:
- Do not edit `docs/handoff/lanes/*.md`, `docs/handoff/implementation.md`, `AGENTS.md`, boards or anything under `docs/design/`, `tools/harness/state-gate.mjs`, `tools/live/` or CI. Put status, evidence and "not checked" in the PR body; requests to the lead go under "Requests to lead" in the PR body.
- Edit only your screen's files, its test and `tools/harness/paths/<board>.json`. Shared files (`routes.tsx`, `ProjectShell.tsx`, `app.css`, `data/source.ts`): smallest possible change, named in the PR.
- Build exactly what the board draws. A control marked LATER is drawn disabled with its LATER tag and carries its id. No "not built yet" anywhere. R11: no HTML markup in strings.
- Done = `npm run gate` passes; `npm run harness -- <board>` passes every state of the board; the full `npm run harness` still passes the 81 states that passed before; `node tools/live/parity-export.mjs` shows your F-ids proven; `gh pr checks <n>` all green.

### IMP-54 · S02 Sign-in and legal pages: F401-F409 (ui)

Branch `imp-54-s02-sign-in` from origin/main. Board `docs/design/spekin-canvas/project/S02-sign-in.dc.html` (open it with `npm run canvas:serve`; the behaviour text for each F-id is in `docs/design/spekin-canvas/boards-gap-*.mjs`). States: signin, code, wrong, google, terms, privacy (6). Features: F401, F402, F403, F404, F405, F406, F407, F408, F409. Build the screen where the board's "Where it lives" card says, as React components with the board's classes, labels, order and `data-feature` ids, reading data from `@spekin/sample` (its sample part is already exported). Write `tools/harness/paths/S02.json` with a click path for every state (status "checked" only after the harness reached it and you looked at the PNG). Tests first in a new `sign-in.test.tsx` next to the screen. Owner decision 24 Nov: keep the marked sample legal text and the routes /masuk /syarat /privasi exactly as drawn; the real legal text and route names are confirmed later (PRD AC-43), so the sample marking stays visible.

### IMP-55 · S04 Interview: F411-F419 (ui)

Branch `imp-55-s04-interview` from origin/main. Board `docs/design/spekin-canvas/project/S04-interview.dc.html` (open it with `npm run canvas:serve`; the behaviour text for each F-id is in `docs/design/spekin-canvas/boards-gap-*.mjs`). States: ask, skip, ground, why, cukup, twelve (6). Features: F411, F412, F413, F414, F415, F416, F417, F418, F419. Build the screen where the board's "Where it lives" card says, as React components with the board's classes, labels, order and `data-feature` ids, reading data from `@spekin/sample` (its sample part is already exported). Write `tools/harness/paths/S04.json` with a click path for every state (status "checked" only after the harness reached it and you looked at the PNG). Tests first in a new `interview.test.tsx` next to the screen.

### IMP-56 · S05 Decision log: F421-F429 (ui)

Branch `imp-56-s05-decision-log` from origin/main. Board `docs/design/spekin-canvas/project/S05-decision-log.dc.html` (open it with `npm run canvas:serve`; the behaviour text for each F-id is in `docs/design/spekin-canvas/boards-gap-*.mjs`). States: log, entry, kit, open, empty (5). Features: F421, F422, F423, F424, F425, F426, F427, F428, F429. Build the screen where the board's "Where it lives" card says, as React components with the board's classes, labels, order and `data-feature` ids, reading data from `@spekin/sample` (its sample part is already exported). Write `tools/harness/paths/S05.json` with a click path for every state (status "checked" only after the harness reached it and you looked at the PNG). Tests first in a new `decision-log.test.tsx` next to the screen.

### IMP-57 · S06 Pitch (Simple): F431-F439 (ui)

Branch `imp-57-s06-pitch` from origin/main. Board `docs/design/spekin-canvas/project/S06-pitch.dc.html` (open it with `npm run canvas:serve`; the behaviour text for each F-id is in `docs/design/spekin-canvas/boards-gap-*.mjs`). States: proposal, accepted, guard, breakdown, made (5). Features: F431, F432, F433, F434, F435, F436, F437, F438, F439. Build the screen where the board's "Where it lives" card says, as React components with the board's classes, labels, order and `data-feature` ids, reading data from `@spekin/sample` (its sample part is already exported). Write `tools/harness/paths/S06.json` with a click path for every state (status "checked" only after the harness reached it and you looked at the PNG). Tests first in a new `pitch.test.tsx` next to the screen.

### IMP-58 · S07 Spec document at every depth: F441-F449 (ui)

Branch `imp-58-s07-spec-depth` from origin/main. Board `docs/design/spekin-canvas/project/S07-spec-depth.dc.html` (open it with `npm run canvas:serve`; the behaviour text for each F-id is in `docs/design/spekin-canvas/boards-gap-*.mjs`). States: simple, detailed, expert, deeper, principles, impact (6). Features: F441, F442, F443, F444, F445, F446, F447, F448, F449. Build the screen where the board's "Where it lives" card says, as React components with the board's classes, labels, order and `data-feature` ids, reading data from `@spekin/sample` (its sample part is already exported). Write `tools/harness/paths/S07.json` with a click path for every state (status "checked" only after the harness reached it and you looked at the PNG). Tests first in a new `spec-depth.test.tsx` next to the screen.

### IMP-59 · S19 ADRs and glossary: F461-F469 (ui)

Branch `imp-59-s19-adrs-glossary` from origin/main. Board `docs/design/spekin-canvas/project/S19-adrs-glossary.dc.html` (open it with `npm run canvas:serve`; the behaviour text for each F-id is in `docs/design/spekin-canvas/boards-gap-*.mjs`). States: glossary, adrs, propose, contradiction, stale (5). Features: F461, F462, F463, F464, F465, F466, F467, F468, F469. Build the screen where the board's "Where it lives" card says, as React components with the board's classes, labels, order and `data-feature` ids, reading data from `@spekin/sample` (its sample part is already exported). Write `tools/harness/paths/S19.json` with a click path for every state (status "checked" only after the harness reached it and you looked at the PNG). Tests first in a new `adrs-glossary.test.tsx` next to the screen.

### IMP-60 · S14 Design system: kit and GAP register: F451-F459 (ui)

Branch `imp-60-s14-design-system` from origin/main. Board `docs/design/spekin-canvas/project/S14-design-system.dc.html` (open it with `npm run canvas:serve`; the behaviour text for each F-id is in `docs/design/spekin-canvas/boards-gap-*.mjs`). States: kit, tokens, gap, register, reuse, policy (6). Features: F451, F452, F453, F454, F455, F456, F457, F458, F459. Build the screen where the board's "Where it lives" card says, as React components with the board's classes, labels, order and `data-feature` ids, reading data from `@spekin/sample` (its sample part is already exported). Write `tools/harness/paths/S14.json` with a click path for every state (status "checked" only after the harness reached it and you looked at the PNG). Tests first in a new `design-system.test.tsx` next to the screen. S21 (another worker) reads the GAP register drawn here; keep its data in @spekin/sample, do not invent a second copy.

### IMP-61 · S21 Canvas step and sandboxed preview: F491-F499 (ui)

Branch `imp-61-s21-canvas-step` from origin/main. Board `docs/design/spekin-canvas/project/S21-canvas-step.dc.html` (open it with `npm run canvas:serve`; the behaviour text for each F-id is in `docs/design/spekin-canvas/boards-gap-*.mjs`). States: grid, detail, sandbox, untrusted, approve, approved (6). Features: F491, F492, F493, F494, F495, F496, F497, F498, F499. Build the screen where the board's "Where it lives" card says, as React components with the board's classes, labels, order and `data-feature` ids, reading data from `@spekin/sample` (its sample part is already exported). Write `tools/harness/paths/S21.json` with a click path for every state (status "checked" only after the harness reached it and you looked at the PNG). Tests first in a new `canvas-step.test.tsx` next to the screen. Owner decision 24 Nov: "Setujui kanvas" is blocked while any UI part has no component; a GAP register entry for that part unblocks it. Test both.

### IMP-62 · S15 Ticket board: F471-F479 (ui)

Branch `imp-62-s15-ticket-board` from origin/main. Board `docs/design/spekin-canvas/project/S15-ticket-board.dc.html` (open it with `npm run canvas:serve`; the behaviour text for each F-id is in `docs/design/spekin-canvas/boards-gap-*.mjs`). States: ladder, comp, graph, stages, locked, empty (6). Features: F471, F472, F473, F474, F475, F476, F477, F478, F479. Build the screen where the board's "Where it lives" card says, as React components with the board's classes, labels, order and `data-feature` ids, reading data from `@spekin/sample` (its sample part is already exported). Write `tools/harness/paths/S15.json` with a click path for every state (status "checked" only after the harness reached it and you looked at the PNG). Tests first in a new `ticket-board.test.tsx` next to the screen.

### IMP-63 · S16 Ticket detail and criteria: F481-F489 (ui)

Branch `imp-63-s16-ticket-detail` from origin/main. Board `docs/design/spekin-canvas/project/S16-ticket-detail.dc.html` (open it with `npm run canvas:serve`; the behaviour text for each F-id is in `docs/design/spekin-canvas/boards-gap-*.mjs`). States: detail, copied, pulled, nocomp, stale (5). Features: F481, F482, F483, F484, F485, F486, F487, F488, F489. Build the screen where the board's "Where it lives" card says, as React components with the board's classes, labels, order and `data-feature` ids, reading data from `@spekin/sample` (its sample part is already exported). Write `tools/harness/paths/S16.json` with a click path for every state (status "checked" only after the harness reached it and you looked at the PNG). Tests first in a new `ticket-detail.test.tsx` next to the screen. The install-line format on ticket prompts is still an open owner question: build it exactly as drawn and say so in the PR.

### IMP-64 · S18 Verification and review report: F501-F509 (ui)

Branch `imp-64-s18-review-report` from origin/main. Board `docs/design/spekin-canvas/project/S18-review-report.dc.html` (open it with `npm run canvas:serve`; the behaviour text for each F-id is in `docs/design/spekin-canvas/boards-gap-*.mjs`). States: report, none, split, risk, prop (5). Features: F501, F502, F503, F504, F505, F506, F507, F508, F509. Build the screen where the board's "Where it lives" card says, as React components with the board's classes, labels, order and `data-feature` ids, reading data from `@spekin/sample` (its sample part is already exported). Write `tools/harness/paths/S18.json` with a click path for every state (status "checked" only after the harness reached it and you looked at the PNG). Tests first in a new `review-report.test.tsx` next to the screen.

### IMP-65 · S20 Agent inbox: F511-F519 (ui)

Branch `imp-65-s20-agent-inbox` from origin/main. Board `docs/design/spekin-canvas/project/S20-agent-inbox.dc.html` (open it with `npm run canvas:serve`; the behaviour text for each F-id is in `docs/design/spekin-canvas/boards-gap-*.mjs`). States: list, steer, approve, done, cap, empty (6). Features: F511, F512, F513, F514, F515, F516, F517, F518, F519. Build the screen where the board's "Where it lives" card says, as React components with the board's classes, labels, order and `data-feature` ids, reading data from `@spekin/sample` (its sample part is already exported). Write `tools/harness/paths/S20.json` with a click path for every state (status "checked" only after the harness reached it and you looked at the PNG). Tests first in a new `agent-inbox.test.tsx` next to the screen.

### IMP-66 · S25 Export (Markdown, zip, yravgbuilder): F521-F529 (ui)

Branch `imp-66-s25-export` from origin/main. Board `docs/design/spekin-canvas/project/S25-export.dc.html` (open it with `npm run canvas:serve`; the behaviour text for each F-id is in `docs/design/spekin-canvas/boards-gap-*.mjs`). States: md, yb, left, build, done, back (6). Features: F521, F522, F523, F524, F525, F526, F527, F528, F529. Build the screen where the board's "Where it lives" card says, as React components with the board's classes, labels, order and `data-feature` ids, reading data from `@spekin/sample` (its sample part is already exported). Write `tools/harness/paths/S25.json` with a click path for every state (status "checked" only after the harness reached it and you looked at the PNG). Tests first in a new `export.test.tsx` next to the screen.

### IMP-67 · S41 Enhance prompt: F531-F539 (ui)

Branch `imp-67-s41-enhance-prompt` from origin/main. Board `docs/design/spekin-canvas/project/S41-enhance-prompt.dc.html` (open it with `npm run canvas:serve`; the behaviour text for each F-id is in `docs/design/spekin-canvas/boards-enh-a.mjs`). States: empty, ready, busy, review, applied, blocked (6). Features: F531, F532, F533, F534, F535, F536, F537, F538, F539. Build the screen where the board's "Where it lives" card says, as React components with the board's classes, labels, order and `data-feature` ids, reading data from `@spekin/sample` (its sample part is already exported). Write `tools/harness/paths/S41.json` with a click path for every state (status "checked" only after the harness reached it and you looked at the PNG). Tests first in a new `enhance-prompt.test.tsx` next to the screen. Owner approved the board as drawn (24 Nov): sparkle button immediately left of Send in the chat composer, shortcut Ctrl/Cmd+Shift+E, never sends by itself, Undo returns the exact original. Build the states as drawn; Undo does not need to survive a reload unless the board shows it.

### IMP-43 · Skills audit client (core)

Base: `origin/main`. Branch `imp-43-skills-audit`. Follow-up from IMP-35 ("`GET /api/skills/audit` has no typed client").
1. Add `fetchSkillsAudit()` to `apps/web/src/data/api.ts` for `GET /api/skills/audit`. It returns the generated `AuditResponse` contract type, the same shape as the project audit client already in `api.ts`. Reuse that client's shape check.
2. Tests first, in `apps/web/src/data/api.test.ts`: a mocked body deep-equals the answer, 404 gives `null`, a wrong shape gives `ApiError` kind `shape`, bad JSON gives kind `json`, a refused connection gives kind `network`.
3. Do not change any screen or `source.ts`. IMP-45 wires it into the data door.
4. Checks: `npm run gate` passes.

### IMP-44 · Stage values generated from Rust (core)

Base: `origin/main`. Branch `imp-44-stage-values`. Follow-up from IMP-03: `api.ts` keeps hand-written mirrors `STAGE_IDS` and `STAGE_TONES` (lines 91–101) because ts-rs exports the types, not the values. Lead decision (24 Nov 2026): generate the value lists from Rust.
1. In `crates/spekin-core`, give `StageId` and `StageTone` one list of all variants each (e.g. `StageId::ALL`). Add a test that the list covers every variant (an exhaustive `match`, so a new variant fails to compile until it is added).
2. Export those lists to `packages/contracts/src/generated/` as TypeScript consts (`export const STAGE_IDS = [...] as const;` with the same names), written by the same `cargo test` step that writes the ts-rs bindings, so `tools/check-contracts.mjs` sees drift. Export them from `packages/contracts/src/index.ts`.
3. `api.ts` imports `STAGE_IDS` and `STAGE_TONES` from `@spekin/contracts` and deletes its local copies. Existing `api.test.ts` cases still pass unchanged.
4. Checks: `npm run gate` passes, including `contracts current`.

### IMP-45 · Skills audit in the data door, and a real server stop for S35 offline (ui)

Base: `origin/main` after IMP-43 merges (or branch from `imp-43-skills-audit` and say "stacked on IMP-43"). Branch `imp-45-door-and-offline`.
1. Add `skillsAudit()` to the `DataSource` in `apps/web/src/data/source.ts`. Sample mode returns `null` (the sample draws no skills audit). API mode returns `fetchSkillsAudit()`. Tests first in `data/source.test.tsx` for both modes. No screen draws it yet, so do not add UI.
2. IMP-39 follow-up: a real-server stop test. New file `tools/e2e/offline-real-server.mjs` (the lead grants this file and one root `package.json` script `e2e:offline` to this card). It builds nothing. It starts `cargo run -p spekin-server` on a free loopback port and the web dev server in API mode (`VITE_SPK_DATA=api`, `SPK_WEB_PORT` free, proxy to that API port). It opens S35 for Meranti Yard and waits for the design stage. Then it kills the API process, triggers one read (switch stage and back), and asserts: `[data-feature="F378"]` banner visible, the Offline save chip shown, the project name and stages still the ones the server served (not a sample-only value), and 0 `pageerror` events. It stops every process it started, also on failure. Exit code 0 only if every assertion passes.
3. Do not use `?sim=offline` in this test. The point is a real stop.
4. Checks: `npm run gate` passes; `npm run harness` still 81/81 on the dev server; `npm run e2e:offline` exit 0; paste its output in the PR.

### IMP-46 · Viewport, motion and error sweep (ui)

Base: `origin/main`. Branch `imp-46-sweep`. Covers the "not checked" list in `lanes/ui.md` that a script can check. Boards stay the source: do not change `docs/design/**` or any harness path.
1. New file `tools/e2e/sweep.mjs` (lead grants it and the root script `e2e:sweep`). It reuses the harness click paths in `tools/harness/paths/*.json` (read them; do not change them) against the dev server and, for every `checked` state, records:
   - at 1440×900: number of `pageerror` events and console errors (must be 0);
   - at 1024×768: the same errors, plus `document.documentElement.scrollWidth <= innerWidth + 2` (no sideways page scroll);
   - at 1440×900 with `reducedMotion: 'reduce'`: no running CSS animation or transition longer than 0.01 s on a visible element (`document.getAnimations()`).
   T01 states keep their own frame sizes; skip the 1024 check for them.
2. It writes `tools/e2e/out/sweep.md` (a table: state, errors, overflow, motion) and exits 1 if any check fails. Add `tools/e2e/out/` to `.gitignore`.
3. Fix what it finds only in `apps/web/src/**` (CSS: `min-width: 0`, wrapping, a `prefers-reduced-motion` block using tokens). After every fix `npm run harness` must still be 81/81 at 1440. If a fix would change the 1440 look or needs a board change, do not make it: list the state under "Requests to lead" in `lanes/ui.md`.
4. Not in this card: EN/ID translations, long-text truncation, 390 px (T01 covers phone frames).
5. Checks: `npm run gate`, `npm run harness` 81/81, `npm run e2e:sweep` exit 0 (or exit 1 with every remaining failure listed as a request to lead). Paste the table summary in the PR.

### IMP-42 · The API on Postgres, end to end (core)

Base: `imp-40-pg-concurrency` (PR #44). Branch `imp-42-api-on-pg`.
1. The server's route tests run against both backends. Run the existing route tests in `crates/spekin-server` (or a shared helper they call) on `Backend::Memory` always and on `Backend::Pg` only when `TEST_DATABASE_URL` is set (seed Meranti Yard first with the same seed `seed-sample` uses). Without the variable, print "postgres stage skipped" and never claim it passed.
2. One live smoke test: start the real server binary with `DATABASE_URL` on a free loopback port, then over HTTP: health, project, stages, accept (then the same accept again gives 409 `proposal_stale`), reject, revert, reserve and settle, audit (the chain verifies), deleted projects and restore. Stop the server at the end, even if the test fails.
3. Two concurrent HTTP accepts on the same revision give exactly one 200 and one 409. Repeat 20 times.
4. Fix what this exposes in the core lane. Do not change the UI or the boards.
5. Throwaway Postgres: `docker run -d --name spekin-pg-imp42 -e POSTGRES_PASSWORD=spekin -e POSTGRES_DB=spekin_test -p 127.0.0.1:55435:5432 postgres:16-alpine`. Remove only that container when done.
6. Checks: `npm run gate` passes. The PR says the Postgres stage ran, with the counts.

### IMP-41 · Screens write through the data door (ui)

Base: `imp-39-offline` (PR #42). Branch `imp-41-writes`.
1. Add writes to the `DataSource` interface, using the existing client functions in `apps/web/src/data/api.ts` (do not change api.ts; if one is missing, write it under "Requests to lead"): accept and reject a proposal (S33), revert a revision (S33), estimate then reserve a run and settle it (composer Send, S36), copy and edit a skill and roll back a version (S40), delete and restore a project (S27).
2. In sample mode each write changes an in-memory copy of the sample, so the screen shows the result the board draws for the next state (e.g. after Accept, the S33 accepted state). In API mode it calls the server and redraws from the server's answer. A 409 (stale) shows the S35 conflict state; a network failure shows the offline banner and keeps the user's input; nothing is ever shown as saved before the server says so.
3. Every action that spends credits shows the estimate and needs the explicit confirm the boards draw; no write happens on Back/Forward or on page load.
4. Tests first: one vitest per write in sample mode (the next drawn state appears), one per write in API mode with mocked fetch (request body and the redraw), one for 409 → conflict, one for a failed reserve that never shows "reserved".
5. Checks: `npm run gate`; all 14 boards still 81/81 in sample mode (the starting state of every board must not change); list which board states a write now reaches by a real click and update those harness paths only if their steps get simpler (never weaker).

### IMP-01 · S35 work area (ui)

Board: `S35-project-shell.dc.html`, states `design` and `backend`. Generators: `kit.mjs` (`chatPanel`, tabs, inspector helpers) and `boards-shell.mjs`. Data: `sample/meranti-yard.mjs` (STAGES, FRAMES, REQS, CTX_DESIGN, BACKEND, CTX_BACKEND), read through `@spekin/sample`. Add any type you read to `packages/sample/index.d.ts`.

Acceptance:
- `.ap-todo` is gone from S35. The chat panel (context basket, messages, requirement cards, composer with model chip), artifact tabs, centre pane (canvas frames in design, contract document in backend) and inspector are built as components with the board's markup.
- `npm run harness -- S35`: `design` and `backend` PASS. That means text equal, pixels ≤ 1 %, no stand-ins, and paths `checked`.
- Clicking a stage swaps the work area in place without a reload. Switching design → backend → design restores design's tab, selection and composer draft (vitest on the store plus a harness path). This is AC-SPK-17, partial.
- Every control is built or later, as on the board. The rules check passes.
- Checks: 1024 px, 390 px, keyboard, reduced motion, long text, EN and ID. List any not done.

Not in scope: the real canvas engine (S29, P3), real model calls, and the API.

### IMP-02 · S35 conflict, save states, stage memory (ui)

States: `conflict`. Features F112 (save status) and F104–F108 as drawn. Acceptance: the `conflict` state reached by the board's entry path (edit F-04 while r8 is saved in another session, using the CONFLICT fixture) PASSes the harness. The save chip shows saving, saved and conflict with words, not colour alone. A keyboard-only stage switch works, unknown `/p/x/y` links show the safe not-found page, and no draft text appears in the URL. This is AC-SPK-18, partial.

### IMP-05 · S27 Projects home (ui)

Board `S27-projects.dc.html`, states `home, all, switch, create, first, restore`. "/" renders S27 instead of redirecting. In the **same pull request**, update every `tools/harness/paths/*.json` so its first steps go from "/" to the project by clicks (ask the lead to merge it quickly, since it touches other boards' paths). The restore window is 30 days (DECISIONS.md). All six states PASS.

### IMP-03 · API source (core)

`apps/web/src/data/api.ts` exports `fetchProject(id)` and `fetchStages(id)`, typed with `@spekin/contracts`. Tests (`api.test.ts`, vitest): with `fetch` mocked to return `fixtures/meranti-yard.json` data, the results deep-equal `getProject` and `getStages` from `apps/web/src/data/source.ts`. Unknown project → `null` (404). Bad JSON → a typed error, never a crash. A Rust test checks that the `/api/projects/:id` body equals the fixture's PROJECT. Don't switch the screens to the API: that is a lead step after IMP-01.

### IMP-04 · Proposals and revisions (core)

In `spekin-core`: `Revision`, `Proposal` (exact diff against a base revision), and `accept`, `reject`, `revert`. A proposal whose base isn't the current revision is `Stale` and can't be accepted (R-EDT-1, AC-SPK-4/5). Property tests (add `proptest`, MIT/Apache) cover these: accepting twice gives the same result, revert restores the content hash, and a stale proposal is never applied (T-315). All types export to TypeScript.

### IMP-12 · No-Python and licence inventory (core)

`tools/checks/licences.mjs` lists every npm package (from `package-lock.json`) and crate (`cargo metadata`) with its licence. It fails on a missing licence, on GPL or AGPL without an entry in an allow-list file, and on any Python in the dependency tree or build. It writes `docs/licences.md` (generated). This is AC-SPK-19 and 23, partial. The lead adds it to `npm run gate` after review.

### IMP-09 · Ledger (core)

Pure core: `estimate → reserve(max) → settle(actual)`, with caps per person and project, plus warnings at 70 % and 90 %. A job can't start without a reservation. Concurrent reservations never exceed the cap. Cancel releases the reservation. Retry never double-settles. Tests cover race, retry, cancel and over-cap. This is SPK-T-06, AC-SPK-8/9. Data shapes follow S36 (`sample/parts/models.mjs`).

### IMP-11 · Model sources and capability registry (core)

Types for the three sources (ADR 0005): Hosted, Local CLI (connector status: not set up, offline, ready) and API provider (key present, never the key itself). Add a capability registry (model, context size, image input, tools, price per unit). Only Hosted jobs touch the ledger. This is SPK-T-05, AC-SPK-6/7. Fixtures come from the S36 sample.

### IMP-10 · GenUI schema validation (core)

A Rust validator for GenUI card JSON (families: checklist, comparison, question, as on S38). It rejects unknown components, invalid enums, excessive nesting or item counts, unsafe URLs, scripts and tool names, and privilege-raising actions. The result is `Ok(validated)` or `Rejected(reason)`, never a partial render. Tests cover each AC-SPK-25 case. This is SPK-T-13.

### IMP-22 · Skills core (core)

ADR 0007, board S40, data `sample/parts/skills.mjs`. In `spekin-core`, these types export to TypeScript:
- `SkillManifest`: id, title, description, stages, source (template | github {repo, path, commit} | user), licence, notice, version, reads, proposes, tools, invocation.
- `UpdatePolicy`: Auto | Notify | Pinned.
- `UpdateCheck`, with outcomes.

Pure functions:
- `parse_skill_md(text) -> Result<SkillManifest, SkillError>`: YAML frontmatter needs `name` and `description`, and the body is kept as text.
- `classify_update(old, new) -> Apply | Hold(reasons)`. Hold when the licence changed, a tool was added, a script was added, or the text matches an injection pattern list (AC-SPK-39).
- `enforce(manifest, context) -> allowed context`, which returns only the declared `reads`.

Tests:
- a real SKILL.md shape parses, and one without a name fails;
- wording-only updates apply;
- an added tool, a script or a licence change is held, each with its reason;
- a skill asking for shell or secret export is held and stays data;
- copies keep the notice.

There is no network code in this card. Fetching from GitHub is a later card.

### IMP-23 · S40 Skills library (ui)

Board `S40-skills-library.dc.html`, states `library, detail, edit, github, updates, use`. It reads `@spekin/sample` (SKL_*) until IMP-22's API exists. All six states must PASS the harness. The `/` list is keyboard-first: arrows move, Enter picks, Escape closes and keeps the text. A switch never runs anything.

### IMP-24 · Handoff manifest core (core)

Pure Rust in spekin-core for S34 (DPAI addendum, point 3). `build_manifest(selection, revisions, inputs) -> Manifest`:
- only accepted revisions can be selected; a draft or stale one is refused with a typed error;
- the manifest lists, in a stable order, each artifact with its exact revision and a sha256 content hash, the exclusions, and the required inputs, where a missing one is listed explicitly (for example `PRD: missing`) and is never invented;
- `to_json` is deterministic, so two exports of the same selection are byte-identical (a property test);
- nothing creates a link: no URL, token or expiry field exists (R-WS-3, sharing stays later).
Export the types with ts-rs. Stack on IMP-04 (uses `Revision`).

### IMP-25 · Next-request context builder (core)

Pure Rust in spekin-core for S29 and S35 (DPAI addendum, point 1). `build_context(chips, board) -> RequestContext`:
- the request carries exactly the listed chips (artifact id, revision, status); it never includes hidden frames or the whole board (property test: for any board and any chip set, every item in the output is in the chip set);
- removing a chip changes the context, never the content (the board is unchanged, compared by hash);
- building the context never sends, accepts or spends: the function is pure and has no ledger or proposal side effect;
- the token estimate is the sum of the chip estimates (S35 shows "≈ 9.8k tokens").
Export the types with ts-rs.

### IMP-26 · API routes for the core (core)

Axum routes in spekin-server that call the pure core. Each route returns typed JSON (the ts-rs types) and typed errors, with one server test per route plus a 4xx test:
- `POST /api/projects/{id}/proposals/{pid}/accept` and `…/reject` (IMP-04);
- `POST /api/projects/{id}/runs/estimate` and `…/reserve` (IMP-09); `GET /api/projects/{id}/usage`;
- `GET /api/models` (IMP-11);
- `POST /api/genui/validate` (IMP-10);
- `POST /api/skills/check-update` (IMP-22);
- `POST /api/projects/{id}/context` (IMP-25);
- `POST /api/projects/{id}/handoff/manifest` (IMP-24).
State is in memory, seeded from `fixtures/meranti-yard.json` (no database yet). Add the client functions to `apps/web/src/data/api.ts` with tests (as in IMP-03). Branch: start from origin/main and merge every open core branch into it (`git merge origin/imp-03-api-source origin/imp-04-proposals …`), so the PR is stacked on all of them. Say so in the PR body.

### IMP-27 · GitHub skill source adapter (core)

Owner request (23 Nov): skills from public GitHub repositories that can update automatically. It works within ADR 0007. In spekin-server, add a `skills::github` module:
- `resolve(repo, path, git_ref) -> PinnedSource`: resolves a branch or tag to the exact commit SHA. A skill is always stored against a SHA, never against a moving branch.
- `fetch(pinned) -> SkillBundle`: downloads SKILL.md and the files it lists, plus the repository licence, over HTTPS from the GitHub API or raw content only. Size limits: 256 KB per file, 2 MB per bundle, 50 files. Nothing is executed, and scripts are only listed.
- `check(installed, policy) -> UpdateCheck`: fetches the newest SHA for the same ref, parses it with `parse_skill_md`, and returns `check_update` from IMP-22 (hold with reasons, or apply).
- The HTTP client sits behind a trait, so tests use recorded fixtures under `crates/spekin-server/tests/fixtures/github/`. No test touches the network. Add tests for: a licence change, an added script and an injection pattern each hold; a wording-only change applies under Auto; Pinned never changes; the size limits are refused.
- A new dependency is allowed only under MIT or Apache-2.0 (for example reqwest with rustls). Name it in the PR.
- No token is needed for public repositories. If `GITHUB_TOKEN` is set it is used, but it is never logged or stored.

### IMP-28 · GenUI validation fuzzing (core)

Hardening for IMP-10. Proptest strategies generate arbitrary JSON (deep nesting, long strings, unknown keys, mixed types, unicode, `javascript:` and `data:` URLs, event-handler strings in every field). Properties:
- `validate_genui` never panics;
- it either returns a full valid card or a rejection, never a partial card;
- every accepted card passes the limits again when re-serialised and re-validated (a round trip);
- no accepted card contains a non-https URL or a script-like string anywhere.
Run 2,000 cases in CI and 50,000 cases locally with an env var. Fix any bug found, with its failing case first. Stack on IMP-10.

### IMP-29 · Recently deleted and restore (core)

Pure Rust in spekin-core for S27 (states `restore`, F-stories on the Recently deleted list). The restore window is 30 days (DECISIONS.md).
- `delete(project, now)` marks the project deleted with `deleted_at`. Nothing is removed and its revisions are kept.
- `restore(project, now)` works only within 30 days. After that it gives a typed error, `WindowClosed { deleted_at, closed_at }`.
- `purge_due(projects, now)` lists the projects past the window. It removes nothing itself; a later server job uses the list.
- `days_left(project, now)` gives the number S27 shows ("27 days left").
- Property tests: restore is the exact inverse of delete inside the window (same content hash); nothing is restorable after the window; `purge_due` never lists a project inside the window; the clock never goes backwards in an accepted operation.
Times are UTC, passed in as arguments (no system clock in the core). Export the types with ts-rs. Branch from origin/main.

### IMP-30 · Audit log core (core)

Pure Rust in spekin-core. S33 needs it, because a reject adds exactly one audit entry (C-03), and so does the evidence timeline (R-EVD-1).
- `AuditLog::append(entry, now) -> AuditEntry`: append-only. Each entry has a sequence number, the actor, the action (accept, reject, revert, delete, restore, reserve, settle, skill update applied or held), the target id and revision, the reason, a UTC time, and `prev_hash` and `hash` (sha256 over the canonical JSON of the entry plus `prev_hash`).
- `verify(log) -> Result<(), AuditError>` finds any edited, removed or reordered entry and names its sequence number.
- There is no update or delete function.
- Property tests: any edit to any entry fails verify at that entry; appending never changes earlier hashes; sequence numbers are gapless.
- A new dependency only under MIT or Apache-2.0 (sha2). Export the types with ts-rs. Branch from origin/main.

### IMP-31 · Audit and restore in the API (core)

Builds on IMP-26, IMP-29 and IMP-30. Branch from `origin/integration-2026-11-23` (PR #22).
- The accept, reject and revert routes each append exactly one audit entry (C-03: a reject makes no revision and one audit entry). Reserve and settle append theirs too.
- The server keeps the audit head hash apart from the log, as the lead's follow-up on #21 asks. `GET /api/projects/{id}/audit` returns the entries and the result of `verify` checked against that separate head.
- `POST /api/projects/{id}/delete` and `…/restore` use the IMP-29 core and audit both. `GET /api/projects/deleted` lists entries with `days_left`.
- One server test per route plus a 4xx test. One test shows that a reject adds exactly one audit entry and no revision. Add the client functions to `apps/web/src/data/api.ts`, with tests.

### IMP-32 · Server hardening (core)

Builds on IMP-31 (branch from `origin/imp-31-audit-restore-api`). Axum and tower-http layers, each with a test:
- request body limit of 1 MB, giving a typed 413;
- `POST` routes accept `application/json` only, giving a typed 415;
- a request timeout of 15 s, giving a typed 504; the GitHub fetch has its own 20 s client timeout;
- CORS allows only the configured web origin (`SPEKIN_WEB_ORIGIN`, default `http://127.0.0.1:5173`), never `*`;
- security headers on every response: `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store` on `/api`;
- the server binds to 127.0.0.1 by default; `SPEKIN_BIND` changes it, and a log line says when it is not loopback;
- errors never echo request bodies, tokens or file paths (a test sends a fake token and checks that the response and logs do not contain it).

### IMP-33 · Build contracts and evidence core (core)

Pure Rust in spekin-core for S37 (R-EVD-1, R-EVD-4, AC-SPK-22). Branch from `origin/imp-32-server-hardening`.
- A `Contract` is a named requirement, for example `R-EDT-3: accept creates one revision`. It has a list of `Check`s (test name, kind unit/property/e2e/harness, owner lane).
- `Evidence` records one run of one check: commit SHA, UTC time, result `passed | failed | skipped`, duration, and a log excerpt of at most 4 KB.
- `status(contract, evidence) -> ContractStatus` returns `met | failing | not_run | stale`. A check with no evidence is `not_run`, never passed. Evidence from a commit older than the contract's last change is `stale`.
- `matrix(contracts, evidence)` gives the S37 matrix rows: requirement × check × status.
- `gate(contracts, evidence, required)` passes only when every required contract is `met`. It lists the reasons otherwise.
- Property tests: missing evidence is never `met`; any failed required check fails the gate; adding newer passing evidence never turns `met` into `failing`.
- Seed the S37 sample shapes from `docs/design/spekin-canvas/sample/parts/` (contracts, matrix). Export the types with ts-rs. Add `GET /api/projects/{id}/contracts` with a test.

### IMP-34 · Skills library API (core)

Builds on IMP-22, IMP-27 and IMP-31 (branch from `origin/imp-33-contracts-evidence`). It serves S40 and follows ADR 0007:
- `GET /api/skills` returns the templates, the user's copies and the GitHub sources, each with its stage, source, licence and update policy (sample from `sample/parts/skills.mjs`, SKL_*).
- `POST /api/skills/{id}/copy` makes a user copy of a template (`copy_for_user`). The template itself never changes.
- `PUT /api/skills/{id}` edits a user copy and stores it as a new version. Editing a template or a GitHub skill gives a typed 409.
- `POST /api/skills/github` adds a source with `{repo, path, ref}`, using the IMP-27 adapter through an injected client (tests use the fixtures) and pinning it to a SHA.
- `POST /api/skills/{id}/check` runs the update check. An applied update makes a new version and one history entry. A held update stores the diff and the reasons, and nothing changes.
- `GET /api/skills/{id}/history` and `POST /api/skills/{id}/rollback/{version}`: every version can be rolled back to, and the rollback is itself one history entry and one audit entry.
- One test per route plus a 4xx test. Add the client functions to `apps/web/src/data/api.ts`, with tests.

### IMP-35 · Review follow-ups (core)

Branch from `origin/imp-34-skills-api`. Small items from the lead reviews:
1. A typed 413 for a chunked request body with no Content-Length (from #24), with a test.
2. A separate audit chain for the skills library (from #27). Skills routes append there, not to a project's chain. `GET /api/skills/audit` returns it with `verify`.
3. Wire `tools/checks/licences.mjs` (IMP-12) into the root `npm run gate` after `check:rules`. The lead allows this edit of the lead-owned root `package.json` for this card only.
4. The audit head hash: `AuditLog` serialisation skips `head_hash`, so a stored log can't carry its own anchor (from #21). The server keeps the head apart, as IMP-31 does.

### UI cards after P1 (written 23 Nov)

Order: IMP-07 (S29), IMP-15 (S33), IMP-14 (S32), IMP-13 (S31), IMP-08 (S30), IMP-06 (S28), IMP-16 (S34), IMP-17 (S36), IMP-19 (S38), IMP-18 (S37), IMP-20 (T01). Each card branches from the previous ui branch while the earlier pull requests are still open (stacked), or from origin/main once they are merged. IMP-21 is kept free for "screens read the API" after the core API routes exist.

### IMP-06 · S28 Reference intake (ui)

Board `S28-reference-intake.dc.html`, states `empty, drop, imported, rejected, pii, pasted`. Add `tools/harness/paths/S28.json` and mark each state "checked" only after it passes. The limits and messages come from `sample/parts/intake.mjs` (INTAKE_LIMITS). A rejected file shows its reason and is never stored. The PII state blocks the import until the user chooses. Consent wording follows C-04: files go only to providers whose terms forbid training. All states must PASS the harness.

### IMP-07 · S29 Frames canvas (ui)

Board `S29-frames-canvas.dc.html`, states `board, multi, chat, jobs, over, empty`. Add `tools/harness/paths/S29.json` and mark each state "checked" only after it passes. A press of 3 px or less is a click; a longer press is a drag (F162). Zoom, fit, 100 % and pan come from the toolbar and the keys. **DPAI checks:** (1) a unit test builds the next request from the context strip and shows that it carries only the listed chips, never hidden frames or the whole board. Removing a chip changes context, not content. Select, pin and navigate never send, accept or spend. (2) Logical frames are counted apart from takes and previews. (3) Escape leaves select mode, the active tool is visible, and Tab reaches the artifact tabs and the sidebar. All states must PASS the harness.

### IMP-08 · S30 Style review (ui)

Board `S30-style-review.dc.html`, states `learning, review, conflict, markdown, promote, accepted`. Add `tools/harness/paths/S30.json` and mark each state "checked" only after it passes. DESIGN.md is a view of accepted tokens and is only changed through review (proposal → diff → accept). It is never edited directly. The conflict state shows both values and the source of each. All states must PASS the harness.

### IMP-13 · S31 Alternatives (ui)

Board `S31-alternatives.dc.html`, states `stack, grid, cmp, gen, kept, fail`. Add `tools/harness/paths/S31.json` and mark each state "checked" only after it passes. Takes are previews of one logical frame. The frame count does not change when takes are added. A failed take shows its error and a retry button that never spends without the estimate shown first. **DPAI:** a viewport width switch changes only the preview, never the frame. All states must PASS the harness.

### IMP-14 · S32 Targeted change (ui)

Board `S32-targeted-change.dc.html`, states `select, working, applied, compare, variations, clip`. Add `tools/harness/paths/S32.json` and mark each state "checked" only after it passes. A targeted change creates a proposal and never edits the frame directly. **DPAI:** the targeted-edit mode is visible, Escape leaves it, and keyboard focus can reach the tabs and sidebar from inside it. All states must PASS the harness.

### IMP-15 · S33 Review and accept (ui)

Board `S33-review-accept.dc.html`, states `pins, hover, stale, diff, accepted, rejected`. Add `tools/harness/paths/S33.json` and mark each state "checked" only after it passes. Uses the IMP-04 types (Proposal, Revision, Rejection) from `@spekin/contracts` once PR #2 is merged. Until then it uses sample data shaped like them. Accept creates exactly one revision. Reject creates no revision and adds one audit entry (C-03). A stale proposal cannot be accepted. An empty review list is never shown as accepted. All states must PASS the harness.

### IMP-16 · S34 Coding handoff (ui)

Board `S34-coding-handoff.dc.html`, states `select, manifest, ready, copied, blocked, stale`. Add `tools/harness/paths/S34.json` and mark each state "checked" only after it passes. Only accepted revisions can be selected. **DPAI checks:** the manifest lists exact revisions, exclusions and hashes, and names missing inputs explicitly (for example "PRD: missing"). Two exports of the same selection are byte-identical (unit test). No share link is created; Share stays LATER (R-WS-3). All states must PASS the harness.

### IMP-17 · S36 Models and usage (ui)

Board `S36-models-usage.dc.html`, states `source, cli, api, estimate, ledger, capped`. Add `tools/harness/paths/S36.json` and mark each state "checked" only after it passes. Reads the IMP-11 (model sources) and IMP-09 (ledger) shapes; uses sample data until their API routes exist. An API key is shown as presence plus the last 4 characters only. The CLI pair button is LATER (C-05). No prices or quotas that the sample does not hold. All states must PASS the harness.

### IMP-18 · S37 Build contracts (ui)

Board `S37-build-contracts.dc.html`, states `contracts, detail, matrix, gate, fail, evidence`. Add `tools/harness/paths/S37.json` and mark each state "checked" only after it passes. Evidence shows what ran, when, and its result. A missing check shows as "not run", never as passed. All states must PASS the harness.

### IMP-19 · S38 GenUI panel (ui)

Board `S38-genui-panel.dc.html`, states `stream, cards, question, fallback, confirm, pinned`. Add `tools/harness/paths/S38.json` and mark each state "checked" only after it passes. The card families and actions are the ones IMP-10 validates. An invalid card shows the fallback state and never renders partly. A confirm action never runs before the user confirms. All states must PASS the harness.

### IMP-20 · T01 Tablet and phone (ui)

Board `T01-tablet-phone.dc.html`, states `tablet, tabreview, phlist, phreview, phhand`. Add `tools/harness/paths/T01.json` and mark each state "checked" only after it passes. Same components at narrower widths (no separate mobile app). The harness path sets the viewport per state. No horizontal scroll at the phone width. All states must PASS the harness.

## Carry-forward checks for later ui cards (DPAI addendum, 23 Nov)

When the lead writes the S29, S31, S32 and S34 cards, add these acceptance lines (see incoming/2026-11-23-dpai-addendum-v1.0.md):
- **S29:** a payload test shows the next request carries only the listed context chips. Removing a chip changes context, not content. Select, pin and navigate never send, accept or spend.
- **S29 and S31:** logical frames are counted apart from their takes and previews. A viewport width changes the preview only.
- **S29 and S32:** Escape leaves select and targeted-edit modes, the active mode is visible, and keyboard focus can reach the tabs and sidebar.
- **S34:** the manifest has exact revisions, exclusions and hashes, and lists missing inputs (for example "PRD: missing"). Two exports are byte-identical. No share link is created (R-WS-3).

## Lead canvas tasks (from the review supplement)

These change boards, so only the lead does them: edit the generator, rebuild, lint, `npm run canvas:states`, then republish.

| Task | Board | Change | Blocks |
|---|---|---|---|
| C-01 | S27 | **done** 23 Nov (owner yes): create is four domain choices plus one idea box; name comes from the pitch; Bahasa default with a one-click switch. The first-run cards and the Home "Start from" chips show the same four domains (IMP-74, 29 Nov). | – |
| C-02 | F00 and all boards | **done** 23 Nov: `maps-reqs.mjs` traces 200 of 212 stories to PRD v0.2.3 R-IDs (every ID checked against the PRD). 12 have none yet, with a reason (layout details, S40 owner features). F00 shows them. | – |
| C-03 | S33, S30, S34 | **done**: Reject = no revision plus one audit entry. IMP-75 (29 Nov): a local accept on S30 only adds to the draft (no revision, nothing in the spec until S08 accepts a proposal); Re-finalize on S34 makes a new fixed manifest from accepted revisions only and never changes a revision. | S33 card |
| C-04 | S28 | **done**: the consent line and F146 say files go only to providers whose terms forbid training | – |
| C-05 | S36 | Draw the S36 Local CLI pair button as LATER: **done** 23 Nov. Pair again is now LATER on the board (the app already matched; S36 6/6 PASS) | S36 card |

## Open decisions (owner)

See [docs/DECISIONS.md](../DECISIONS.md) → Open. Agents never decide these.

- **D-PLAN-1 (decided 28 Nov 2026, owner: go ahead with the recommendations).** Built: S04 grounded state Planning artifacts row (F540) opens S05, S06, S15; the S05 Pitch tab and S06 Decision log tab switch `?artifact=`.
- **D-RESP-1 (decided 28 Nov 2026, owner: go ahead with the recommendations).** Built as 1024 band rules in the app (IMP-70); the drawn board states are IMP-71.

## Known failures and limits

- No known failing build check: gate exit 0, harness 160/160 and sweep 160/160 on 28 Nov 2026 (IMP-68 branch `fix-sweep-1024-gaps`).
- `npm run e2e:reach` (report only): after IMP-70, 23 controls in 9 states are clickable at 1440 but covered at 1024: S15 12 and S40 2 under an open popover or menu (by design), S29 8 canvas content or an open zoom menu, S34:copied 1 under the transient copied toast. Do not set `overflow: clip` on `.sp-main` or `.sp-cv`: Playwright (and keyboard focus) reach those controls by scrolling the hidden overflow, and 7 click paths broke when it was tried.
- S05, S06 and S15 harness paths start on S04 (`/p/meranti-yard/planning`) and click the F540 row (D-PLAN-1).
- The board's `.sp-app` measures 1440 × 901 and the app's 1440 × 900. The harness compares the common area and fails only on a gap over 2 px.
- All 81 states have checked click paths; `check:rules` still reports the count.
- CI's state gate is required (`GATE=checked`), not report-only.
- Playwright needs Chromium: run `npx playwright install chromium` once. A fresh clone also needs `npm ci` before `npm run gate` — a stale `node_modules` without the declared `jsdom` dev dependency makes vitest fail with `ERR_MODULE_NOT_FOUND`.
- API mode and the Postgres stages were exercised on the worker branches; this lead re-run exercised the default sample/memory path only.

## Not checked in this lead re-run

- Windows and Linux local setup: only macOS was tried.
- 390 px sweep, keyboard-only traversal, long-text truncation and EN/ID copy translations (listed per card in `lanes/ui.md`). The header language switch exists; translations are not wired. 1024 px (errors, sideways scroll, path reach) and reduced motion are now checked on all 160 states by `npm run e2e:sweep`; control reach at 1024 by `npm run e2e:reach`.
- The full CI matrix; only local `npm run gate` and `npm run harness` were re-run here.

## Where the canvas lives

- Source: `docs/design/spekin-canvas/`. Generators are `*.mjs`, boards are `project/*.dc.html`, and the build is `node docs/design/spekin-canvas/build.mjs`. Check the boards with `npm run canvas:lint`. View them with `npm run canvas:serve`.
- Owner view only: https://claude.ai/artifact/1FPcR3TkQhGk4sUjPSPo6U. Other agents can't open it, so use the files.
- Reference screenshots are not in git. See docs/handoff/spekin-canvas.md for how to restore them.
