//! OD-B2: the `projects` group of the engine's API (ADR 0009), with the same answers, stored
//! under `SPEKIN_DATA`.
//!
//! The routes are under `/od/api/projects`, the path the web app already calls the engine on:
//! `GET /api/projects` and `GET /api/projects/{id}` are Spekin's own routes with another
//! shape (OD-A2, the `live` module). The switch is therefore a proxy target, with no rewrite.
//!
//! Served: list, create, read, update, delete, workspace scope, tabs and the share state the
//! delete dialog reads. A project's files are the `files` module's (OD-B3) and its
//! conversations the `conversations` module's (OD-B7). Everything else under a project (events,
//! duplicate) stays with the engine until its group is ported.
//!
//! The engine's `DELETE` is permanent, and so is this one. Spekin's screens never send it:
//! the OD-C12 guard turns their delete into Spekin's soft delete.
//!
//! Since OD-B5 the records are the engine's own when its database is there. The web app's proxy
//! asks `/od/api/spekin/served` before it sends a project's request here.

mod catalog;
mod create;
pub(crate) mod engine_db;
mod fields;
mod refusal;
mod store;
mod update;

use std::time::{SystemTime, UNIX_EPOCH};

use axum::{
    Json, Router,
    body::Bytes,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode, header},
    middleware,
    routing::get,
};
use serde::Deserialize;
use serde_json::{Map, Value, json};

use crate::local::local_only;
use crate::{AppState, ServerError};
pub(crate) use refusal::Refusal;
use store::Created;
pub(crate) use store::{EngineProjects, ProjectDoc};

type Answer = Result<Json<Value>, Refusal>;

pub(crate) fn engine_projects(state: &AppState) -> Result<&EngineProjects, Refusal> {
    projects(state)
}

/// A known native project's on-disk folder, used by the local stage chat. Linked folders are
/// resolved through `linked::folder_for_stage_chat` instead, never from a client-supplied path.
pub(crate) fn folder_for_stage_chat(
    state: &AppState,
    id: &str,
) -> Result<Option<std::path::PathBuf>, ServerError> {
    let Some(store) = state.engine_projects.as_ref() else {
        return Ok(None);
    };
    let record = store.get(id).map_err(|_| {
        ServerError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "project_lookup_failed",
            "the project record could not be read",
        )
    })?;
    Ok(record.map(|_| store.folder(id)))
}

fn projects(state: &AppState) -> Result<&EngineProjects, Refusal> {
    state.engine_projects.as_ref().ok_or_else(|| {
        Refusal::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "projects_unavailable",
            "this server keeps no real projects: start it with SPEKIN_DATA (npm run app does)",
        )
    })
}

/// One project's record, or the engine's 404.
fn load(store: &EngineProjects, id: &str) -> Result<ProjectDoc, Refusal> {
    store.get(id)?.ok_or_else(Refusal::not_found)
}

/// Milliseconds since 1970, the engine's time stamps.
pub(crate) fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
}

/// A random (version 4) UUID, the shape of the engine's ids.
pub(crate) fn new_id() -> String {
    let mut b = [0_u8; 16];
    getrandom::fill(&mut b).expect("the system gives random bytes");
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    let hex: String = b.iter().map(|byte| format!("{byte:02x}")).collect();
    format!(
        "{}-{}-{}-{}-{}",
        &hex[..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..]
    )
}

/// The request's fields, read as the engine reads them: a JSON body, or nothing.
fn body_fields(headers: &HeaderMap, body: &Bytes) -> Result<Map<String, Value>, Refusal> {
    let json_body = headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split(';').next())
        .is_some_and(|mime| mime.trim().eq_ignore_ascii_case("application/json"));
    if !json_body || body.is_empty() {
        return Ok(Map::new());
    }
    serde_json::from_slice(body)
        .map(fields::object)
        .map_err(|_| Refusal::bad("the body is not valid JSON"))
}

/// Whether the request speaks for a workspace member, which binds what it makes to a cloud
/// workspace. Workspaces are not ported.
pub(crate) fn in_a_workspace(headers: &HeaderMap) -> bool {
    ["x-od-workspace-id", "x-od-workspace-member-id"]
        .iter()
        .all(|name| headers.get(*name).is_some_and(|v| !v.is_empty()))
}

/// Every project, the latest changed first. Runs are not ported, so none has started.
async fn list(State(state): State<AppState>) -> Answer {
    let mut docs = projects(&state)?.list()?;
    let stamp = |doc: &ProjectDoc, key: &str| doc.project.get(key).and_then(Value::as_i64);
    docs.sort_by_key(|doc| std::cmp::Reverse((stamp(doc, "updatedAt"), stamp(doc, "createdAt"))));
    let rows: Vec<Value> = docs
        .into_iter()
        .map(|mut doc| {
            doc.project.insert("workspaceId".into(), Value::Null);
            doc.project
                .insert("status".into(), json!({"value": "not_started"}));
            Value::Object(doc.project)
        })
        .collect();
    Ok(Json(json!({"projects": rows})))
}

async fn create(State(state): State<AppState>, headers: HeaderMap, body: Bytes) -> Answer {
    let store = projects(&state)?;
    let body = body_fields(&headers, &body)?;
    if in_a_workspace(&headers) {
        return Err(Refusal::not_ported("creating a workspace project"));
    }
    let made = create::new_project(&body, !store.shares_the_engine(), now(), &mut new_id)?;
    let _writing = store.writing();
    let conversation = made.conversation["id"].clone();
    let doc = ProjectDoc {
        project: made.project,
        conversations: vec![made.conversation],
        tabs: None,
    };
    // The engine's database refuses a second use of an id, in its own words.
    let taken =
        |table: &str| Refusal::bad(format!("SqliteError: UNIQUE constraint failed: {table}.id"));
    match store.create(&doc)? {
        Created::Made => {}
        Created::ProjectTaken => return Err(taken("projects")),
        Created::ConversationTaken => return Err(taken("conversations")),
    }
    let mut answer = json!({"project": doc.project, "conversationId": conversation});
    if let Some(snapshot) = made.snapshot {
        answer["appliedPluginSnapshotId"] = json!(snapshot);
    }
    Ok(Json(answer))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadQuery {
    ensure_dir: Option<String>,
}

async fn read(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(query): Query<ReadQuery>,
) -> Answer {
    let store = projects(&state)?;
    let mut doc = load(store, &id)?;
    let folder = store.folder(&id);
    if matches!(query.ensure_dir.as_deref(), Some("1" | "true")) {
        std::fs::create_dir_all(&folder).map_err(|e| {
            Refusal::new(
                StatusCode::INTERNAL_SERVER_ERROR,
                "PROJECT_DIR_MATERIALIZATION_FAILED",
                format!("cannot make the project folder: {}", e.kind()),
            )
        })?;
    }
    doc.project.insert("workspaceId".into(), Value::Null);
    Ok(Json(
        json!({"project": doc.project, "resolvedDir": folder.to_string_lossy()}),
    ))
}

async fn update_project(
    State(state): State<AppState>,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let store = projects(&state)?;
    let patch = body_fields(&headers, &body)?;
    if patch.contains_key("lastUserQueryAt") {
        return Err(Refusal::bad("recency is owned by accepted submissions"));
    }
    let _writing = store.writing();
    let mut doc = load(store, &id)?;
    update::apply_patch(&mut doc.project, patch, now())?;
    store.save(&id, &doc)?;
    Ok(Json(json!({"project": doc.project})))
}

/// Permanent: the record and the project's files.
async fn delete_project(State(state): State<AppState>, Path(id): Path<String>) -> Answer {
    let store = projects(&state)?;
    let _writing = store.writing();
    if !store.remove(&id)? {
        return Err(Refusal::not_found());
    }
    store.remove_files(&id)?;
    Ok(Json(json!({"ok": true})))
}

/// No project here belongs to a cloud workspace.
async fn workspace_scope(State(state): State<AppState>, Path(id): Path<String>) -> Answer {
    load(projects(&state)?, &id)?;
    Ok(Json(json!({"scope": {
        "kind": "unbound",
        "projectId": id,
        "workspaceId": null,
        "context": null,
    }})))
}

/// Public links need a signed-in workspace, and this server has none. The delete dialog asks.
async fn share_state(headers: HeaderMap) -> Result<(StatusCode, Json<Value>), Refusal> {
    if in_a_workspace(&headers) {
        return Err(Refusal::not_ported("reading a workspace's share state"));
    }
    let body = json!({
        "error": "WORKSPACE_IDENTITY_REQUIRED",
        "message": "Publishing a public link needs a signed-in workspace. Sign in to OpenDesign Cloud, or use Deploy to publish this file without one.",
    });
    Ok((StatusCode::CONFLICT, Json(body)))
}

/// The tab routes have their own 404.
fn load_for_tabs(store: &EngineProjects, id: &str) -> Result<ProjectDoc, Refusal> {
    store
        .get(id)?
        .ok_or_else(|| Refusal::plain(StatusCode::NOT_FOUND, "project not found"))
}

/// The saved tabs, or the empty answer of a project that has saved none.
fn tabs_answer(doc: ProjectDoc) -> Value {
    match doc.tabs {
        Some(mut saved) => {
            saved.insert("hasSavedState".into(), json!(true));
            Value::Object(saved)
        }
        None => json!({"tabs": [], "active": null, "hasSavedState": false}),
    }
}

async fn read_tabs(State(state): State<AppState>, Path(id): Path<String>) -> Answer {
    let doc = load_for_tabs(projects(&state)?, &id)?;
    Ok(Json(tabs_answer(doc)))
}

async fn save_tabs(
    State(state): State<AppState>,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let store = projects(&state)?;
    let body = body_fields(&headers, &body)?;
    let _writing = store.writing();
    let mut doc = load_for_tabs(store, &id)?;
    let mut saved =
        update::new_tabs(&body).map_err(|error| Refusal::plain(StatusCode::BAD_REQUEST, error))?;
    saved.insert("updatedAt".into(), json!(now()));
    doc.tabs = Some(saved);
    store.save_tabs(&id, &doc)?;
    Ok(Json(tabs_answer(doc)))
}

#[derive(Deserialize)]
struct ServedQuery {
    project: String,
    /// A preview address, which only the server that gave it out can serve.
    scope: Option<String>,
    /// A conversation to be read (OD-B7): the engine keeps some.
    conversation: Option<String>,
}

/// OD-B5: whether this server can answer for a project. The web app's proxy asks before it
/// sends a request here, and sends it to the engine on anything but `true`: without the engine's
/// database this server does not see its projects; some it leaves to the engine; and a preview
/// scope is served by whoever made it. An unknown project is `true`: both answer the same 404.
async fn served(State(state): State<AppState>, Query(query): Query<ServedQuery>) -> Answer {
    let store = projects(&state)?;
    let readable = store.shares_the_engine()
        && match store.get(&query.project) {
            Ok(Some(doc)) => match &query.conversation {
                Some(conversation) => {
                    !crate::conversations::kept_by_the_engine(store, &doc, conversation)?
                }
                None => true,
            },
            Ok(None) => true,
            Err(refusal) if refusal.status == StatusCode::NOT_IMPLEMENTED => false,
            Err(refusal) => return Err(refusal),
        };
    let served = readable
        && query
            .scope
            .is_none_or(|scope| state.engine_files.has_scope(&scope, &query.project, now()));
    Ok(Json(json!({"served": served})))
}

pub(crate) fn routes(state: &AppState) -> Router<AppState> {
    Router::new()
        .route("/od/api/spekin/served", get(served))
        .route("/od/api/projects", get(list).post(create))
        .route(
            "/od/api/projects/{id}",
            get(read).patch(update_project).delete(delete_project),
        )
        .route(
            "/od/api/projects/{id}/workspace-scope",
            get(workspace_scope),
        )
        .route("/od/api/projects/{id}/share-state", get(share_state))
        .route("/od/api/projects/{id}/tabs", get(read_tabs).put(save_tabs))
        .route_layer(middleware::from_fn_with_state(state.clone(), local_only))
}
