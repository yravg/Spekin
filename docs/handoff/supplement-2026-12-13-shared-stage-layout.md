# Supplement, 13 Dec 2026: one shared stage layout for every project (Item 91), for approval

Drawn only, and drawn **inside Spekin itself** (owner change, 13 Dec): the eight boards are Design frames of the Spekin project "Spekin" on the live app. No app UI was changed and nothing was deployed. Waits for Enrico's approval; after it, the build goes to a draft PR only (no merge, no deploy).

## Continue prompt

```text
Repo: yravg/Spekin, branch: main.
Read first: AGENTS.md and docs/handoff/supplement-2026-12-13-shared-stage-layout.md.
State: Item 91 boards S65-S72 (one per stage, Before | After, states Demo sample / Native live / Linked folder / Files tab)
are drawn as Design frames of the Spekin project "Spekin" (id 6bda5595-6564-41ce-b18c-f10be5d0b500) on the live app,
from the generator docs/design/shared-stage-layout/. Screen numbers S65-S72 are reserved (screens.lock.json next: S73,
screens.ts open: null). Nothing is built.
Next step: wait for Enrico's approval (he accepts each frame on the Design board, or answers the open decisions below).
Then build ONE StageLayout component with a per-source adapter (demo / native / linked) in a draft PR only; no merge,
no deploy. Retire the code paths listed per stage below.
Checks that must stay green: npm run check:rules, npm run check:sync, npm run canvas:lint,
npx vitest run apps/web/src/workspace/screens.test.ts, the shared yravg-extensions canvas check (lock PASS, 0 FAIL),
and node docs/design/shared-stage-layout/render-frames.mjs <pages> <png-out> (0 overflow, 0 broken images, 0 errors).
```

## Where the canvas lives

- **Open it (owner view):** https://spekin.tail314bf8.ts.net/p/6bda5595-6564-41ce-b18c-f10be5d0b500/design (Spekin sign-in). 8 draft frames `01-planning.html` … `08-deploy.html`. Double click a frame for Preview; each page has **Before | After** at the top right and the states **Demo sample · Native live · Linked folder · Files tab**.
- **Repo copy (the real source, any agent):** `docs/design/shared-stage-layout/`
  - `stages.mjs`: the data of every board (tabs, work area, NEW / PARTIAL stories with where each part lives, what each project type supplies, what is retired).
  - `build-frames.mjs <out> [--push <project>]`: writes the eight pages; `--push` writes them into the project with `POST /od/api/projects/<id>/files` (the call Spekin's own element edit uses). Tokens are the `:root` block of `packages/design/spekin.css`, copied at build time.
  - `capture-before.mjs <out>`: the 32 Before screenshots (8 stages × linked overview, linked Files tab, demo, native) at 1440×900 from `http://127.0.0.1:5173` (localhost needs no sign-in).
  - `render-frames.mjs <pages-dir> <png-out>`: renders every page in all five states and checks geometry.
- **Rebuild locally:** `node docs/design/shared-stage-layout/capture-before.mjs /tmp/ssl/before && node docs/design/shared-stage-layout/build-frames.mjs /tmp/ssl && node docs/design/shared-stage-layout/render-frames.mjs /tmp/ssl /tmp/ssl-png` then open `/tmp/ssl/01-planning.html` in a browser.
- **Before screenshots are not in git**: they show the owner's private linked folder (Milestonium, its path). They live in the Spekin project (`before/*.png`, under `$SPEKIN_DATA` on the owner's Mac) and in `~/Documents/Spekin-item-91-renders/` on the owner's Mac. Re-create with `capture-before.mjs`.
- **After renders in git:** `docs/handoff/assets/shared-stage-layout/<nn>-<stage>-after-demo.png` and `-after-linked.png` (16 files, fictional sample data only).
- The earlier repo canvas boards (`docs/design/spekin-canvas`) were **not** touched for Item 91; nothing was drawn there.

## The rule drawn (Enrico, 13 Dec)

Every project (demo, native live, linked folder) uses the same layout per stage. The demo layout (S35 shell, `apps/web/src/shell/ProjectShell.tsx`) is the base. Linked-only parts are added for everyone. Nothing is removed.

Shared layout on every board: top bar (project, **source badge** NEW F686, path + git branch chips PARTIAL F682, spec chip, screen chip, star, ⌘K, Refresh PARTIAL F687, Readiness), StageBar 01–08, left stage chat with **About this stage** PARTIAL F685 and Context for the next run, center artifact tabs with a **Files** tab NEW F680 (folder Explorer) + **document viewer** NEW F681, right Readiness inspector with the demo checklist plus **stage files / task progress / branch / uncommitted** PARTIAL F683 and a **Tasks card (tasks.json)** NEW F684, status bar naming the data source.

| Feature | Mark | Exists today | Missing |
| --- | --- | --- | --- |
| F680 Files tab: folder Explorer | NEW | `apps/web/src/linked/LinkedStageViews.tsx:598` `LinkedFilesExplorer` (linked only, 0c0c2ac) | Demo and native have no Files tab |
| F681 Document viewer | NEW | `LinkedStageViews.tsx:947` `LinkedFileViewer` | Opens any stage file in place for every type |
| F682 Path + git branch chips | PARTIAL | `apps/web/src/linked/LinkedProjectScreen.tsx:298` | Demo "sample · main"; native after S60 Link, else "No folder linked" |
| F683 Readiness rows | PARTIAL | linked Readiness inspector + demo S35 checklist | One inspector for all three |
| F684 Tasks card (tasks.json) | NEW | `LinkedStageViews.tsx:65` `LinkedTasksCards` | Native from its ledger, demo from sample tickets (S15) |
| F685 About this stage | PARTIAL | linked left panel "Write a summary" | Moves into the chat column |
| F686 Source badge | NEW | none (three shells) | One `StageLayout` + per-source adapter |
| F687 Refresh / Unlink | PARTIAL | `LinkedProjectScreen.tsx:748-767` | Shown whenever a folder is linked |

## Per stage: what each project type supplies, what is retired

| Board | Stage | Demo sample | Native live | Linked folder | Stage parts added | Retired code path |
| --- | --- | --- | --- | --- | --- | --- |
| S65 | 01 Planning | Interview, Decision log, Pitch (S04–S07) | PRD interview (S63) + planning drafts | plan docs + tasks.json | F688 Plans tab NEW (`LinkedStageViews.tsx:92`), F689 Interview = PRD interview PARTIAL | `LinkedPlanningView` |
| S66 | 02 Specification | spec r14 + Skills (S07, S40) | accepted spec revisions | `docs/PRD.md` + spec files | F690 spec file chips PARTIAL (`:239`) | `LinkedSpecView` |
| S67 | 03 Design | sample frames canvas (S31, `FramesCanvasWorkArea.tsx`) | agent pages as frames (`LiveDesign.tsx`) | `boards/*.html`, assets | F691 folder boards as frames PARTIAL (`:375`), F692 frame pair + marks PARTIAL | `LinkedDesignView` |
| S68 | 04 Frontend | sample contracts + modules | contracts + check runs (S60) | subfolders grouped | F694 Contracts PARTIAL (`RealStageViews.tsx:61`), F693 Modules NEW (`:503`) | `LinkedBuildStageView` (frontend) |
| S69 | 05 Backend | same | same | same | F694, F695 Modules NEW | `LinkedBuildStageView` (backend) |
| S70 | 06 Integration | same | same | `.github/workflows` etc. | F694, F696 Modules NEW | `LinkedBuildStageView` (integration) |
| S71 | 07 Testing | review report (S18) | check runs + evidence (S60) | test files + test command | F697 Check runs PARTIAL, F698 Test files NEW | `LinkedBuildStageView` (testing) |
| S72 | 08 Deployment | sample site + releases | deployment summary (S60) after Link | tags, site check, push (S59) | F699 deploy cards PARTIAL (`RealStageViews.tsx:330`) | linked Deployment branch + S60 duplicate cards |

Also retired after the build: the separate stage branches in `apps/web/src/shell/LiveProjectShell.tsx` and the shell part of `LinkedProjectScreen.tsx`; their data loaders stay as adapters.

## Open decisions (with a recommendation)

1. **Where the layout component lives.** *Recommend:* extract `StageLayout` from `ProjectShell.tsx` (the reference) and make `LiveProjectShell` and `LinkedProjectScreen` thin adapters, so the demo stays pixel-equal to its boards (state gate) while the others gain parts.
2. **Files tab for native projects.** *Recommend:* show the engine files of the project (the same list the Design board reads) until the project is linked to a folder (S60 Link); then show the folder.
3. **Tasks source per type.** *Recommend:* linked = `tasks.json`; native = ledger tickets; demo = sample tickets (S15). One card, one shape.
4. **Screen numbers.** S65–S72 are reserved, one per stage board. *Recommend:* after the build, S35 / S59 / S60 keep their numbers as history and the stage screens open under S65–S72.
5. **Approval in Spekin.** *Recommend:* Enrico accepts each frame on the Design board (Accept = approved, r1) or comments in the Design chat; the build starts when all eight are accepted.

## Spekin findings (gaps hit while drawing this canvas inside Spekin)

| # | Gap | What I tried | What happened | Suggested fix | Workaround used |
| --- | --- | --- | --- | --- | --- |
| 1 | No way to add a frame from the UI | Looked for Add / Import on the live Design board | Frames only come from an agent run ("Describe a screen"); the demo canvas has Import, the live one has none | "Add frame": upload an .html page or an image as a draft frame | Wrote the pages with `POST /od/api/projects/{id}/files` (the element-edit call) |
| 2 | No Before / After on the canvas | Looked for a variant or pair toggle | None | A frame pair with a Before / After switch (F692) | Toggle inside each page (pages may run scripts) |
| 3 | No NEW / PARTIAL marks or notes on frames | Looked for pins or annotations | None; element edit changes the page itself | An annotation layer on frames (mark, note, feature ID) | Marks and navy notes drawn in the page HTML |
| 4 | No comment thread per frame found | Looked on the board and in Preview | Only the Design chat and Edit element (it picks an element and asks the agent to change the page); I found no comment that stays on a frame | Comments on a frame, kept with its revision | Decisions asked in this supplement |
| 5 | Upload limits are unclear | Uploaded 32 screenshots in one form | `400 LIMIT_UNEXPECTED_FILE "unexpected file field"`, no count stated | Say the limit ("at most N files") in the error and the UI | One file per call: 32 × 200 |
| 6 | Re-upload duplicates | Uploaded the same name twice | A second file `spec-demo-1.png`, not a replace | Ask "Replace or keep both" | Deleted it with `DELETE /od/api/projects/{id}/raw/<name>` |
| 7 | Preview does not fit the page | Opened a 1280-wide frame in Preview at 1440×900 | The page is wider than the work area; its left edge is cut | Fit-to-width zoom in Preview | Read at a wider window or scroll |
| 8 | Board thumbnails show only the top 900 px | Pages are taller (stories below the window) | Asides are invisible on the board | Frame height from the page, or a tall-frame option | Key content kept in the top 900 px |
| 9 | Frame title is the file name | Set a `<title>` in every page | Board shows `01-planning.html` | Use the page `<title>` when there is no manifest | File names numbered by stage |
| 10 | New project needs a business domain | Created "Spekin" with New project | Only Dashboard, Engineering, Project control, Finance and stock; nothing for a developer tool | Add "Other / software tool" | Picked Dashboard |
| 11 | No share link for a board | Looked for Share | Viewing needs a Spekin sign-in (people.json) | Read-only share link per project or frame | Owner opens it signed in |

## Status

| Item | Status | Evidence |
| --- | --- | --- |
| Before screenshots (32) | done | `capture-before.mjs` against `http://127.0.0.1:5173`, 0 page errors |
| Project "Spekin" created in the live app | done | Real UI: Home › New project › Dashboard › Create project → `/p/6bda5595-…/planning` |
| 8 boards drawn as Design frames (S65–S72) | done | 8 × `POST …/files` 200; real app Design board shows "8 draft frames · nothing is accepted"; Preview of 02 loads 4/4 Before images after clicking Before; 0 console errors |
| Render check, all 5 states × 8 boards | done | `render-frames.mjs`: 40 renders, 0 overflow out of the window, 0 page overflow (scrollWidth 1280 = innerWidth), 0 broken images, 0 console errors |
| Screens S65–S72 reserved | done | `screens.lock.json` next S73, `screens.ts` open: null; `screens.test.ts` 13/13 |
| check:rules, check:sync, canvas:lint | done | rules ok (1961 files), design + fixtures in sync, 52 boards / 282 states |
| Shared yravg-extensions canvas check | done | yravg-extensions 57b593e, ports 5280/5281: `lock: 60 screens, PASS`; `canvas-states: 35 boards, 194 states, 194 PASS, 0 FAIL, 88 SKIP` (S65–S72 are frames in Spekin, not repo boards; open: null) |
| Owner approval | open | Waits for Enrico |
| Build | open | Draft PR only after approval |

## Not checked

- The frames were not checked at phone or tablet width, nor in dark theme.
- The live Tailscale URL was checked for HTTP 200 only (its API needs a sign-in); the frames were checked on the same server at localhost.
- No slop scan or contrast script was run on the pages; the colours are the app's own tokens.
