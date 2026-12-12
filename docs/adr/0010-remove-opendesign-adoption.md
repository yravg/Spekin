# 0010 · Remove wholesale OpenDesign adoption; stand on Spekin's own engine

Status: accepted (owner, 11 Dec 2026, verbatim: "Please fix the problem with Spekin because there's wrong commit of using opendesign completely, actually just want the engine to work inspired like OpenDesign.")

## Context

ADR 0009 decided to run OpenDesign's daemon as Spekin's reference engine and port it to Rust behind a parity gate. Phase A (the daemon as the live engine) shipped; Phase B (the Rust port) is in progress. But the adoption went too far: the vendored submodule (`vendor/open-design`, ~2.4 GB), the OD-owned app surface (`apps/web/od-app/`, `apps/web/od.html`, `apps/web/vite-od.ts`), and the OD-only tooling (`tools/od/`) made Spekin depend on another project's entire codebase to function.

The owner's intent was always for Spekin to stand on its OWN Rust engine and OWN web UI, inspired by OpenDesign's ideas but not tied to its implementation. The wholesale adoption created a coupling that should not exist.

## Decision

**Spekin stands on its own engine and UI.** OpenDesign is removed as a wholesale dependency. Its ideas may inspire native Spekin implementations, but no code runs from another repository at runtime.

What was removed:
- The vendored submodule (`vendor/open-design`) and `.gitmodules` entry
- The OD-owned app surface: `apps/web/od-app/` (13 modules including the tailnet gate, now moved to `gateway/`), `apps/web/od.html`, `apps/web/vite-od.ts`
- The OD-only tooling: `tools/od/` (sync tool, fixtures, tests) and `tools/workers/prompt-*-OD-*.txt`
- References to the deleted modules in `vite.config.ts`, `package.json` gate script, and test files

What stays:
- The native engine (`crates/*`) and native UI (`apps/web/src/*`) and all their features
- The per-person sign-in gate (moved from `od-app/tailnet-gate.ts` to `gateway/tailnet-gate.ts`)
- The data layer (`apps/web/src/data/od.ts`, `od-run.ts`, `od-types.ts`) which now talks to the Rust server instead of the daemon
- Historical research (`docs/research/opendesign*.md`) and parity notes (`docs/handoff/opendesign-parity.md`) as documentation of the inspiration

The vite proxy now routes both `/api` and `/od` to the Rust server (port 8787). The native UI's data clients still call `/od/api/*`, but those requests now reach the Rust server's own `/od/api/*` routes instead of the OpenDesign daemon.

## Consequences

- Spekin no longer depends on another project's codebase to function.
- The Rust engine becomes the single source of truth for all API calls, both `/api/*` and `/od/api/*`.
- The web app builds and serves without needing to fetch or build the OpenDesign daemon.
- Future work on the engine happens in Spekin's own Rust crates, not in a vendored dependency.
- Sample mode and CI remain unchanged: they never depended on the daemon in the first place.

## Amendment (12 Dec 2026)

Commit `d58d1ab` removed more than this decision says: Spekin's own live screens and data layer
(`apps/web/src/**/Live*.tsx`, `data/od.ts`, `od-run.ts`, `od-types.ts`) and the `/od` proxy. With them gone,
live mode showed only the sample. They are restored, and `/od` reaches the Rust server's own `/od/api/*` routes
with the path unchanged (not rewritten to `/api`).

Runs now start in Rust with no daemon: `npm run app` sets `SPEKIN_ENGINE_RUNS=rust`, `SPEKIN_OD_URL` to the
server's own `/od`, and `SPEKIN_OD_ROOT` to `engine-assets/opendesign`. That folder is a copy of only the prompt
assets the engine reads (OpenDesign's strategy plugin and `craft`, 416 KB, Apache-2.0, listed in NOTICE). No
OpenDesign code runs. Status and next steps: docs/handoff/own-engine.md.
