# Supplement, 12 Dec 2026: live app audit (mattpo + tastestack)

A separate supplement. It edits no other handoff. It is an audit and a brainstorm, not a fix: no app code was changed.

## Continue prompt

```
Repo yravg/Spekin, branch main. Read AGENTS.md, then this file
(docs/handoff/supplement-2026-12-12-live-app-audit.md), then docs/handoff/own-engine.md.
The fix plan at the end lists lines Enrico says yes or no to. Take the first line he says yes to.
Lines marked "board first" need a board on the canvas and his approval before any app code.
Checks that must pass for any fix: npm run gate (exit 0), and the click flow named in that finding,
run in Playwright at 1440x900 and 390x844 with 0 page errors and no sideways scroll.
```

## Summary: the 5 things that most stop the app from being usable

1. **Your own project stops after Planning and Specification.** For every real project, Frontend, Backend, Integration, Testing and Deployment show only "Nothing here yet" and "Planning comes first.", even after Planning and the spec are accepted. The stage bar only computes Planning and Specification. Design, and every stage after it, stays "Not started" even when Design already has a frame. This is why HatchPOS shows 8 × "Not started" (F-01, F-02).
2. **HatchPOS in Spekin is an empty record. Your real HatchPOS work is in a folder Spekin does not know about.** On disk the Spekin project `hatchpos` has no idea, no domain, no revisions, no runs and no messages. Your HatchPOS repository (PRD, specs, canvas, a built desktop app) is not linked. Even after linking it, a linked project cannot be opened yet (board S59 waits for you) (F-03).
3. **Most screens are click-through mock-ups that only work on the Meranti Yard demo.** For a real project, tickets, ticket detail, review report, ADRs and glossary, agent inbox, canvas step and design system fall back to the Planning or Design screen. On the demo, 580 click handlers in 24 screens only record the click and change nothing on screen. A house rule (R3) counts a control as built when it has a description, so the gate stays green (F-04).
4. **The live address runs an old, moving copy.** `127.0.0.1:5173` and `spekin.tail314bf8.ts.net` are served by the main checkout. During the audit that checkout was being edited by the linked-cards worker (`596d64b` → `1d92218` → `9485b39`). At the end it was behind `origin/main` (`7410d40`): the Cmd/Ctrl+K palette, merged in #183, works on main but not on the live address (F-05).
5. **There are two "new project" doors, and neither runs the promised interview.** The home box with **Start** silently picks the domain "Project control", creates the project and jumps to **Design**, auto-sending the idea as a design request. Planning is skipped. The **New project** dialog goes to Planning, where the agent writes all four files in one go with "proposed answers". The PRD's interview (one question at a time, accept / edit / skip, "Cukup, buat pitch" at 12) only exists on the demo (F-06, F-07).

**Counts:** 26 findings. Critical 4, High 5, Medium 11, Low 6.

**In flight, not reported as missing:**
- **gaps-canvas worker:** Cmd/Ctrl+K palette (merged #183, not yet on the live address), S58 board (merged #185, waits for your approval to build), shared-check fixes (#186).
- **linked-cards worker:** linked folder cards with stage dots, Recent listing linked folders, Finder picker, name suggestion (`0e2fb85`, `1d92218`, `9485b39`). Opening a linked project is still disabled ("Later: Opens the linked project screen (board S59, waiting …)").

## How this was checked

| Item | Value |
| --- | --- |
| Live app as Enrico uses it | `http://127.0.0.1:5173` (vite from the main checkout, live mode) + Rust server `:8787`, data in his Spekin data folder. Read-only flows only. Checkout moved during the audit: `596d64b`, then `1d92218`, then `9485b39`. |
| Write flows (New project, planning, accept, design, hand-off, export, link) | A throwaway copy: same server binary on `:8797`, web from this worktree on `:5197` (at `052fd5d`, then `7410d40` = `origin/main`), a copy of the data folder, and the repo's mock `claude` agent (`tools/e2e/live/mock`). Enrico's data was not changed. |
| Browser | Playwright Chromium (headless), at 1440x900, 2040x936 and 390x844. Logs page errors, console errors and warnings, HTTP ≥ 400 and failed requests. Horizontal overflow is checked as `scrollWidth` against `innerWidth`. |
| Public address | `https://spekin.tail314bf8.ts.net/` answers 401 with the sign-in form for `/`, `/api/projects` and `/od/api/agents`. It was not checked after sign-in (no passcode). |
| Local model | The Qwen4 worker (`127.0.0.1:8089`) was offline (`QWEN4_OFFLINE`). All triage was done by the lead. |
| Page errors | **0** on every page visited, at all three widths, on both instances. Console errors appear only as expected 4xx (F-25). |
| Horizontal overflow | 0 px on every screen visited, except `/masuk` at 390 (178 px, F-17). |

Screenshots: `docs/handoff/assets/live-app-audit/` (22 PNGs). Folder paths are masked or out of frame.

## Findings

Severity: **Critical** = a main job cannot be done. **High** = a main path misleads or dead-ends. **Medium** = wrong or confusing, with a workaround. **Low** = polish, accessibility or noise. Feature and board numbers are those of `docs/design/spekin-canvas` and the gaps canvas.

### Critical

**F-01. Stages 04 to 08 are empty for every real project, and their text is wrong.** Board S35 (stage shell), F101/F102.
- **Steps:** Home → HatchPOS (or any project of your own) → 04 Frontend, 05 Backend, 06 Integration, 07 Testing or 08 Deployment.
- **Seen:** "Nothing here yet. Frontend build contracts and their evidence appear here. Next: Planning comes first. [Go to Planning]". On the copy the same text stays after Planning is "Ready" and the spec is "Accepted r1", so "Planning comes first" is false.
- **Evidence:** `05-hatchpos-planning-all-not-started.png`, `06-hatchpos-frontend-empty.png`, `16-copy-spec-accepted-frontend-says-planning-first.png`. 0 errors; no API call is made for these stages.
- **Cause:** `apps/web/src/shell/LiveProjectShell.tsx:43-53`: a fixed EMPTY record with `next: 'Planning comes first.'` for every stage after Design. The Rust server has no route for build contracts, evidence, review or deployment of a live project (`crates/spekin-server/src/lib.rs:625-753`: the project routes are planning, frames, handoff, export, runs, usage, audit, contracts, delete and restore). `/api/projects/{id}/contracts` exists but nothing in the live shell reads it.

**F-02. The stage bar only knows Planning and Specification. Design to Deployment are always "Not started".** S35 stage bar, F101.
- **Steps (copy):** New project → Start planning → accept all four → 03 Design → send "A handover list screen…" → a draft frame appears.
- **Seen:** The header still says "03 Design · Not started". Readiness says "Design readiness: not started. No artifacts, approvals or evidence yet." while one draft frame exists.
- **Evidence:** `17-copy-design-draft-stage-not-started.png`, `19-copy-readiness-says-no-artifacts.png`. API: `GET /api/projects/hatchpos/stages` → 200 with eight `{"st":"ring","text":"Not started"}`.
- **Cause:** `crates/spekin-core/src/planning.rs:146-176`. `planning_stages` sets only `planning` and `spec` ("Other stages are untouched"). The stored `project.json` stages are returned unchanged by `GET /api/projects/{id}/stages` (`crates/spekin-server/src/lib.rs:790-802`). No code computes Design from frames or acceptances, and nothing computes later stages.

**F-03. HatchPOS: why every stage says "Not started" (Enrico's question).** S27 card, S35 stage bar.
- **Steps:** Home → Recent → HatchPOS (as Enrico did on `…ts.net/p/hatchpos/planning`).
- **What is on disk:** The Spekin project folder `projects/hatchpos` holds only `entry.json`, `project.json` and `state.json` (12 KB): `"idea": ""`, `"domain": null`, `"revisions": []`, an empty ledger and an empty audit chain. The old engine database has one conversation for `hatchpos` with **0 messages**, created 6 Dec (the "Created 6 Dec 2026" on the card), and no artifacts. So the status is **true**: no planning file, spec, frame or run was ever saved in Spekin for HatchPOS. The card also says "No idea recorded · No domain chosen".
- **Where the work is:** Enrico's HatchPOS work lives in his own repository folder (yravg/HatchPOS: `PRD-HatchSystem.md`, `specs/`, `docs/design/hatchpos-canvas`, `docs/handoff`, a Tauri desktop build). Spekin has never been pointed at it.
- **Check:** On the copy I linked that folder (`POST /api/links` → 200, 0.22 s; it writes only to Spekin's data folder). The scan finds work in 7 of 8 stages: planning 1, spec 473, design 11, frontend 43, backend 85, integration 9, testing 72, deploy 0 files. But it reports `current_stage: "planning"`, the default, and a linked project cannot be opened (F-13).
- **Evidence:** `05-hatchpos-planning-all-not-started.png`; the API responses above.
- **Cause:** (a) The HatchPOS record was created empty in the OpenDesign era and never planned. (b) Spekin has no way to adopt an existing folder's work into a project's stages: link status defaults to planning (`crates/spekin-core/src/linked.rs:900-903`), and opening a link is "later" (S59). (c) Even a planned project would only advance Planning and Spec (F-02).
- **Fix (recommended):** the "Adopt a folder" line in the fix plan. Link the HatchPOS folder, open it as the project, and derive each stage's status from what the folder holds, with your confirmation. Until then, an honest stopgap: when a project has no idea and no runs, the stage bar should say "Nothing saved in Spekin yet. Plan it, or link its folder" rather than eight bare "Not started".

**F-04. Most screens are mock-ups. For a real project they fall back to Planning or Design; on the demo their controls do nothing.** S14, S15, S16, S18, S19, S20, S21 (gaps canvas); S35, S40.
- **Steps:** Copy project → `/planning?artifact=tickets`, `/spec/records`, `/testing/report`, `/design?artifact=review`, `/design/system`. Demo: Meranti Yard → any stage → Chat history, New chat, Add, Show as table, Edit, Show steps, Attach a file, Mention an artifact, Undo, Redo, Revisions, the model chip "HOSTED Sonnet 5.5", Skills.
- **Seen:**
  - **Real project:** tickets and records show the Planning chat and drafts. Review shows Design frames. The testing report shows the empty Testing stage.
  - **Demo:** a probe that clicks each button and compares URL, text, dialogs and aria state found 12 to 13 controls per screen with no visible effect, on Design, Spec, Tickets and the review report. Checked by hand for 6 of them (Chat history, New chat, Revisions, Undo, Show as table, Attach a file): the HTML did not change.
- **Evidence:** `22-copy-tickets-falls-back-to-planning.png`; probe output summarised here.
- **Cause:**
  - `apps/web/src/state/workspace.ts:128`: `recordIntent: (intent) => set({ lastIntent: intent })`. 580 call sites in 24 work areas, for example `shell/DesignWorkArea.tsx:166-175` (history, attach, mention). `shell/DesignWorkArea.tsx:205` sets `tableMode`, which no component reads.
  - The live shell routes only Planning, Spec, Design, Hand-off and Export to live screens (`shell/LiveProjectShell.tsx`). Every other artifact query renders the stage's default.
  - `tools/checks/rules.mjs:27` (R3) passes any button with `data-does`, so "says what it does" counts as built.
  - House rule 3 ("Every control is built or later") is met on paper only.

### High

**F-05. The live address serves a checkout another agent is editing, and it is behind main.** All screens.
- **Seen:** Cmd+K and Ctrl+K do nothing on `/`, `/p/hatchpos/planning` and `/p/meranti-yard/design` at 5173 (no dialog). On `origin/main` (5197) all four open "Command palette". Mid-audit the home page changed (Milestonium appeared under Recent) without a deploy step.
- **Evidence:** `12-cmdk-nothing-on-live.png`, `13-cmdk-palette-on-origin-main.png`. The live checkout is at `9485b39` on `main` and lacks `18e0aab` (#183).
- **Cause:** `tools/app/tsnode-mac.sh` and the launchd app serve the main checkout's dev server (`npm run app`), not a pinned build. Any worker editing that checkout changes the live app live. Merges do not restart or update it.

**F-06. The home box "Start" skips Planning and silently picks a domain.** S27 home composer, F120-series.
- **Steps (copy):** Home → type "A permit renewal tracker…" → Start.
- **Seen:** The project is created with domain **Project control** (the chip that is pre-selected, never chosen) and opens **Design**. The idea is auto-sent as a design request ("Recording the run · Billed by your agent's plan"). Planning stays "Not started".
- **Evidence:** `20-copy-home-start-skips-planning.png`.
- **Cause:** `apps/web/src/projects/LiveProjectsHome.tsx:196-205`: `create(run = true)` calls `markAutoSend(id)` and navigates to `/design`. The New project dialog calls `create(false)` and goes to `/planning`. One label ("Start"), two different products.

**F-07. Planning for a real project is not the interview the PRD promises.** S04, S05, S06; PRD R-ONB-3 to R-ONB-6, AC-3 to AC-5.
- **Seen (copy):** Start planning → the agent writes `interview.md`, `decisions.md`, `pitch.md` and `spec.md` in one run, with "Proposed answers" to Q1 to Q3 in text boxes. There is no one-question-at-a-time flow, no accept / edit / skip per question, and no "Cukup, buat pitch". The live S04 interview (`/new/interview`) is a demo screen about Meranti's cost packages (PR #182 made it a demo screen).
- **Evidence:** `15-copy-planning-written.png`, `07-meranti-planning-is-s04-new-project.png`.
- **Cause:** a product choice in the own engine (ADR 0010, `docs/handoff/own-engine.md`). Planning is a single agent run (`crates/spekin-server/src/runs/`). The interview screen reads the sample only (`apps/web/src/routes.tsx:75-76`).

**F-08. Meranti Yard's "Planning" stage opens a "New project" interview with no way across stages.** S04 on `/p/meranti-yard/planning`.
- **Steps:** Home → Meranti Yard → 01 Planning.
- **Seen:** The header says "New project" for an existing project. There is no stage bar: Back is the only way out. The primary button is Indonesian ("Cukup, buat pitch") in an English UI. Clicking 02 to 08 from there is impossible: 7 of 7 stage clicks timed out because the bar is gone.
- **Evidence:** `07-meranti-planning-is-s04-new-project.png`.
- **Cause:** `apps/web/src/routes.tsx:18-21`. A bare `/planning` renders `<InterviewScreen mode="ground" />`, the S04 "add feature" board, not the project shell.

**F-09. The linked-folder scan counts agent worktree copies and calls every folder "planning".** S27 linked card (in flight, linked-cards worker).
- **Seen:** For Milestonium, `GET /api/links` puts 3,767 of 4,033 "testing" files, 608 of 785 "frontend" files and 430 of 583 "planning" files under `.claude/worktrees/…`. `current_stage` is `planning` for both Milestonium and HatchPOS, though both have built apps. `GET /api/links/milestonium/files` → 200, 815 KB, 2.3 s.
- **Cause:** `crates/spekin-server/src/linked.rs:41-54` (`IGNORE_DIRS` has no `.claude`, `.crafts-src` or worktrees, and `.gitignore` is not honoured). `linked.rs:449-480` is a breadth-first walk capped at 1,000 dirs. `crates/spekin-core/src/linked.rs:900-903` defaults the stage to planning.

### Medium

**F-10. Six demo cards open a different project.** S27, F126.
- **Steps:** Home → Kenari Fleet ("Vessel schedule board"), Bakau Permits, Pelita Clinic, Rawa Warehouse, Tembaga Quote or Sagu Field Notes.
- **Seen:** Every one lands on `/p/meranti-yard/design`, "Meranti Yard / Cost variance dashboard".
- **Evidence:** `04-kenari-card-opens-meranti.png`.
- **Cause:** `apps/web/src/routes.tsx:29-30,46` (`demoElsewhere` → `DEMO_HOME`). This was an owner rule (PR #178), but the card promises a vessel schedule and the page does not say why it shows Meranti.

**F-11. On a phone, every project tab shows the Frames list.** T01.
- **Steps (390x844):** Meranti → `?artifact=tickets`, `/spec` or `/spec/export`; HatchPOS → Design.
- **Seen:** The header says "Planning" or "Specification", but the body is "Frames · Canvas editing is on desktop" with the same five frames.
- **Evidence:** `14-phone-tickets-shows-frames.png`.
- **Cause:** the mobile branch of `shell/LiveProjectShell.tsx` (`LiveMobileDesign`) and `mobile/ResponsiveProjectShell.tsx` map every tab to frames.

**F-12. Finding an agent takes 3.4 to 3.7 s on every page, with no cache.**
- **Seen:** "Looking for an agent…" in the composer, then "Hermes". Models and usage shows "Looking for agents on this computer…" and its request is aborted when you navigate (`REQFAIL /od/api/agents net::ERR_ABORTED` on 4 screens).
- **Evidence:** `curl /od/api/agents` 200 in 3.43 s and 3.72 s.
- **Cause:** `crates/spekin-server/src/agents/` probes 25 CLIs (spawning each one's `--version`) per request. The web app asks again on each project page.

**F-13. A linked project cannot be opened.** S27 linked card. In flight: S59 is not drawn yet.
- **Seen:** The Milestonium card is a disabled button titled "Later: Opens the linked project screen (board S59, waiting …)". Recent → Milestonium only lands on All projects.
- **Evidence:** `08-milestonium-card-disabled-masked.png`.

**F-14. The Compare preview is cut off.** S33 Compare.
- **Seen (copy):** "Budge / tracke / v1": the page inside each side is not scaled to the frame.
- **Evidence:** `18-copy-compare-preview-clipped.png`.
- **Cause:** the Compare panes in the live design stage use a fixed small box without fit-to-width scaling (the live design stage under `apps/web/src/shell/`, `LiveDesignStage`).

**F-15. The project name is cut mid-phrase.**
- **Seen:** "A shift handover log for the" (header, Recent, card).
- **Cause:** `crates/spekin-core/src/live.rs:227-245` (`name_from_idea`) keeps the first N words or characters with no sentence logic. There is also no visible rename.

**F-16. The project's own chat repeats across stages.**
- **Seen:** The Design chat lists the Planning turns ("Start planning", "Write interview.md…") above the design turn. "Start planning" stays as the first bubble on every stage.
- **Evidence:** `17-copy-…png`.
- **Cause:** one conversation per project is shown in every stage's chat (live chat in `shell/LiveProjectShell.tsx` via `liveChat`).

**F-17. `/masuk` overflows by 178 px on a phone.** S02.
- **Seen (390x844):** `scrollWidth` is 568. The card text wraps one word per line.
- **Evidence:** `10-masuk-390-overflow.png`.
- **Cause:** `.gpa-card{width:440px;flex:none}` in `docs/design/spekin-canvas/css/gap-a.css:17`, synced into `packages/design/spekin.css`.

**F-18. The in-app sign-in and legal pages are samples, not the real sign-in.** S02; PRD AC-8.
- **Seen:**
  - `/masuk` shows "spekin.example/masuk" and offers email code and Google. Neither is wired.
  - `/syarat` says "Teks contoh, belum ditinjau hukum" (sample text, not legally reviewed).
  - The real sign-in is the plain gate page ("Sign in to Spekin · E-mail · Passcode"), which is unstyled and not drawn on any board.
- **Evidence:** `11-syarat-sample-legal.png`, `21-public-sign-in-gate.png`.
- **Cause:** `apps/web/src/routes.tsx:72-74` route to `SignInScreen` (sample). The gate is `apps/web/gateway/tailnet-gate.ts`.

**F-19. Your own project's shell is missing most of the drawn S35 header.** S35, PRD R-LANG.
- **Seen:** Side by side, HatchPOS has no ⌘K, increment, spec revision, EN/ID switch, avatar, inspector or context chips. Meranti (the board) has all of them.
- **Evidence:** compare `05-…png` with `04-…png`.
- **Cause:** `shell/LiveProjectShell.tsx:328-399` draws its own reduced header instead of the S35 header.

**F-20. The credits meter contradicts itself.**
- **Seen:** "Credits 0 of 5,000 cr" next to "no Spekin credits" and "4,884 tokens, billed by your agent's plan".
- **Cause:** the usage meter in `shell/LiveProjectShell.tsx:350-356` always draws the hosted-credit bar.

### Low

**F-21. The demo card thumbnails are buttons with no name.** S27 home, 6 controls.
- **Seen:** Screen readers announce "button" with nothing after it. tastemaker U01.
- **Cause:** `apps/web/src/projects/LiveProjectsHome.tsx:62` (`int-th`).

**F-22. Clickable `div` and `span` elements cannot be reached by keyboard.** tastemaker U02. Found in:
- `projects/LinkFolder.tsx:93`
- `projects/LiveProjectsHome.tsx:523`
- `projects/ProjectsHome.tsx:1070`
- `shell/ArtifactTabs.tsx:45`
- `shell/DesignWorkArea.tsx:40`
- `shell/Inspector.tsx:10`
- `design-system/DesignSystemViews.tsx:56`

The scrims also have Escape, so only the tabs, rows and canvas items matter.

**F-23. The sign-in gate's E-mail and Passcode fields have no programmatic labels.**
- **Seen:** The inputs are reported with empty names.
- **Cause:** `apps/web/gateway/tailnet-gate.ts` (the inline form).

**F-24. Models and usage lists each agent's full install path on this computer** (for example under the home folder).
- **Seen:** Visible to anyone signed in on the tailnet.
- **Cause:** the agents list renders `bin` paths.

**F-25. Expected 4xx answers are logged as console errors.**
- **Seen:** Linking a missing folder shows the right message ("Folder not found …", `09-link-folder-error.png`). Behind it, `POST /api/links` 422 and `GET /api/folders/suggest-name` 422 show as console errors.
- **Also:** `GET /api/links/milestonium/summary` 404 appeared while the server was older than the web app (it disappeared after the server restart).

**F-26. "Projects 1" leaves out linked folders.**
- **Seen:** The sidebar says "Projects 1" and "1 project, newest first" while the list also shows Milestonium.

## tastestack pass (design critique)

- **Scan (tastemaker):** `tastemaker scan · 60 files · score 96 (A) · 15 errors · 36 warnings · 11 info`.
  - Files: `apps/web/src/{projects,shell,planning,auth,export,design-system}`.
  - 6 of the 15 errors are XSS fixtures in tests (`live-design-stage.test.tsx:286,290`, `markdown.test.tsx:53`) and are not product code.
  - The 9 real ones are F-21, F-22 and `shell/ProjectShell.tsx:80` (E02: an empty `onRemoveCtx` handler).
  - Warnings are mostly E09 inline style literals in `export/ExportWorkArea.tsx` and `design-system/DesignSystemViews.tsx`.
- **Contrast (tastemaker-tokens):** muted text `rgba(31,31,31,.66)` composites to:

  | Muted text on | Ratio | Result |
  | --- | --- | --- |
  | white | 5.33:1 | AA |
  | the stage bar `#eee9df` | 4.90:1 | AA |
  | the sidebar `#f3f0e9` | 5.04:1 | AA |
  | Body ink on white | 16.48:1 | AAA |

  No pair fails. Stage labels at 11.5 px are the closest to the limit.
- **Critique (impeccable `critique.md`, Nielsen 0 to 4), on the real-project path** (home → own project → stages). The demo alone would score higher.

| # | Heuristic | Score | Key issue |
| --- | --- | --- | --- |
| 1 | Visibility of system status | 1 | The stage bar does not reflect real work (F-02, F-03); "Looking for an agent…" for 3.5 s (F-12) |
| 2 | Match with the real world | 2 | "Planning comes first" after Planning is done; an Indonesian button in an English UI (F-08) |
| 3 | User control and freedom | 2 | S04 traps you without a stage bar (F-08); no rename (F-15) |
| 4 | Consistency and standards | 1 | Two "new project" doors (F-06); the live shell is not the drawn shell (F-19); demo cards open another project (F-10) |
| 5 | Error prevention | 3 | Link and create validate well (F-25 message); accepted-only export and hand-off |
| 6 | Recognition over recall | 2 | Many controls look live but are not (F-04) |
| 7 | Flexibility and efficiency | 1 | No palette on the live address (F-05); phone shows only frames (F-11) |
| 8 | Aesthetic and minimalist design | 3 | Calm, readable and tokenised; the demo is dense but ordered |
| 9 | Error recovery | 3 | Clear messages on link and create errors; "Back to frames" |
| 10 | Help and documentation | 2 | Good empty-state sentences, but some are untrue (F-01) |
|  | **Total** | **20/40** | Poor to acceptable band. The visual layer is good; the honesty of state is the problem. |

- **Hierarchy and boards:** The demo screens match their boards (gaps parity: 73/73 drawn states on main). The gap is between the boards and your own projects. No board draws a real project after Planning: Design stage status, Frontend to Deployment with real data, a linked project (S59), the real sign-in gate, or the home "Start" path.
- **Not run:**
  - The impeccable detector CLI (the tastestack rule says never run it).
  - The critique snapshot helper (it writes outside the repo).
  - stageshow (no product mock in scope).

## mattpo pass: what the product promises and does not do

Mapped to PRD v0.2.3 (`inputs/Spekin-PRD-v0.2.3.md` §3, §10, §11) and AGENTS.md. Status words follow the mattpo evidence rule: passed, failed, untested.

| Promise | Where | Live result | Finding |
| --- | --- | --- | --- |
| Eight stages, idea to working software | AGENTS.md line 3; PRD §11 phases 1 to 6 | **failed** after stage 03 | F-01, F-02 |
| One question at a time, accept / edit / skip | AC-3 (R-ONB-3) | **failed** for real projects (demo only) | F-07 |
| 3 answered + 1 skipped → 3 decisions, 1 open question | AC-4 | **untested** (no interview in live) | F-07 |
| Pitch at Q12 or "Cukup, buat pitch" | AC-5 | **failed** for real projects | F-07 |
| No ticket before the breakdown proposal is accepted; ticket board | AC-6, S15/S16 | **failed**: no live tickets at all | F-04 |
| Sign-in with email and with Google | AC-8 | **failed**: passcode gate only | F-18 |
| Agent Inbox with steering | AC-35, S20 | **failed** for real projects | F-04 |
| Frontend locked until the Canvas step is approved | AC-37, S21 | **failed**: no canvas step live | F-04 |
| QRIS payment | AC-38 to AC-40, G6 | **untested**: no payment screen on the live path | — |
| EN/ID switch keeps answers | AC-7, R-LANG | **failed** on own projects (no switch) | F-19 |
| Every Detailed layer has DESIGN.md, tokens, kit decision | AC-25 | **untested** (Export lists "DESIGN.md: missing") | — |
| Only accepted revisions leave Spekin | §7.14 | **passed**: export zip `spekin-export-x-582619a710a6.zip` after accepting 4; hand-off stays off until a frame is accepted | — |
| Link a folder; nothing copied | S27 linked (in flight) | **passed** for linking. **Failed** for open (S59) and stage truth | F-09, F-13 |
| "Every control is built or later" | AGENTS.md rule 3 | **failed** in substance: 580 intent-only handlers | F-04 |

## Brainstorm: options for each big gap

**Gap A: stages after Design (F-01, F-02).**
- (a) Compute Design status from frames and acceptances, and say "Not started yet" honestly for 04 to 08 (small).
- (b) Build stages 04 to 08 as **contract + evidence** pages: read `/api/projects/{id}/contracts`, show each ticket's criteria and the result of the agent's test command, like the drawn S15/S16/S18 (large).
- (c) Hide 04 to 08 for live projects until built.
- **Recommendation:** (a) now, then (b) one stage at a time, starting with Frontend, behind boards. (c) hides the product's promise.

**Gap B: your real work lives in folders (F-03, F-09, F-13).**
- (a) Finish S59: open a linked folder as a project whose stages are read from the folder (files per stage, git, CI), with you confirming the current stage.
- (b) Import a folder into a new Spekin project (copy PRD and specs in as revisions).
- (c) Keep links read-only cards.
- **Recommendation:** (a). It matches "nothing is copied" and makes HatchPOS and Milestonium real at once. It needs the scan fixed first (`.gitignore`, `.claude/`), and a stage-detection rule you approve.

**Gap C: mock-up controls (F-04).**
- (a) Make R3 strict: a button must have a real handler or `data-later` with a visible "Later" state. Fail the gate on `recordIntent`-only handlers in live mode.
- (b) In live mode, hide sample-only screens and controls behind a clear "Demo" badge.
- (c) Wire them one by one.
- **Recommendation:** (a) plus (b) now, so the app stops pretending. Then (c) by priority from this list.

**Gap D: the live address (F-05).**
- (a) Serve a pinned build of `main` from its own folder (a `git worktree` at `origin/main` + `vite build` + `vite preview`) and restart it after each merge.
- (b) Keep the dev server, but never let workers edit that checkout.
- **Recommendation:** (a). It is what users need, and it ends surprise changes.

**Gap E: starting a project (F-06, F-07).**
- (a) One door: the home box opens the New project dialog with the idea filled in, and the domain must be chosen.
- (b) Keep both, but rename the home button "Draw it now (skip planning)".
- (c) Restore the interview for real projects, driven by the agent one question at a time.
- **Recommendation:** (a) now. (c) needs a decision from you: the own engine chose one-shot drafts, while the PRD says interview.

## Ranked fix plan (say yes or no per line)

| # | Fix | Findings | Size | Board first? |
| --- | --- | --- | --- | --- |
| 1 | Serve the live address from a pinned `origin/main` build, restarted after each merge; no worker edits that checkout | F-05 | S | no |
| 2 | Honest stage text: compute Design from frames and acceptances; 04 to 08 say what is missing instead of "Planning comes first"; an empty project (no idea, no runs) says "Nothing saved in Spekin yet: plan it or link its folder" | F-01, F-02, F-03 | S | no (copy only), but the wording goes to you |
| 3 | One New-project door: the home Start opens the dialog with the idea filled in; no silent domain | F-06 | S | no |
| 4 | Linked-folder scan: honour `.gitignore`, skip `.claude/` and nested worktrees; cache the file list | F-09 | S | no |
| 5 | Gate rule: fail on intent-only handlers in live mode; badge demo-only screens as "Demo" | F-04 | M | no |
| 6 | Open a linked folder as a project, with stages read from the folder and confirmed by you (S59) | F-03, F-13 | L | **yes: S59** |
| 7 | Cache the agent list (seconds-level TTL, rescan button) | F-12 | S | no |
| 8 | Meranti Planning opens the project shell with the stage bar; S04 only on "Add feature"; English label with the Indonesian in brackets | F-08 | S | no |
| 9 | The phone shows the asked tab, not always Frames | F-11 | M | **yes: T01 tabs for Spec, Tickets and Export** |
| 10 | Live shell header = the S35 header (⌘K, EN/ID, increment, inspector) | F-19 | M | no (board exists) |
| 11 | Frontend stage for real projects: contracts and evidence from `/contracts`, then Backend, Integration, Testing, Deployment | F-01 | L | **yes: a "live stage 04 to 08" board** |
| 12 | Real sign-in: style the gate as S02, retire the sample `/masuk` in live mode, or wire email codes | F-18, F-23 | M | **yes: the gate is not drawn** |
| 13 | Compare preview fit-to-width; rename a project; stage-scoped chats | F-14, F-15, F-16 | S each | no |
| 14 | Credits meter only when hosted credits apply | F-20 | S | no |
| 15 | `/masuk` phone width, names on demo thumbnails, keyboard on clickable rows, gate input labels, quieter 4xx, linked count, hide binary paths | F-17, F-21 to F-26 | S | no |
| 16 | Decide: the interview for real projects (PRD) or one-shot drafts (own engine) | F-07 | decision | **yes, if interview** |

## Not checked

- A run with a real agent: only the mock `claude` agent was used, on a copy. Element edit, takes, references and style content, and the hand-off zip after accepting a frame: the Compare "Accept" click hit another control and was not retried.
- Delete and restore: the step failed to find the card menu, so it is untested, not a finding.
- Persistence of an edited interview answer after reload: not confirmed (text not captured).
- The public address after sign-in (no passcode). Enrico's 1244x936 viewport: 1440 and 2040 were checked, not 1244.
- `npm run gate`, `cargo test` and the harness were not run (no code changed). The docs checks run for this commit are listed in the commit message.
- The other demo projects' own screens do not exist (they open Meranti). Agent inbox and canvas step were checked on Meranti by URL only.
- Windows and other browsers.
