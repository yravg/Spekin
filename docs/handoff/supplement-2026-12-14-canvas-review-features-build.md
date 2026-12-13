# Supplement, 14 Dec 2026: Item 94 build (S73-S75 Design canvas review features), draft PR

Enrico approved frames S73-S75 and all 8 recommendations of [supplement-2026-12-13-canvas-review-features.md](supplement-2026-12-13-canvas-review-features.md) on 14 Dec 2026. This is the build: Rust server and storage first, then the live Design board, in the approved order S75 comment threads, S74 marks and notes, S73 Before / After pairs. **Draft PR only: not merged, not deployed.**

## Continue prompt

```text
Repo: yravg/Spekin, branch: yravg/design-canvas-review-features (draft PR, see below). Do not merge or deploy.
Read first: AGENTS.md, then docs/handoff/supplement-2026-12-14-canvas-review-features-build.md,
then docs/handoff/supplement-2026-12-13-canvas-review-features.md (the approved frames and rules).
State: S73-S75 are built (Rust crates/spekin-core/src/frames_review.rs, store files, routes in
crates/spekin-server/src/live_frames_review.rs; UI apps/web/src/shell/LiveFrameNotes.tsx wired into
LiveDesign.tsx, LiveElement.tsx, LiveReview.tsx; phone apps/web/src/mobile/LivePhoneNotes.tsx).
Next step: Enrico reviews the preview and the draft PR; fix what he says, keep CI green.
Checks that must pass: npm ci && npm run gate; cargo test --release; cargo clippy --release --all-targets -- -D warnings;
node tools/e2e/live/canvas-review-features-proof.mjs http://127.0.0.1:<web port> <png dir>  (0 failed) against a build
with its own SPEKIN_DATA; the shared canvas check (lock PASS, 0 FAIL).
```

## Status

| Part | Status | Evidence |
| --- | --- | --- |
| Rust rules `spekin-core::frames_review` (threads, marks, pairs, hand-off notes) | done | 7 unit tests in the module; `cargo test --release` |
| Storage `spekin-store-fs` (`design-threads.json`, `design-marks.json`, `design-pairs.json`, read-change-write under the lock) | done | used by the HTTP tests |
| Endpoints + audit (`/api/projects/{id}/frames/{review,threads,marks,pairs}`) | done | `crates/spekin-server/tests/frames_review.rs`: valid, 404 unknown frame, 422 bad path, 409 stale for each |
| Person names (`x-spekin-person` set by the tailnet gate; client copies stripped) | done | `apps/web/src/tailnet-gate.test.ts` "names the signed-in person …" |
| S75 comment threads UI (F708-F712) | done | `apps/web/src/shell/live-frame-notes.test.tsx`; live proof |
| S74 marks and notes UI (F703-F707) | done | same |
| S73 pairs UI (F692, F700-F702) | done | same |
| Phone (rule 5) | done | phone test in the same file; live proof at 390x844 |
| Hand-off notes (rule 4) | done | `the_handoff_carries_marks_and_open_threads_beside_byte_equal_pages` |

Commits (oldest first): server `feat(design-review): Rust threads, marks and pairs …`, UI `feat(design-review): S75 threads, S74 marks, S73 pairs …`, `feat(design-review): S74 marks on the board and S73 pair Before as a Compare side`, `test(design-review): live proof …`, docs. The three features share one Rust module and one UI module, so they are a commit group (server, then UI) rather than one commit per feature.

## How it works (the approved rules)

1. **Pairs are metadata** (`design-pairs.json`); `GET …/frames/review` lists `suggested` pairs where `before/<name>.(png|jpg|jpeg|webp)` matches a frame `<name>.html`. The Pair dialog lists that image first and selects it.
2. **Marks anchor to the element.** A click through the engine's selection bridge (the same pickable page Edit element uses) gives a CSS path plus a place as a share of the page. When a frame has a newer accepted revision than its marks, the browser reads the page as written (no scripts run, `DOMParser`) and posts `…/marks/carry` naming every mark as found or lost; the server refuses a carry that leaves one out. Lost marks stay, listed under "Lost on rN" with Place again / Delete, and a banner says "22 of 24 marks found their element on r3 …".
3. **A thread keeps its revision.** It shows "on r2 · page changed since" with View r2 / Compare r2 · r3 (Compare opens with r2 on the left); when its element is gone the card says so and offers Place again (`…/threads/{t}/place`, the only move to a newer revision).
4. **Hand-off:** `review/marks.json` and `review/open-threads.md` are added beside the pages and at the end of the agent prompt. Pages and the manifest id are unchanged (tested byte-equal).
5. **Phone:** threads in a bottom sheet with Reply and Resolve; marks and pairs read-only (no Pair, Move, Delete or new pins).
6. **Who writes:** every write takes the person from `x-spekin-person`, which only the tailnet gate sets (the signed-in e-mail; "owner" on this computer). A "samples" person's writes are refused by the gate (403) and the UI shows no write controls (`/__spekin/me` scope). The agent writes only `…/threads/{t}/answer`, and only after an ask that has no answer; there is no agent resolve.
7. **Accept with open threads** shows "n open comment threads on this frame; you can still accept" in Compare and does not block.

Every write appends one audit entry (`action: review`) under the person who made it.

### Endpoints

`GET /frames/review` · `GET|POST /frames/threads` (`?path=&status=open|resolved|all`) · `POST /frames/threads/{t}/{replies,resolve,reopen,place,ask,answer}` · `GET|POST /frames/marks` · `POST /frames/marks/carry` · `PATCH|DELETE /frames/marks/{m}` · `POST /frames/pairs` · `DELETE /frames/pairs/{p}`, all under `/api/projects/{id}`. Errors: 422 bad path or input, 404 unknown frame / project / item, 409 stale revision, already paired, already resolved, no ask waiting.

Storage differs from the proposal in one way: one file per list (`design-threads.json`, …) beside `design-draft.json`, not a file per frame key, because frame paths contain `/`.

## Verification (14 Dec 2026)

- `npm run gate`: rules ok, design and fixtures in sync, 52 boards pass the board lint, typecheck, 77 test files / 713+ tests pass, build, Rust fmt/clippy/test, contracts current.
- `cargo test --release --workspace` 0 failures; `cargo clippy --release --all-targets -- -D warnings` clean.
- Shared yravg-extensions canvas check against the sample app: `lock: 64 screens, PASS`, `202 PASS, 0 FAIL, 83 SKIP`. `npx vitest run apps/web/src/workspace/screens.test.ts` 13 passed.
- Live proof `node tools/e2e/live/canvas-review-features-proof.mjs http://127.0.0.1:5494 <dir>`: **168 passed, 0 failed** on 14 Dec after the follow-ups (32 screenshots; adds tablet 768x1024, a dark OS setting, WCAG contrast of every Item 94 text at 4.5:1 / 3:1 large, a thread from another person shown without a reload, a real drag of a mark pin, the phone frame-list switch). First run: 104 passed, 24 screenshots, scrollbars shown. Every drawn state at 1440x900 (S75 empty, in use, resolved, on the board, revision changed with element gone and found, Compare r2 from a thread, many threads 40/12; S74 empty, adding a mark, in use, layer off, on the board, many marks 26, new revision 24 found / 2 lost; S73 empty, pairing, after, before, Compare with the image side, side changed and side gone) and the phone state of each at 390x844. Each: 0 page and console errors, `scrollWidth <= innerWidth`, the pane beside the page with 0 px² overlap, no frame head cut off. A new thread and a new mark are made by real clicks on the page through the selection bridge.

## Preview (owner's Mac, tailnet only)

- `https://enricos-mac-mini.tail314bf8.ts.net:8494/` (other devices sign in; add a person with `SPEKIN_DATA=~/.spekin-preview-item94 npm run people -- add <email>`); on the Mac `http://127.0.0.1:5494`.
- LaunchAgent `com.yravg.spekin.preview-item94` runs `node tools/app/run.mjs --prod` in the separate worktree `../hraesvelg-item94-preview` (detached at the branch head) with `SPEKIN_DATA=~/.spekin-preview-item94`, `SPK_WEB_PORT=5494`, `SPK_API_PORT=8894`, `SPEKIN_CLOUD=off`; served by `tailscale serve --bg --https=8494 http://127.0.0.1:5494`. It holds only the proof's throwaway projects ("Review threads", "Review marks", "Review pairs", "Review many threads").
- Update it: `git -C ../hraesvelg-item94-preview checkout --detach <sha> && launchctl kickstart -k gui/$(id -u)/com.yravg.spekin.preview-item94`.
- Stop it: `launchctl bootout gui/$(id -u)/com.yravg.spekin.preview-item94; tailscale serve --https=8494 off`; then `git worktree remove ../hraesvelg-item94-preview` and remove `~/.spekin-preview-item94`.

## Held (not built, as approved)

Add frame from the UI, replace on re-upload, developer-tool domain, share link, frame groups.

## Known limits and what was not checked

- Closed on 14 Dec (auto mode, build as drawn):
  - Other people's pins and threads appear without a reload: the open Design board (desktop and phone) reads `…/frames/review` again every 5 s while the page is visible (`FrameNotes.watch`, the same visible-only poll as the sign-in check); an unchanged answer redraws nothing.
  - S74 draws "Drag a pin to move it": a mark pin dragged more than 4 px moves the mark (a free point on the current revision, so it no longer follows an element); a click still selects; Move then a click on the page is the keyboard way.
  - S73 phone draws the Before | After switch on a paired row of the frame list (read-only); added. **No phone Compare:** none of the S73-S75 phone states draws one, so it is left out.
  - Tablet 768x1024 and a dark OS setting are in the proof. Spekin has no dark theme of its own (no `prefers-color-scheme` rule), so "dark" checks that nothing breaks. Fixed: PARTIAL text was 3.19:1 (now dark amber ink, amber dashed border kept); the dark Resolve / Add mark actions had dark text inside phone and tablet sheets.
- Not checked: screen-reader pass; the drawn frames' own `render-frames.mjs` / `check-live.mjs` (the frames were not changed).
- The local Qwen4 worker was not used: the work was one tightly coupled change across Rust, gate and UI.
