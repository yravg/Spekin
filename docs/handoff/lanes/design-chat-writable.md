# Linked Design chat writable lane

**Status:** done, not merged or deployed. Branch `feat/design-chat-writable`.

## Shipped in this lane
- The linked Design chat now defaults to read-only and has an explicit `Allow edits` button for one message; permission resets after each send.
- Server resolves the folder from stored link/native project records, uses read-only or edit-capable file-tool allowlists, rejects foreign origins/non-loopback hosts, disables inherited MCP config, and avoids loading user/project/local settings.
- Samples-only remains blocked by the UI and tailnet gate; the other DesignWorkArea caller stays read-only.
- Refreshes the board after a reply and has regression coverage for UI, sample refusal, local route guard, flag selection and in-folder writes.

## Evidence
- `npm run gate` passed with cargo on PATH before the final Rust-only settings-source adjustment.
- `cargo clippy --workspace --all-targets -- -D warnings` and `cargo test --workspace -- --test-threads=1` passed before that final adjustment.
- Final focused checks passed: `cargo fmt --all -- --check`, `cargo test -p spekin-server --test stage_chat`, `cargo test -p spekin-server chat:: --lib`, `npm run typecheck`, focused linked chat Vitest, and `npm run check:contracts`.
- Detailed evidence and caveats: `docs/handoff/s67-editable-design-chat.md`.

## Next step / not checked
- Rebase the feature branch on current `origin/main`, push this branch, and open a PR for owner review. Do not merge or deploy before review.
- No authenticated real-Claude run or live browser/deployment proof was performed.
