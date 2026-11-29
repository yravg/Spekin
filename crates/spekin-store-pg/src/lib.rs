//! Postgres implementation of [`spekin_core::Store`] (ADR 0008).
//!
//! Plain SQL through `sqlx`; no ORM. Revisions are updated under a row lock, so a
//! stale write is refused with [`spekin_core::StoreError::StaleRevision`] — the same
//! typed conflict the in-memory store returns. The skills library and the audit
//! chains are persisted as JSON text columns.

use std::collections::BTreeMap;

use async_trait::async_trait;
use serde::Deserialize;
use spekin_core::{
    AuditLog, GENESIS_HASH, Project, ProjectEntry, ProjectRecord, ProjectState, Revision,
    SkillLibrary, Stage, Store, StoreError, StoreSeed,
};
use sqlx::Row;

/// The plain SQL migrations (ADR 0008), applied directly on connect.
const MIGRATIONS: &str = concat!(
    include_str!("../migrations/0001_init.sql"),
    include_str!("../migrations/0002_projects.sql"),
);

/// A transaction-scoped advisory lock key ("SPEKIN"), so concurrent `connect`
/// calls (for example several test binaries, or a multi-instance deploy)
/// serialise on the migrations instead of racing on `CREATE TABLE`'s implicit
/// composite types in `pg_type`.
const MIGRATION_LOCK_KEY: i64 = 0x5350_454B_494E;

fn backend(e: sqlx::Error) -> StoreError {
    StoreError::Backend(e.to_string())
}

fn backend_json(e: serde_json::Error) -> StoreError {
    StoreError::Backend(e.to_string())
}

/// A connected, migrated Postgres store. Clone is cheap: it shares the pool.
#[derive(Clone)]
pub struct PgStore {
    pool: sqlx::PgPool,
}

impl PgStore {
    /// Connect and run the migrations. This is the entry point the server uses
    /// when `DATABASE_URL` is set.
    pub async fn connect(url: &str) -> Result<Self, StoreError> {
        // IMP-40: two concurrent writers each hold one transaction while the
        // loser blocks on the winner's row lock; reads also need a free
        // connection. Ten is ample and well above sqlx's need here, but explicit
        // so the pool can never be the thing that deadlocks a race.
        let pool = sqlx::postgres::PgPoolOptions::new()
            .max_connections(10)
            .connect(url)
            .await
            .map_err(backend)?;
        // Run the migrations inside one transaction, guarded by an advisory lock,
        // so concurrent connects can't race on the DDL (IMP-40).
        let mut tx = pool.begin().await.map_err(backend)?;
        sqlx::query("SELECT pg_advisory_xact_lock($1)")
            .bind(MIGRATION_LOCK_KEY)
            .execute(&mut *tx)
            .await
            .map_err(backend)?;
        sqlx::raw_sql(MIGRATIONS)
            .execute(&mut *tx)
            .await
            .map_err(backend)?;
        tx.commit().await.map_err(backend)?;
        Ok(Self { pool })
    }

    /// Seed Meranti Yard. Clears every table first, so this is the explicit,
    /// `--yes`-gated command (ADR 0008), never automatic against a real database.
    pub async fn seed(&self, project_id: &str, seed: &StoreSeed) -> Result<(), StoreError> {
        let mut tx = self.pool.begin().await.map_err(backend)?;

        sqlx::query(
            "TRUNCATE spekin_projects, spekin_revisions, spekin_states, \
             spekin_entries, spekin_library, spekin_skills_audit",
        )
        .execute(&mut *tx)
        .await
        .map_err(backend)?;

        let project = serde_json::to_string(&seed.project).map_err(backend_json)?;
        let stages = serde_json::to_string(&seed.stages).map_err(backend_json)?;
        sqlx::query("INSERT INTO spekin_projects (id, project, stages) VALUES ($1, $2, $3)")
            .bind(project_id)
            .bind(&project)
            .bind(&stages)
            .execute(&mut *tx)
            .await
            .map_err(backend)?;

        for (artifact, revision) in &seed.revisions {
            sqlx::query(
                "INSERT INTO spekin_revisions (project_id, artifact, n, content) \
                 VALUES ($1, $2, $3, $4)",
            )
            .bind(project_id)
            .bind(artifact)
            .bind(revision.n as i32)
            .bind(&revision.content)
            .execute(&mut *tx)
            .await
            .map_err(backend)?;
        }

        let state = serde_json::to_string(&seed.state).map_err(backend_json)?;
        sqlx::query("INSERT INTO spekin_states (project_id, state) VALUES ($1, $2)")
            .bind(project_id)
            .bind(&state)
            .execute(&mut *tx)
            .await
            .map_err(backend)?;

        for (id, entry) in &seed.entries {
            let entry = serde_json::to_string(entry).map_err(backend_json)?;
            sqlx::query("INSERT INTO spekin_entries (id, entry) VALUES ($1, $2)")
                .bind(id)
                .bind(&entry)
                .execute(&mut *tx)
                .await
                .map_err(backend)?;
        }

        let library = serde_json::to_string(&seed.library).map_err(backend_json)?;
        sqlx::query("INSERT INTO spekin_library (id, library) VALUES (1, $1)")
            .bind(&library)
            .execute(&mut *tx)
            .await
            .map_err(backend)?;

        tx.commit().await.map_err(backend)?;
        Ok(())
    }

    /// Remove every row, used by the shared test suite before each run.
    pub async fn truncate(&self) -> Result<(), StoreError> {
        sqlx::query(
            "TRUNCATE spekin_projects, spekin_revisions, spekin_states, \
             spekin_entries, spekin_library, spekin_skills_audit",
        )
        .execute(&self.pool)
        .await
        .map_err(backend)?;
        Ok(())
    }
}

fn decode<T: for<'de> Deserialize<'de>>(text: &str) -> Result<T, StoreError> {
    serde_json::from_str(text).map_err(backend_json)
}

/// Insert or update one project's state under an already-open transaction,
/// refusing a stale version and bumping it on success (IMP-40).
async fn upsert_state(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    id: &str,
    state: &ProjectState,
) -> Result<(), StoreError> {
    let row = sqlx::query("SELECT state FROM spekin_states WHERE project_id = $1 FOR UPDATE")
        .bind(id)
        .fetch_optional(&mut **tx)
        .await
        .map_err(backend)?;
    match row {
        None => {
            let text = serde_json::to_string(state).map_err(backend_json)?;
            sqlx::query("INSERT INTO spekin_states (project_id, state) VALUES ($1, $2)")
                .bind(id)
                .bind(&text)
                .execute(&mut **tx)
                .await
                .map_err(backend)?;
        }
        Some(row) => {
            let text: String = row.try_get("state").map_err(backend)?;
            let current: ProjectState = decode(&text)?;
            if current.version != state.version {
                return Err(StoreError::StaleState {
                    base: state.version,
                    current: current.version,
                });
            }
            let mut next = state.clone();
            next.version = state.version.saturating_add(1);
            let next_text = serde_json::to_string(&next).map_err(backend_json)?;
            sqlx::query("UPDATE spekin_states SET state = $1 WHERE project_id = $2")
                .bind(&next_text)
                .bind(id)
                .execute(&mut **tx)
                .await
                .map_err(backend)?;
        }
    }
    Ok(())
}

#[async_trait]
impl Store for PgStore {
    async fn projects(&self) -> Result<Vec<ProjectRecord>, StoreError> {
        let rows = sqlx::query(
            "SELECT id, project, stages, domain, idea, created_at FROM spekin_projects ORDER BY id",
        )
        .fetch_all(&self.pool)
        .await
        .map_err(backend)?;
        rows.into_iter()
            .map(|row| {
                let project: String = row.try_get("project").map_err(backend)?;
                let stages: String = row.try_get("stages").map_err(backend)?;
                let domain: Option<String> = row.try_get("domain").map_err(backend)?;
                Ok(ProjectRecord {
                    id: row.try_get("id").map_err(backend)?,
                    project: decode(&project)?,
                    stages: decode(&stages)?,
                    domain: domain.as_deref().map(decode).transpose()?,
                    idea: row.try_get("idea").map_err(backend)?,
                    created_at: row.try_get("created_at").map_err(backend)?,
                })
            })
            .collect()
    }

    async fn create_project(
        &self,
        record: &ProjectRecord,
        state: &ProjectState,
    ) -> Result<(), StoreError> {
        let project = serde_json::to_string(&record.project).map_err(backend_json)?;
        let stages = serde_json::to_string(&record.stages).map_err(backend_json)?;
        let domain = record
            .domain
            .map(|d| serde_json::to_string(&d))
            .transpose()
            .map_err(backend_json)?;
        let state = serde_json::to_string(state).map_err(backend_json)?;
        let entry = serde_json::to_string(&record.new_entry()).map_err(backend_json)?;
        let taken = || StoreError::AlreadyExists(format!("project: {}", record.id));

        // One transaction: dropping it on any early return rolls every insert back.
        let mut tx = self.pool.begin().await.map_err(backend)?;
        let inserted = sqlx::query(
            "INSERT INTO spekin_projects (id, project, stages, domain, idea, created_at) \
             VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (id) DO NOTHING",
        )
        .bind(&record.id)
        .bind(&project)
        .bind(&stages)
        .bind(&domain)
        .bind(&record.idea)
        .bind(record.created_at)
        .execute(&mut *tx)
        .await
        .map_err(backend)?;
        if inserted.rows_affected() == 0 {
            return Err(taken());
        }
        for (sql, value) in [
            (
                "INSERT INTO spekin_states (project_id, state) VALUES ($1, $2) \
                 ON CONFLICT (project_id) DO NOTHING",
                &state,
            ),
            (
                "INSERT INTO spekin_entries (id, entry) VALUES ($1, $2) \
                 ON CONFLICT (id) DO NOTHING",
                &entry,
            ),
        ] {
            let inserted = sqlx::query(sql)
                .bind(&record.id)
                .bind(value)
                .execute(&mut *tx)
                .await
                .map_err(backend)?;
            if inserted.rows_affected() == 0 {
                return Err(taken());
            }
        }
        tx.commit().await.map_err(backend)?;
        Ok(())
    }

    async fn project(&self, id: &str) -> Result<Option<Project>, StoreError> {
        let row = sqlx::query("SELECT project FROM spekin_projects WHERE id = $1")
            .bind(id)
            .fetch_optional(&self.pool)
            .await
            .map_err(backend)?;
        match row {
            Some(row) => {
                let text: String = row.try_get("project").map_err(backend)?;
                Ok(Some(decode(&text)?))
            }
            None => Ok(None),
        }
    }

    async fn stages(&self, id: &str) -> Result<Option<Vec<Stage>>, StoreError> {
        let row = sqlx::query("SELECT stages FROM spekin_projects WHERE id = $1")
            .bind(id)
            .fetch_optional(&self.pool)
            .await
            .map_err(backend)?;
        match row {
            Some(row) => {
                let text: String = row.try_get("stages").map_err(backend)?;
                Ok(Some(decode(&text)?))
            }
            None => Ok(None),
        }
    }

    async fn revision(&self, id: &str, artifact: &str) -> Result<Option<Revision>, StoreError> {
        let row = sqlx::query(
            "SELECT n, content FROM spekin_revisions WHERE project_id = $1 AND artifact = $2",
        )
        .bind(id)
        .bind(artifact)
        .fetch_optional(&self.pool)
        .await
        .map_err(backend)?;
        match row {
            Some(row) => {
                let n: i32 = row.try_get("n").map_err(backend)?;
                let content: String = row.try_get("content").map_err(backend)?;
                Ok(Some(Revision {
                    n: n as u32,
                    content,
                }))
            }
            None => Ok(None),
        }
    }

    async fn update_revision(
        &self,
        id: &str,
        artifact: &str,
        base: u32,
        next: &Revision,
    ) -> Result<(), StoreError> {
        let mut tx = self.pool.begin().await.map_err(backend)?;
        let row = sqlx::query(
            "SELECT n FROM spekin_revisions WHERE project_id = $1 AND artifact = $2 FOR UPDATE",
        )
        .bind(id)
        .bind(artifact)
        .fetch_optional(&mut *tx)
        .await
        .map_err(backend)?;

        let Some(row) = row else {
            return Err(StoreError::NotFound(format!("artifact: {artifact}")));
        };
        let current: i32 = row.try_get("n").map_err(backend)?;
        let current = current as u32;
        if current != base {
            return Err(StoreError::StaleRevision { base, current });
        }

        sqlx::query(
            "UPDATE spekin_revisions SET n = $1, content = $2 \
             WHERE project_id = $3 AND artifact = $4",
        )
        .bind(next.n as i32)
        .bind(&next.content)
        .bind(id)
        .bind(artifact)
        .execute(&mut *tx)
        .await
        .map_err(backend)?;

        tx.commit().await.map_err(backend)?;
        Ok(())
    }

    async fn load_state(&self, id: &str) -> Result<Option<ProjectState>, StoreError> {
        let row = sqlx::query("SELECT state FROM spekin_states WHERE project_id = $1")
            .bind(id)
            .fetch_optional(&self.pool)
            .await
            .map_err(backend)?;
        match row {
            Some(row) => {
                let text: String = row.try_get("state").map_err(backend)?;
                Ok(Some(decode(&text)?))
            }
            None => Ok(None),
        }
    }

    async fn save_state(&self, id: &str, state: &ProjectState) -> Result<(), StoreError> {
        let mut tx = self.pool.begin().await.map_err(backend)?;
        upsert_state(&mut tx, id, state).await?;
        tx.commit().await.map_err(backend)?;
        Ok(())
    }

    async fn update_revision_and_state(
        &self,
        id: &str,
        artifact: &str,
        base: u32,
        next: &Revision,
        state: &ProjectState,
    ) -> Result<(), StoreError> {
        // One transaction (IMP-40): lock the revision row, refuse a stale base,
        // write the new revision, then upsert the state under the same lock scope.
        // Either check failing rolls the whole transaction back, so a revision can
        // never advance without the state that carries its audit entry.
        let mut tx = self.pool.begin().await.map_err(backend)?;
        let row = sqlx::query(
            "SELECT n FROM spekin_revisions WHERE project_id = $1 AND artifact = $2 FOR UPDATE",
        )
        .bind(id)
        .bind(artifact)
        .fetch_optional(&mut *tx)
        .await
        .map_err(backend)?;

        let Some(row) = row else {
            return Err(StoreError::NotFound(format!("artifact: {artifact}")));
        };
        let current: i32 = row.try_get("n").map_err(backend)?;
        let current = current as u32;
        if current != base {
            return Err(StoreError::StaleRevision { base, current });
        }

        sqlx::query(
            "UPDATE spekin_revisions SET n = $1, content = $2 \
             WHERE project_id = $3 AND artifact = $4",
        )
        .bind(next.n as i32)
        .bind(&next.content)
        .bind(id)
        .bind(artifact)
        .execute(&mut *tx)
        .await
        .map_err(backend)?;

        upsert_state(&mut tx, id, state).await?;

        tx.commit().await.map_err(backend)?;
        Ok(())
    }

    async fn entries(&self) -> Result<BTreeMap<String, ProjectEntry>, StoreError> {
        let rows = sqlx::query("SELECT id, entry FROM spekin_entries ORDER BY id")
            .fetch_all(&self.pool)
            .await
            .map_err(backend)?;
        let mut map = BTreeMap::new();
        for row in rows {
            let id: String = row.try_get("id").map_err(backend)?;
            let text: String = row.try_get("entry").map_err(backend)?;
            map.insert(id, decode(&text)?);
        }
        Ok(map)
    }

    async fn put_entry(&self, entry: &ProjectEntry) -> Result<(), StoreError> {
        let text = serde_json::to_string(entry).map_err(backend_json)?;
        sqlx::query(
            "INSERT INTO spekin_entries (id, entry) VALUES ($1, $2) \
             ON CONFLICT (id) DO UPDATE SET entry = EXCLUDED.entry",
        )
        .bind(&entry.id)
        .bind(&text)
        .execute(&self.pool)
        .await
        .map_err(backend)?;
        Ok(())
    }

    async fn library(&self) -> Result<SkillLibrary, StoreError> {
        let row = sqlx::query("SELECT library FROM spekin_library WHERE id = 1")
            .fetch_optional(&self.pool)
            .await
            .map_err(backend)?;
        match row {
            Some(row) => {
                let text: String = row.try_get("library").map_err(backend)?;
                decode(&text)
            }
            None => Err(StoreError::NotFound("skills library".to_owned())),
        }
    }

    async fn save_library(&self, library: &SkillLibrary) -> Result<(), StoreError> {
        let text = serde_json::to_string(library).map_err(backend_json)?;
        sqlx::query(
            "INSERT INTO spekin_library (id, library) VALUES (1, $1) \
             ON CONFLICT (id) DO UPDATE SET library = EXCLUDED.library",
        )
        .bind(&text)
        .execute(&self.pool)
        .await
        .map_err(backend)?;
        Ok(())
    }

    async fn skills_audit(&self) -> Result<(AuditLog, String), StoreError> {
        let row = sqlx::query("SELECT log, head FROM spekin_skills_audit WHERE id = 1")
            .fetch_optional(&self.pool)
            .await
            .map_err(backend)?;
        match row {
            Some(row) => {
                let log_text: String = row.try_get("log").map_err(backend)?;
                let head: String = row.try_get("head").map_err(backend)?;
                Ok((decode(&log_text)?, head))
            }
            None => Ok((AuditLog::new(), GENESIS_HASH.to_owned())),
        }
    }

    async fn save_skills_audit(&self, log: &AuditLog, head: &str) -> Result<(), StoreError> {
        let log = serde_json::to_string(log).map_err(backend_json)?;
        sqlx::query(
            "INSERT INTO spekin_skills_audit (id, log, head) VALUES (1, $1, $2) \
             ON CONFLICT (id) DO UPDATE SET log = EXCLUDED.log, head = EXCLUDED.head",
        )
        .bind(&log)
        .bind(head)
        .execute(&self.pool)
        .await
        .map_err(backend)?;
        Ok(())
    }
}
