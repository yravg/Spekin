-- Enterprise multi-tenant governance, live workspace bridge, brand kit, and billing tables (ADR 0013, ENT-05 F771).

CREATE TABLE IF NOT EXISTS spekin_orgs (
    id          TEXT PRIMARY KEY,
    slug        TEXT NOT NULL UNIQUE,
    name        TEXT NOT NULL,
    tier        TEXT NOT NULL DEFAULT 'community',
    doc         TEXT NOT NULL,
    created_at  BIGINT NOT NULL,
    updated_at  BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS spekin_org_members (
    org_id      TEXT NOT NULL REFERENCES spekin_orgs(id) ON DELETE CASCADE,
    email       TEXT NOT NULL,
    role        TEXT NOT NULL,
    doc         TEXT NOT NULL,
    added_at    BIGINT NOT NULL,
    PRIMARY KEY (org_id, email)
);

CREATE TABLE IF NOT EXISTS spekin_sso_configs (
    org_id      TEXT PRIMARY KEY REFERENCES spekin_orgs(id) ON DELETE CASCADE,
    issuer      TEXT NOT NULL,
    client_id   TEXT NOT NULL,
    doc         TEXT NOT NULL,
    updated_at  BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS spekin_live_projects (
    id          TEXT PRIMARY KEY,
    org_id      TEXT,
    record      TEXT NOT NULL,
    interview   TEXT,
    contracts   TEXT,
    design      TEXT,
    updated_at  BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS spekin_links (
    id          TEXT PRIMARY KEY,
    org_id      TEXT,
    doc         TEXT NOT NULL,
    updated_at  BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS spekin_worktree_proposals (
    id          TEXT PRIMARY KEY,
    link_id     TEXT NOT NULL,
    status      TEXT NOT NULL,
    doc         TEXT NOT NULL,
    created_at  BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS spekin_baseline_freezes (
    project_id  TEXT PRIMARY KEY,
    frozen      BOOLEAN NOT NULL DEFAULT FALSE,
    doc         TEXT NOT NULL,
    updated_at  BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS spekin_brand_settings (
    scope_id    TEXT PRIMARY KEY,
    doc         TEXT NOT NULL,
    updated_at  BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS spekin_billing_state (
    scope_id    TEXT PRIMARY KEY,
    tier        TEXT NOT NULL DEFAULT 'community',
    doc         TEXT NOT NULL,
    updated_at  BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS spekin_enterprise_docs (
    collection  TEXT NOT NULL,
    doc_key     TEXT NOT NULL,
    doc         TEXT NOT NULL,
    updated_at  BIGINT NOT NULL DEFAULT 0,
    PRIMARY KEY (collection, doc_key)
);
