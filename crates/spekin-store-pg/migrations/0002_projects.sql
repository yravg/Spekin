-- RA-1: real projects keep their domain, idea and creation time (ProjectRecord).
-- The seeded sample has no domain, an empty idea and creation time 0.

ALTER TABLE spekin_projects ADD COLUMN IF NOT EXISTS domain TEXT;  -- JSON: spekin_core::ProjectDomain
ALTER TABLE spekin_projects ADD COLUMN IF NOT EXISTS idea TEXT NOT NULL DEFAULT '';
ALTER TABLE spekin_projects ADD COLUMN IF NOT EXISTS created_at BIGINT NOT NULL DEFAULT 0;  -- UTC ms
