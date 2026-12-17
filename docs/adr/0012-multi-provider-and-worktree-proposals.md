# 0012. Multi-provider LLM runner and isolated git-worktree coding proposals

Status: accepted, 17 Dec 2026. Approved by owner in `docs/handoff/enterprise-full-delivery.md`.

## Context

Spekin's workspace settings (`S79`, `crates/spekin-server/src/settings.rs`) persist an active provider (`anthropic`, `openai`, `openrouter`, `local`), a model ID, a write-only API key, a local OpenAI-compatible endpoint URL, and coding hand-off preferences. However, live runs (`runs/start.rs`), stage chat (`chat.rs`), and the PRD interview (`interview.rs`) did not read `StoredSettings`: runs rejected every non-Claude agent with `501`, interview questions stepped through a fixed 12-question static array ignoring the project's idea and domain, and Stages 04 to 07 had no safe mechanism to run coding agents against a linked repository without mutating the developer's dirty working tree.

## Alternatives

1. **Keep local `claude` CLI only and let agents edit linked folders in place.** Rejects teams using OpenAI, OpenRouter, or self-hosted local models (`llama-server`, Ollama, oMLX) and risks corrupting uncommitted work in a linked git repository.
2. **Require an external cloud agent service for all Planning and Build runs.** Breaks Spekin's local-first, offline-capable architecture (ADR 0002, ADR 0005).
3. **Provide one Rust `LlmProvider` runner reading `StoredSettings` (Anthropic, OpenAI/OpenRouter, Local OpenAI-compatible HTTP, plus installed local CLIs) and execute all Stage 04–07 repository edits inside isolated throwaway git worktrees that emit reviewable `Proposal` diffs.** (chosen)

## Decision

- `spekin-server` exposes an internal `LlmProvider` abstraction backed by `StoredSettings` (`anthropic` Messages API, OpenAI/OpenRouter/Local `/v1/chat/completions`, and installed CLI adapters). Raw API keys stay server-side and never appear in HTTP responses, logs, or error bodies.
- `01 Planning` uses the active provider when configured (with deterministic domain-aware fallback when offline and no local endpoint is running) so questions adapt to the project's idea, domain, and attached files.
- All Stage 04–07 coding runs on a linked repository create a temporary detached git worktree (`git worktree add --detach`), execute changes and verification commands there, capture `git diff`, remove the temporary worktree, and store a `Proposal`. Nothing touches the user's linked working tree until the user explicitly accepts and applies the proposal.
- Contract check runs (`POST /api/projects/{id}/contracts/run`) execute real verification commands (`SPEKIN_CHECK_RUNNER` or declared check commands inside `SPEKIN_ALLOWED_ROOTS`) and record honest exit codes, commit SHAs, durations, and 4 KB logs; unlinked projects with no runnable command remain `NotRun` rather than fabricating a 40 ms pass.

## Consequences

- Teams can run Spekin end-to-end with Anthropic, OpenAI, OpenRouter, or air-gapped local OpenAI-compatible servers (`http://127.0.0.1:8080/v1`) as well as local coding CLIs.
- Dirty working trees in linked folders are preserved unconditionally; applying an accepted worktree proposal refuses cleanly (`409 Conflict`) if the target files in the linked branch have conflicting uncommitted edits.
