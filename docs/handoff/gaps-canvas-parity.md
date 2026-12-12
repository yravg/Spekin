# Gaps canvas: parity with the live app (audit, 12 Dec 2026)

## Continue prompt

```
Repo yravg/Spekin, branch yravg/gaps-canvas (base main). Read AGENTS.md, then this file, then
docs/design/gaps-canvas/README.md. The boards are in docs/design/gaps-canvas/v1797073830 (published snapshot) and
docs/design/spekin-canvas/project (the build the state gate compares against).
State (12 Dec, evening): audit done; PRs open, all CI green, none merged: #180 (this audit), #182 (S04 live),
#183 (Cmd/Ctrl+K palette, registry, lock, r=; contains #182), #184 (shared canvas-check config; stacked on #183).
Merge order: #182, #183, then #184 and #185 (both stacked on #183). Waiting on: the owner's approval of board S58 (#185; view offline/S58-screen-chip-windows.html), and the fixes for the 17 shared-check failures (all Spekin-side; see #184).
Next step: after the owner approves S58, build it (PR D2b). Shared check (yravg-extensions 4fa0285), from the repo root:
npm run canvas:serve & BOARDS_URL=http://127.0.0.1:5180/ PLAYWRIGHT_MODULE=node_modules/playwright/index.mjs node ../yravg-extensions/js/canvas/check.mjs http://127.0.0.1:5181/ --config canvas-check.config.mjs
Checks that must pass: npm run gate; APP_URL=<app> npm run harness -- S04 (6/6); the browser run in "How to check".
```

## What was audited

- **Boards:** the 15 files of the gaps canvas (owner view https://claude.ai/artifact/PbMaGNdKCmfX2nDhPCBNoz, copy in
  `docs/design/gaps-canvas/`). `Main` is the cover and `G00` is the checklist (one row per PRD gap requirement and
  the board that answers it), so neither is a screen. The 13 screen boards are S02, S04, S05, S06, S07, S14, S15,
  S16, S18, S19, S20, S21 and S25, with 73 drawn states.
- **G00 as the checklist:** every G00 row names its board. The rows were built as cards IMP-54 to IMP-67 (PRs #71 to
  #84, merged 28 Nov, `docs/handoff/gaps-canvas.md`). So a board that passes the state gate covers its G00 rows.
- **The state gate** (`tools/harness/state-gate.mjs`, the canvas-to-app rule) passes a state only when it is reached
  by the recorded click path (`tools/harness/paths/<board>.json`), the visible text equals the board's in the same
  order, the 1440 x 900 pixel difference is 1 % or less, and there is no `data-todo` stand-in or extra
  `data-later` control.
- **Two apps:** main at `421ff04` in sample mode (`SPK_WEB_PORT=5181 npm run dev`), and the live app
  (`http://127.0.0.1:5173`, `VITE_SPK_DATA=api`, Rust server on :8787), which during the audit moved to
  `779bc6f` (live-demos-link: "demo projects stay beside your own in live mode and open the sample").

## Result per board

"Live" is the live app at `779bc6f` (what https://spekin.tail314bf8.ts.net/ serves). Before that commit only S02
was reachable live: every Meranti Yard link answered "Not a project on this computer".

| Board | States | Sample mode (main `421ff04`) | Live app (`779bc6f`) | Max pixel diff | Owner's own project (HatchPOS) | Cmd/Ctrl+K |
|---|---|---|---|---|---|---|
| S02 Sign-in and legal | signin code wrong google terms privacy | built as drawn 6/6 | built as drawn 6/6 | 0 % | n/a (not in a project) | not reachable |
| S04 Interview | ask skip ground why cukup twelve | built as drawn 6/6 | **partly 1/6**: `ground` passes; ask, skip, why, cukup, twelve are on `/new/interview`, which is `sampleOnly` and sends live mode home (`apps/web/src/routes.tsx:74` at `779bc6f`) | 0 % | live Planning chat instead (`LivePlanningScreen`) | not reachable |
| S05 Decision log | log entry kit open empty | built as drawn 5/5 | built as drawn 5/5 | 0.01 % | **missing**: `?artifact=decisions` shows the live Planning chat | not reachable |
| S06 Pitch | proposal accepted guard breakdown made | built as drawn 5/5 | built as drawn 5/5 | 0.07 % | **missing** (same) | not reachable |
| S07 Spec depth | simple detailed expert deeper principles impact | built as drawn 6/6 | built as drawn 6/6 | 0.01 % | **missing**: `/spec` shows the live Planning chat | not reachable |
| S14 Design system | kit tokens gap register reuse policy | built as drawn 6/6 | built as drawn 6/6 | 0.06 % | **missing**: `/design/system` shows the live Design chat (DESIGN.md) | not reachable |
| S15 Ticket board | ladder comp graph stages locked empty | built as drawn 6/6 | built as drawn 6/6 | 0.01 % | **missing** | not reachable |
| S16 Ticket detail | detail copied pulled nocomp stale | built as drawn 5/5 | built as drawn 5/5 | 0.01 % | **missing** | not reachable |
| S18 Review report | report none split risk prop | built as drawn 5/5 | built as drawn 5/5 | 0.07 % | **missing**: `/testing/report` says "Nothing here yet" | not reachable |
| S19 ADRs and glossary | glossary adrs propose contradiction stale | built as drawn 5/5 | built as drawn 5/5 | 0.01 % | **missing**: `/spec/records` shows the live Planning chat | not reachable |
| S20 Agent inbox | list steer approve done cap empty | built as drawn 6/6 | built as drawn 6/6 | 0.01 % | **missing** | not reachable |
| S21 Canvas step | grid detail sandbox untrusted approve approved | built as drawn 6/6 | built as drawn 6/6 | 0.01 % | **missing**: live Design chat | not reachable |
| S25 Export | md yb left build done back | built as drawn 6/6 | built as drawn 6/6 | 0.01 % | **partly**: `/spec/export` shows the live export (`LiveExportScreen`), not the drawn S25 states | not reachable |
| **Total** | 73 | **73/73** | **68/73** | ≤ 0.07 % | 0 of 12 as drawn | **0 of 13** |

Evidence: `npm run harness -- <board>` with `APP_URL=http://127.0.0.1:5181` (sample) and `APP_URL=http://127.0.0.1:5173`
(live), 12 Dec, all exit 0 except live S04 (exit 1, "not reached: waitForSelector timeout" on the 5 `/new/interview`
states). 0 page errors in the probe runs. Reports are written to `tools/harness/out/` (git-ignored).

## Cmd/Ctrl+K and the board standard today

| Rule (Milestonium / yravg board standard) | Spekin today | Evidence |
|---|---|---|
| Cmd+K (macOS) / Ctrl+K (elsewhere) opens a command palette from any page | **missing**. Only sample-mode S27 Projects home opens a switch-project palette (F128); live Home has no palette | `apps/web/src/projects/ProjectsHome.tsx:476`, `LiveProjectsHome.tsx:13` ("switch palette ... left out") |
| The project bar's `⌘K` hint does something | **dead hint**: `TopBar` draws `⌘K` on every project screen and no key handler is attached there (house rule 3) | `apps/web/src/shell/TopBar.tsx:37` |
| Permanent screen number per board, lock file and lock test | **partly**: boards carry permanent ids (S02 to S57, T01, T02) and screens set `data-screen="S.."`, but there is no registry, no lock file, no lock test | `docs/design/spekin-canvas/canvas-states.json`; `grep data-screen apps/web/src` |
| Screen number in the window title, favourite star, floating window, `r=<number>` reload link | **missing** (no workspace or window system in Spekin) | no `favourite` / `r=` code in `apps/web/src` |
| Spec-to-canvas manifest and one shared demo project | **done**: `canvas-states.json` (45 boards) and the Meranti Yard sample | `docs/design/spekin-canvas/canvas-states.json`, `fixtures/` |
| State check (reached by clicks, same text, ≤ 1 % pixels, no "not built yet") | **done** as Spekin's own harness; the shared yravg tool is not published yet | `tools/harness/state-gate.mjs` |

The shared tools (screen registry and lock check, palette entry builder, state check, board pixel/text diff) are being
written in yravg/yravg-extensions, branch `yravg/canvas-board-standard`. On 12 Dec that branch is not on GitHub
(`git ls-remote` shows only `main` and `docs/ui-parts`), and `main` has no palette code. Until it lands, the
reference is Milestonium `main`: `app/src/lib/palette.js` (rank, groups: exact number, Recent 8, Favourites,
Windows, Items, Commands, Projects, Settings), `app/src/ui/Palette.jsx`, `app/src/workspace/screens.js` +
`screens.lock.json` + `tools/app-screens.test.mjs`.

## Status of the work (12 Dec, evening)

| PR | Branch | Covers | State | Evidence |
|---|---|---|---|---|
| #180 | yravg/gaps-canvas | board snapshot, this audit | done, CI green | check:rules ok |
| #182 | gap-s04-live | S04 `/new/interview` in live mode | done, CI green | unit 3 new tests; gate exit 0; harness S04 6/6 against a live-mode app (was 1/6); 0 page errors |
| #183 | gap-cmdk-palette | Command palette (Cmd/Ctrl+K), screen registry `apps/web/src/workspace/screens.ts`, lock + lock test, `r=<number>` | done, CI green | gate exit 0 (vitest 605); harness all boards 163/163; `tools/e2e/palette.mjs` sample 29/29 at 1440 and 390, live 38/38 at both, 0 page errors |
| #184 | gap-canvas-check | `canvas-check.config.mjs` (boardInset 0, frames T01/T02, startUrls), scenes from the harness paths | done, part open, CI pending | shared check at yravg-extensions `4fa0285`: lock PASS, 146 PASS / 17 FAIL / 83 SKIP. All 17 are Spekin-side: 9 deep-link-only click paths (no input), S31 `20%` zoom label in a different DOM order (6), S37 matrix/fail 1.04/1.01 % pixels (Spekin gate: 0.69/0.64 %) |
| #185 | gap-s58-board | board S58 "Screen chip, favourite star and floating window" (owner chose (a): draw first), 6 states, F619 to F625; registry and lock take S58 (after: true, not openable) | done, CI green; **waiting for owner approval before any build** | gate exit 0; render ok; state gate 163/163; single file `docs/design/spekin-canvas/offline/S58-screen-chip-windows.html` (0 errors, 0 requests) |
| D2b | not started | build S58 in the app (chip, star, floating windows, dock), on the shared wins.js / link.js rules | open, blocked on approval | |

Known, not from this work: S02 sign-in is 568 px wide at 390 px (main `219448f`, live site too); `tools/e2e/palette.mjs` lists it as known.

## Overlaps with other work

- **live-demos-link** (`fix/live-demos-alongside-own`, `779bc6f`) is what makes S05 to S25 reachable live. This audit
  does not redo it. Its routes still keep `/new/interview` sample-only, so S04 stays partly built live; fixing that
  touches the same `routes.tsx`, so it waits for that branch to merge (open decision 1).
- **linked-deployed** (PRs #169 to #175 into `feat/import-existing-project`): no overlap found; none of the gap boards
  touch the link or release panels.

## Open decisions (owner)

1. **S04 in live mode.** Recommendation: in live mode `/new/interview` opens the sample interview (Meranti Yard
   data), the same as the other demo screens, and the live "New project" flow stays as it is. One small PR after
   live-demos-link merges. Result: 73/73 live.
2. **The gap screens on the owner's own projects** (column "HatchPOS"). The drawn screens run on the sample only; a
   real project shows the live Planning or Design chat instead. Making S05, S06, S07, S14, S15, S16, S18, S19, S20,
   S21 and S25 read a real project's planning files is a new build per board (Rust readers for the decision log,
   pitch, tickets, records and review, plus live screens). Recommendation: not part of this pass; cut one card per
   board after the palette, starting with S05 and S06 (the live planning run already writes a decision log and a
   pitch).
3. **Screen numbers.** Recommendation: the registry uses the boards' existing ids (S02 to S57, T01, T02) as the
   permanent numbers; `Main`, `G00` and `F00` are not screens. New screens take S58 and up.
4. **Windows, star and `r=`.** Spekin has no window system. Recommendation: the palette PR adds the registry, lock
   test, palette and `r=<number>` reload; numbered tabs, floating windows and the favourite star come with the
   shared workspace tools when yravg-extensions publishes them, as a second PR.

## Plan (after the owner answers)

| PR | Covers | Depends on |
|---|---|---|
| A (this branch) | board snapshot `docs/design/gaps-canvas/`, this audit | none |
| B | S04 live: `/new/interview` in live mode, harness 6/6 against the live app | live-demos-link merged |
| C | Cmd/Ctrl+K palette from every page, screen registry, lock file and lock test, `r=` reload, the `⌘K` hint works | yravg-extensions `yravg/canvas-board-standard` merged (or Milestonium as reference if the owner says go) |
| D | numbered tabs, floating windows, favourite star | shared workspace tools |

## How to check

```sh
npm ci
SPK_WEB_PORT=5181 npm run dev &                       # sample mode
for b in S02 S04 S05 S06 S07 S14 S15 S16 S18 S19 S20 S21 S25; do APP_URL=http://127.0.0.1:5181 npm run harness -- $b; done
for b in S02 S04 S05 S06 S07 S14 S15 S16 S18 S19 S20 S21 S25; do APP_URL=http://127.0.0.1:5173 npm run harness -- $b; done  # live
node docs/design/gaps-canvas/serve.mjs                # the boards, http://127.0.0.1:5182/
```

## Not checked

- 390 px and 1024 px widths for the live runs (the harness runs at 1440 x 900 only).
- The public URL https://spekin.tail314bf8.ts.net/ itself; the audit used 127.0.0.1:5173, which it serves.
- The live S25 export against the drawn S25 states on a real project (only the sample path is in the harness).
