# Supplement, 13 Dec 2026: the 11 approved live-app audit fixes

A separate supplement. It edits no other handoff. Source: the ranked fix plan in
[supplement-2026-12-12-live-app-audit.md](supplement-2026-12-12-live-app-audit.md). Enrico approved lines 1, 2, 3, 4, 5,
7, 8, 10, 13, 14 and 15 on 13 Dec. Lines 6 (already built as S59), 9, 11, 12 and 16 were not built here: 9, 11 and 12 get
boards first (another worker), 16 is Enrico's decision.

## Continue prompt

```
Repo yravg/Spekin, branch main. Read AGENTS.md, then docs/handoff/supplement-2026-12-13-audit-fixes.md,
then docs/handoff/supplement-2026-12-12-live-app-audit.md (the fix plan).
The 11 approved lines are built and live. Next: lines 9, 11 and 12 once their boards are approved
(board first), then line 16 (Enrico decides: interview or one-shot drafts).
Never edit /Users/ricodmarlon/Developer/github/yravg/Spekin: it is the live checkout, deploy-only.
Work in a worktree, push to main, then: tools/app/deploy-live.sh (the watcher also does it within 5 minutes).
Checks before each push: npm run gate (exit 0); for UI changes the touched boards' state gate
(APP_URL=http://127.0.0.1:<port> node tools/harness/state-gate.mjs <board>) on a sample dev server you started
yourself; after the deploy: node tools/e2e/live/audit-fixes-proof.mjs https://spekin.tail314bf8.ts.net hatchpos
(0 page errors, 0 sideways scroll at 1440 and 390).
```

## Status per plan line

| Line | Fix | Status | Commit | Evidence |
| --- | --- | --- | --- | --- |
| 1 | Live address = pinned `origin/main` build, restarted after each merge; nobody edits that checkout | done | `9f2f53f` | `npm run app -- --prod` (release server, built bundle, `vite preview`); `tools/app/deploy-live.sh`; watcher `com.yravg.spekin.deploy` every 5 min. Deploy record below. |
| 2 | Honest stage text | done | `728ec82` (+ words in `8ab42bc`) | Rust `spekin_core::design_stage` (unit test); live shell `data-gap`; vitest `live-project.test.tsx`; live proof prints the wording |
| 3 | One New-project door; no silent domain | done | `5db43dd`, `ec42211` (test types) | vitest `live-home.test.tsx`, `live-mobile.test.tsx`; live proof line 3 at 1440 and 390 |
| 4 | Linked scan honours `.gitignore`, skips `.claude/` and nested worktrees, caches the list | done | `2a4466c` | Rust test `the_scan_honours_gitignore_and_skips_agent_worktrees_and_nested_checkouts` (`tests/links.rs`) |
| 5 | Gate fails on intent-only handlers in live mode; Demo badge | done | `886564b` | rule R12 in `tools/checks/rules.mjs` (fires on a probe in `ProjectCard`, passes on main); `demo-badge.test.tsx`; live proof line 5 |
| 7 | Cache the agent list, rescan button | done | `ec42211` | Rust unit test `list_cache_tests`; live proof: second visit in tens of ms, Scan again sends `?fresh=1` |
| 8 | Meranti Planning = project shell; S04 only from Add feature; English label | done | `dc30ae8`, `690eb83` | `planning-route.test.tsx`; state gate S04 6/6, S05 5/5, S06 5/5, S15 6/6, S58 6/6; board S04 rebuilt |
| 10 | Live header = S35 header (Cmd+K, EN/ID, increment, inspector) | done | `8ab42bc` | vitest `live-project.test.tsx` (header, inspector, EN/ID); live proof line 10 |
| 13 | Compare fit-to-width; rename; stage-scoped chats | done | `2af9726`, `b5fd0da`, `ac8570d` | vitest `live-edit.test.tsx`, `live-home.test.tsx` (rename), `chat-scope.test.ts`; live proof (Rename opens, cancelled) |
| 14 | Credits meter only when hosted credits apply | done | `3e8279c` | vitest `live-project.test.tsx`; live proof line 14 |
| 15 | `/masuk` phone, thumbnail names, keyboard rows, gate labels, quieter 4xx, linked count, no binary paths | done | `77f0040`, `9f2f53f` (phone header) | `link_folder_dialog.rs`; vitest `live-agents.test.tsx`; live proof: `/masuk` no sideways scroll at 390, names, count, no paths |

## Line 2: the exact wording (for Enrico to check)

Stage bar, Design (Rust, from frames drawn and frames accepted):
- no frame: **Not started**
- frames drawn, none accepted: **N to review**
- some accepted: **A of N accepted**
- all accepted: **A accepted**

Stages 04 to 08, "What is missing", in the order the work happens:
- nothing saved at all (no idea, no draft, no revision, no frame, no run): **Nothing saved in Spekin yet: plan it or link its folder.** Buttons: Go to Planning, Link its folder.
- spec not accepted: **An accepted specification. Accept spec.md in Specification first.** Button: Go to Specification.
- no accepted frame: **An accepted Design frame. Accept a frame in Design first.** Button: Go to Design.
- both accepted: **Frontend build contracts and their evidence for this project. Your agent builds from the Design hand-off; its results are not read back into this stage.** (Backend: "Backend build contracts and their evidence"; Integration: "Integration checks and release readiness"; Testing: "Verification results and the review report"; Deployment: "A release and its deployment".) Button: Open Hand-off.

Above it: **Nothing saved for this stage.** plus what the stage holds (for example "Frontend build contracts and their evidence appear here."). The readiness banner says the same sentence for an empty project, "No frames yet." or "Frames: … ." on Design, and "Missing: …" on 04 to 08. Bahasa Indonesia versions are in `apps/web/src/shell/live-words.ts`.

## What changed where

- Rust: `crates/spekin-core/src/planning.rs` (`design_stage`), `crates/spekin-server/src/live.rs` (planning view computes Design), `files/mod.rs` (`drafted_frames`), `linked.rs` (scan via the `ignore` crate, 30 s cache, quiet suggest-name), `agents/host.rs` + `agents/mod.rs` (15 s list cache, `?fresh=1`).
- Web: `shell/LiveProjectShell.tsx` (stage gap, S35 header, inspector, EN/ID, meter), `shell/live-words.ts` (EN/ID words), `projects/LiveProjectsHome.tsx` (one door, rename, linked count), `routes.tsx` (Planning route), `spec/SpecDepthWorkArea.tsx` (Add feature), `workspace/DemoBadge.tsx`, `workspace/Palette.tsx` (`openPalette`, badge), `shell/LiveReview.tsx` (fit), `shell/chat-scope.ts`, `ui/keyClick.ts`, `models/LiveAgents.tsx`, `app.css`.
- Gate: `tools/checks/rules.mjs` R12. Harness paths S04, S05, S06, S15, S58 now start S04 at `?artifact=feature`.
- Board: `docs/design/spekin-canvas/boards-gap-a.mjs` label "Enough, write the pitch (Cukup, buat pitch)", boards rebuilt, `canvas-states.json` rewritten.
- Deploy: `tools/app/run.mjs --prod`, `apps/web/vite.config.ts` (preview proxy), `tools/app/deploy-live.sh`, `tools/app/install-mac.sh` (`--prod`, watcher).

## The live address (line 1)

- Live checkout: `/Users/ricodmarlon/Developer/github/yravg/Spekin`, detached at `origin/main`. Deploy-only: nobody edits it. `deploy-live.sh` refuses to run when it has tracked changes. Its untracked `vendor/` (old OpenDesign) is left alone.
- `com.yravg.spekin.app` runs `npm run app -- --prod` (port 5173, API 8787). `com.yravg.tsnode.spekin` serves it at https://spekin.tail314bf8.ts.net/.
- `com.yravg.spekin.deploy` runs `tools/app/deploy-live.sh --if-new` every 300 s: when `origin/main` moved it pins, restarts and waits for HTTP 200. Log: `~/.local/share/spekin/logs/deploy.log`; one line per deploy in `~/.local/share/spekin/deploys.log`.
- Manual: `tools/app/deploy-live.sh` (deploy now), `--status`. Undo everything: `tools/app/install-mac.sh --remove`.
- Plain-shell equivalent (any agent): `cd <live checkout> && git fetch origin main && git checkout --detach origin/main && launchctl kickstart -k gui/$(id -u)/com.yravg.spekin.app`.

### Deploy and proof, 13 Dec 2026

| Check | Result |
| --- | --- |
| `npm run gate` before each push | exit 0 (lines 2, 3, 4, 7 at `ec42211`; all lines at `0467b2a`, after rebasing on `be6138e`) |
| Shared canvas check (yravg-extensions `57b593e`, sibling checkout `/Users/ricodmarlon/Developer/github/yravg/yravg-extensions`) | lock PASS (51 screens); board-diff 174 PASS, 0 FAIL; canvas-states 174 PASS, 0 FAIL, 103 SKIP (live-only) |
| State gate, boards touched by line 8 | S04 6/6, S05 5/5, S06 5/5, S15 6/6, S58 6/6 |
| Live checkout | detached at `0467b2a`, `npm run app -- --prod`, log line "running in live mode (built, pinned to this checkout)" |
| `https://spekin.tail314bf8.ts.net/` | 401 without sign-in; HTTP 200 after the tailnet token |
| `node tools/e2e/live/audit-fixes-proof.mjs https://spekin.tail314bf8.ts.net hatchpos` | 62/62 PASS, 0 page and console errors, 0 sideways scroll at 1440x900 and 390x844 |
| Same proof on `http://127.0.0.1:5173` | 60/60 PASS |
| Milestonium link files (`GET /api/links/milestonium/files`) | 1,568 files (audit: 5,310), 0 under `.claude/`, not truncated; 28 ms cold, 1.3 ms cached |
| `GET /api/agents` | 2 ms from the cache (audit: 3.4 to 3.7 s); the web proof saw 44 to 45 ms for a full reload of Models and usage |


## Known limits and what was not checked

- EN/ID switches the live shell's own words (stage names, header, empty stages, inspector). Server-written statuses ("Not started", "Ready") and the Planning and Design screens stay English.
- Stage-scoped chats split one engine conversation by the planning mark; a legacy conversation's design turns stay in Design, planning turns in Planning.
- Rename is on the desktop card menu; the phone list has no Rename yet.
- Rename and Create were not pressed on the live app (read-only proof); they are covered by vitest with fakes.
- Compare fit-to-width is checked in vitest (class and FitFrame) and by the layout fix; no live project with two frame revisions was available for a live screenshot.
- The R12 rule checks the live entry screens and the symbols they import; a handler that reaches `recordIntent` through a callback prop passed from a demo screen is not traced.
- `tools/e2e/live/od-*.mjs` (OpenDesign-era proofs) still click the old home Start path; they are not part of the gate.
- Windows and other browsers.
