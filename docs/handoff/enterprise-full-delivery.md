# Enterprise & End-to-End Builder Full Delivery Spec (`S81`–`S84`, `F751`–`F785`)

- **Date:** 17 Dec 2026
- **Worktree:** `/Users/ricodmarlon/orca/workspaces/Spekin/enterprise-delivery` (branch `feat/enterprise-full-delivery` from `1dc8355`, `origin/main`)
- **Live checkout status:** `/Users/ricodmarlon/Developer/github/yravg/Spekin` untouched (Rule 17 respected)
- **Sibling worktree continuity:** Preserves `S80` and `F746`–`F750` reserved by `/Users/ricodmarlon/orca/workspaces/Spekin/item-104-phone-home` (`draw/s80-phone-home-demo-strip`)
- **Active `/spekin-mode` playbook:** `playbooks/full-delivery.md` — **Stage 1 (`clarify-and-spec.md`) complete; awaiting owner approval & toolchain path exposure before Stage 2 (`spec-to-canvas.md`) and Stage 3 (`canvas-to-app.md` / `spekin-build`)**

## 1. Problem & Goal

Spekin (`1dc8355`) passes sample-mode board parity, yet real users and enterprise teams hit three structural walls:

1. **Broken or unwired live paths:** `hardening.rs` enforces a global 15 s HTTP timeout that kills 90 s stage chats (`chat.rs`), 300 s Finder folder picks (`linked.rs`), and 60 s git pushes (`504 Gateway Timeout`); `S79` Workspace Settings (`settings.rs`) saves provider keys, local endpoints, Cursor/Claude hand-off rules, and default storage paths with zero runtime readers; `S78` Home file attachments drop image bytes and read raw `%PDF` bytes as text; `runs/start.rs` injects removed `OD_BIN` / `OD_DAEMON_URL` paths; and `Item 103` share tokens use `SystemTime::now().as_nanos()` with client-header-only read-only enforcement.
2. **Incomplete 8-stage builder loop:** `01 Planning` (`interview.rs`) ignores the user's idea and domain and steps through 12 hardcoded budget questions; `02 Specification` lacks a live `POST /api/projects/{id}/proposals` route and locks `/skills` (`S40`) behind `sampleOnly`; `03 Design` hardcodes `agentId == "claude"` (`501` for all other CLIs, API keys, and local LLMs); and `04 Frontend` through `07 Testing` cannot run coding agents on linked repositories and fabricate `PASS` in 40 ms inside `execute_check` (`live.rs`).
3. **Single-owner desktop limits vs. Enterprise readiness:** `PgStore` (`spekin-store-pg`) only covers Nov-23 sample tables while 100 % of live features write local JSON/SQLite files under `$SPEKIN_DATA`; `people.rs` + `tailnet-gate.ts` auto-grant unauthenticated loopback owner access (`"local-user"`) with only `full` vs. `samples` scopes; `--prod` runs on `vite preview` without CSP/HSTS/rate-limiting; and Organizations, RBAC, OIDC SSO, Approved Baseline Freeze locks, signed `.audit.json`/`.audit.csv` exports, Workspace Brand Kit, Billing/Licensing (`Midtrans QRIS` / `Stripe` / offline `SPK1` ECDSA keys), and production bilingual legal pages are missing.

## 2. Proposed Glossary & ADR Hunks (Not Written Until Approved)

### Proposed Glossary Entries (`docs/GLOSSARY.md`)

| Term | ID gloss | Meaning |
| --- | --- | --- |
| **Worktree proposal** | *usulan cabang kerja* | A code, test, or spec change produced by an agent inside an isolated git worktree and reviewed as an exact diff proposal before any change reaches the linked branch. |
| **Baseline freeze** | *pembekuan acuan* | An audited lock placed on an accepted Specification or Build Contract revision that blocks silent changes until an admin or reviewer explicitly unfreezes or supersedes it. |
| **Organisation workspace** | *ruang kerja organisasi* | A tenant boundary owning projects, member roles (`owner`, `admin`, `editor`, `reviewer`, `viewer`), brand kit, compliance exports, and plan quotas. |
| **License key (`SPK1`)** | *kunci lisensi* | An offline-verifiable ECDSA P-256 signed capability token encoding organisation plan tier, seat cap, and expiry for self-hosted enterprise installs. |

### Proposed ADRs (`docs/adr/`)

- **ADR 0012 · Multi-provider LLM runner & isolated git-worktree coding proposals:** Wire `StoredSettings` (`Anthropic`, `OpenAI`, `OpenRouter`, and `Local` OpenAI-compatible endpoints such as Ollama / `llama-server` / LM Studio, alongside local CLIs) through one Rust `LlmProvider` trait in `spekin-server`. All Stage 04–07 code modifications on linked folders run in throwaway git worktrees (`git worktree add --detach`) and surface as reviewable `Proposal` diffs—never mutating a user's dirty working tree directly.
- **ADR 0013 · Hybrid local/Postgres enterprise persistence, RBAC & baseline governance:** Keep `FsStore` zero-config for solo local installs (`SPEKIN_DATA` without `DATABASE_URL`), while extending `spekin-store-pg` (`sqlx::migrate!`, `0002_enterprise.sql`) to store 100 % of live projects, interviews, contracts, frame reviews, orgs/RBAC, and AES-256-GCM encrypted secrets when `DATABASE_URL` is configured.

## 3. Permanent Screen & Feature ID Allocation (`S81`–`S84`, `F751`–`F785`)

`S80` and `F746`–`F750` remain untouched for Item 104 (`item-104-phone-home`). `screens.lock.json` advances `"next"` to `"S85"`.

| Screen ID | Board File | Route / Location | Features | Max States |
| --- | --- | --- | --- | --- |
| *(existing `S78`, `S79`, `S34`, `S29`)* | `skip: no new screen` (bugfix & settings wiring) | `hardening.rs`, `live_frame_board.rs`, `tailnet-gate.ts`, `LiveProjectsHome.tsx`, `live_bundle.rs` | `F751`–`F756` | Existing boards preserved |
| **S81** | `S81-live-ai-planning-skills.dc.html` | `/p/:project/planning`, `/p/:project/spec`, `/skills` | `F757`–`F763` | 6 (`interview`, `artifacts`, `proposal`, `skills`, `mcp`, `provider`) |
| **S82** | `S82-live-builder-worktree-gate.dc.html` | `/l/:link`, `/p/:project/frontend`..`/deploy`, `/p/:project/testing/report` | `F764`–`F770` | 6 (`chat`, `diff`, `checks`, `failing`, `report`, `release`) |
| *(backend `ENT-05`)* | `skip: no UI/layout change` | `crates/spekin-store-pg`, `crates/spekin-server/src/hardening.rs` | `F771`–`F774` | Pure Rust + SQL |
| **S83** | `S83-enterprise-governance-brand.dc.html` | `/settings/people`, `/settings/brand`, `/p/:project/spec` (freeze/audit) | `F775`–`F780` | 6 (`orgs`, `rbac`, `sso`, `freeze`, `audit`, `brand`) |
| **S84** | `S84-enterprise-billing-legal.dc.html` | `/settings/billing`, `/pricing`, `/legal` (`/syarat`, `/privasi` live) | `F781`–`F785` | 6 (`plans`, `trial`, `quote`, `license`, `terms`, `privacy`) |

## 4. Vertical-Slice Tickets (`ENT-01` to `ENT-08`)

### ENT-01 · Live Runtime Bug Fixes, Share Security & Settings Wiring (`F751`–`F756`)
- **Canvas:** `skip: no UI/layout change` (fixes runtime behavior behind existing `S78`, `S79`, `S34`, and `/share/:token`).
- **Features:**
  - `F751`: Route-aware timeouts in `crates/spekin-server/src/hardening.rs` (`90 s` `/api/chat/stage`, `300 s` `/api/folders/pick`, `120 s` `/api/links/{id}/git/*`, `300 s` `/api/projects/{id}/contracts/run`, unlimited SSE on `/od/api/runs/{id}/events`) and full CORS methods (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `OPTIONS`) + headers (`x-spekin-person`, `x-spekin-share`).
  - `F752`: Replace `token_now()` in `live_frame_board.rs` with 256-bit `getrandom` base64url tokens, add TTL + `DELETE /api/projects/{id}/frames/board/share/{token}` revocation, allow scoped read-only access through `tailnet-gate.ts` for valid share tokens, and enforce read-only server-side from the verified share session rather than trusting a client header.
  - `F753`: Real attachment ingestion in `LiveProjectsHome.tsx`: upload image attachments via `POST /api/projects/{id}/references`, store Markdown/code files in the project workspace via `/od/api/projects/{id}/files`, and handle PDFs safely (metadata + explicit extraction/upload rather than `f.text()` binary corruption).
  - `F754`: Strip dead `OD_BIN` and `OD_DAEMON_URL` tool sections in `runs/start.rs` and `runs/prompt/*` when no external daemon binary exists.
  - `F755`: Read `state.settings` in `live_bundle.rs` so hand-off and export bundles generate `.cursor/rules/spekin.mdc`, `CLAUDE.md`, `AGENTS.md`, and the chosen `repo_structure` layout (`monorepo`, `standard`, `custom`).
  - `F756`: Read `default_storage_path` from `GET /api/settings` as the initial base path in `LinkFolderDialog` and local export prompts.
- **Test approach (TDD):** Failing Rust tests first in `crates/spekin-server/tests/hardening.rs` (slow chat/picker mock >15 s succeeds, `PUT`/`PATCH`/`DELETE` preflight 200), `live_frame_board` tests (256-bit token entropy, revoked/expired 410, write attempt under share session 403 even without `x-spekin-share`), `live_bundle` tests (`.cursor/rules` and `CLAUDE.md` present in zip when enabled in settings), and Vitest in `apps/web/src/projects/` for image/file upload hand-off.
- **Blockers:** None.
- **Stop condition:** All new unit/integration tests pass; `npm run gate` green; existing state gate unchanged.

### ENT-02 · Multi-Provider AI Runner & Dynamic PRD Interview (`S81` states 1–3, `F757`–`F760`)
- **Screen & Features:** `S81` (`F757` multi-provider Rust LLM runner + non-Claude CLI adapter, `F758` dynamic idea/domain/attachment-grounded PRD interview, `F759` live `S05`/`S06`/`S07`/`S15`/`S16`/`S19` artifact readers & writers, `F760` `POST /api/projects/{id}/proposals` creation + `S33` live diff review).
- **Entry click paths & data:**
  - `S81:interview` — Home `/` → create/open live project → `01 Planning` → click `Start interview` (`POST /api/projects/{id}/planning/start` using configured provider from `GET /api/settings`).
  - `S81:artifacts` — `01 Planning` → click `Pitch` / `Decision log` / `Tickets` tabs (`GET /api/projects/{id}/planning/artifacts`).
  - `S81:proposal` — `02 Specification` → ask AI to refine requirement → review hunk diff (`POST /api/projects/{id}/proposals`, then `Accept proposal`).
- **Test approach (TDD):** Failing Rust tests with a local mock OpenAI/Anthropic HTTP server proving `settings.rs` key + `local_endpoint` drives `interview`, `stage_chat`, and proposal generation without needing `claude` CLI; property tests in `spekin-core` ensuring generated proposals never mutate revisions before `accept`.
- **Blockers:** `ENT-01` (`F751` timeout fix).
- **Stop condition:** `S81` states 1–3 pass `canvas:lint` and `npm run harness -- S81` (pixel diff <= 1 %, 0 page errors).

### ENT-03 · Live Skills Library & Spekin MCP Server (`S81` states 4–6, `F761`–`F763`)
- **Screen & Features:** `S81` (`F761` live `/skills` library & `/` slash-command skill runner, `F762` `/api/mcp` JSON-RPC 2.0 read/propose MCP endpoint with scoped bearer token, `F763` live provider connection probe in `S79` & chat model pill).
- **Entry click paths & data:**
  - `S81:skills` — Project shell or Home → Cmd/Ctrl+K or `02 Specification` → open `Skills library` (`/skills` live over `GET /api/skills`).
  - `S81:mcp` — `Settings` → `Coding hand-off` → `MCP connector` card showing local/remote MCP config snippet & token issue/revoke.
  - `S81:provider` — `Settings` → `AI & Models` → click `Test connection` (`POST /api/settings/test`).
- **Test approach (TDD):** Failing Rust tests for `/api/mcp` (`tools/list`, `resources/read` for accepted spec/contracts, `tools/call` creating a `Proposal` and never writing directly to accepted revisions) + Vitest & harness click paths for live `/skills`.
- **Blockers:** `ENT-02`.
- **Stop condition:** `S81` 6/6 states pass `npm run harness -- S81`; `npm run gate` green.

### ENT-04 · Stages 04–08 Worktree Coding Agent, Real Check Gate & Releases (`S82`, `F764`–`F770`)
- **Screen & Features:** `S82` (`F764` isolated git-worktree coding agent producing reviewable diff Proposals, `F765` live stage chat & ticket runner in `/l/:link`, `F766` real contract check execution in `live.rs` replacing fake 40 ms `PASS`, `F767` live `S18` `/p/:project/testing/report` with failing-check-to-ticket proposals, `F768` annotated `vX.Y.Z` release tag creator in `08 Deployment`, `F769` CI/webhook deployment status & trigger, `F770` `SPEKIN_ALLOWED_ROOTS` path sandbox).
- **Entry click paths & data:**
  - `S82:chat` — Open linked project `/l/:link` → type in Stage Chat → agent runs in throwaway worktree.
  - `S82:diff` — Inspect resulting Worktree Proposal diff → click `Apply to branch` (clean tree commit) or `Discard`.
  - `S82:checks` — `04 Frontend` / `05 Backend` → click `Run all checks` → runs real `npm test` / `cargo test` commands and records commit SHA, duration, exit status, and 4 KB log.
  - `S82:failing` — Expand failing contract row → click `Draft fix proposal`.
  - `S82:report` — `07 Testing` → open `Review report` → select unmet findings → `Propose follow-up tickets`.
  - `S82:release` — `08 Deployment` → click `Cut release tag` → validate semver `vX.Y.Z` & notes → create annotated git tag.
- **Test approach (TDD):** Failing Rust integration tests on a temporary git repository verifying: (1) unlinked project checks stay `not_run` (never fake `Passed`), (2) real passing/failing test scripts record true exit codes & logs, (3) worktree agent run leaves dirty working tree untouched and applies cleanly only on `accept`, (4) paths outside `SPEKIN_ALLOWED_ROOTS` return `403`.
- **Blockers:** `ENT-01`, `ENT-02`.
- **Stop condition:** `S82` 6/6 states pass `npm run harness -- S82`; `npm run gate` green.

### ENT-05 · Unified Postgres Persistence, Secret Encryption & Native Production Server (`F771`–`F774`)
- **Canvas:** `skip: no UI/layout change` (pure Rust storage, crypto, and HTTP hardening).
- **Features:**
  - `F771`: Replace single `include_str!("../migrations/0001_init.sql")` in `spekin-store-pg` with `sqlx::migrate!("./migrations")` and add `0002_enterprise.sql` tables (`spekin_live_projects`, `spekin_interviews`, `spekin_contracts`, `spekin_frame_reviews`, `spekin_frame_boards`, `spekin_links`, `spekin_orgs`, `spekin_members`, `spekin_settings`, `spekin_licenses`, `spekin_security_audit`).
  - `F772`: Route live project, interview, contract, frame-review, people/org, and settings handlers through a unified `LiveStore` trait implemented by both `FsStore` (local default) and `PgStore` (`DATABASE_URL`), enabling stateless horizontal server scaling.
  - `F773`: Encrypt secret fields (`api_key`, `webhook_secret`, `oidc_client_secret`) with AES-256-GCM (`aes-gcm`, Apache-2.0/MIT, verified by `tools/checks/licences.mjs`) when `SPEKIN_MASTER_KEY` is provided.
  - `F774`: Native Axum static bundle serving (`SPEKIN_SERVE_DIST=apps/web/dist`) with strict `Content-Security-Policy`, `Strict-Transport-Security`, `X-Frame-Options`, and token-bucket rate limiting on auth/LLM/git routes—eliminating `vite preview` in production.
- **Test approach (TDD):** Shared store test suite running against `FsStore` and `PgStore` (`TEST_DATABASE_URL`, reporting skipped honestly when unset per ADR 0008), AES-256-GCM round-trip & tamper tests, CSP/HSTS/rate-limit tests in `crates/spekin-server/tests/hardening.rs`, and `node tools/checks/licences.mjs --check`.
- **Blockers:** `ENT-01`.
- **Stop condition:** `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace`, and `licences.mjs --check` all exit 0.

### ENT-06 · Enterprise Organizations, RBAC, OIDC SSO, Baseline Freeze & Brand Kit (`S83`, `F775`–`F780`)
- **Screen & Features:** `S83` (`F775` Organizations & isolated workspaces, `F776` `owner`/`admin`/`editor`/`reviewer`/`viewer` RBAC + remote admin management of `/settings/people`, `F777` OIDC SSO `/api/auth/sso/{start,callback}` + real actor emails in audit entries, `F778` Approved Baseline Freeze Lock on Spec & Contracts, `F779` signed `.audit.json` / `.audit.csv` compliance export + security event log, `F780` Workspace Brand Kit `/settings/brand` with logo, palette accent, and confidentiality watermarks on exports).
- **Entry click paths & data:**
  - `S83:orgs` — `Settings` → `People & access` → `Organisation & workspaces` strip.
  - `S83:rbac` — `People & access` → assign member role (`Admin`, `Editor`, `Reviewer`, `Viewer`) and project access scope.
  - `S83:sso` — `People & access` → `Single Sign-On (OIDC)` configuration & test redirect.
  - `S83:freeze` — `02 Specification` (accepted `rN`) → click `Freeze baseline` → locked banner blocks unreviewed edits.
  - `S83:audit` — Project Readiness / Settings → `Export audit trail` (`.audit.json` / `.audit.csv` with SHA-256 verification status).
  - `S83:brand` — `Settings` → `Brand kit` (`/settings/brand`) → configure org name, logo, confidentiality watermark, and preview export header.
- **Test approach (TDD):** Failing Rust RBAC matrix tests (every role × write/accept/freeze/export route), baseline freeze 409 conflict tests, hash-chained CSV/JSON export verification tests, OIDC state/nonce callback tests, and `S83` state harness.
- **Blockers:** `ENT-05`.
- **Stop condition:** `S83` 6/6 states pass `npm run harness -- S83`; `npm run gate` green.

### ENT-07 · Commercial Billing, `SPK1` License Engine & Bilingual Legal Pages (`S84`, `F781`–`F785`)
- **Screen & Features:** `S84` (`F781` ECDSA P-256 `SPK1` license key verifier & `Free`/`Pro` 14-day trial/`Team`/`Enterprise` quota enforcement, `F782` `/api/billing/{config,trial,checkout,quote,license,webhook}` supporting Midtrans QRIS & Stripe HMAC-SHA256 webhooks + Enterprise Proforma Quote generator in USD/IDR, `F783` bilingual EN/ID `/settings/billing` & `/pricing`, `F784` bilingual EN/ID `/legal` covering Terms, Indonesia UU PDP & GDPR Privacy, 14-Day Refund, DPA & Subprocessors, and 99.9 % SLA while keeping `S02` sample routes intact in sample mode, `F785` `Dockerfile` + `docker-compose.enterprise.yml` + VPS healthcheck).
- **Entry click paths & data:**
  - `S84:plans` — `Settings` → `Billing & plan` (`/settings/billing`) showing USD/IDR Monthly/Yearly tiers.
  - `S84:trial` — Click `Start 14-day Pro evaluation` → activates local/org evaluation state.
  - `S84:quote` — Click `Enterprise proforma quote` → enter seats & org details → generate printable proforma quote.
  - `S84:license` — Paste `SPK1-...` signed license key → verified offline via ECDSA P-256 public key.
  - `S84:terms` — Open `/legal?doc=terms` (EN/ID toggle).
  - `S84:privacy` — Open `/legal?doc=privacy` (UU PDP & GDPR, DPA, SLA tabs).
- **Test approach (TDD):** Failing Rust tests for ECDSA P-256 `SPK1` keygen/verify (tampered payload/expired key rejected), HMAC-SHA256 Midtrans & Stripe webhook signature verification, quota enforcement tests, and `S84` + `S02` state harness checks confirming `S02` 6/6 sample states remain 0 % diff.
- **Blockers:** `ENT-06`.
- **Stop condition:** `S84` 6/6 states and `S02` 6/6 states pass `npm run harness`; `npm run gate` green.

### ENT-08 · Full Dual Review, E2E Live Proofs & QA Gate (`review-and-ship.md`)
- **Scope:** Independent **spec review** and **standards review** subagents across the full `1dc8355..HEAD` diff, full `npm run gate`, full `npm run harness` across all checked boards + `S81`–`S84`, `npm run e2e:sweep` (1440, 1024, 390, reduced motion), live browser E2E proof on throwaway `SPEKIN_DATA`, and final handoff update before owner merge/deploy confirmation.

## 5. Single Highest-Impact Owner Decision Needed

- **Question:** Do you approve the **hybrid self-hosted + cloud enterprise architecture** above—keeping zero-config local `FsStore` + BYOK/Local-LLM free on desktop, activating `PgStore` + Orgs/RBAC/OIDC + ECDSA `SPK1` licenses & Midtrans QRIS + Stripe webhooks under `DATABASE_URL` / `SPEKIN_ENTERPRISE=1`, and running all Stage 04–07 repo coding agents in isolated git worktrees that emit diff Proposals?
- **Recommendation:** **Yes (hybrid model + worktree Proposals + Midtrans QRIS/Stripe + `SPK1` offline keys).** It matches your Milestonium V2 and Solvarium enterprise standards, preserves Spekin's local-first speed with zero forced cloud dependency, and guarantees an agent never corrupts an engineer's dirty git working tree.
- **One case where this recommendation is wrong:** If you plan to ship Spekin exclusively as a hosted multi-tenant cloud SaaS (dropping local desktop `FsStore` and local folder linking altogether), maintaining both `FsStore` and `PgStore` plus local git worktrees adds extra adapter surface area.
