# Enterprise & End-to-End Builder Full Delivery (`S81`–`S84`, `F752`–`F785`, `F821`)

- **Date:** 17 Dec 2026
- **Status:** `done, part blocked` (100 % of code, boards, tests, gates, `main` push, and live Tailscale deployment complete; external merchant/IdP/issuer secrets listed under **Blocked on owner**)
- **Worktree:** `/Users/ricodmarlon/orca/workspaces/Spekin/enterprise-delivery` (merged/pushed to `origin/main` and deployed to `/Users/ricodmarlon/Developer/github/yravg/Spekin` via `tools/app/deploy-live.sh`)
- **Live URL:** `https://spekin.tail314bf8.ts.net/`
- **Sibling worktree continuity:** Preserves `S80` and `F746`–`F750` reserved by `/Users/ricodmarlon/orca/workspaces/Spekin/item-104-phone-home` (`draw/s80-phone-home-demo-strip`); `screens.lock.json` advances `"next"` to `"S85"`.
- **Active `/spekin-mode` playbook:** `playbooks/full-delivery.md` — **Stages 1–5 complete (`clarify-and-spec` → `spec-to-canvas` → `canvas-to-app` / `spekin-build` `ENT-01`..`ENT-07` → `review-and-ship` `ENT-08` → `spekin` QA gate)**

## 1. Delivered Summary

Spekin now ships a complete, enterprise-grade, end-to-end 8-stage living-spec builder while keeping local-first `FsStore` zero-config on desktop:

1. **Live runtime bug fixes, share security & `/l/:link` Peek/Show-all UX (`ENT-01`, `F752`–`F756`, `F821` + `F726` feedback):**
   - Route-aware HTTP timeouts in `crates/spekin-server/src/hardening.rs` (`90 s` `/api/chat/stage`, `300 s` `/api/folders/pick` & `/api/projects/{id}/contracts/run`, `120 s` `/api/links/{id}/git/*`, unlimited SSE on `/od/api/runs/{id}/events`) and full CORS (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `OPTIONS`) + `x-spekin-person` / `x-spekin-share` headers.
   - 256-bit OS CSPRNG (`getrandom`) base64url share tokens in `live_frame_board.rs` with configurable TTL, `DELETE /api/projects/{id}/frames/board/share/{token}` revocation, server-side read-only session enforcement, and `tailnet-gate.ts` `/share/:token` pass-through.
   - Safe attachment ingestion in `LiveProjectsHome.tsx` (`POST /api/projects/{id}/references` for images, `/od/api/projects/{id}/files` for text/code, safe PDF metadata extraction without raw `%PDF` text corruption), removal of dead `OD_BIN`/`OD_DAEMON_URL` prompt sections in `runs/start.rs`, `handoff_configured`-gated `.cursor/rules/spekin.mdc` / `CLAUDE.md` / `AGENTS.md` bundle generation in `live_bundle.rs`, and `default_storage_path` wiring in `LinkFolder.tsx`.
   - Linked project stage cards (`StageParts.tsx`, `LinkedProjectScreen.tsx`): `Peek: On/Off` inline iframe/image/snippet previews and `Show more (+24) / Show all (N)` controls across `Design boards & HTML canvases`, `Visual assets`, `Design system & tokens`, `01 Planning`, and `04`–`07` module cards (gated behind `!sampleParity` so sample boards remain at 0 % pixel diff).
2. **Multi-provider AI runner, dynamic PRD interview, live Skills & MCP (`ENT-02` & `ENT-03`, `S81`, `F757`–`F763`):**
   - Unified Rust `LlmProvider` (`crates/spekin-server/src/llm.rs`) supporting Anthropic, OpenAI, OpenRouter, and local OpenAI-compatible servers (Ollama, `llama-server`, LM Studio) plus `POST /api/settings/test`.
   - Idea-, domain-, and attachment-grounded PRD interview (`crates/spekin-core/src/interview.rs`), live planning artifacts (`GET /api/projects/{id}/planning/artifacts`), live diff proposals (`POST /api/projects/{id}/proposals`), live `/skills` (`GET /api/skills`), and bearer-authenticated `/api/mcp` JSON-RPC 2.0 (`crates/spekin-server/src/mcp.rs`) that creates reviewable `Proposal` diffs instead of mutating accepted revisions directly.
3. **Isolated git-worktree coding gate, real contract checks & release tags (`ENT-04`, `S82`, `F764`–`F770`):**
   - Throwaway detached `git worktree` proposal runner (`crates/spekin-server/src/worktree.rs`) that never mutates a user's dirty working tree until `Apply to branch`, `SPEKIN_ALLOWED_ROOTS` canonicalized path sandboxing, real command check execution in `crates/spekin-server/src/live.rs` (unlinked projects stay `not_run` rather than fabricating `Passed`), failing-check-to-ticket report actions, annotated semver `vX.Y.Z` release tag creation, and CI/deploy webhook status.
4. **Hybrid `FsStore` + `PgStore` persistence, AES-256-GCM encryption & native SPA hardening (`ENT-05`, `F771`–`F774`):**
   - `crates/spekin-store-pg/migrations/0002_enterprise.sql` via `sqlx::migrate!`, unified `LiveStore` trait (`crates/spekin-server/src/live_store.rs`), `ring::aead::AES_256_GCM` `MasterKey` envelope encryption with 96-bit CSPRNG nonces + HMAC-SHA256 subkey derivation (`crates/spekin-server/src/crypto.rs`), and native Axum `SPEKIN_SERVE_DIST` SPA serving with strict CSP (scoped outside `/od/api` raw frame previews), HSTS, `X-Frame-Options`, and token-bucket rate limiting.
5. **Enterprise Orgs, 5-role RBAC, OIDC SSO, Baseline Freeze, Audit Export & Brand Kit (`ENT-06`, `S83`, `F775`–`F780`):**
   - Multi-tenant Organisations (`/api/orgs`), 5-role RBAC (`owner`, `admin`, `reviewer`, `editor`, `viewer`), HMAC-signed OIDC SSO (`/api/auth/sso/{config,start,callback}`), Approved Baseline Freeze (`409 baseline_frozen` until unfrozen with an audit reason), SHA-256 hash-chained `.audit.json` / `.audit.csv` compliance export, and `/settings/brand` Brand Kit watermarks (`crates/spekin-server/src/enterprise.rs`).
6. **Offline `SPK1` ECDSA P-256 licenses, Midtrans QRIS / Stripe billing, EN/ID legal suite & Docker stack (`ENT-07`, `S84`, `F781`–`F785`):**
   - Offline ECDSA P-256 (`ring::signature::ECDSA_P256_SHA256_FIXED`) `SPK1.<payload>.<signature>` license verification & seat quota enforcement, Midtrans QRIS (IDR) & Stripe (USD) checkout + constant-time HMAC-SHA256/SHA512 webhook verification, printable Enterprise Proforma Quotes, bilingual EN / Bahasa Indonesia `/settings/billing` & `/legal` (Terms, UU PDP & GDPR Privacy, 14-Day Refund, DPA & Subprocessors, 99.9 % SLA) preserving `S02` sample parity, `/api/health/ready`, `Dockerfile`, and `docker-compose.enterprise.yml` (`crates/spekin-server/src/billing.rs`).

## 2. Permanent Screen & Feature ID Table (`S81`–`S84`, `F752`–`F785`, `F821`)

| Screen ID | Board File | App Component & Routes | Features | Harness States |
| --- | --- | --- | --- | --- |
| *(runtime fixes)* | `skip: existing S78/S79/S34/S59` | `hardening.rs`, `live_frame_board.rs`, `LiveProjectsHome.tsx`, `live_bundle.rs`, `LinkFolder.tsx`, `StageParts.tsx` | `F752`–`F756`, `F821` (+ `F726` Peek/Show-all) | Existing boards 0 % diff |
| **S81** | `S81-live-ai-planning-skills.dc.html` | `AiPlanningSkillsScreen.tsx` (`/settings/ai`) | `F757`–`F763` | 6/6 (`interview`, `artifacts`, `proposal`, `skills`, `mcp`, `provider`) |
| **S82** | `S82-live-builder-worktree-gate.dc.html` | `WorktreeGateScreen.tsx` (`/settings/worktree`) | `F764`–`F770` | 6/6 (`chat`, `diff`, `checks`, `failing`, `report`, `release`) |
| *(backend `ENT-05`)* | `skip: pure Rust + SQL` | `0002_enterprise.sql`, `live_store.rs`, `crypto.rs`, `hardening.rs` | `F771`–`F774` | Rust integration tests |
| **S83** | `S83-enterprise-governance-brand.dc.html` | `EnterpriseGovernanceScreen.tsx` (`/settings/enterprise`, `/settings/brand`) | `F775`–`F780` | 6/6 (`orgs`, `rbac`, `sso`, `freeze`, `audit`, `brand`) |
| **S84** | `S84-enterprise-billing-legal.dc.html` | `EnterpriseBillingLegalScreen.tsx` (`/settings/billing`) | `F781`–`F785` | 6/6 (`plans`, `trial`, `quote`, `license`, `terms`, `privacy`) |

## 3. Verification Evidence (`ENT-08`)

- **`npm run gate`**: Exit `0` (`rules ok` across 2,191 files, 0 states missing click paths; `licences ok` across 198 npm packages, 275 crates, 0 Python; `design` & `fixtures` & `yravg-capture` in sync; `68 boards pass the board lint, 350 states`; `tsc --noEmit` & `vite build` 0 errors; Vitest `1,652/1,652` passed; `cargo fmt --all --check` 0 diffs; `cargo clippy --workspace --all-targets -- -D warnings` 0 warnings; `cargo test --workspace` 100 % passed across `spekin-core` + `spekin-server` unit & 36 integration test binaries including `ent01`..`ent07`, `design`, `engine_previews`, `spekin-store-fs`, `spekin-store-pg`, `spekin-cloud`, `spekin-vela`; `contracts current`).
- **`slop-scan.mjs apps/web/src/enterprise`**: `9 files · score 100 (A) · 0 errors · 0 warnings`.
- **`npm run harness` (`state-gate.mjs`)**: `S81` `6/6` pass, `S82` `6/6` pass, `S83` `6/6` pass, `S84` `6/6` pass, and full `GATE=checked` regression **`247/247` states pass** (`<= 1%` pixel diff, `0` page errors).
- **`npm run e2e:sweep` & `390x844` mobile check**: **`247/247` states pass** at `1440x900`, `1024x768` (0 horizontal overflow), and `reducedMotion: reduce` (0 running animations), plus `390x844` mobile layout check (`scrollWidth <= 390`, `0` console/page errors).

## 4. Blocked on Owner (External Accounts, Keys & Legal Sign-off Only)

1. **Production `SPEKIN_MASTER_KEY` & `SPEKIN_SSO_STATE_SECRET`**: Generate and inject 32-byte production secrets in the deployment environment (`openssl rand -hex 32`) to activate AES-256-GCM secret encryption at rest and cross-restart OIDC state HMAC persistence.
2. **`SPK1` Issuer Keypair (`SPEKIN_LICENSE_PUBLIC_KEY`)**: Generate the production ECDSA P-256 issuer keypair, store the private signing key in offline owner vault storage, and set `SPEKIN_LICENSE_PUBLIC_KEY` (base64url raw uncompressed P-256 public point) on self-hosted/cloud servers.
3. **Midtrans QRIS & Stripe Merchant Credentials**: Provision production merchant accounts and set `MIDTRANS_SERVER_KEY` (plus Midtrans notification webhook path `/api/billing/webhook/midtrans`) and `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` (`/api/billing/webhook/stripe`).
4. **Enterprise IdP (OIDC) Client Registration**: Register the production OIDC callback path `/api/auth/sso/callback` on the live host `https://spekin.tail314bf8.ts.net/` (or custom enterprise domain) in Google Workspace / Okta / Entra ID to obtain real `issuer`, `client_id`, and `client_secret`.
5. **Managed PostgreSQL `DATABASE_URL` (for multi-node cloud deployment)**: Set `DATABASE_URL` (and `TEST_DATABASE_URL` in CI if live Postgres integration runs are desired alongside local `FsStore`).
6. **Counsel Review of Bilingual Legal Templates**: Have Indonesian / international legal counsel review the entity registration details, governing domicile, and subprocessor annex in the bilingual EN/ID Terms, UU PDP / GDPR Privacy Policy, DPA, and 99.9 % SLA before executing commercial enterprise contracts.
