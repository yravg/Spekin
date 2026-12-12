# Live site: demo projects back, and linking an existing folder (12 Dec 2026)

## Continue prompt

```
Repo yravg/Spekin, branch main (owner rule 12 Dec: push to main, never force; npm run gate before each push;
then put the live checkout on main and restart it, commands below). Read AGENTS.md, then this file.
Done on main: linked cards with stage dots and "n of 8 ready", linked folders in Recent, Choose in Finder and
suggested names in Link a folder (0e2fb85, 1d92218); feat/import-existing-project merged (cdf888c).
Waiting: board S59 (linked project screen) on branch s59-linked-project, drawn on top of gap-s58-board (#185).
Next step: when #185 is on main, rebase s59-linked-project onto main (only unpushed commits), rerun
npm run canvas:build, single.mjs S59, canvas:states, sync:design and the gate, push to main. When Enrico approves
S59, build it test first (route /l/:link, F626 to F635), make the linked card's thumb and name and its Recent
entry open it, flip S59 to openable in apps/web/src/workspace/screens.ts.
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
| Open a linked project | done, part open | no existing screen fits (`LiveProjectShell` opens engine projects via `projects.open`); board S59 drawn, 5 states, F626-F635: `docs/design/spekin-canvas/project/S59-linked-project.dc.html`, offline `docs/design/spekin-canvas/offline/S59-linked-project.html`, branch `s59-linked-project` (`97ad5ff`). Not built: waits for Enrico. Until then the card's thumb is `data-later` |
| Live checkout on `1d92218` | done | `launchctl kickstart -k gui/$(id -u)/com.yravg.spekin.app`; web 200; `GET /api/folders/pick` → available; suggest-name for Milestonium → yravgMilestone (git remote), Milestonium (folder) |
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

- **S59 linked project screen.** Approve the board (recommendation: approve as drawn; build Stages, A file and Folder not found first, then Deployment and Push).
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
