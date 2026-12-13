# Demo cards open their own project (13 Dec 2026, bug from Enrico via Aside)

## Continue prompt

```
Repo yravg/Spekin, branch main. Shipped: PR #187 (merge 4d24ec1) and PR #194 (merge d8b9364), live at d8b9364.
Read AGENTS.md, then this file. Nothing is open in this work. Next step only if asked: give a full person's phone
Home (LiveMobileHome) the demo strip. Draw it on a canvas first; today it has none.
Checks that must pass: npm run gate; APP_URL=<dev url> node tools/harness/state-gate.mjs T01 S61 T02 S35 S40 S77;
node tools/e2e/live/ship-demos-proof.mjs <live url> (with PROOF_EMAIL and PROOF_CODE_FILE for a temporary samples person).
```

## Shipped (14 Dec 2026)

| Step | Evidence |
|---|---|
| A samples person's write actions (skill Copy and edit, Save, Roll back; review Accept, Reject) send nothing. They show "Sample projects are read-only" instead of the 403 and "Failed (kept on this device)" | `apps/web/src/skills/SkillsWorkArea.tsx`, `apps/web/src/review/ReviewAcceptWorkArea.tsx`, `SAMPLES_READ_ONLY` in `apps/web/src/auth/scope.ts`; tests in `samples-home.test.tsx` fail with the guard removed |
| PR #187 merged with a merge commit | 4d24ec1, CI rust, web and state-gate pass, gate passed (1499 tests) |
| The live proof at 390x844 found the S61 phone tabs and the T01 tablet and phone shell drawing Meranti data in every demo. Fixed in PR #194 | merge d8b9364; `apps/web/src/mobile/ResponsiveProjectShell.tsx`, `SamplePhoneTabs.tsx`; 102 phone and tablet tests in `demo-stages.test.tsx` fail on the old code; Meranti state gates T01 5/5, S61 4/4, T02 3/3 |
| Deployed with `tools/app/deploy-live.sh` | live at d8b9364, bundle `index-Bu-wK-ti.js`, HTTP 200 locally and on the tailnet |
| Live proof, `tools/e2e/live/ship-demos-proof.mjs` | full person on this computer: 120/120 pass. Temporary samples person on the tailnet: 130/130 pass. Both cover 1440x900 and 390x844, the 7 Home cards each opening their own `/p/<id>/design`, and 7 demos x 8 stages, with 0 errors and 0 overflow. S77 read-only Home shown at both sizes. Copy and edit shows the note, with no `/api/skills` request and 0 errors. The temporary person was removed |

Not checked or not done: a full person's phone Home (LiveMobileHome) has no demo strip. That is its existing design, so
on a phone the cards were checked as the samples person. `od-a2.mjs` (e2e:live) still fails at `.ap-live-quote`; this
work did not touch it. Proof on 13 Dec at 28fa7b0 (still true): pages 406/406, states replay 864/864.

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
| Sub-views inside a stage (second follow-up): Planning pitch, tickets, ticket detail; Spec depth (6), records (5), export (3); Backend delivery views (6); Design canvas step, design system (6) and the 8 Design panels (canvas, review, targeted change, style, reference intake, hand-off, GenUI, enhance); Usage (4); Testing report (5); agent inbox | done | Each demo has a `vocab` in `sample/parts/demos.mjs` (its own word for each Meranti word, its requirement prefix, build, branch, entity, the 4 rows that stand in for packages P-01 to P-04, and its Design board, frames and reference). `apps/web/src/shell/demo-words.ts` maps every Meranti string of a sub-view through it, so shapes stay the same: `useSample()` returns Meranti's datasets in the demo's words (plus the demo's own PROJECT, STAGES, USAGE and stage data); `useLocalize()` maps the words a component writes in place. Meranti Yard and real projects never pass through it (identity), so every Meranti board stays pixel-equal. Usage no longer asks the owner-only `GET /api/models` for a samples person (it answered 403). Tests: `apps/web/src/demo-subviews.test.tsx` (6 demos x 44 sub-view URLs and 8 panels: right screen, own name, not an empty shell, no Meranti artifact; Meranti keeps its own; the word map), `samples-home.test.tsx` (no `/api/models` or `/api/skills` read for a samples person, through the API source). |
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

## Sub-view proof (13 Dec, second follow-up)

- `npm run gate`: exit 0, 1081 vitest tests (306 new in `demo-subviews.test.tsx`, 2 new in `samples-home.test.tsx`), build, Rust, contracts.
- State gates on the sample dev server: S35 4/4, S05 5/5, S06 5/5, S07 6/6, S14 6/6, S15 6/6, S16 5/5, S18 5/5, S19 5/5, S20 6/6, S21 6/6,
  S25 6/6, S27 6/6, S28 6/6, S29 6/6, S30 6/6, S32 6/6, S33 6/6, S34 6/6, S36 6/6, S37 6/6, S38 6/6, S40 6/6, S41 6/6, S58 6/6, S77 1/1.
  Meranti Yard is pixel-equal on every sub-view board.
- Browser, `tools/e2e/live/demo-subviews-proof.mjs`, 1440x900, 7 projects x (8 stages + 42 sub-view URLs + 8 Design panels opened by
  their real click) = 406 pages: right screen, own name, no Meranti artifact in a demo, 0 page or console errors, `scrollWidth` 1440.
  Local preview (live mode, ports 5197/8897): 406/406. Samples person through the tailnet (:8458, throwaway account, removed after):
  406/406; `/api/projects`, `/api/models`, `/api/skills` and a real project id answer 403 to that person.
- `tools/e2e/live/od-a2.mjs`: 11 checks pass, then it stops on `.ap-live-quote` as before (stale on main since S63; not touched here).

## Raw and source views (14 Dec, Aside re-test)

Aside found Tembaga Quote's DESIGN.md Markdown source still titled "# DESIGN.md · Meranti Yard" (status "draft on r3, learned from REF-02") while its Visual view said Tembaga Quote. The same leak was in every demo; the earlier test and proof drew only each panel's default view.

- Fixed: DESIGN.md Markdown source and style tokens, the hand-off manifest table and manifest.json, intake context and PII rows, the S35 conflict banner, the S40 skill detail and its edit copy. Meranti's references REF-02 and REF-03 map to the demo's own reference and a second id of its own (reference lists key on the id, so one shared id gave duplicate React keys).
- Test: `demo-subviews.test.tsx` now draws every mode of each panel (style, hand-off, export, GenUI, intake, canvas, canvas step, targeted change, review, ticket detail, inbox) in every demo, fails on a React duplicate-key error, and clicks into the S40 skill detail and edit. With the Markdown fix removed it fails 6 tests on "Meranti".
- Proof: `PHASE=states node tools/e2e/live/demo-subviews-proof.mjs <url>` replays every board state's click path inside Meranti Yard (144 states, from `tools/harness/paths`) in each of the 6 demos, with the steps' Meranti names mapped through the demo's vocab, and checks the page and every text copied to the clipboard. Some paths stop early on a Meranti-only step; those are checked on the page they reached and listed as "not reached".

## Known limits of the word map

- Wording is Meranti's sentence with the demo's words in it, so a few lines read plainly (for example "over plan" in Kenari Fleet).
  Numbers in Meranti's datasets (USD m, percentages) stay as they are; the Design stage and the 4 hand-written stages keep their own numbers.
- Prompt routers that match Meranti phrases (GenUI "variance by package", records "eac") still match only Meranti's wording; a suggested
  prompt in a demo uses the demo's words, so it may get the default answer (not checked click by click). No Meranti text either way.

## Not checked

- The shared `yravg-extensions` canvas check against a live board server was not run. The canvas boards were not changed
  (`canvas:lint` and `check:sync` are green in the gate).

## How to view locally

`npm run dev`, then open `http://127.0.0.1:5173/p/kenari-fleet/design` (sample mode). For live mode, run `npm run app` and click a demo card on `/spekin`.
