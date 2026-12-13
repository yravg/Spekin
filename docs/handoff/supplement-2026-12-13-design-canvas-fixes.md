# Supplement, 13 Dec 2026: Design canvas fixes (findings 5, 7, 8, 9, 13, 14), draft PR only

**Merged and live (14 Dec 2026):** PR #188 merged into main as `9768cb6` (merge commit, owner approval after the Aside re-test passed all six findings) and deployed with `tools/app/deploy-live.sh` from the live checkout: https://spekin.tail314bf8.ts.net serves `assets/index-Dfm6bEJo.js` (HTTP 200). Live proof: `PROOF_EMAIL=<temporary full person> PROOF_CODE=<its code> node tools/e2e/live/design-canvas-defects-proof.mjs https://spekin.tail314bf8.ts.net`, scrollbars shown, 1440x900 and 390x844: 37 PASS, 0 FAIL, 0 page or console errors. The temporary person was removed and the seeded test project deleted (Recently deleted) after the run.

Six clear Design canvas defects found while drawing inside Spekin ([shared stage layout](supplement-2026-12-13-shared-stage-layout.md) findings 5, 7, 8, 9; [canvas review features](supplement-2026-12-13-canvas-review-features.md) gaps 13, 14). Branch `fix/design-canvas-defects`, **draft PR #188** (https://github.com/yravg/Spekin/pull/188). Owner rule for these fixes: **draft PR only, no merge, no deploy to the live service.**

## Continue prompt

```text
Repo yravg/Spekin, branch fix/design-canvas-defects (draft PR #188). Read AGENTS.md, then
docs/handoff/supplement-2026-12-13-design-canvas-fixes.md. Next step: wait for Enrico's review of
PR #188; fix what he or CI asks; do not merge or deploy without him. Checks that must pass:
npm run gate; cargo clippy --release --all-targets -- -D warnings; cargo test --release;
node tools/e2e/live/design-canvas-defects-proof.mjs <local base url> (ALL PASS, own SPEKIN_DATA).
```

## Status

| # | Defect | Root cause | Fix | Status |
|---|---|---|---|---|
| 5 | 32 files to `POST …/files` → 400 "unexpected file field", no count | `…/files` is the one-file write route (field `file`); batches go to `…/upload` (field `files`, 12 at most). Both refusals said only "unexpected file field". | `crates/spekin-server/src/files/upload.rs`: the message names the field and the limit (`too many files: send files in the field "files", at most 12 files per upload`); `legacyCode` kept, `details.field` and `details.mostFiles` added. The limit stays 12 (it is the route's design, not a field typo). | done |
| 7 | Preview of a 1280 frame cut at 1440x900 | The iframe was 100 % of a ~1086 px work area. After the first fix (scaled), the Aside bot still saw a horizontal scrollbar: the frame was only as tall as the work area, so a tall page scrolled inside it and its own scrollbar (in a browser that shows scrollbars) took width from the 1280 px layout. Playwright hides scrollbars by default, so the first proof missed it. | `LiveElement.tsx`: the page keeps 1280 px and is scaled to the work area (Fit width, default; 100 % toggle); the frame is as tall as the page says (page-size script, also on the picker's bridged page via the raw route), the work area scrolls instead; picker overlay scaled. Phone viewer as tall as the page. Proof runs with visible scrollbars: scale 0.8367 = 1071 / 1280, work-area scrollWidth 1071 = clientWidth, page scrollWidth 1280 = its viewport, both edges inside; 390: scale 0.2797, viewer 671 px = 2400 x scale (`329ddd5`). | done |
| 8 | Thumbnails show only the top 900 px | Fixed 1280x900 cell; a sandboxed page cannot be measured from outside. | Rust preview route adds Spekin's own page-size script (`src/files/page-size.html`) on `?spkPageSize=1`; `LiveDesign.tsx` sizes each thumbnail from the page's message, only from that frame's window, clamped to 1–8 screens; a row is as tall as its tallest frame. | done |
| 9 | Frame title is the file name despite `<title>` | The server infers a manifest for a plain page whose title is the file name, and it always won. | Rust file list adds `pageTitle` (head `<title>`, decoded, one line, 120 chars); `chat.ts` names a frame by a written manifest title → page title → file name; inferred manifests do not count. | done |
| 13 | Preview / Compare frame picker wraps past ~8 frames | `.ap-live-pick` had `flex-wrap: wrap`. | `app.css`: one row, `overflow-x: auto`, buttons never shrink or wrap; the chosen frame is scrolled into view. Phone has no chip row (frames are list rows). | done |
| 14 | Images under `before/` invisible in the Design UI | The board reads HTML files only. | `chat.ts` also lists image files (`images`, by path); `shell/ProjectImages.tsx` shows them under the frames on the board, in the phone frame list and in the tablet rail (thumbnail, name, folder), with one viewer (whole image, path, Copy path with textarea fallback, Open, Close). Phone proof at 390x844: listed, viewer inside the screen, no sideways scroll (`f676815`). Not built (held for Enrico): S73 Before/After pair dialog (F700) and frame groups (gap 12). | done |

## Evidence (13 Dec 2026)

- `npm run gate`: exit 0 (rules ok 1964 files, design and fixtures in sync, 52 boards / 282 states lint, vitest 75 files / 681 tests, build, Rust fmt/clippy/test 869 passed, contracts current).
- `cargo clippy --release --all-targets -- -D warnings`: clean. `cargo test --release`: 869 passed, 0 failed.
- New Rust tests: `engine_files.rs` (`the_list_names_a_page_by_its_own_title`, upload refusal messages on both routes, page-size script on the preview route). New vitest: thumbnail height from the frame's own message, preview fit, frame titles, image list and viewer.
- Browser proof `tools/e2e/live/design-canvas-defects-proof.mjs` on a local `--prod` build (ports 5273/8887, its own `SPEKIN_DATA`), at 1440x900 and 390x844: **29 PASS, 0 FAIL**, 0 page errors, 0 console errors (the two deliberate upload 400s excepted), no sideways scroll. Key numbers: Preview page 344..1430 inside work area 344..1430 (scale 0.848); thumbnail of a 2400 px page 320x600; picker 12 buttons, 1 row, 42 px high; image viewer on top, clipboard = `before/review-board.png`.
- Shared yravg-extensions canvas check (57b593e, ports 5280/5281): `lock: 60 screens, PASS`; `board-diff: 194 PASS, 0 FAIL`; `canvas-states: 35 boards, 194 states, 194 PASS, 0 FAIL, 88 SKIP`.
- Proof log in the PR: https://github.com/yravg/Spekin/pull/188#issuecomment-7674813281

## Preview for re-testing

- `https://enricos-mac-mini.tail314bf8.ts.net:8471/` (tailnet only, `tailscale serve --https=8471` → `127.0.0.1:5273`). It is a **separate** branch build with throwaway data, not the live service. Other devices **must sign in** (S62 e-mail + code); add a person on the Mac with `SPEKIN_DATA=<that data dir> npm run people -- add <email>`. On the Mac itself, `http://127.0.0.1:5273` needs no sign-in.
- On the owner's Mac it runs in the Orca terminal "Spekin PR188 preview :5273" (kept open). Processes started from an agent shell get a SIGTERM after a while; use a kept-open terminal.
- Rebuild it: `SPEKIN_DATA=$(mktemp -d) SPK_API_PORT=8887 SPK_WEB_PORT=5273 SPEKIN_CLOUD=off npm run app -- --prod`; stop with Ctrl+C and `tailscale serve --https=8471 off`.

## Combined preview for the Aside bot (PR #188 + PR #189, local only)

- Worktree `../pr188-item92-preview`, commit `35baecc` = PR #188 `329ddd5` (was `03e85b3` on `f676815`) merged with PR #189 `78d6807` (AGENTS.md: both entries kept). **Not pushed.**
- Runs in the Orca terminal "Spekin PR188+189 preview :5474": `SPEKIN_DATA=~/.spekin-preview-pr188-item92 SPK_API_PORT=8874 SPK_WEB_PORT=5474 SPEKIN_CLOUD=off SPEKIN_PUBLIC_URL=https://enricos-mac-mini.tail314bf8.ts.net:8472 npm run app -- --prod`, served by `tailscale serve --bg --https=8472 http://127.0.0.1:5474` (tailnet only). Stop: Ctrl+C there, `tailscale serve --https=8472 off`.
- Seeded (throwaway data only): project "Design canvas fixes (test)" `7d1c5e2a-3b4f-4a6e-9c1d-188a00000001` with 13 frames (01 is 1280 wide, 2400 px tall, with a `<title>`; 02 has no title; 04, 08, 12 are 1600 px tall) and 3 images under `before/`. The same files under the engine id `meranti-yard` (Spekin refuses to register that id: it is the sample), so a samples person can read them through the API.
- People on that preview only: `aside-spekin@yraveragehub.io` Samples only (set-password link, 30 min, one use) and `aside-spekin-write@yraveragehub.io` full scope on this throwaway data (the only way to write: a password never signs in a full person, PR #189 unchanged). Its normal sign-in code is handed out through a one-shot reveal page (`~/.spekin-preview-pr188-item92/oneshot/oneshot.mjs`, tailnet port 8473): a GET shows only a button `id="reveal"` (form POST); the POST shows the code once, alone in `<output id="code">`; then every request gives 410; it stops and turns its port off at the expiry (75 minutes, last argument). The code is 23 characters: four groups of five from `abcdefghjkmnpqrstuvwxyz23456789`, joined by `-`. Owner decision (13 Dec): no password for the write account, not even on the preview; PR #189 stays as built. No code is in git or in any message.
- A fresh code for the next run: `curl -s -X POST http://127.0.0.1:8874/api/people/code -H 'content-type: application/json' -d '{"email":"aside-spekin-write@yraveragehub.io"}'` writes the JSON; put only its `code` into a 0600 file and start `node oneshot.mjs <file> 5475 8473 <link.json> <email> 75` after `tailscale serve --bg --https=8473 http://127.0.0.1:5475`; the link is in `link.json`. A fresh set-password link: `POST /api/people/setup {"email":"aside-spekin@yraveragehub.io"}` on 8874 (or /settings/people on http://127.0.0.1:5474).
- What a samples person sees: the sample pages only. `/p/meranti-yard` and `/p/meranti-live` are fixture screens, so the real Design view (findings 7, 8, 9, 13, 14) is not reachable with samples scope. It can read the fixes server side: `/od/api/projects/meranti-yard/files` (`pageTitle`, the before/ images), raw images, and the preview page with the page-size script. All writes are 403.
- Probe (two throwaway people, removed after): 18 PASS, 0 page and console errors over the tailnet, at 1440x900 and 390x844.

## Not checked

- Tablet width (the rail shows the images; not measured in a browser); dark theme.
- The live S51 board captures were not retaken: the drawn states have no images and two frames, so they look the same; their notes ("Preview … at full width") match.
- A page taller than eight screens is cut at 7,200 px in its thumbnail (by design).
