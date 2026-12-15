# Item 103 — Design canvas gap batch 2

Draft only. Not merged, not deployed. The item stays open until a live deploy, which this task does not do.

## Continue prompt

Repo yravg/Spekin, branch `feat/item-103-canvas-gap-batch-2`. Read this file. The three gaps are in `crates/spekin-core/src/frame_board.rs`, `crates/spekin-server/src/live_frame_board.rs` and `apps/web/src/shell/GapBatch.tsx`. Do not merge and do not deploy. Next step is the owner's review of the draft pull request.

## What shipped

| Gap | Behaviour | Status |
| --- | --- | --- |
| Add a frame from the screen | Reads the selected page (or a viewport note), stores `screen-N.html`, and the next Design chat send includes that path | done on the branch |
| Frame groups | Group, rename, collapse, and move every frame in the group by the same offset | done on the branch |
| Read-only share | `/share/<token>` opens only after sign-in (this computer counts as signed in). The view hides writes and `x-spekin-share` makes the server answer 403 | done on the branch |

## Not checked

- Live Tailscale deploy.
- A second signed-in person on another device.

## Evidence

- `npm run gate` green after `cargo fmt`: rules, sync, canvas lint, typecheck, vitest 1633, web build, `cargo fmt --check`, clippy `-D warnings`, `cargo test --workspace`, contracts current.
- Browser proof `node tools/e2e/live/canvas-gap-batch-2-proof.mjs http://127.0.0.1:5197`: 26 passed, 0 failed, at 1440x900 and 390x844, each on its own project. Clicks: Add frame from screen, two frame ticks, Group frames, Collapse, Move right, Share project, then open `/share/<token>`. Seen: "is in the next run", "Grouped 2 frames.", Expand, "Read-only link copied", "This link is read-only.", no Add-frame button, POST groups 403, no sideways scroll.
