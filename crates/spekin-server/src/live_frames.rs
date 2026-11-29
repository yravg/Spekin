//! OD-A4: the review of a real project's design frames. Only a person's request reaches these:
//! accept makes the next revision, reject writes an audit entry only, revert makes a new revision
//! that holds an older one. The rules are in `spekin_core::frames`.

use axum::Json;
use axum::extract::{Path, State};
use spekin_core::{
    AcceptFrameRequest, AuditAction, FrameError, FrameRevisions, FramesView, RejectFrameRequest,
    RevertFrameRequest, Revision, Store, accept_frame, frame_key, frame_path, reject_frame,
    revert_frame,
};
use spekin_store_fs::FsStore;

use crate::live::{projects, real_project};
use crate::{AppState, ServerError, Target, audit_event, map_store_error};

fn map_frame_error(err: FrameError) -> ServerError {
    let (code, message) = (err.code(), err.to_string());
    match err {
        FrameError::BadPath | FrameError::Take | FrameError::Empty | FrameError::TooLong { .. } => {
            ServerError::unprocessable(code, message)
        }
        FrameError::UnknownRevision { .. } => ServerError::not_found(code, message),
        FrameError::Stale { .. } | FrameError::Unchanged { .. } | FrameError::NotEarlier { .. } => {
            ServerError::conflict(code, message)
        }
    }
}

/// Every accepted frame revision of a project, and the decisions taken on its frames.
async fn view_of(s: &AppState, store: &FsStore, id: &str) -> Result<FramesView, ServerError> {
    let frames = store
        .revision_histories(id)
        .map_err(map_store_error)?
        .into_iter()
        .filter_map(|(key, revisions)| {
            frame_path(&key).map(|path| FrameRevisions {
                path: path.to_owned(),
                revisions,
            })
        })
        .collect();
    let state = crate::load_state(&s.target(id).store, id).await?;
    let log = state
        .audit
        .entries()
        .iter()
        .filter(|entry| frame_path(&entry.target_id).is_some())
        .cloned()
        .collect();
    Ok(FramesView { frames, log })
}

pub(crate) async fn frames(
    State(s): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<FramesView>, ServerError> {
    let store = projects(&s)?;
    real_project(store, &id)?;
    Ok(Json(view_of(&s, store, &id).await?))
}

/// The current accepted revision of one frame.
async fn current_of(store: &FsStore, id: &str, key: &str) -> Result<Option<Revision>, ServerError> {
    store.revision(id, key).await.map_err(map_store_error)
}

/// Write one revision and exactly one audit entry, in one write.
async fn commit(
    s: &AppState,
    store: &FsStore,
    id: &str,
    key: &str,
    base: u32,
    next: &Revision,
    decision: (AuditAction, String),
) -> Result<(), ServerError> {
    let (action, reason) = decision;
    let Target { stamp, .. } = s.target(id);
    let mut state = crate::load_state(&s.target(id).store, id).await?;
    audit_event(&mut state, stamp, action, key, Some(next.label()), reason);
    store
        .commit_revision(id, key, base, next, &state)
        .map_err(map_store_error)
}

/// A person accepts a draft page.
pub(crate) async fn accept(
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<AcceptFrameRequest>,
) -> Result<Json<Revision>, ServerError> {
    let store = projects(&s)?;
    real_project(store, &id)?;
    let key = frame_key(&req.path).map_err(map_frame_error)?;
    let current = current_of(store, &id, &key).await?;
    let next = accept_frame(current.as_ref(), &req).map_err(map_frame_error)?;
    let reason = format!("accepted {} as {}", req.path, next.label());
    let decision = (AuditAction::Accept, reason);
    commit(&s, store, &id, &key, req.base, &next, decision).await?;
    Ok(Json(next))
}

/// A person rejects a draft page: an audit entry, and no revision.
pub(crate) async fn reject(
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<RejectFrameRequest>,
) -> Result<Json<FramesView>, ServerError> {
    let store = projects(&s)?;
    real_project(store, &id)?;
    let key = frame_key(&req.path).map_err(map_frame_error)?;
    let current = current_of(store, &id, &key).await?;
    let reason = reject_frame(current.as_ref(), &req).map_err(map_frame_error)?;
    let Target {
        store: states,
        stamp,
        ..
    } = s.target(&id);
    let mut state = crate::load_state(&states, &id).await?;
    audit_event(
        &mut state,
        stamp,
        AuditAction::Reject,
        &key,
        current.map(|r| r.label()),
        reason,
    );
    store
        .save_state(&id, &state)
        .await
        .map_err(map_store_error)?;
    Ok(Json(view_of(&s, store, &id).await?))
}

/// A person restores an older accepted revision as a new one.
pub(crate) async fn revert(
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<RevertFrameRequest>,
) -> Result<Json<Revision>, ServerError> {
    let store = projects(&s)?;
    real_project(store, &id)?;
    let key = frame_key(&req.path).map_err(map_frame_error)?;
    let history = store
        .revision_histories(&id)
        .map_err(map_store_error)?
        .remove(&key)
        .unwrap_or_default();
    let next = revert_frame(&history, &req).map_err(map_frame_error)?;
    let reason = format!(
        "reverted {} to the text of r{}, as {}",
        req.path,
        req.to,
        next.label()
    );
    let decision = (AuditAction::Revert, reason);
    commit(&s, store, &id, &key, req.base, &next, decision).await?;
    Ok(Json(next))
}
