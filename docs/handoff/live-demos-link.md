# Live site: demo projects back, and linking an existing folder (12 Dec 2026)

## Continue prompt

```
Repo yravg/Spekin. Read AGENTS.md, then docs/handoff/live-demos-link.md.
PR #178 (branch fix/live-demos-alongside-own, base main): the demo projects stay beside the owner's own
projects in live mode and open the Meranti Yard sample. PR #179 (branch docs/link-folder-wireframe, base main):
a wireframe for linking an existing folder, waiting for the owner's approval; nothing is built from it yet.
Next step: when #178 is merged, put the live checkout back on main (commands below). When the owner approves
#179, draw the board on the canvas (docs/design/spekin-canvas), add the card (IMP-83), then build it test first.
Checks that must pass: npm run gate (exit 0); the browser proof below (7 demo cards, 0 page errors).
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

## Open decisions

- **Draw the demo strip on S27.** Recommendation: add a "Demo projects" state to the S27 board so the harness covers it.
- **Demo edits are shared and not kept.** The sample lives in the Rust server's memory: anyone signed in sees
  the same demo, and a restart resets it. Recommendation: keep it that way (it is a demo).
- **Linked project screen.** "Open project" can only show the card in Linked folders today; the linked
  project's own screen (files by stage, tasks, git) needs a board (IMP-83).
- **Relink.** The already-linked message names Relink, which lives in PR #175 (not merged); no button yet.

## Not checked

The tailnet address after sign-in (no sign-in available to the agent; without it the address answers 401 as it
should); phone and tablet widths of the demo strip and of Link a folder (`LiveMobileHome` shows neither); state 8 (no data folder) only in unit tests, because the live app always has SPEKIN_DATA; the other demo cards open
Meranti Yard, as in sample mode, because the sample draws only Meranti Yard's screens.
