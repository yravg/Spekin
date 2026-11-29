# Real app: from drawn states to a working product (owner, 29 Nov 2026)

> **Continue prompt (any agent):** Repo `yravg/Spekin`, branch `main`. Read `AGENTS.md`, then this file, then `docs/adr/0008-persistence.md` and `docs/adr/0005-model-sources.md`. Take the first RA card below whose status is `open` and whose "Needs" are done. Work in your own worktree and branch `ra-<n>-<slug>`. Done = the card's **Proof** passes in a real browser against `npm run app`, plus `npm run gate` exit 0 and `npm run harness` all pass (sample mode must not regress). Push the branch; the lead merges.

## Why

Owner, 29 Nov 2026: "I still see the app become interactive, not a real app that can be used. Make it usable and works just like open-design."

Up to IMP-73 the app matches every drawn board, but almost every action only *records intent*: projects, frames, chat, references and hand-off files come from the fictional sample (`@spekin/sample`). The Rust server holds one seeded project in memory, and nothing calls a model. OpenDesign (the reference) is a working studio: you create a project, type a request, a local coding agent writes a design as a single HTML file, it shows in a sandboxed preview, you iterate, and you export it.

## Decisions (lead, 29 Nov 2026; owner can overrule)

- **RA-D1 Two modes, one app.** `sample` mode stays exactly as now: the boards, the state gate and CI use it. A new **live** mode is the real product: `npm run app` starts the Rust server with the file store and the web app with `VITE_SPK_DATA=api`. The live mode never shows sample data. If a feature has no live data yet, it shows an honest empty state, never Meranti Yard.
- **RA-D2 Storage: files on disk.** A `FsStore` (new crate `crates/spekin-store-fs`) implements `Store` for many projects under `SPEKIN_DATA` (default `~/.spekin`). Layout: `projects/<id>/project.json`, `state.json`, `chat.jsonl`, `frames/<frame-id>/r<n>.html`, `refs/<file>`, `exports/<m-id>.zip`. Writes are atomic (write a temp file, then rename). Postgres stays as the option for teams (ADR 0008).
- **RA-D3 Model engine: the local agent first.** As in OpenDesign and ADR 0005 (Local CLI in scope), the server runs the local `claude` CLI (`claude -p --output-format stream-json --verbose`) in the project folder. A `Runner` trait in core has three implementations: `LocalCli` (detects `claude` on PATH), `AnthropicApi` (BYOK, `ANTHROPIC_API_KEY`, model `claude-sonnet-5-5`), and `Fake` (deterministic; used by tests and CI, `SPEKIN_RUNNER=fake`). Every run is estimated, reserved, then settled in the existing ledger with the real token counts.
- **RA-D4 A design is one HTML file.** A frame revision is a self-contained HTML document (inline CSS, no network). The agent is told to answer with exactly one fenced `html` block per frame; the server extracts it, saves `r<n>.html`, and streams the chat text to the browser over SSE. The browser shows a frame in a sandboxed iframe (`sandbox="allow-scripts"`, no same-origin), as S21 already does.
- **RA-D5 Nothing is accepted by a model.** A model output is always a draft revision; Accept stays a user action (unchanged rule from the PRD).

## Cards

Status words: `open`, `done`, `done, part open`, `blocked`.

| Card | What works for real when it is done | Needs | Status |
|---|---|---|---|
| RA-1 | **Projects are real.** `FsStore`; `GET /api/projects` (list), `POST /api/projects` (create from the S27 create flow: domain choice and idea; the name comes from the idea until a pitch exists), delete/restore persist. `npm run app` starts both processes (server on 8787 with `SPEKIN_DATA`, web on 5173 in api mode). S27 Projects home lists real projects; create opens the new project's shell (S35) with its stages. Reload keeps everything. | – | open |
| RA-2 | **The chat talks to a model.** `Runner` trait (LocalCli, AnthropicApi, Fake) in core; `POST /api/projects/{id}/chat` streams SSE events (`text`, `usage`, `done`, `error`) and stores the conversation in `chat.jsonl`; `GET .../chat` returns history. The S35 chat composer sends, streams the reply, shows Stop (kills the process), and reserves and settles credits. S36 shows which source is live (CLI found or not, key set or not). | RA-1 | open |
| RA-3 | **Designs are generated.** In the Design stage a chat request makes or changes frames: the runner's prompt asks for one `html` block per frame; the server saves the frame revision (draft) and returns its id. `GET /api/projects/{id}/frames`, `GET .../frames/{fid}/r/{n}` (served with a strict CSP). S29 canvas shows the real frames as live sandboxed previews; Preview and Document views work; Accept and Revert make real revisions. | RA-2 | open |
| RA-4 | **Edit, alternatives, review.** S32 targeted change sends the selected element (CSS path and outer HTML) plus the instruction and writes a new draft revision; S31 makes N takes; S33 compares and accepts. | RA-3 | open |
| RA-5 | **References and style.** S28 uploads real images (stored under `refs/`, size and type checked); S30 learns tokens from them through the runner and writes DESIGN.md as a draft. | RA-3 | open |
| RA-6 | **Hand off and export.** S34 builds a real zip of accepted revisions with the manifest (sha256 per file) and downloads it; Copy for an agent copies the real prompt. S25 exports the spec. | RA-3 | open |
| RA-7 | **Planning stages.** S04 interview, S05 decision log, S06 pitch and S07 spec are produced by the runner from the project idea and saved as artifacts. | RA-2 | open |

### Proof for every card

Drive the real flow in a headless browser against `npm run app` with `SPEKIN_RUNNER=fake` (deterministic) and, on the owner's Mac, once with the local CLI: 0 page errors, the expected network calls return 200, and after a reload the result is still there. Record the script under `tools/e2e/live/ra-<n>.mjs` so the next card re-runs all earlier ones (`npm run e2e:live`).

## Not checked yet

- Multi-user and auth (S02 sign-in stays the drawn flow; live mode is single-user on the owner's machine).
- Cost of a real CLI run (the Local CLI uses the owner's own subscription; the ledger records tokens only).
