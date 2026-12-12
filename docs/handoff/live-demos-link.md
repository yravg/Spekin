# Live site: demo projects back, and linking an existing folder (12 Dec 2026)

## Continue prompt

```
Repo yravg/Spekin, branch main (owner rule 12 Dec: push to main, never force; npm run gate before each push;
then put the live checkout on main and restart it, commands below). Read AGENTS.md, then this file.
Done on main: linked cards with stage dots, linked folders in Recent, Choose in Finder and suggested names
(0e2fb85, 1d92218); feat/import-existing-project merged (cdf888c); board S59 and the S59 screen (route
/l/:link, apps/web/src/linked/LinkedProjectScreen.tsx, F626 to F635), opened from the card, Recent and Open project.
Next step: none required. Open choices: Set status and Commit are small inline controls the board did not draw;
the sample-mode rail's Link a folder lands on sample All projects (the sample home has no Link dialog).
Checks: npm run gate (exit 0); the browser proof below at 1440x900 and 2040x936 (0 page errors, 0 overflow).
```

## Status

| Item | Status | Evidence |
| --- | --- | --- |
| Find what the live site runs | done | `com.yravg.spekin.app` = `npm run app` in `~/Developer/github/yravg/Spekin`, on `main` `421ff04` (PR #177 merged into main 12 Dec). PRs are based on main for that reason |
| Root cause, demos gone | done | `d58d1ab` (11 Dec) deleted the live screens, so api mode drew the sample S27 with its demos. `a55f199` (12 Dec, in #177) restored them, including "nothing here comes from the sample" and OD-A8's `NotOnThisComputer` for sample ids. The Rust server still served the sample: `GET /api/projects/meranti-yard` 200 |
| Demo projects beside own projects, interactive | done, part open | PR #178, commit `779bc6f`. Gate exit 0 (vitest 584, cargo test 781 passed / 0 failed, fmt, clippy -D warnings, build). Not drawn on a board yet |
| Live redeploy | done | live checkout detached at `779bc6f`, `launchctl kickstart -k gui/$(id -u)/com.yravg.spekin.app`, web 200, api 200 |
| Browser proof at 1440x900, 127.0.0.1:5173 | done | 1 own card + 7 demo cards; Meranti Yard opens at `/p/meranti-yard/design` (S35); a click on the Planning stage moves to `/p/meranti-yard/planning`; 0 page errors, 0 console errors, 0 px sideways overflow |
| Link an existing folder: find UI or board | done | none exists: no `/api/links` caller in `apps/web` on any branch, no canvas board; IMP-83 is blocked on boards (`docs/handoff/linked-deployed.md` on `lnk-07-relink`) |
| Link a folder: wireframe | done | approved by the owner 12 Dec; `docs/design/wireframes/link-existing-folder.html` (came in from #179) |
| Live checkout back on main | done | `219448f` after #178 merged; proof again: 1 own + 7 demo cards, Meranti opens, 0 page errors |
| Link a folder: panel built and wired to `/api/links` | done, part open | branch `feat/link-folder-panel`: `apps/web/src/projects/LinkFolder.tsx`, `apps/web/src/data/links.ts`, `fetchLinks`/`createLink`/`fetchLinkGit` in `apps/web/src/data/api.ts`. Plain non-git folders link (owner, 12 Dec). Gate exit 0 (vitest 600, cargo 781/0). Browser at 1440x900 on a throwaway instance: empty, typed, linking, folder not found, already linked, without git, linked, Open project focuses the card; 0 page errors, 0 overflow. "Open project" shows the card on All projects: no linked-project screen exists yet |
| Bring tickets 01 to 07 into main | done | merge `cdf888c` (clean; ADR 0011 accepted); links.test fixtures updated for the new LinkedProject/LinkedHosting fields |
| Linked card shows stage status | done | `0e2fb85`: `LinkedCard` in `apps/web/src/projects/LinkFolder.tsx` draws the eight dots from `GET /api/links/{id}/summary` `current_stage` (earlier stages ready, current in progress, Deployment with the site up ready: `stageTones` in `apps/web/src/data/links.ts`), "n of 8 ready", "Pushed <date>" (or "Updated") and "You" |
| Linked folders in Recent | done | `0e2fb85`: rail Recent mixes your projects (created) and linked folders (record updated), newest first, five at most; a linked entry shows its card on All projects (it opens S59 once built) |
| Choose in Finder and name suggestion | done | Rust: `GET/POST /api/folders/pick` (osascript choose folder, 5 min limit, one at a time, `SPEKIN_FOLDER_PICKER=off` or a stub program), `GET /api/folders/suggest-name` (`name_candidates` in spekin-core: package.json, Cargo.toml, git remote, folder). Tests `crates/spekin-server/tests/link_folder_dialog.rs` (3), core 3, web 6 new. When the dialog is off the UI says so and keeps paste-a-path. Gate exit 0 (vitest 609, cargo 833/0) |
| Open a linked project | done | board S59 approved 12 Dec and built 13 Dec as drawn: `/l/:link`, `apps/web/src/linked/LinkedProjectScreen.tsx`, view model and sources `apps/web/src/data/linked-project.ts`, Rust `GET /api/links/{id}/git/outgoing`. Shared sample `docs/design/spekin-canvas/sample/parts/linked.mjs` (board and app). State gate S59 5/5 (max pixel diff 0.01 %), checked gate 168/168; vitest 8 new S59 tests |
| S59 live proof (13 Dec, live checkout `b1962bd`) | done | `node tools/e2e/live/linked-project-proof.cjs milestonium <out>` at 1440x900 and 2040x936: start page > Projects > Milestonium card opens `/l/milestonium` (its Recent entry marked current); Stages (Testing), A file (read-only, 7 lines), Deployment (site Up, checked, no release, last push, 15 uncommitted), Push confirm (filled by two answered reads, confirm never pressed, 0 push requests, dialog inside the window), Folder not found on a throwaway link, then Unlink removed it; 0 page errors, 0 console errors, 0 HTTP errors, 0 px overflow in every state. Local Qwen4 (127.0.0.1:8089) checked the result JSON against the criteria independently: OVERALL PASS |
| Live checkout on `1d92218` | done | `launchctl kickstart -k gui/$(id -u)/com.yravg.spekin.app`; web 200; `GET /api/folders/pick` → available; suggest-name for Milestonium → yravgMilestone (git remote), Milestonium (folder) |
| Live checkout on `6a6e0eb` (13 Dec: #183 palette, #184 check config, #185/#186, S58 built) | done | `git pull --ff-only` in the main checkout, `launchctl kickstart -k gui/$(id -u)/com.yravg.spekin.app`; web 200, `/api/projects` 200; `/src/workspace/FloatingWindows.tsx` served |
| S58 live proof, 1440x900 and 2040x936 | done | `node tools/e2e/live/s58-live-proof.mjs`: Projects lists own (1), demo (7) and linked (1); demo opens `/p/meranti-yard/design` (chip S35), own opens `/p/hatchpos/planning` (chip S53), linked opens `/l/milestonium` (S59); Cmd/Ctrl+K opens on home, demo, own and linked pages and Enter goes to the typed screen with r=. `node tools/e2e/s58.mjs http://127.0.0.1:5173 <page>` on the demo S05 page and on HatchPOS: chip, star, Shift+Enter window, drag, resize, maximise, dock right, minimise to the dock, restore, reload reopens, close. 0 page errors, 0 console errors, 0 px overflow. Local Qwen4 (4-bit) checked the three logs against the criteria: OVERALL PASS |
| S36 opens the live usage page (owner yes, 13 Dec) | done | `cd28927`: S36 has `liveAs: S52` in screens.ts; in live mode away from the demo, Cmd/Ctrl+K S36 opens `/p/<your project>/usage?r=S52`. Live proof `node tools/e2e/live/s36-live-proof.mjs` at 1440x900: own (HatchPOS) and linked (Milestonium) open `/p/hatchpos/usage?r=S52`, the demo stays `/p/meranti-yard/usage?r=S36`; 0 page and console errors, 0 overflow |
| Browser proof (linked work) at 1440x900 and 2040x936, live app | done | Milestonium in Recent (first, newest), click shows its card focused; 8 dots, "0 of 8 ready" (its current stage is Planning: no release tag yet), "Pushed 12 Dec 2026", "You"; Choose in Finder fills the path (the OS dialog answered by the test, never opened on screen); name suggested "yravgMilestone", chip "Milestonium" sets it; fallback text when the dialog is off; 0 page errors, 0 console errors, 0 px overflow on home, All projects and the dialog |

## Put the live checkout back on main after #178 merges

```sh
cd ~/Developer/github/yravg/Spekin && git checkout main && git pull --ff-only
launchctl kickstart -k gui/$(id -u)/com.yravg.spekin.app
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:5173/   # 200
```

To undo the redeploy before then: the same commands without `git pull`.

## Browser proof (plain shell)

A Playwright script at 1440x900: open `/`, wait for `[data-live-home="ready"]`, count `.int-card:not([data-demo])`
and `[data-demos] .int-card[data-demo]`, click the first demo name, expect `/p/meranti-yard/design`, click
`[data-stage="planning"]`, expect `/p/meranti-yard/planning`, and record `pageerror` and console errors.

Linked folders (12 Dec): `node tools/e2e/live/linked-home-proof.cjs <linked folder path> <out dir> [link id]` against the
live app; it prints one JSON result per viewport (1440x900, 2040x936) and writes screenshots to the out dir.

## Open decisions


- **Scanner reads nested agent worktrees.** Milestonium's link counts files under `.claude/worktrees/…` (5,310 in Testing, about 30 duplicate task lists), because `IGNORE_DIRS` in `crates/spekin-server/src/linked.rs` does not skip `.claude`. Recommendation: add `.claude` (and `.worktrees`) to `IGNORE_DIRS`, then Refresh the link.
- **Undrawn small controls on S59.** Set status (a menu of Up, Slow, Down, Clear), Commit (an inline message box), Write a summary (a text box) and Relink (a path dialog) use existing classes; the board drew only their buttons. Recommendation: keep; draw them on S59 if they should look different.

- **Which suggested name comes first.** The rule asked for is package.json, Cargo.toml, git remote, then folder; for Milestonium that puts "yravgMilestone" (the remote) before "Milestonium" (the folder). Recommendation: keep the order; the folder name is one click away as a chip.

- **Draw the demo strip on S27.** Recommendation: add a "Demo projects" state to the S27 board so the harness covers it.
- **Demo edits are shared and not kept.** The sample lives in the Rust server's memory: anyone signed in sees
  the same demo, and a restart resets it. Recommendation: keep it that way (it is a demo).
- **Linked project screen.** "Open project" can only show the card in Linked folders today; the linked
  project's own screen (files by stage, tasks, git) needs a board (IMP-83).
- **Relink.** The already-linked message names Relink, which lives in PR #175 (not merged); no button yet.

## Not checked

The real macOS folder dialog through the browser (the API was checked live; the browser test answered the dialog so nothing opened on the owner's screen); a LaunchAgent showing the dialog in front of other windows; Choose in Finder from another device on the tailnet (the note says the dialog opens on the Mac). 
The tailnet address after sign-in (no sign-in available to the agent; without it the address answers 401 as it
should); phone and tablet widths of the demo strip and of Link a folder (`LiveMobileHome` shows neither); state 8 (no data folder) only in unit tests, because the live app always has SPEKIN_DATA; the other demo cards open
Meranti Yard, as in sample mode, because the sample draws only Meranti Yard's screens.
