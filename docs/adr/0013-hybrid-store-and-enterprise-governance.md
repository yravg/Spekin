# 0013. Hybrid local FsStore and Postgres enterprise persistence, RBAC and baseline governance

Status: accepted, 17 Dec 2026. Approved by owner in `docs/handoff/enterprise-full-delivery.md`.

## Context

ADR 0008 introduced `spekin-store-pg` with `0001_init.sql` covering the six initial sample-era tables. Subsequent live features (live projects, PRD interviews, build contracts, frame reviews, design boards, linked folders, workspace settings, and people access) wrote directly to local JSON and SQLite files under `$SPEKIN_DATA`, leaving `PgStore` unable to back a multi-user or horizontally scaled deployment. Enterprise teams also require tenant isolation (Organisations), five-role RBAC (`owner`, `admin`, `editor`, `reviewer`, `viewer`), OIDC Single Sign-On, Approved Baseline Freeze locks on accepted specifications and build contracts, verifiable `.audit.json` / `.audit.csv` compliance exports, AES-256-GCM secret encryption at rest, and offline-verifiable `SPK1` ECDSA P-256 license keys alongside Midtrans QRIS and Stripe billing webhooks.

## Alternatives

1. **Drop `FsStore` and require PostgreSQL everywhere.** Breaks zero-config single-binary local desktop use (`npm run app` with `$SPEKIN_DATA`).
2. **Keep live features on local JSON files only.** Blocks stateless container scaling, multi-user RBAC, and enterprise database backup/compliance guarantees.
3. **Maintain a hybrid `LiveStore` model: zero-config `FsStore` by default on desktop, and full `PgStore` migrations (`0002_enterprise.sql`) + Orgs/RBAC/OIDC/Baseline Freeze/`SPK1` licensing when `DATABASE_URL` or enterprise governance is enabled.** (chosen)

## Decision

- `spekin-store-pg` runs `sqlx::migrate!("./migrations")` including `0002_enterprise.sql` (`spekin_live_projects`, `spekin_interviews`, `spekin_contracts`, `spekin_frame_reviews`, `spekin_frame_boards`, `spekin_links`, `spekin_orgs`, `spekin_members`, `spekin_settings`, `spekin_baseline_locks`, `spekin_licenses`, `spekin_security_audit`), sharing one `LiveStore` contract with `FsStore`.
- Secrets stored in settings or SSO/webhook configuration are encrypted at rest with `ring::aead::AES_256_GCM` whenever `SPEKIN_MASTER_KEY` (32-byte key in hex or base64) is configured.
- Enterprise governance enforces five RBAC roles (`owner`, `admin`, `editor`, `reviewer`, `viewer`), OIDC SSO authorization-code flow (`/api/auth/sso/start`, `/api/auth/sso/callback`), Approved Baseline Freeze locks (`409 baseline_frozen` on unreviewed edits), Workspace Brand Kit metadata (`/api/settings/brand`), and SHA-256 hash-chained `.audit.json` / `.audit.csv` exports.
- Commercial licensing uses offline-verifiable `SPK1.<payload_b64url>.<sig_b64url>` tokens signed with `ring` ECDSA P-256 SHA-256 plus HMAC-SHA256 verified Midtrans QRIS and Stripe billing webhooks.
- Production serving (`SPEKIN_SERVE_DIST`) serves built static assets directly from Axum with `Content-Security-Policy`, `Strict-Transport-Security`, `X-Frame-Options: DENY`, and token-bucket rate limiting.

## Consequences

- Solo developers keep instant local file persistence with zero external database setup.
- Self-hosted enterprise and cloud deployments gain PostgreSQL durability, encrypted secrets, RBAC, OIDC SSO, baseline locks, verifiable audit exports, and air-gapped `SPK1` license verification using crates already audited in `Cargo.lock` (`ring`, `hmac`, `sha2`, `sqlx`).
