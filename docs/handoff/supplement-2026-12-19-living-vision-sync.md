# Handoff Supplement — 2026-12-19 — Cross-Session Living Vision & Transcript Sync (`S90`–`S93`, `F822`–`F841`)

## Scope & Pre-Implementation Gate

- **Mode**: `/spekin-mode` Stage 1 (`clarify-and-spec`) + Stage 2 (`spec-to-canvas` + `tastestack` Before & After + single-source interactive offline HTML) + Stage 2b (`engine-and-rlvr-slice` specification).
- **Worktree**: `/Users/ricodmarlon/orca/workspaces/Spekin/living-vision-sync` (branch `feat/living-vision-sync` off `origin/main` `b6062fa`). Deploy-only checkout `/Users/ricodmarlon/Developer/github/yravg/Spekin` untouched per `AGENTS.md` Rule 17.
- **Stage 3 Status**: **Paused before `apps/` and `crates/` UI/code edits** per `/spekin-mode` Stage 2 → Stage 3 gate (*`spec-before-canvas-before-code`*).
- **Permanent ID Locks & Rebase Buffer**:
  - **Reserved Rebase Collision Buffer**: `F816`–`F821` (6 IDs) explicitly left free so `item-104-phone-home` (`S80`: `F746`–`F750` → `F816`–`F820`) and `enterprise-delivery` (`ENT-01`: `F751` → `F821`) rebase cleanly onto `origin/main` (`b6062fa`, where PR #199 took `F746`–`F751`) with zero renumbering cascades.
  - **Screens**: `S90`–`S93` (appending cleanly after `S80` in `item-104-phone-home`, `S81`–`S84` in `enterprise-delivery`, and `S85`–`S89` in `design-workflow-ux`).
  - **Features**: `F822`–`F841` (**20 permanent buildable vertical-slice tickets**: 11 `New`, 9 `Partial`; 9 `P0`, 9 `P1`, 2 `P2`; 0 orphans).

## Deliverables Written in Worktree

- **Stage 1 Local Spec & Golden Vectors**: `docs/specs/living-vision-sync.md` (`GV-SYNC-01`: pure-integer Vision Certainty `54% → 98%` across 6 historical + live sessions; `GV-SYNC-02`: content-addressed `EV-12hex` idempotency, `<HOME_DIR> → ~` path scrubbing, secret redaction, `O_RDONLY` external stores, and 48-task `Dr. GRPO` / `DAPO` RLVR quote-certificate verifier).
- **Stage 2 Single-Source Generator**: `docs/design/living-vision-sync/build.mjs` + `boards-vision-sync.mjs`
- **Public-Safe Sample Dataset**: `docs/design/living-vision-sync/sample/meranti-vision-sync.mjs` (`Meranti Yard`, 0 personal paths, 0 secrets per `AGENTS.md` Rule 8)
- **Authentic Real-Chrome & Before Captures**: `docs/design/living-vision-sync/before/assets.json` (`chrome-top` 1440×106, `chrome-chat` 344×794, and live Meranti `s90-before`..`s93-before` screenshots)
- **Claude Design `.dc.html` Package**: `docs/design/living-vision-sync/project/` (`canvas.json`, `Main.dc.html`, `Index.dc.html`, `S90-living-vision-hub.dc.html` .. `S93-mobile-1024-palette-rlvr.dc.html`)
- **App Harness Manifest**: `docs/design/living-vision-sync/canvas-states.json` (`4 boards, 20 states`: 4 live Before + 16 After states)
- **Interactive Before & After HTML Canvas**: `docs/design/living-vision-sync/spekin-living-vision-sync-canvas.html` (Overview, Golden Vector `GV-SYNC-01` table, 20 filterable tickets, Before | After | draggable Split Slider across all 4 boards and 16 After states)

## Measured QA Gate Summary

- **Anatomy & Manifest Lint (`spec-to-canvas` + Spekin `tools/canvas/lint_boards.mjs`)**: `4/4 boards pass` (`20 states`, `canvas-states.json` emitted, 0 orphans).
- **Tastemaker Slop Scan (`slop-scan.mjs --fail-on error`)**: `tastemaker scan · 10 files · score 99 (A) · 0 errors · 0 warnings · 7 info` (only E15 file-length info notices on bundled `.dc.html`/canvas files).
- **Measured `contrast.mjs` Ratios**:
  - `--ink` (`#1F1F1F`) on `--canvas` (`#FAF9F5`): `15.65:1 AAA`
  - `--ink-dim` (`#6B6B6B` composited) on `--surface` (`#FFFFFF`): `5.33:1 AA`
  - `--ux-part-ink` (`#694105`) on `--ux-part-bg` (`#FEF3C7`): `7.99:1 AAA`
  - `--accent-ink` (`#994A28`) on `--accent-soft` (`#F7EDE9`): `5.42:1 AA`
  - `--ok-ink` (`#17593A`) on `--ok-soft` (`#EBF4EE`): `7.40:1 AAA`
- **Public-Repo Privacy & `rules.mjs` R7 Secret Scan**: `PASS` (`0` personal `/Users/*` paths, `0` secret token matches).
- **Not Run / Environment Note**: Headless Chromium PNG rasterization inside the remote Linux container timed out waiting on container shared-memory/zygote IPC; interactive HTML canvas verified directly in Gemini Canvas and saved in the Mac worktree for local browser/harness runs.

## Stage 2 → Stage 3 Owner Gate Decisions (With Recommendations)

1. **Connector Default Scope (`F827` / `F830`)**: Enable automatic read-only discovery for all 6 local sources (`~/.claude/projects`, `~/orca/workspaces/<App>/*`, `~/.gemini/antigravity`, `~/handoffs`, `~/Documents/AsideReviews`, and repo `/spekin-mode` files) strictly filtered by `ProjectAnchors` (`git worktree list --porcelain` + slug match), keeping unmatched sessions in an opt-in `Unassigned` tray? *(Recommendation: **Yes** — zero cross-app noise and strictly `O_RDONLY`.)*
2. **Build Order in Our Delivery Loop**: Rebase and land **`enterprise-delivery` (`S81`–`S84`)** onto `origin/main` (`b6062fa`, remapping colliding `F751 → F821`) **before** building Stage 3 code for `S90`–`S93`, so `S90`–`S93` can reuse `enterprise-delivery`'s `llm.rs` (local `Qwen4` / multi-provider runner), `mcp.rs` (`/api/mcp` JSON-RPC 2.0), and `worktree.rs` directly without duplicating server modules? *(Recommendation: **Yes** — rebase `enterprise-delivery` next in Loop Step 2, then implement `S90`–`S93` Stage 3 code on top of it, or build pure deterministic Stage 2b `spekin-core::vision_sync` in parallel.)*
