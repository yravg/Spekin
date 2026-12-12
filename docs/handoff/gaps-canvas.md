# Gaps canvas (24 Nov 2026)

**Approved 24 Nov 2026 (owner).** IMP-53 moved the boards into the main canvas (docs/design/spekin-canvas/project/, 28 boards, 160 states). Build cards IMP-54 to IMP-67 are in docs/handoff/implementation.md; Neon 4 workers N1-N7 build them (prompts tools/workers/prompt-ui-N*.txt, live page tools/live/team.json).

## Continue prompt

> Repo yravg/Spekin, branch main. Read AGENTS.md, then this file, then docs/design/spekin-canvas/gaps-plan.mjs.
> The gaps canvas draws the 38 PRD requirements that IMP-52 classified as "gap" (docs/handoff/req-map-2026-11-24.md).
> Next step: owner review of the 13 boards; answer the open questions below; then cut build cards (IMP-53 and up) per board.
> Checks: `cd docs/design/spekin-canvas && node build-gaps.mjs` prints "13/13 boards" and no FAIL; `node build.mjs` still builds the main canvas unchanged.

## Status

| Item | State | Evidence |
|---|---|---|
| Plan: 29 gaps on 13 boards, 9 rules on G00 | done | gaps-plan.mjs; build fails if a gap is unplaced or placed twice |
| Boards S02 S04 S05 S06 (group A) | done | boards-gap-a.mjs, 22 states, F401-F439 |
| Boards S07 S14 S19 (group B) | done | boards-gap-b.mjs, 17 states, F441-F469 |
| Boards S15 S16 S21 (group C) | done | boards-gap-c.mjs, 17 states, F471-F499 |
| Boards S18 S20 S25 (group D) | done | boards-gap-d.mjs, 17 states, F501-F529 |
| Lint (spec-to-canvas lint_boards --after-only) | 13/13 pass | |
| Slop scan (tastemaker-guard) | 0 errors | |
| Render (render.mjs, SPK_OUT=gaps/project) | 13/13 ok | heights.json |
| Published | done | owner view: https://claude.ai/artifact/PbMaGNdKCmfX2nDhPCBNoz |

## Where the real source is

The claude.ai canvas is an owner view only. The source is the generator in docs/design/spekin-canvas/:
gaps-plan.mjs, build-gaps.mjs, boards-gap-*.mjs, css/gap-*.css, sample/parts/gap-*.mjs. Built boards: gaps/project/*.dc.html.
View locally: open gaps/offline/index.html (needs project/ref/ images, which are private and kept out of git; copy them from
the main checkout's docs/design/spekin-canvas/project/ref/).
Publish build: `SPK_PUBLISH=1 SPK_BLOBS=blobs-gaps.json node build-gaps.mjs` writes publish-gaps/project (gitignored);
blobs-gaps.json holds the canvas's own upload ids (stylesheet and 6 reference images). If the stylesheet changes, upload it
again to the canvas and update the id.

## Owner decisions (24 Nov 2026)

1. The 27 "later" rows are **deferred**: tools/live/parity-export.mjs shows them as "dropped" with the PRD reason and
   leaves them out of the score (score 92.4 -> 94.8).
2. S21: **block** "Setujui kanvas" while a UI part has no component; a GAP register entry unblocks it. Build cards for
   S21 must implement the block; the board's open-question note is answered by this line.
3. S02: **keep** the marked sample legal text and the routes /masuk /syarat /privasi on the board; real legal text and
   route names are confirmed before S02 is built (PRD AC-43).

## Still open (owner)

- Install-line format on ticket prompts (S16).
- Q-10 hand-off transport and Q-11 where the canvas tool lives (PRD open questions).

## Known gaps in this work

- Component slugs on S15, S16 and S21 (blocks/data-table, components/side-drawer, blocks/kpi-row) are sample values, not checked against the yravg UI register.
- Sample ticket ids (T-231 to T-233) on S18 are placeholders.

## Shared canvas check (12 Dec 2026, branch gap-shared-check-fixes, stacked on gap-canvas-check / PR #184)

Shared check: yravg/yravg-extensions `js/canvas/check.mjs` at 4fa0285, run from a sibling checkout, with the boards on
5180 (`PORT=5180 node tools/canvas/serve.mjs`) and the sample app on 5181 (`SPK_WEB_PORT=5181 npm run dev`):
`BOARDS_URL=http://127.0.0.1:5180/ PLAYWRIGHT_MODULE=node_modules/playwright/index.mjs node ../yravg-extensions/js/canvas/check.mjs http://127.0.0.1:5181/ --config canvas-check.config.mjs`

| Run | board-diff | Notes |
|---|---|---|
| before (config 830e38e) | 146 PASS / 17 FAIL | 9 deep-link-only states, S31 x6 word order, S37 matrix/fail 1.04%/1.01% pixels |
| after this branch | 163 PASS / 0 FAIL, lock PASS | 83 live-only states skipped; own state gate 163/163 |

Fixes: click paths in tools/harness/paths (S02 S04 S16 S21 S27 T01) start from one link and then click, backed by app
changes so those clicks really navigate (Start and Create go to /new/interview, a sample sign-in goes to /welcome,
both S21 buttons on the ticket board open the canvas step); tests in apps/web/src/click-paths.test.tsx.
S31: the frames world comes before the rail and zoom, the takes viewer and kept toast after them, and the compare
panes both carry the region numbers (board order). S37: suggestion chips sit after the answer, not inside it.
Known shared-tool behaviour, not a Spekin bug: the check hides board `.latertag` with visibility:hidden, so a "later"
button on a board keeps the tag's width (S37 Share); it stays under the 1% pixel bar.
Not built: S58 (board only, PR #185, waits for the owner).

## S58 built (13 Dec 2026, owner approved; pushed to main)

Number-only screen chip and favourite star in the project bar of every project screen, Cmd/Ctrl+K with Shift+Enter
opening a Floating window, window controls (move, resize, minimise to the dock, maximise, dock right, close), and
`r=<front window>` in the link (a reload reopens it; closing gives the page its own number back).

- App: apps/web/src/workspace/{wins.ts, win-store.ts, ScreenChip.tsx, FloatingWindows.tsx}; Palette.tsx (shared
  favourites, Shift+Enter, palette and windows rendered inside .sp-app as the board draws them); TopBar.tsx and
  LiveProjectShell.tsx show the chip. wins.ts is a typed port of yravg-extensions js/canvas/wins.js (57b593e): the
  extensions are not a package dependency of Spekin, so replace the file with the import when they are.
- Boards: kit.mjs top() leaves a mark after the project name and board() draws each board's own chip there (T02 shows
  the screen it draws: S30, S32, S34). The S58 palette state is drawn from the real registry (screens.ts), so it lists
  what the app lists. css/workspace.css: query row and footer keep their size; input style for the drawn query.
- Click paths: tools/harness/paths/S58.json (`screen: S05`); new step `clickIf` (click only when present) in
  state-gate.mjs and canvas-check/replay.mjs, because one board's states share a browser context.
- Proof: `node tools/e2e/s58.mjs [base] [page]` (chip, star, palette, drag, resize, max, dock, dock bar, reload,
  close; 0 page errors; 1440x900 and 2040x936). Own state gate 169/169; shared check at 4fa0285: 169 PASS / 0 FAIL.
