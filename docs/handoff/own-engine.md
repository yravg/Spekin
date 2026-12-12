# Spekin on its own engine (ADR 0010), 12 Dec 2026

## Continue prompt

```
Repo yravg/Spekin, branch main (this work came in as branch feat/import-existing-project).
Read first: AGENTS.md, docs/adr/0010-remove-opendesign-adoption.md (Amendment 12 Dec), this file.
State: npm run app runs Spekin's own screens on the Rust server only (no OpenDesign daemon, no submodule).
Home, New project, Create and Start planning work end to end; checked in a browser on 12 Dec.
Next step: drive Design (S30) and Hand-off with the mock agent (PATH=tools/e2e/live/mock:$PATH) and fix the
first 501 the Rust server returns ("... is not ported to this server yet"), test first, one card per PR.
Checks that must pass: npm run gate (exit 0); the click flow in "How to check" below with 0 page errors.
```

## Status

| Item | Status | Evidence |
| --- | --- | --- |
| Sync: the revert (ADR 0010) and GitHub main (OD-B22, sign-in docs) on one branch | done | merge of `origin/main` into `feat/import-existing-project`, no conflicts |
| Launcher keeps PATH and passes the people file (sign-in form works under launchd) | done | `tools/app/lib.mjs`, `tools/app/lib.test.mjs` |
| Own live screens restored (`d58d1ab` had deleted them; ADR 0010 says they stay) | done | `git revert d58d1ab`, apart from `tools/app/*` and `package.json`; vitest 62 files / 587 tests |
| `/od` proxy goes to the Rust server's own `/od/api/*` routes, path unchanged | done | `apps/web/vite.config.ts` |
| `GET`/`PUT /od/api/app-config` in Rust (Planning's agent choice) | done | `crates/spekin-server/src/agents/app_config.rs`, 3 unit tests; live: GET 200, PUT 200 keeps all 11 keys, unknown key / wrong type / bad JSON 400 |
| Runs start in Rust: `SPEKIN_ENGINE_RUNS=rust`, `SPEKIN_OD_URL` = this server's `/od`, `SPEKIN_OD_ROOT` = `engine-assets/opendesign` | done | launcher tests 6/6 |
| A project the Rust server made (no plugin binding) may start a run | done | `spekin_project` in `crates/spekin-server/src/runs/start.rs`, 3 unit tests |
| Prompt assets copied, not the 2.4 GB checkout | done | `engine-assets/opendesign` (416 KB, OD commit `556ccc5`), NOTICE updated |
| Design, element edit, review, hand-off, export on the Rust engine | open | not driven yet |
| `npm run e2e:live` and `gate:od*` scripts | open | `d58d1ab` removed them from `package.json`; the mock agent still imports `vendor/open-design/mocks/lib/format-claude.mjs` |

## How to check

```sh
npm run gate
# Live, with the mock agent and a throwaway data folder:
cp -R ~/.spekin /tmp/spk-data
PATH=$PWD/tools/e2e/live/mock:$PATH SPEKIN_DATA=/tmp/spk-data SPK_API_PORT=9179 SPK_WEB_PORT=5179 SPEKIN_CLOUD=off npm run app
# Browser at http://127.0.0.1:5179: New project > pick a domain > idea of 20+ characters > Create project >
# Start planning. Expect "4 of 4 written", Planning "Ready for review", 0 page errors, no sideways scroll.
```

The mock agent needs `vendor/open-design/mocks/lib/format-claude.mjs`. The submodule is gone, so link an old
OpenDesign checkout to `vendor/open-design` for the check only (never commit it). Card: copy that one helper
into `tools/e2e/live/mock/`.

## Open decisions

- **The engine's prompt still names OpenDesign tooling** (`OD_BIN`, `OD_DAEMON_URL` in the runtime tool section).
  The agent cannot run `od tools …` now. Recommendation: a card that drops that section when there is no CLI.
- **Restore `e2e:live`**: yes, once the mock helper is copied in (above).

## Not checked

Design, element edit, takes, review, references, style, hand-off zip and export on the Rust engine; a run with
the real claude CLI (only the mock agent); phone and tablet widths for the restored screens.
