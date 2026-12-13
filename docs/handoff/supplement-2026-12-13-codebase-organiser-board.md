# Supplement, 13 Dec 2026: Codebase organiser board (S64, Item 75), for approval

Approved by Enrico with the five recommendations below, and built: see [supplement-2026-12-13-codebase-organiser-build.md](supplement-2026-12-13-codebase-organiser-build.md). This file keeps the drawn board and its questions as they were asked.

## Continue prompt

```text
Repo: yravg/Spekin, branch: main.
Read first: AGENTS.md and docs/handoff/supplement-2026-12-13-codebase-organiser-board.md.
State: Board S64 (Codebase organiser for linked projects, Item 75) is drawn with 5 states (plan, applying, done, blocked, clean) inside the S59 8-stage linked-project workspace shell, reserved in screens.lock.json (next: S65) and screens.ts (open: null, after: true).
Next step: Wait for Enrico's approval on S64 and the open questions below. Once approved, implement POST /api/links/{id}/organise/scan and POST /api/links/{id}/organise/apply in Rust (crates/spekin-server), wire the Organise tab inside S59, set open in screens.ts, add harness paths, and prove end-to-end on a test git repo.
Checks that must stay green: npm run check:rules, npm run check:sync, npm run canvas:lint, npm run typecheck, npm test, and the shared yravg-extensions canvas check (lock PASS, 0 FAIL).
```

## What was drawn

| Board | Title | States | Features | Reference |
| --- | --- | --- | --- | --- |
| **S64** | Codebase organiser: audit, move plan, apply and rollback | Move plan (`plan`), Applying (`applying`), Applied (`done`), Rolled back (`blocked`), Already clean (`clean`) | F671 to F679 | Item 75; S59 linked workspace (`0c0c2ac`); `/mattpo-mode` |

All 5 states are drawn inside the S59 8-stage linked-project workspace shell (1440 x 900, TopBar with S64 screen chip + favourite star + Cmd/Ctrl+K + linked path/git chips, 01 Planning -> 08 Deployment StageBar, left rail, `Overview` / `Files` / `Organise` tabs, right Audit Inspector). Tokens only, two notes per state, every control has `data-does` and `data-feature`, fictional Meranti site sample only.

What each state shows:
- **`plan` (default):** Read-only safety notice ("Read-only until you approve"), `/mattpo-mode` enterprise structure audit score (`62 / 100`) and key structural issues, side-by-side **Before / After** folder trees, selectable move plan table (`Source -> Target`, reason, import-impact badge, risk tag), `Re-scan`, and primary `Approve & apply plan` CTA.
- **`applying`:** Live 4-step pipeline (`1. Move files`, `2. Update imports`, `3. Run tests & build`, `4. Local commit`), live monospace execution log, and `Cancel & rollback` control with clean-reset guarantee.
- **`done`:** Before/after metrics (`62 -> 94`, files moved, test/build proof, local commit SHA `c4e81f2`), verification proof checklist, `View commit diff`, `Revert commit`, and explicit `Push to origin (confirm)…` CTA (wired to S59 push confirm; never auto-pushed).
- **`blocked`:** Automatic rollback alert banner restoring base commit `9a3c12e` when step 3 fails, step-by-step summary showing failure + rollback, failing check log excerpt, and `Exclude failing move & re-plan` + `Back to move plan` actions.
- **`clean`:** Enterprise-clean empty state (`96 / 100`, `No moves needed`), boundary/depth/test summary tiles, `Re-check structure`, and `Open Files explorer`.

## How to view

```sh
npm run canvas:serve   # open http://127.0.0.1:5180/S64-codebase-organiser.dc.html
open docs/design/spekin-canvas/offline/S64-codebase-organiser.html
```

Window screenshots (for direct review on Item 75):
- `docs/handoff/assets/organiser-board/S64-0-plan.png`
- `docs/handoff/assets/organiser-board/S64-1-applying.png`
- `docs/handoff/assets/organiser-board/S64-2-done.png`
- `docs/handoff/assets/organiser-board/S64-3-blocked.png`
- `docs/handoff/assets/organiser-board/S64-4-clean.png`

Source files: `docs/design/spekin-canvas/boards-organiser.mjs`, `docs/design/spekin-canvas/css/organiser.css`, `docs/design/spekin-canvas/project/S64-codebase-organiser.dc.html`, `docs/design/spekin-canvas/offline/S64-codebase-organiser.html`.

## Status

| Item | Status | Evidence |
| --- | --- | --- |
| Screen number S64 reserved | done | `apps/web/src/workspace/screens.lock.json` (`next: S65`), `apps/web/src/workspace/screens.ts` (`open: null, after: true`) |
| Board S64 drawn (5 states, F671–F679) | done | `boards-organiser.mjs`, `css/organiser.css`, `project/S64-codebase-organiser.dc.html`, `offline/S64-codebase-organiser.html` |
| Render & visual PNG check | done | `render.mjs S64`: `ok 2198` (0 overflow, 0 notesOut, 0 console errors); all 5 window PNGs rendered and inspected |
| Board lint, rules, sync, slop scan | done | `canvas:lint` 52 boards / 282 states; `check:rules` 1,914 files ok; `check:sync` ok; tastemaker slop scan `3 files · score 100 (A) · 0 errors · 0 warnings` |
| Typecheck & vitest | done | `npm run typecheck` exit 0; `vitest` 74/74 files, 671/671 tests pass (including `screens.test.ts` lock) |
| Shared `yravg-extensions` canvas check | done | Ports 5280/5281: `lock: 52 screens, PASS`; full run `182 PASS, 1 transient timeout on S38:stream, 99 SKIP` (S64's 5 states skipped cleanly); `--only S38` re-check `6 PASS, 0 FAIL` (`S38:stream` `0.29% pixels`) |
| Owner approval (Item 75) | done | Enrico approved S64 and the build with all 5 recommendations (13 Dec) |
| Implementation | done | [supplement-2026-12-13-codebase-organiser-build.md](supplement-2026-12-13-codebase-organiser-build.md) |

## Open questions for Enrico (with recommendations)

1. **Where the `Organise` tab lives:** Drawn as a third stage tab (`Overview` | `Files` | `Organise`) inside the S59 linked-project workspace so it sits directly beside the Clausarium-style subfolder Explorer. *Recommend:* keep it beside `Files` (accessible from any code stage 04–07, operating on the linked repo root or selected stage scope).
2. **Dirty working tree before Apply:** *Recommend:* require a clean git working tree before enabling `Approve & apply plan` (show a clear "Commit or stash changes first" notice when dirty) so automatic rollback (`git reset --hard <base>`) can never discard uncommitted user work.
3. **Commit strategy on Apply:** *Recommend:* create one clean local commit on the current branch (never auto-create a separate branch unless the user toggles an option, and never push without the S59 push confirm dialog).
4. **Test & build command detection:** *Recommend:* auto-detect from `package.json` (`npm test` / `npm run build`) and `Cargo.toml` (`cargo test`), shown read-only in the move plan footer before approval so you know exactly which gate must pass before committing.
5. **Partial selection of moves:** Drawn with per-row checkboxes so you can uncheck any risky move (or click `Exclude failing move & re-plan` after a rollback) and apply only the checked subset. *Recommend:* keep per-row selection.

## Not checked

- No app UI or Rust backend endpoints were built (drawn only, per Item 75 instruction).
- `cargo test` was not run because no Rust files were touched.
