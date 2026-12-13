//! OD-A2: the routes for real projects (ADR 0009). The engine creates the project;
//! the web app then asks this server to keep its stages, state and ledger. Rules are
//! in `spekin_core::live`; these handlers only load, call and save.

use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};
use spekin_core::{
    AcceptArtifactRequest, AcceptedArtifact, AuditAction, CheckProjectRequest, InitProjectRequest,
    LiveProjectError, LiveProjectView, PlanningArtifact, PlanningError, PlanningReport,
    PlanningView, ProjectDraft, ProjectEntry, ProjectRecord, Revision, Store, accept_artifact,
    check_project, days_left, design_stage, frame_path, new_project_record, new_project_state,
    planning_stages,
};
use spekin_store_fs::FsStore;

use crate::{AppState, ServerError, Target, audit_event, map_store_error};

pub(crate) fn projects(s: &AppState) -> Result<&FsStore, ServerError> {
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

// ── Planning artifacts (card OD-A7) ──

pub(crate) fn real_project(store: &FsStore, id: &str) -> Result<ProjectRecord, ServerError> {
    store.get(id).map_err(map_store_error)?.ok_or_else(|| {
        ServerError::not_found("project_not_found", format!("unknown project: {id}"))
    })
}

fn accepted(store: &FsStore, id: &str) -> Result<Vec<AcceptedArtifact>, ServerError> {
    let mut revisions = store.revisions(id).map_err(map_store_error)?;
    Ok(PlanningArtifact::ALL
        .into_iter()
        .filter_map(|artifact| {
            revisions.remove(artifact.id()).map(|r| AcceptedArtifact {
                artifact,
                n: r.n,
                content: r.content,
            })
        })
        .collect())
}

/// The stages with Design computed from the frames drawn and accepted (audit F-02).
fn with_design(
    s: &AppState,
    store: &FsStore,
    id: &str,
    stages: &[spekin_core::Stage],
) -> Result<Vec<spekin_core::Stage>, ServerError> {
    let accepted = store
        .revision_histories(id)
        .map_err(map_store_error)?
        .into_iter()
        .filter(|(key, revisions)| frame_path(key).is_some() && !revisions.is_empty())
        .count();
    let drafted = crate::files::drafted_frames(s, id).unwrap_or(0);
    Ok(design_stage(stages, drafted, accepted))
}

/// The stages and the accepted planning revisions of a real project.
pub(crate) async fn planning(
    State(s): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<PlanningView>, ServerError> {
    let store = projects(&s)?;
    let record = real_project(store, &id)?;
    Ok(Json(PlanningView {
        stages: with_design(&s, store, &id, &record.stages)?,
        accepted: accepted(store, &id)?,
    }))
}

/// Take what the app sees in the engine (a planning run, draft files) and keep the stages
/// that follow from it. A report accepts nothing.
pub(crate) async fn report_planning(
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(report): Json<PlanningReport>,
) -> Result<Json<PlanningView>, ServerError> {
    let store = projects(&s)?;
    let record = real_project(store, &id)?;
    let accepted = accepted(store, &id)?;
    let numbers: Vec<_> = accepted.iter().map(|a| (a.artifact, a.n)).collect();
    let stages = planning_stages(&record.stages, &report, &numbers);
    let stages = with_design(&s, store, &id, &stages)?;
    let record = store.set_stages(&id, stages).map_err(map_store_error)?;
    Ok(Json(PlanningView {
        stages: record.stages,
        accepted,
    }))
}

fn map_planning_error(err: PlanningError) -> ServerError {
    let (code, message) = (err.code(), err.to_string());
    match err {
        PlanningError::Empty | PlanningError::TooLong { .. } => {
            ServerError::unprocessable(code, message)
        }
        PlanningError::Stale { .. } | PlanningError::Unchanged { .. } => {
            ServerError::conflict(code, message)
        }
    }
}

/// A person accepts a draft: one new revision and exactly one audit entry, in one write.
pub(crate) async fn accept_revision(
    State(s): State<AppState>,
    Path((id, artifact)): Path<(String, String)>,
    Json(req): Json<AcceptArtifactRequest>,
) -> Result<Json<Revision>, ServerError> {
    let store = projects(&s)?;
    real_project(store, &id)?;
    let artifact = PlanningArtifact::from_id(&artifact).ok_or_else(|| {
        ServerError::not_found(
            "artifact_not_found",
            format!("unknown artifact: {artifact}"),
        )
    })?;
    let Target { stamp, .. } = s.target(&id);
    let mut state = crate::load_state(&s.target(&id).store, &id).await?;
    let current = store
        .revision(&id, artifact.id())
        .await
        .map_err(map_store_error)?;
    let next = accept_artifact(current.as_ref(), &req).map_err(map_planning_error)?;
    audit_event(
        &mut state,
        stamp,
        AuditAction::Accept,
        artifact.id(),
        Some(next.label()),
        format!("accepted {} as {}", artifact.file(), next.label()),
    );
    store
        .commit_revision(&id, artifact.id(), req.base, &next, &state)
        .map_err(map_store_error)?;
    Ok(Json(next))
}
