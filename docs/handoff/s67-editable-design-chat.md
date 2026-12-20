# S67 Design chat can edit project files

**Status:** Implemented in `feat/design-chat-writable`; final verification is being rerun after the security review. Not merged or deployed.

## Behavior

- The Design canvas chat uses the local Claude CLI with the known project folder as its working directory (linked folder IDs resolve through Spekin's saved link record; native IDs resolve through the saved project record).
- The linked Design chat defaults to read-only. A visible “Allow edits” control explicitly grants file-write capability for the next message only, then resets. That is an approval of tool access for the turn, not a guarantee that the user's request itself is an edit.
- The server selects `Read,Glob,Grep` for read-only turns and `Read,Edit,Write,Glob,Grep` for explicitly approved turns, sets the working directory from a stored link/project record, adds `--strict-mcp-config`, and passes an empty `--setting-sources` list to avoid loading user, project, or local settings. No `Bash` tool is exposed. The `local_only` route guard rejects foreign origins and non-loopback hosts. The tailnet gateway continues to reject samples-only POST requests; as with sibling local APIs, loopback callers are trusted.
- Questions remain read-only in the other DesignWorkArea caller. Samples-only access stays blocked in the UI and by the tailnet write gate.
- The chat context badge says “project context”; the context itself is still read-only input to the agent.

## Evidence

- `cd apps/web && npm run typecheck` — passed after adding the shared API's explicit `allowEdits: false` call for the other DesignWorkArea.
- `cd apps/web && npm test -- src/stage-layout/linked-canvas-chat.test.tsx` — passed (2 tests: explicit per-message edit control and samples-only refusal).
- `cargo fmt --all -- --check` — passed on final changes.
- `cargo test -p spekin-server --test stage_chat` — passed (loopback guard, read-only flags, explicit edit flags, stored-folder cwd, in-folder write and unknown-project refusal).
- `cargo test -p spekin-server chat:: --lib` — passed (1 focused prompt test).
- `cargo clippy --workspace --all-targets -- -D warnings` and `cargo test --workspace -- --test-threads=1` — passed before the final `--setting-sources` hardening adjustment; the focused backend test passed again afterward.
- `npm run gate` — passed with cargo on PATH before the final Rust-only setting-source adjustment; `npm run typecheck` and the focused chat UI test passed again afterward.
- `npm run check:contracts` — passed.

## Not verified

- Real Claude CLI end-to-end: the server integration test uses a fake CLI. The local CLI help accepts `--strict-mcp-config` and an empty `--setting-sources` argument, but an authenticated real run was not performed.
- Live `/l/milestonium` deployment or UI proof: this branch is not merged or deployed.
