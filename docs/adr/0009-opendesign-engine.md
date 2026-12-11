# 0009 · Engine: OpenDesign's daemon now, a Rust port behind a parity gate

Status: superseded by ADR 0010 (11 Dec 2026); originally accepted (owner, 29 Nov 2026, D-OD-1: "Run OpenDesign's daemon and rewrite the engine in Rust")

## Context
Every screen matches its board (163 states), but the app only records intent: there are no real projects, no model calls and no generated designs. The owner wants Spekin to work like OpenDesign and not reinvent what OpenDesign already has (29 Nov). OpenDesign (`nexu-io/open-design`, Apache-2.0) keeps its working engine in a Node daemon (`apps/daemon`, the `od` bin): projects, agent CLI spawning, artifacts, skills, design systems, plugins, about 60 API groups. ADR 0002 puts business rules in the Rust core.

## Decision
Two phases, and both are the plan:

1. **Phase A, now: run OpenDesign's daemon as Spekin's reference engine.** OpenDesign is pinned in this repo at a fixed commit (first `556ccc524a80`) under `vendor/open-design` (git submodule). `npm run app` builds and starts the daemon beside the Rust server. The Spekin web app reaches it through the dev proxy under `/od/*` and a typed client in `apps/web/src/data/od.ts`. OpenDesign code that is copied into Spekin (screens, components) keeps its licence header and gets a NOTICE entry.
2. **Phase B, then: port the engine to Rust, one API group at a time.** Each group gets a Rust implementation in `crates/` behind the same HTTP contract. A parity gate (`npm run gate:od`, Node, no Python) replays recorded requests against the daemon and the Rust server and must match 100% before the web app switches that group to Rust. When every group used by Spekin is ported and green, the daemon is removed.

What only Spekin does stays Rust from the start: the eight stages, spec revisions, proposals, ledger and hand-off manifest.

## Consequences
- The app becomes usable in Phase A without waiting for the port.
- During Phase A, ADR 0002 has one named exception: the OpenDesign daemon. New Spekin logic still goes to Rust.
- Sample mode stays as it is for the boards, the state gate and CI. The live mode never shows sample data.
- The daemon needs Node 24 and pnpm 10 (via `npx pnpm@10.33.2`); Spekin itself stays on npm.
- Security: the daemon binds to loopback only, as the Rust server does.
