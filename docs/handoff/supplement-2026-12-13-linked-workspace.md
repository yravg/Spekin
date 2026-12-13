# Linked project workspace (S59, Item 71, 13 Dec 2026)

## Continue prompt

```text
Repo: yravg/Spekin (branch: main, commit: 0c0c2ac + this handoff).
Read first: AGENTS.md and docs/handoff/supplement-2026-12-13-linked-workspace.md.
State: Linked projects (/l/:id) now open in the full 8-stage Spekin project workspace shell (S59) with structured stage views (01 Planning, 02 Specification PRD markdown reader, 03 Design boards/assets gallery, 04–07 grouped modules, 08 Deployment locked rules) and a Clausarium-style subfolder Explorer (Files tab).
Next step: Verify on the live Tailscale URL (https://spekin.tail314bf8.ts.net/l/milestonium) with a hard refresh (Cmd+Shift+R) and await any further owner design feedback.
Checks that must stay green: npm run check:rules, npm run check:sync, npm run canvas:lint, npm run typecheck, npm test, npm run build, cargo clippy --workspace --all-targets -- -D warnings, cargo test -p spekin-server --test links, npm run harness -- S59, and the shared yravg-extensions canvas check (lock PASS, 0 FAIL).
```

## Status table

| Area | Status | Commit / Evidence |
| --- | --- | --- |
| Full 8-stage workspace shell for `/l/:id` (`sp-app`, `TopBar` with `ScreenChip` S59 + `FavStar` + `⌘K`, `01 Planning` → `08 Deployment` `StageBar`, `Readiness` Inspector, left workspace rail) | done | `0c0c2ac` — `apps/web/src/linked/LinkedProjectScreen.tsx` |
| Structured stage views (01 Planning plans & tasks, 02 Specification rendered `docs/PRD.md` with doc switcher + Source toggle, 03 Design boards/assets gallery, 04–07 grouped module cards) | done | `0c0c2ac` — `apps/web/src/linked/LinkedStageViews.tsx`, `linked-helpers.ts` |
| Clausarium-style subfolder Explorer (`Files` tab, `data-testid="linked-folder-explorer"`: `All (Project Root)` + 8 stage scope pills, clickable `/` breadcrumb, collapsible subfolder tree, Refresh, Find box, `N folders · M files`) | done | `0c0c2ac` — `apps/web/src/linked/LinkedStageViews.tsx`, `docs/design/spekin-canvas/css/linked.css` |
| Locked 08 Deployment rules (live check on open, manual override, 4-col status summary, newest-first releases, Commit, explicit Push confirm) & missing-folder Relink/Unlink | done | `0c0c2ac` — verified in vitest, S59 harness, shared check, and live Playwright proof |
| Auto-heal stale `.claude/` / `.worktrees/` paths in persisted `links/*.json` records on read | done | `0c0c2ac` — `crates/spekin-server/src/linked.rs`, `tests/links.rs` (2/2 pass) |
| Canvas board S59 + state gate + shared `yravg-extensions` check | done | `npm run harness -- S59`: 5/5 PASS; shared check: `lock: 51 screens, PASS`, `174 PASS, 0 FAIL, 103 SKIP` (S59 0.27–0.35% pixels, 0 words missing) |
| Live deployment & Playwright proof on `/l/milestonium` (`1764x936` & `1440x900`) | done | `tools/app/deploy-live.sh` pinned `/Users/ricodmarlon/Developer/github/yravg/Spekin` at `0c0c2ac`; web `200`, API `200`; 0 page errors, 0 console errors, 0 overflow, 0 `.claude/worktrees` in UI |

## Verification summary

- **Rules & sync:** `npm run check:rules` (1,884 files, including R12), `npm run check:sync` (design & fixtures in sync), `npm run canvas:lint` (51 boards, 277 states).
- **Web tests & build:** `vitest` 72/72 files, 664/664 tests passed (including 10 S59 workspace & subfolder Explorer tests); production bundle `index-DxBadPqN.js` + `index-BChGaX_v.css`.
- **Rust:** `cargo clippy --workspace --all-targets -- -D warnings` (0 warnings), `cargo test -p spekin-server --test links` (2/2 pass), and workspace tests passed (except two pre-existing `amr_*` tests in `crates/spekin-server/tests/agent_models.rs` untouched by this change).
- **Live Playwright proof (`/l/milestonium` at `1764x936` and `1440x900`):**
  - Shell: `spApp=1`, `screenChip=S59`, `favStar=1`, `stages=8`, `legacyLpFiles=0`, `legacyLpStages=0`, `hasClaudeWorktrees=false`, `overflow=0`.
  - 02 Specification rendered `docs/PRD.md` (`49,251` chars, 8 doc switcher buttons).
  - 04 Frontend `Files` tab opened Clausarium-style subfolder Explorer (`42 folders · 124 files` in Frontend scope; `130 folders · 661 files` in `All (Project Root)`).
  - 08 Deployment showed `Live site UP 194 ms` + 4 summary cards + Releases card; missing-folder state showed `.lp-gone` banner with `Relink…` & `Unlink` and 8 disabled stages.

## What was not checked

- Real `git push` execution on `/l/milestonium` (by rule: never press Confirm on Push; push-confirm dialog flow is covered in vitest, S59 harness, and shared canvas check).
- Pre-existing `amr_has_no_list_when_vela_never_gave_one` and `amr_retries_only_a_passing_failure_and_remembers_its_last_list` in `crates/spekin-server/tests/agent_models.rs` (unrelated to linked projects).
