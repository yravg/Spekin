//! The engine's own project records, `od/app.sqlite` (OD-B5), so this server and the engine see
//! the same projects with no copy or import. The tables are the engine's; this module never
//! creates or changes them. Both processes may write: SQLite's write-ahead log keeps readers
//! whole, and a write waits for the other's for up to [`BUSY`].
//!
//! Left to the engine (answered `501`): a workspace's project (the engine checks membership) and
//! a project whose files are outside the data folder (an imported folder or another location).
//!
//! Queries ported from the OpenDesign daemon (Apache-2.0, copyright the OpenDesign authors; see
//! NOTICE): apps/daemon/src/db.ts.

use std::path::Path;
use std::time::Duration;

use rusqlite::{Connection, OpenFlags, OptionalExtension, Row, TransactionBehavior, params};
use serde_json::{Map, Value, json};

use super::refusal::Refusal;
use super::store::{Created, ProjectDoc};

const BUSY: Duration = Duration::from_secs(5);
const COLUMNS: &str = "p.id, p.name, p.skill_id, p.design_system_id, p.pending_prompt, \
    p.metadata_json, p.applied_plugin_snapshot_id, p.custom_instructions, \
    p.last_user_query_at, p.created_at, p.updated_at";

pub(crate) fn failed(error: rusqlite::Error) -> Refusal {
    let what = match error.sqlite_error_code() {
        Some(code) => format!("{code:?}"),
        None => error.to_string(),
    };
    Refusal::new(
        axum::http::StatusCode::INTERNAL_SERVER_ERROR,
        "INTERNAL_ERROR",
        format!("cannot use the engine's database: {what}"),
    )
}

/// Open the engine's database. It is never created here: without it there is no engine.
pub(super) fn open(path: &Path) -> Result<Connection, Refusal> {
    let flags = OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let db = Connection::open_with_flags(path, flags).map_err(failed)?;
    prepare(&db)?;
    Ok(db)
}

/// What every connection to these records asks for.
pub(crate) fn prepare(db: &Connection) -> Result<(), Refusal> {
    db.busy_timeout(BUSY).map_err(failed)?;
    // Removing a project removes what belongs to it, as in the engine.
    db.pragma_update(None, "foreign_keys", true).map_err(failed)
}

/// A conversation made with its project.
pub(super) fn insert_conversation(
    db: &Connection,
    project: &str,
    conversation: &Map<String, Value>,
) -> Result<(), Refusal> {
    db.execute(
        "INSERT INTO conversations (id, project_id, title, session_mode, created_at, updated_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![
            text(conversation, "id"),
            project,
            text(conversation, "title"),
            text(conversation, "sessionMode").unwrap_or("design"),
            number(conversation, "createdAt"),
            number(conversation, "updatedAt"),
        ],
    )
    .map(|_| ())
    .map_err(failed)
}

/// Whether a conversation already has this id, in any project.
pub(super) fn conversation_taken(db: &Connection, id: Option<&str>) -> Result<bool, Refusal> {
    db.query_row(
        "SELECT EXISTS(SELECT 1 FROM conversations WHERE id = ?1)",
        [id],
        |row| row.get(0),
    )
    .map_err(failed)
}

/// A row as the engine answers it (`normalizeProject`).
fn project(row: &Row<'_>) -> rusqlite::Result<Map<String, Value>> {
    let text = |i: usize| row.get::<_, Option<String>>(i);
    let mut project = Map::new();
    project.insert("id".into(), json!(row.get::<_, String>(0)?));
    project.insert("name".into(), json!(row.get::<_, String>(1)?));
    project.insert("skillId".into(), json!(text(2)?));
    project.insert("designSystemId".into(), json!(text(3)?));
    if let Some(prompt) = text(4)? {
        project.insert("pendingPrompt".into(), json!(prompt));
    }
    if let Some(metadata) = text(5)?.and_then(|m| serde_json::from_str::<Value>(&m).ok()) {
        project.insert("metadata".into(), metadata);
    }
    if let Some(snapshot) = text(6)? {
        project.insert("appliedPluginSnapshotId".into(), json!(snapshot));
    }
    if let Some(instructions) = text(7)? {
        project.insert("customInstructions".into(), json!(instructions));
    }
    project.insert("createdAt".into(), json!(row.get::<_, i64>(9)?));
    project.insert("updatedAt".into(), json!(row.get::<_, i64>(10)?));
    project.insert(
        "lastUserQueryAt".into(),
        json!(row.get::<_, Option<i64>>(8)?),
    );
    Ok(project)
}

/// Why this server leaves a project to the engine, if it does.
fn kept_by_the_engine(project: &Map<String, Value>, in_a_workspace: bool) -> Option<&'static str> {
    if in_a_workspace {
        return Some("a workspace's project");
    }
    let metadata = project.get("metadata")?;
    let text = |key: &str| metadata.get(key).and_then(Value::as_str);
    if text("baseDir").is_some() {
        return Some("an imported folder");
    }
    (text("projectLocationId").is_some() || text("importedFrom") == Some("project-location"))
        .then_some("a project in another location")
}

/// The saved tabs, as the engine's `listTabs` reads them.
fn tabs(db: &Connection, id: &str) -> rusqlite::Result<Option<Map<String, Value>>> {
    let state: Option<(Option<i64>, Option<String>)> = db
        .query_row(
            "SELECT updated_at, state_json FROM tabs_state WHERE project_id = ?1",
            [id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?;
    let saved = state
        .as_ref()
        .and_then(|(_, text)| text.as_deref())
        .and_then(|text| serde_json::from_str::<Value>(text).ok())
        .and_then(|value| match value {
            Value::Object(map) if map.get("tabs").is_some_and(Value::is_array) => Some(map),
            _ => None,
        });
    let updated = state.as_ref().and_then(|(at, _)| *at);
    if let Some(mut saved) = saved {
        saved.insert("updatedAt".into(), json!(updated));
        return Ok(Some(saved));
    }
    let mut query =
        db.prepare("SELECT name, is_active FROM tabs WHERE project_id = ?1 ORDER BY position")?;
    let rows = query
        .query_map([id], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)? != 0))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    if rows.is_empty() && state.is_none() {
        return Ok(None);
    }
    let active = rows
        .iter()
        .find(|(_, active)| *active)
        .map(|(name, _)| name);
    let mut map = Map::new();
    map.insert(
        "tabs".into(),
        json!(rows.iter().map(|(name, _)| name).collect::<Vec<_>>()),
    );
    map.insert("active".into(), json!(active));
    if let Some(updated) = updated {
        map.insert("updatedAt".into(), json!(updated));
    }
    Ok(Some(map))
}

pub(super) fn get(path: &Path, id: &str) -> Result<Option<ProjectDoc>, Refusal> {
    let db = open(path)?;
    // One snapshot: the row and its tabs belong together.
    let read = db.unchecked_transaction().map_err(failed)?;
    let sql = format!(
        "SELECT {COLUMNS}, w.project_id IS NOT NULL FROM projects p \
         LEFT JOIN workspace_projects w ON w.project_id = p.id WHERE p.id = ?1"
    );
    let found = read
        .query_row(&sql, [id], |row| {
            Ok((project(row)?, row.get::<_, bool>(11)?))
        })
        .optional()
        .map_err(failed)?;
    let Some((project, in_a_workspace)) = found else {
        return Ok(None);
    };
    if let Some(what) = kept_by_the_engine(&project, in_a_workspace) {
        return Err(Refusal::not_ported(what));
    }
    let tabs = tabs(&read, id).map_err(failed)?;
    Ok(Some(ProjectDoc {
        project,
        conversations: Vec::new(),
        tabs,
    }))
}

/// The projects no workspace has claimed, as the engine lists them without one.
pub(super) fn list(path: &Path) -> Result<Vec<ProjectDoc>, Refusal> {
    let db = open(path)?;
    let sql = format!(
        "SELECT {COLUMNS} FROM projects p LEFT JOIN workspace_projects w ON w.project_id = p.id \
         WHERE w.project_id IS NULL ORDER BY p.updated_at DESC"
    );
    let mut query = db.prepare(&sql).map_err(failed)?;
    query
        .query_map([], |row| {
            Ok(ProjectDoc {
                project: project(row)?,
                conversations: Vec::new(),
                tabs: None,
            })
        })
        .and_then(Iterator::collect)
        .map_err(failed)
}

/// Every project's id, a workspace's too.
pub(super) fn ids(path: &Path) -> Result<Vec<String>, Refusal> {
    let db = open(path)?;
    let mut query = db.prepare("SELECT id FROM projects").map_err(failed)?;
    query
        .query_map([], |row| row.get(0))
        .and_then(Iterator::collect)
        .map_err(failed)
}

fn text<'a>(map: &'a Map<String, Value>, key: &str) -> Option<&'a str> {
    map.get(key).and_then(Value::as_str)
}

fn number(map: &Map<String, Value>, key: &str) -> Option<i64> {
    map.get(key).and_then(Value::as_i64)
}

fn metadata(project: &Map<String, Value>) -> Option<String> {
    project
        .get("metadata")
        .filter(|m| !m.is_null())
        .map(Value::to_string)
}

/// A new project and its first conversation, together or not at all.
pub(super) fn create(path: &Path, doc: &ProjectDoc) -> Result<Created, Refusal> {
    let mut db = open(path)?;
    let write = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(failed)?;
    let project = &doc.project;
    let held: bool = write
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM projects WHERE id = ?1)",
            [doc.id()],
            |row| row.get(0),
        )
        .map_err(failed)?;
    if held {
        return Ok(Created::ProjectTaken);
    }
    for conversation in doc.conversations.iter().filter_map(Value::as_object) {
        if conversation_taken(&write, text(conversation, "id"))? {
            return Ok(Created::ConversationTaken);
        }
    }
    write
        .execute(
            "INSERT INTO projects (id, name, skill_id, design_system_id, pending_prompt, \
             metadata_json, custom_instructions, created_at, updated_at) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                doc.id(),
                text(project, "name"),
                text(project, "skillId"),
                text(project, "designSystemId"),
                text(project, "pendingPrompt"),
                metadata(project),
                text(project, "customInstructions"),
                number(project, "createdAt"),
                number(project, "updatedAt"),
            ],
        )
        .map_err(failed)?;
    for conversation in doc.conversations.iter().filter_map(Value::as_object) {
        insert_conversation(&write, doc.id(), conversation)?;
    }
    write.commit().map_err(failed)?;
    Ok(Created::Made)
}

/// The changed fields of a project (`updateProject`). `false` when it is gone.
pub(super) fn update(path: &Path, id: &str, project: &Map<String, Value>) -> Result<bool, Refusal> {
    let changed = open(path)?
        .execute(
            "UPDATE projects SET name = ?1, skill_id = ?2, design_system_id = ?3, \
             pending_prompt = ?4, metadata_json = ?5, custom_instructions = ?6, updated_at = ?7 \
             WHERE id = ?8",
            params![
                text(project, "name"),
                text(project, "skillId"),
                text(project, "designSystemId"),
                text(project, "pendingPrompt"),
                metadata(project),
                text(project, "customInstructions"),
                number(project, "updatedAt"),
                id,
            ],
        )
        .map_err(failed)?;
    Ok(changed > 0)
}

/// The project changed now (`updateProject` with nothing to change).
pub(super) fn touch(path: &Path, id: &str, now: i64) -> Result<(), Refusal> {
    open(path)?
        .execute(
            "UPDATE projects SET updated_at = ?1 WHERE id = ?2",
            params![now, id],
        )
        .map(|_| ())
        .map_err(failed)
}

/// The saved tabs (`setTabs`): the state, and one row a tab.
pub(super) fn save_tabs(path: &Path, id: &str, saved: &Map<String, Value>) -> Result<(), Refusal> {
    let mut state = saved.clone();
    let updated = state.remove("updatedAt").and_then(|at| at.as_i64());
    let mut db = open(path)?;
    let write = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(failed)?;
    write
        .execute(
            "INSERT INTO tabs_state (project_id, updated_at, state_json) VALUES (?1, ?2, ?3) \
             ON CONFLICT(project_id) DO UPDATE SET updated_at = excluded.updated_at, \
             state_json = excluded.state_json",
            params![id, updated, Value::Object(state.clone()).to_string()],
        )
        .map_err(failed)?;
    write
        .execute("DELETE FROM tabs WHERE project_id = ?1", [id])
        .map_err(failed)?;
    let active = text(&state, "active");
    let names = state.get("tabs").and_then(Value::as_array);
    for (position, name) in names
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .enumerate()
    {
        write
            .execute(
                "INSERT INTO tabs (project_id, name, position, is_active) VALUES (?1, ?2, ?3, ?4)",
                params![id, name, position as i64, Some(name) == active],
            )
            .map_err(failed)?;
    }
    write.commit().map_err(failed)
}

/// Permanent, as the engine's: the row and what belongs to it. `false` when there was none.
pub(super) fn remove(path: &Path, id: &str) -> Result<bool, Refusal> {
    let removed = open(path)?
        .execute("DELETE FROM projects WHERE id = ?1", [id])
        .map_err(failed)?;
    Ok(removed > 0)
}
