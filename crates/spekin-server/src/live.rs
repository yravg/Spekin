//! OD-A2: the routes for real projects (ADR 0009). The engine creates the project;
//! the web app then asks this server to keep its stages, state and ledger. Rules are
//! in `spekin_core::live`; these handlers only load, call and save.

use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};
use spekin_core::{
    CheckProjectRequest, InitProjectRequest, LiveProjectError, LiveProjectView, ProjectDraft,
    ProjectEntry, ProjectRecord, Store, check_project, days_left, new_project_record,
    new_project_state,
};
use spekin_store_fs::FsStore;

use crate::{AppState, ServerError, map_store_error};

fn projects(s: &AppState) -> Result<&FsStore, ServerError> {
    s.projects.as_ref().ok_or_else(|| {
        ServerError::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "projects_unavailable",
            "this server keeps no real projects: start it with SPEKIN_DATA (npm run app does)",
        )
    })
}

fn map_live_error(err: LiveProjectError) -> ServerError {
    let (code, message) = (err.code(), err.to_string());
    match err {
        LiveProjectError::InvalidId | LiveProjectError::NameRequired => {
            ServerError::bad_request(code, message)
        }
        LiveProjectError::IdeaTooShort { .. } | LiveProjectError::IdeaTooLong { .. } => {
            ServerError::unprocessable(code, message)
        }
    }
}

fn view(record: ProjectRecord, entry: Option<&ProjectEntry>, now: i64) -> LiveProjectView {
    LiveProjectView {
        record,
        deleted: entry.is_some_and(ProjectEntry::is_deleted),
        days_left: entry.map_or(0, |e| days_left(e, now)),
    }
}

/// Every real project, deleted ones included (and marked), newest first.
pub(crate) async fn list(
    State(s): State<AppState>,
) -> Result<Json<Vec<LiveProjectView>>, ServerError> {
    let store = projects(&s)?;
    let entries = store.entries().await.map_err(map_store_error)?;
    let now = s.live_now();
    let mut rows: Vec<LiveProjectView> = store
        .list()
        .map_err(map_store_error)?
        .into_iter()
        .map(|record| {
            let entry = entries.get(&record.id);
            view(record, entry, now)
        })
        .collect();
    rows.sort_by(|a, b| {
        (b.record.created_at, &a.record.id).cmp(&(a.record.created_at, &b.record.id))
    });
    Ok(Json(rows))
}

/// Check the create dialog's input and name the project, before the engine creates it.
pub(crate) async fn check(
    State(s): State<AppState>,
    Json(req): Json<CheckProjectRequest>,
) -> Result<Json<ProjectDraft>, ServerError> {
    projects(&s)?;
    check_project(&req).map(Json).map_err(map_live_error)
}

/// Keep the eight stages, state and ledger of an engine project. Idempotent: a project
/// that is already here is returned as it is.
pub(crate) async fn init(
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<InitProjectRequest>,
) -> Result<Json<LiveProjectView>, ServerError> {
    let store = projects(&s)?;
    let sample = s.store.project(&id).await.map_err(map_store_error)?;
    let sample_entries = s.store.entries().await.map_err(map_store_error)?;
    if sample.is_some() || sample_entries.contains_key(&id) {
        return Err(ServerError::conflict(
            "project_id_reserved",
            "that id belongs to the sample",
        ));
    }
    let now = s.live_now();
    let record = new_project_record(&id, &req, now).map_err(map_live_error)?;
    let stored = store
        .init(&record, &new_project_state())
        .map_err(map_store_error)?;
    let entries = store.entries().await.map_err(map_store_error)?;
    let entry = entries.get(&id);
    Ok(Json(view(stored, entry, now)))
}
