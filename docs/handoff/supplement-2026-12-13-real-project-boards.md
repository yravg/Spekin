# Supplement, 13 Dec 2026: four boards for real projects (S60 to S63), for approval

A separate supplement. It edits no other handoff. Drawn only: no app screen was built for these boards.

## Continue prompt

```
Repo yravg/Spekin, branch main. Read AGENTS.md, then this file
(docs/handoff/supplement-2026-12-13-real-project-boards.md), then
docs/handoff/supplement-2026-12-12-live-app-audit.md (findings F-01, F-07, F-11, F-18, F-23).
Boards S60 to S63 wait for Enrico's approval. Do not build any of them before he approves it.
When he approves one: build it as drawn (house rule 2), give it an open route in
apps/web/src/workspace/screens.ts (that also takes it out of the shared check's skip list),
add its harness paths, and prove it in Playwright at 1440x900 and 390x844
(0 page errors, no sideways scroll).
Checks that must pass: npm run canvas:lint, npm run check:sync, npm run gate (exit 0), and the shared check
(command below) with 0 FAIL.
```

## What was drawn

| Board | Title | States | Features | Audit lines |
| --- | --- | --- | --- | --- |
| **S60** | Live stages 04 to 08 for real projects | Frontend, Empty/loading/error, Deployment, Site states, Push confirm, Folder not found | F636 to F647 | fix plan 11; F-01, F-02 |
| **S61** | Phone tabs: Spec, Tickets and Export | Before and after, Tickets, Export, Empty/loading/error | F648 to F653 | fix plan 9; F-11 (extends T01) |
| **S62** | Sign-in gate: e-mail and code, people and access | Sign in, Wrong code, Signed out/signing in, People and access, Phone | F654 to F660 | fix plan 12; F-18, F-23, F-17 |
| **S63** | Planning for real projects: the PRD interview | Start, A question, Loading and error, The PRD, Into the stages | F661 to F670 | fix plan 16; F-07, F-08 |

All 20 states: 1440 x 900 window (S35 shell, S02 public page) or T01 phone frames at 390 x 844. Tokens only, two notes per state, every control has `data-does` and `data-feature`. Fictional Meranti Yard sample only.

What each board settles:
- **S60.** Frontend to Testing read their rows from `/api/projects/{id}/contracts`: contract, checks (kind, owner lane), status (met, failing, not run, stale), latest evidence, the failing log and the stage gate. The stage bar is computed, never fixed text. Deployment follows Enrico's rules:
  - the live site is checked each time the tab opens (up, slow over 2 s, down after 10 s);
  - a manual Planned maintenance override ends by itself;
  - status summary on top, release timeline below, newest first;
  - only a version tag means deployed, and the dashed "main" row shows merges that do not count;
  - the move into Deployment is automatic;
  - commit is free, but every push needs Push in the confirm;
  - a missing folder shows a banner with Relink and no automatic search.
- **S61.** The link decides the phone tab (`/spec` → Spec, `?artifact=tickets` → Tickets, `/spec/export` → Export). The first state is a before/after comparison: today the phone shows Frames, the new design shows the asked tab.
- **S62.** The gate is styled as S02. People sign in with e-mail and a personal code from an owner-managed list (Clausarium's method), with no unlock links and no terminal step. A wrong code never gets in, and an unknown e-mail gets the same message. People and access lives in the app (owner only) and replaces `npm run people`. A code is shown once. The phone width is drawn. `/masuk` redirects to the gate in live mode.
- **S63.** Planning is one question at a time: Accept, Edit or Skip, at most 12 questions, "Enough, write the PRD". It produces `prd.md` with revisions. Accepting it makes Planning ready and sends a spec draft to Specification. Every later step is a proposal you accept.

## How to view

```sh
npm run canvas:serve            # then open http://127.0.0.1:5180/S60-live-stages.dc.html (S61-phone-tabs, S62-sign-in-gate, S63-planning-interview)
open docs/design/spekin-canvas/offline/S60-live-stages.html   # one self-contained file per board, opens from disk (also S61 to S63)
```

Screenshots (window only): `docs/handoff/assets/real-boards/` (S60 Frontend and Deployment, S61 before/after, S62 sign-in and People and access, S63 a question and the PRD). Full board renders: `cd docs/design/spekin-canvas && PW_FROM=$PWD/../../../package.json node render.mjs S60` writes `renders/` (git-ignored).

Rebuild from source: the generator is `docs/design/spekin-canvas/boards-real.mjs`, the styles are in `css/real.css`, and `npm run canvas:build` builds them. After a change, also run `npm run sync:design`, `npm run canvas:states` and `node single.mjs S60` (from the canvas folder) for each board.

## Status

| Item | Status | Evidence |
| --- | --- | --- |
| Boards S60 to S63 drawn | done | `boards-real.mjs`, `css/real.css`, `project/S6[0-3]-*.dc.html`, `offline/S6[0-3]-*.html` |
| Numbers reserved | done | `screens.lock.json` next S64; `screens.ts` S60 to S63 `after: true, open: null`; `screens.test.ts` 13/13 |
| Board lint and render | done | `npm run canvas:lint`: 51 boards, 277 states pass; `render.mjs`: S60 to S63 ok (no overflow, notes inside, 0 console errors) |
| Slop scan | done | tastemaker scan, 6 files, score 99 (A), 0 errors, 0 warnings after the fix |
| Shared check (yravg-extensions 57b593e) | done | lock PASS (51 screens); board-diff 174 PASS, 0 FAIL; canvas-states 174 PASS, 0 FAIL, 103 SKIP |
| Owner approval | open | waits for Enrico |
| Build | open | after approval, one board per pull request |

Shared check: before the config change, the 20 new states failed with "no scene drives this state", and every earlier state passed. `canvas-check.config.mjs` now skips boards that are drawn but not built (`open: null` in the registry), in the same way as the live-only boards. The command, from the repo root with the boards on 5180 and the sample app on 5181:

```sh
PORT=5180 node tools/canvas/serve.mjs &  SPK_WEB_PORT=5181 npm run dev &
BOARDS_URL=http://127.0.0.1:5180/ PLAYWRIGHT_MODULE=node_modules/playwright/index.mjs \
  node ../yravg-extensions/js/canvas/check.mjs http://127.0.0.1:5181/ --config canvas-check.config.mjs
```

## Open questions for Enrico (with a recommendation)

1. **S60: a project of your own with no linked folder.** Without a folder there are no tags, so Deployment cannot know a release. *Recommend:* Deployment shows "Link its folder" (as drawn); releases need a linked folder.
2. **S60: one stage page for own and linked projects.** *Recommend:* build the stage pages once. A project of your own shows them in the S35 shell; a linked folder shows them inside S59.
3. **S60: the thresholds.** Slow is over 2 s, Down is no answer in 10 s, and the check runs once each time the tab opens, with no polling. *Recommend:* keep these.
4. **S60: who runs the checks.** *Recommend:* your agent runs them on the current commit when you press Run, and the server stores each result as evidence. Nothing runs by itself.
5. **S62: this computer.** *Recommend:* the Mac that runs Spekin (localhost) is the owner and never asks for a code; only other devices see the gate.
6. **S62: how a code reaches a person.** *Recommend:* the owner copies it and passes it on. Spekin sends no e-mail, so no mail server and no unlock links. Sessions last 30 days; 5 wrong tries lock that e-mail for 15 minutes.
7. **S62: Google sign-in.** S02 drew "Continue with Google". *Recommend:* leave it out of the live gate; e-mail and code only, like Clausarium.
8. **S63: `PRD.md` in a linked folder.** *Recommend:* after you accept the PRD, write it into the folder as a commit you can see, and never push it without the confirm.
9. **S63: the button label.** *Recommend:* "Enough, write the PRD", with the Indonesian ("Cukup, buat PRD") in the tooltip. Keep the cap of 12 questions.
10. **S61: the tabs per stage on a phone.** Drawn: Planning has Interview, Decisions, Pitch and Tickets; Specification has Spec, Records, Export and Frames. *Recommend:* keep these.

## Not checked

- No app code was built, so there is no Playwright proof of these flows; the boards are drawings.
- `npm run gate` in full (the Rust part) was not run. Only the registry data file changed in `apps/`. typecheck, vitest, the rules check, the sync check and the canvas lint were run; their results are in the commit message.
- The board text has had no wording review by Enrico.
