# Item 91 build: one shared stage layout for every Spekin project (S65-S72), draft PR

Enrico approved the 8 boards S65-S72 and every recommendation of [the drawing supplement](supplement-2026-12-13-shared-stage-layout.md) on 14 Dec 2026. This is the build. Branch `yravg/item-91-shared-stage`, draft PR (see AGENTS.md for its number), **not merged, not deployed**.

## Continue prompt

```text
Repo yravg/Spekin, branch yravg/item-91-shared-stage (draft PR, Item 91). Read AGENTS.md, then
docs/handoff/item-91-shared-stage-layout-build.md. Next step: wait for Enrico's review of the draft PR; fix
what he or CI asks; do not merge or deploy without him. Rebase on main before every push. Checks that must pass:
npm run gate; cargo test --release; cargo clippy --release --all-targets -- -D warnings;
GATE=checked npm run harness (APP_URL of a dev server) = all checked states pass;
node tools/e2e/live/item91-stage-layout-proof.mjs <base url> <native project id> <link id> = 0 failed.
After any change to the stage layout: APP_URL=<dev url> node tools/canvas/capture-stage-layout.mjs,
then npm run canvas:build && npm run canvas:states && npm run sync:design && node tools/canvas-check/gen-scenes.mjs.
```

## What was built

| Part | Where | Status |
| --- | --- | --- |
| One `StageLayout` (frame + context) extracted from the S35 demo shell | `apps/web/src/stage-layout/StageLayout.tsx` | done |
| Demo adapter | `apps/web/src/shell/ProjectShell.tsx` (stage screen `?view=stage`; 04, 06, 08 open it by default) | done |
| Native adapters | `apps/web/src/stages/RealSampleShell.tsx` (sample Meranti Live), `apps/web/src/shell/LiveProjectShell.tsx` (live), data `stage-layout/native-stage.ts` | done |
| Linked adapter | `apps/web/src/linked/LinkedProjectScreen.tsx` (shell part replaced; loaders, push, relink, deploy actions kept) | done |
| F715 Files tab (folder Explorer; native: engine files until S60 Link) | `stage-layout/FilesTab.tsx`, `StageMain.tsx`, `StageParts.tsx` `FilesExplorer` | done |
| F716 document viewer | `StageParts.tsx` `DocViewer`, `useStageDoc.ts` | done |
| F717 path + branch chips, F721 source badge, F722 Refresh / Unlink | `stage-layout/SourceParts.tsx`; board: `kit.mjs` `sourceParts()`, `folderActs()` | done |
| F718 one Readiness inspector, F719 Tasks card (tasks.json / ledger tickets as contracts / S15 sample tickets), F720 About this stage | `stage-layout/StageMain.tsx`, `StageParts.tsx` `TasksCard` | done |
| F723-F734 per-stage parts (Plans, Interview, Spec files, Boards, Contracts, Modules, Check runs, Test files, Deploy cards) | `StageParts.tsx` (`PlansPart`, `SpecPart`, `BoardsPart`, `ModulesPart`), `StageWorkspace.tsx`, `StageHost.tsx` | done |
| Retired: `LinkedPlanningView`, `LinkedSpecView`, `LinkedDesignView`, `LinkedBuildStageView`, `LinkedFilesExplorer`, `LinkedFileViewer`, `LinkedTasksCards` (moved and renamed into the shared parts), the linked shell (own header, stage bar, rail, inspector), the linked Deployment branch outside the tabs, LiveProjectShell's empty-stage `sp-work` + inspector, the duplicate Tasks cards inside the stage parts | see above | done |
| Organise tab (S64) inside the shared layout | `LinkedProjectScreen.tsx` (`StageMain replaceWork`) | done |
| Phone width (390 x 844) | `docs/design/spekin-canvas/css/stage-layout.css` | done: 0 overflow on every stage screen |
| Screens: S65-S72 open (`screens.ts`); S35, S59, S60 keep their numbers as history | `apps/web/src/workspace/screens.ts`, `tools/harness/history.json` | done |

**Feature ids changed from the drawing.** The frames used F680-F699; while they waited, main gave F680, F683 and F684 to item 92 and PR #187 took F713-F714. Item 91 uses **F715-F734** in the same order (F680 -> F715 ... F699 -> F734). The frame generator `docs/design/shared-stage-layout/stages.mjs` still shows the old numbers.

## Boards and the state gate (coordinator decision, 14 Dec)

- The source badge and branch chip are in the shared board part `kit.mjs top()`, and the Files tab in `kit.mjs tabs()`. All demo boards were regenerated from them; the app matches them (state gate). Re-baselined boards: S05 S06 S07 S14 S15 S16 S18 S19 S20 S21 S25 S28 S29 S30 S31 S32 S33 S34 S35 S36 S37 S38 S40 S41 S58 S60 S63 T02. Small hand edits (one line each, not redraws): S36 (`boards-models.mjs` builds its own header) and S60 / S63 (`boards-real.mjs` passes the native source).
- S65-S72 (demo, native, linked, files states) and S64 (redrawn inside the shared layout) are captured from the running sample app by `tools/canvas/capture-stage-layout.mjs` into `docs/design/spekin-canvas/stage-layout/captures.json`; `boards-stage-layout.mjs` and `boards-organiser.mjs` build the boards from it. The approved design is the 8 Spekin frames; these boards record what was built, so the gate holds later changes.
- S59 and S60 states are skipped as history (`tools/harness/history.json`, read by `state-gate.mjs` and `canvas-check.config.mjs`).
- Before / after of the demo top bar (S35): `docs/handoff/assets/item-91/S35-design-before.png`, `S35-design-after.png`.

## Evidence (14 Dec 2026, head of the branch)

- `npm run gate`: exit 0 (rules ok, design in sync, 61 boards pass the board lint, vitest 707/707, build, Rust check, contracts current).
- `cargo test --release`: exit 0. `cargo clippy --release --all-targets -- -D warnings`: exit 0.
- State gate `GATE=checked`: **222/222 states pass**; 11 history (S59, S60) and 83 live-only states skipped.
- Browser proof `tools/e2e/live/item91-stage-layout-proof.mjs` on the preview (api mode, own data copy), scrollbars shown, 1440x900 and 390x844: demo Meranti Yard, native project "Spekin", linked `/l/milestonium` (read-only; nothing clicked that writes): **54 checks, 0 failed** (8 stages x 3 types x 2 sizes + the viewer per type and size), 0 page or console errors, 0 horizontal overflow.
- Shared yravg-extensions canvas check (57b593e) before the last scene regeneration: lock PASS; 182 PASS, 49 FAIL, 83 SKIP. The FAILs were S59/S60 (now skipped as history), S65-S72 (no scenes yet; now generated), six S58 states (0.13 % pixels: the board's screen chip is a few px wider than the app's, so the badge sits shifted) and S07:impact (a click timed out; the same path passes in a direct run and in the harness). Not re-run after the fixes.

## Preview

LaunchAgent `com.yravg.spekin.preview-item91` (`~/Library/LaunchAgents/`), worktree `../lancetfish-item91-preview` (detached at the branch head), data copy `~/.spekin-preview-item91`, web 5491, API 8891, tailnet `https://enricos-mac-mini.tail314bf8.ts.net:8491/`. Stop: `launchctl bootout gui/$(id -u)/com.yravg.spekin.preview-item91; tailscale serve --https=8491 off`.

## Open decisions (recommendation first)

1. **Phone screens of a native project's Planning, Specification and Design.** They keep their approved phone drawings (S61 tabs, T01 Design), as the demo's own artifact screens do; the S65-S72 stage screens use the shared layout at every width. *Recommend:* keep, until those phone boards are redrawn in the shared layout.
2. **Linked folders have no chat.** The left column of a linked stage holds About, Recent and All projects. *Recommend:* add the stage chat when linked folders can run agents.
3. **Status bar.** Shown on the stage screens (inside the work card), not on the demo's artifact screens. *Recommend:* keep.

## Not checked

- Dark theme; tablet width (only 1440 and 390).
- The shared canvas check was not re-run after the scene regeneration and the history skip.
- A native project linked to a folder (S60 Link) was not proven in the browser: the path is code-reviewed and unit-typed only (`useNativeStageData`).
