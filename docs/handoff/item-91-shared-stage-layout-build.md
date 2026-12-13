# Item 91 build: one shared stage layout for every Spekin project (S65-S72), draft PR

Enrico approved the 8 boards S65-S72 and every recommendation of [the drawing supplement](supplement-2026-12-13-shared-stage-layout.md) on 14 Dec 2026. This is the build. PR #192 **merged** (merge commit `fc2c6d6`, 14 Dec 2026) and **live** on https://spekin.tail314bf8.ts.net (bundle `index-BEThmkJC.js`).

## Continue prompt

```text
Repo yravg/Spekin, main (Item 91 merged in fc2c6d6 and live). Read AGENTS.md, then
docs/handoff/item-91-shared-stage-layout-build.md. Next step: none open for Item 91; take the open decisions
below to Enrico if he asks. For any change to the shared stage layout, work on a branch and keep these green:
npm run gate; cargo test --release; cargo clippy --release --all-targets -- -D warnings;
GATE=checked npm run harness (APP_URL of a dev server) = all checked states pass;
node tools/e2e/live/item91-stage-layout-proof.mjs <base url> <linked native project id> <link id> [png dir] [unlinked native id] = 0 failed.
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
- Shared yravg-extensions canvas check (57b593e), boards served by `tools/canvas/serve.mjs`, app on a dev server: lock 64 screens PASS; **canvas-states 222 PASS, 0 FAIL, 94 SKIP** (live-only, history S59/S60). The S58 board now places the screen chip before the source parts, as the app does.

## Preview

LaunchAgent `com.yravg.spekin.preview-item91` (`~/Library/LaunchAgents/`), worktree `../lancetfish-item91-preview` (detached at the branch head), data copy `~/.spekin-preview-item91`, web 5491, API 8891, tailnet `https://enricos-mac-mini.tail314bf8.ts.net:8491/`. Stop: `launchctl bootout gui/$(id -u)/com.yravg.spekin.preview-item91; tailscale serve --https=8491 off`.

## Aside bot comparison on :8491 (task c74ce29b7a77, 14 Dec)

Enrico took the three open decisions below as recommended (keep, later, keep). The preview was then made safe for the Aside bot:

- **Real data hidden.** The link `milestonium` and the native projects "Spekin", "HatchPOS", "Canvas fixes proof" were moved out of the preview data copy (backup next to it, `~/.spekin-preview-item91-hidden-2026-12-14/`, incl. `app.sqlite.bak`; restore = move back + restore the sqlite). `~/.spekin` is untouched. `GET /api/links` now lists only the two throwaway folders.
- **Throwaway data** (all under `~/.spekin-preview-item91/throwaway/`, fake git repos, branch `feature/booking-detail`, files for every stage: `planning/plan.md`, `docs/PRD.md`, `docs/SPEC.md`, `boards/*.html`, `design/boards/*.html`, `web/components/*.jsx`, `server/api/*.js`, `integrations/ci.yml`, `tests/*`, `deploy/Dockerfile`, `tasks.json`):
  - linked project `aside-linked-yard` ("Aside Linked Yard (test)"), `/l/aside-linked-yard`;
  - native project `91a51de0-0000-4000-8000-000000000091` ("Aside Native Yard (test)"), linked through the real S60 button (08 Deployment, "Link its folder", "Use Aside Native Yard folder (test)") to link `aside-native-yard`;
  - demo `meranti-yard` (sample, unchanged).
- **Accounts** (same pattern as :8494/:8495; files in `~/.spekin-preview-item91/aside/`, 0700): `aside-spekin@yraveragehub.io` re-added as Samples only, with a fresh one-time set-password link (`POST /api/people/setup`); `aside-spekin-write@yraveragehub.io` added as a full person on this preview only, its code behind the one-shot page `oneshot.mjs` (LaunchAgent `com.yravg.spekin.preview-item91-oneshot`, local 5492, tailnet 8492, 75 minutes: GET shows `#reveal`, POST shows `output#code` once, then 410; it turns 8492 off at expiry).
- **Bug found and fixed (6c4debc).** With a long folder path the path chip did not shrink, so linked and linked-native stage screens scrolled sideways at 390 (496 > 390). The chip's code now ends in an ellipsis. The earlier proof missed it because the milestonium path was shorter.
- **Proof at 6c4debc** (`item91-stage-layout-proof.mjs http://127.0.0.1:5491 91a51de0-0000-4000-8000-000000000091 aside-linked-yard`): **54 checks, 0 failed**, 0 page or console errors, 0 horizontal overflow at 1440x900 and 390x844. `npm run gate` exit 0 (707/707).
- **Gap noticed, not changed:** on a native project without a folder, the top-bar chip "No folder linked" opens Home's Link a folder dialog (a new linked project), not the S60 attach dialog of 08 Deployment. *Recommend:* make the chip open the S60 attach dialog.

## Aside review fixes (task 57f7f7569109, 14 Dec)

The Aside comparison of 6c4debc passed 45 of 48 pages (demo and linked passed; native failed). The bot's report and shots are kept locally, outside git (`~/Documents/AsideReviews/spekin-item91-2026-12-14/`). Every finding is fixed on this PR, rebased on main with #187, #191, #194 and #195 (head `748c6c8`):

| # | Finding | Fix |
| --- | --- | --- |
| 1 | Native had no Unlink | `native-stage.ts` gives a linked native project `onUnlink` (detach + remove the link record, as S60's Unlink); `FolderActions` asks first, the same confirm on native and linked (`role=alertdialog`, Unlink / Keep). |
| 2 | Native 02 and 03 opened the old views | Bare `/p/<id>/spec` and `/design` open the shared stage view (`LiveProjectShell` `sharedFirst`); the spec document (`?artifact=spec`), design frames (`?artifact=frames`), references, style, design system are tabs inside it (`StageHost` `views`), and each old view has a tab back to the stage part (`StagePartTab`). Native links to the spec document now use `?artifact=spec`. |
| 3 | Native 02 at 390 was the old phone screen | Spec uses the shared layout at 390; Planning (S61) and Design (T01) keep theirs. |
| 4 | Left column differed | Linked shows the About card in the chat slot with the chat disabled ("Chat comes when linked folders can run agents"); the Recent list is gone. Native shared views keep the stage chat. |
| 5 | Deployment wording | "No site address set", "No releases yet" on native and linked. |
| 6 | Samples refusal page | Comes from main (#191) after the rebase. |
| 7 | "No folder linked" chip | Opens 08 Deployment with the S60 attach dialog (`?link=1`), not Home's Link a folder. |

With #187 merged, the demo stage view (default on 04, 06, 08) drew Meranti's words; it now maps them through each demo's own vocab (`useLocalize`), and the demo stage bar keeps the stage view.

Proof (`item91-stage-layout-proof.mjs`, 5th argument an unlinked native project): **108 checks, 0 failed** at 748c6c8 on :8491. It now also checks the shared stage view on every stage, Unlink and its confirm (Keep only), a stage-bar walk for every type and stage, native Spec at 390, the left column (chat with About, before the work), and the S60 chip. `npm run gate` exit 0 (1630 tests), state gate 223/223 (S64:applying failed once under load, then passed twice on its own). No Rust change.

Preview :8491 data kept. Added the native project `91a51de0-0000-4000-8000-000000000092` ("Aside Native No Folder (test)", no folder) for the chip check. The Aside links were spent, so a fresh set-password link and a fresh one-shot code page were made; the URLs are given to the coordinator only, never committed.

## Shipped (task b17ad116e03e, 14 Dec)

The Aside re-test of 6fd2e95 passed all 48 cells and all 7 fixes. Two small fixes followed (`74d682d`):
- Native 08 Deployment's tabs read **Releases | Deployment | Files**. Before, two tabs were both named Deployment.
- The Deployment status card shows the folder path on one line with an ellipsis, the whole path as a tooltip, and the branch under it. Before, the path wrapped over 4 to 5 lines.

The proof checks that every stage's view tabs have their own names, and checks the native path cell.

Gates and CI:
- Gate: `npm run gate` exit 0 (1630 tests); `cargo test --release` 939 passed; clippy `-D warnings` exit 0.
- State gate: 223/223.
- CI: web, rust, state-gate all success on 74d682d.

PR #192 was marked ready and merged with a merge commit, **`fc2c6d6`**. It was deployed with `tools/app/deploy-live.sh` from the live checkout: `live at fc2c6d6: HTTP 200`.

Live proof on https://spekin.tail314bf8.ts.net (bundle `assets/index-BEThmkJC.js` HTTP 200), 1440x900 and 390x844, scrollbars shown:
- **Throwaway data:** demo `meranti-yard`, a native project linked to a throwaway folder, a throwaway linked folder, and an unlinked native for the S60 chip. Result: **112 checks, 0 failed**, 0 page or console errors, 0 horizontal overflow.
- **milestonium:** opened read-only (`PROOF_READONLY_LINK=1`: no Unlink, Organise, Refresh, commit or push pressed), with the same demo and native. Result: **108 checks, 0 failed**.
  - Its folder is unchanged: same HEAD, same `git status`.
  - Spekin's own record `~/.spekin/links/milestonium.json` changed only through the S60 live-site check that runs whenever 08 Deployment opens (`hosting.last_checked`, status, response ms).
- **Sign-in:** a temporary full person (`proof-item91@example.invalid`) signed in through the tailnet gate (`PROOF_EMAIL`, `PROOF_CODE_FILE`).
- **Cleanup:** the temporary person, both throwaway links, both native projects (store entries and OD rows) and the throwaway folders (`~/.spekin-proof-item91`) were removed afterwards. The live API then lists only `milestonium` and no `91a51de0…` project.

The :8491 preview stays up (74d682d, same app code as the merge) with its Aside data and accounts.

## Open decisions (recommendation first)

1. **Phone screens of a native project's Planning, Specification and Design.** They keep their approved phone drawings (S61 tabs, T01 Design), as the demo's own artifact screens do; the S65-S72 stage screens use the shared layout at every width. *Recommend:* keep, until those phone boards are redrawn in the shared layout.
2. **Linked folders have no chat.** The left column of a linked stage holds About, Recent and All projects. *Recommend:* add the stage chat when linked folders can run agents.
3. **Status bar.** Shown on the stage screens (inside the work card), not on the demo's artifact screens. *Recommend:* keep.

## Not checked

- Dark theme; tablet width (only 1440 and 390).
- Signing in as the two Aside accounts was not tried by this agent (it would spend the links); the Aside bot used them on 14 Dec and its report has the samples refusal as PASS. The #191 refusal page itself was not re-checked as a samples person.
- The demo's Planning, Specification, Design, Backend and Testing still open their own artifact screens from a bare link (approved boards); from a stage screen the stage bar keeps the stage screen.
