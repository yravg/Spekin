# Demo cards open their own project (13 Dec 2026, bug from Enrico via Aside)

## Continue prompt

```
Repo yravg/Spekin, branch yravg/fix-demo-cards-open (draft PR, do not merge without the owner).
Read AGENTS.md, then this file. Next step: owner review of the draft PR; then the lead merges.
Checks that must pass: npm run gate; APP_URL=<dev url> npm run harness (S35 must stay 4/4);
the 7-card browser proof below at 1440x900.
```

## The bug

Every demo card opened Meranti Yard. Example: on the live site, Open Kenari Fleet landed on `/p/meranti-yard/design`.
On 12 Dec the owner approved "all demo projects stay, interactive, next to his own" (PR #178). Sending every demo id to
Meranti Yard was a shortcut taken in that PR. It was not the owner's rule. The redirect was in three places:
`LiveProjectsHome.tsx` (onOpen), `ProjectsHome.tsx` (openProject) and `routes.tsx` (demoElsewhere).

## The fix (option B)

| Part | Status | Where |
|---|---|---|
| Each demo card opens `/p/<id>/design` (live and sample home) | done | `apps/web/src/projects/LiveProjectsHome.tsx`, `ProjectsHome.tsx` |
| Router no longer sends demo ids to Meranti Yard. Only the new-project slug `lontar-notices`, which has no data, still goes there | done | `apps/web/src/routes.tsx` |
| In live mode a demo id is not a "live project", so the server is never asked | done | `apps/web/src/shell/LiveProjectShell.tsx` `isLiveProject` |
| Own sample data per demo: PROJECT, STAGES, USAGE and the Design board (frames, mini dashboard, chat, requirement cards, inspector) | done | `docs/design/spekin-canvas/sample/parts/demos.mjs` (`DEMO_PROJECTS`), types in `packages/sample/index.d.ts`, fixtures `fixtures/demos/<id>.json` (written by `npm run sync:fixtures`) |
| Same S35 layout for every demo; only the data differs | done | `apps/web/src/shell/demo-design.tsx` (context, Meranti's default = the board's own text), `DesignWorkArea.tsx`, `MiniDashboard.tsx` |
| Live "Demo" badge on every demo project's pages | done | `apps/web/src/workspace/DemoBadge.tsx` |
| Samples-only scope (item 92) covers all 7 demo ids from one list: `SAMPLE_PROJECT_IDS` in `sample/parts/demos.mjs`; the tailnet gate imports it, spekin-core's `SAMPLE_PROJECTS` is tested equal to the fixture | done | `apps/web/gateway/tailnet-gate.ts`, `crates/spekin-core/src/people.rs`, gate tests in `apps/web/src/tailnet-gate.test.ts` (200 on each demo page and API read, 403 on a write; 403 on real projects unchanged) |
| All 8 stages of each demo draw its own data (follow-up) | done | One `DemoProvider` around S35 (`apps/web/src/shell/demo-design.tsx`). Planning (S05 decision log), Specification (S40 chat and the workspace skill), Backend (contract, entity and checks) and Testing (S18 report) read the demo's `sample` (GAPA_*, BACKEND, CTX_BACKEND, GAPD_REVIEW, GAPD_CTX, SKL_GLOSS) and `text`, in Meranti Yard's shapes, from `sample/parts/demos.mjs` (`stageData` builder). Frontend, Integration and Deployment were already generic. Test: `apps/web/src/demo-stages.test.tsx` fails if any stage of a non-Meranti demo draws a Meranti artifact name. |
| Sub-views inside a stage (Planning pitch, tickets and ticket detail, Spec depth, records and export, Backend contracts view, Design canvas step, design system and other Design sub-views, Usage) | done, part open | They open with the demo's own name and shell, but their work areas still draw Meranti Yard's artifacts. Recommendation: do them with the item 91 shared stage layout (S65 to S72), or as a follow-up card per sub-view in the same `useSample` / `useStageText` pattern. |
| S77 Samples-only Home (new board, drawn first) | done | Board `docs/design/spekin-canvas/project/S77-samples-home.dc.html` (generator `boards-intake.mjs`); built as `apps/web/src/projects/SamplesHome.tsx`; the gate serves `/` and `/spekin` to a samples person; `SessionGate` passes the scope (`auth/scope.ts`). Sample mode: `/?as=samples`. A samples person's Spec stage draws the sample skills library without fetching `/api/skills`, which is refused with 403. Tests: `samples-home.test.tsx`, `tailnet-gate.test.ts`, `gate.test.tsx`. |

Demo ids are the canvas ids in `INTAKE_PROJECTS`. Sagu Field Notes is `sagu-field`, not `sagu-field-notes`.

## Proof (13 Dec)

- `npm run gate`: exit 0. It covers vitest 75 files and 690+ tests, the build, Rust fmt, clippy and test, and the contracts.
- `npm run harness -- S35` (sample dev server): 4/4. Meranti Yard is still pixel-equal.
- Browser proof, live mode (`npm run app -- --prod` on ports 5197/8897 with its own `SPEKIN_DATA`), 1440x900, clicking each of the 7 demo
  cards on `/spekin`: all 7 checks passed for each card. Each card landed on its own `/p/<id>/design` URL. Each page showed the project's own name,
  its own board and its own first table row, and no Meranti row on the other demos. There were 0 page errors, 0 console errors and
  `scrollWidth` 1440. The script is in the PR description.
- Tests: `apps/web/src/sample-in-live.test.tsx` (7 ids, own URL, own name, own board, own data; other stages stay; the
  slug with no data still goes to Meranti Yard) and `apps/web/src/projects/live-home.test.tsx` (each of the 7 cards opens its own id).

## Harness (full run, 13 Dec)

193/199 states pass. S38:fallback timed out once and passes 6/6 alone. The 5 S64 states have no click path in `tools/harness/paths/S64.json`; that gap was already on main, and this PR does not touch S64.

## Follow-up proof (13 Dec, head after this commit)

- The gate passes. One Rust test (`links_deployed`) failed once because its server never became healthy (the same flake as `organise` earlier). It passes 13/13 on rerun, and `rust:check` exits 0.
- State gate: S35 4/4, S05 5/5, S40 6/6, S18 5/5, S27 6/6 and S77 1/1. Meranti Yard is pixel-equal on every board it touches.
- Browser, live preview, 1440x900: 7 demos x 8 stages = 56/56 pages pass. Each page has the right URL, the demo's name, its own data and no Meranti artifact, with 0 page or console errors and `scrollWidth` 1440.
- Samples person through the tailnet, using a throwaway account that is removed afterwards:
  - Home shows exactly the 7 cards, with no New project and no Link a folder.
  - Every card lands on its own `/p/<id>/design` with its own board.
  - The page makes no 4xx request and logs 0 errors.
- `npm run e2e:live` no longer exists; it was removed with OpenDesign in `d58d1ab`. Running `tools/e2e/live/od-a2.mjs` directly:
  - The proof's home check now skips the Demo projects strip, because demos on Home are the owner's rule from 12 Dec.
  - 11 checks pass.
  - It then stops on `.ap-live-quote`. S63 (on main) replaced that empty Planning view with the PRD interview, so the proof is stale on main and is not touched by this PR.

## Not checked

- `npm run e2e:live` (od-a2 was updated to expect `/p/kenari-fleet/design`, but it was not run).
- The shared `yravg-extensions` canvas check against a live board server was not run. The canvas boards were not changed
  (`canvas:lint` and `check:sync` are green in the gate).

## How to view locally

`npm run dev`, then open `http://127.0.0.1:5173/p/kenari-fleet/design` (sample mode). For live mode, run `npm run app` and click a demo card on `/spekin`.
