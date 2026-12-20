//! HTTP routes for Cross-Session Living Vision Sync (S90-S93, F822-F841).
//!
//! All domain math, idempotency, redaction, and state transitions live in
//! `spekin_core::vision_sync`; this module loads/saves `vision_sync.json` via
//! `FsStore` (or returns the deterministic sample state for sample projects)
//! and records hash-chained audit entries on every T2 acceptance or resolution.

use axum::{
    Json,
    extract::{Path, State},
};
use spekin_core::{
    AuditAction, ResolveContradictionRequest, ScanSessionsRequest, ScanSessionsResult,
    SessionRecord, Store, VisionSyncError, VisionSyncState, accept_vision_proposal,
    fork_vision_proposal, ingest_session_spans, resolve_contradiction, sample_vision_sync,
    undo_vision_proposal,
};

use crate::{AppState, ServerError, Target, audit_event, load_state, map_store_error};

fn map_vision_error(err: VisionSyncError) -> ServerError {
    let msg = err.to_string();
    match err {
        VisionSyncError::ProposalNotFound(_) => ServerError::not_found("proposal_not_found", msg),
        VisionSyncError::ProposalAlreadyAccepted(_) => {
            ServerError::conflict("already_accepted", msg)
        }
        VisionSyncError::ProposalNotUndoable(_) => ServerError::conflict("not_undoable", msg),
        VisionSyncError::ContradictionNotFound(_) => {
            ServerError::not_found("contradiction_not_found", msg)
        }
        VisionSyncError::ContradictionAlreadyResolved(_) => {
            ServerError::conflict("already_resolved", msg)
        }
        VisionSyncError::InvalidResolutionChoice(_) => {
            ServerError::bad_request("invalid_resolution_choice", msg)
        }
    }
}

async fn load_or_seed_vision(
    s: &AppState,
    id: &str,
) -> Result<(VisionSyncState, Target), ServerError> {
    let target = s.target(id);
    let project = target
        .store
        .project(id)
        .await
        .map_err(map_store_error)?
        .ok_or_else(|| {
            ServerError::not_found("project_not_found", format!("unknown project: {id}"))
        })?;
    if target.live
        && let Some(fs) = s.projects.as_ref()
    {
        if let Some(stored) = fs.vision_sync(id).map_err(map_store_error)? {
            return Ok((stored, target));
        }
        let seeded = sample_vision_sync(id, &project.name);
        fs.save_vision_sync(id, &seeded).map_err(map_store_error)?;
        return Ok((seeded, target));
    }
    Ok((sample_vision_sync(id, &project.name), target))
}

fn persist_if_live(
    s: &AppState,
    target: &Target,
    id: &str,
    state: &VisionSyncState,
) -> Result<(), ServerError> {
    if target.live
        && let Some(fs) = s.projects.as_ref()
    {
        fs.save_vision_sync(id, state).map_err(map_store_error)?;
    }
    Ok(())
}

/// `GET /api/projects/{id}/vision`: full Living Vision Sync state (S90-S93).
pub(crate) async fn get_vision(
    State(s): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<VisionSyncState>, ServerError> {
    let (state, _) = load_or_seed_vision(&s, &id).await?;
    Ok(Json(state))
}

/// `GET /api/projects/{id}/sessions`: indexed historical and live session records (S91).
pub(crate) async fn list_sessions(
    State(s): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<Vec<SessionRecord>>, ServerError> {
    let (state, _) = load_or_seed_vision(&s, &id).await?;
    Ok(Json(state.sessions))
}

/// `POST /api/projects/{id}/sessions/scan`: idempotent ingestion & redaction scan (`GV-SYNC-02`).
pub(crate) async fn scan_sessions(
    State(s): State<AppState>,
    Path(id): Path<String>,
    body: Option<Json<ScanSessionsRequest>>,
) -> Result<Json<ScanSessionsResult>, ServerError> {
    let (mut vision, target) = load_or_seed_vision(&s, &id).await?;
    let spans = body.map_or_else(Vec::new, |Json(req)| req.spans);
    let result = ingest_session_spans(&mut vision, spans);
    persist_if_live(&s, &target, &id, &vision)?;
    Ok(Json(result))
}

/// `POST /api/projects/{id}/vision/proposals/{vdp_id}/accept`: T1 -> T2 acceptance + audit entry.
pub(crate) async fn accept_proposal(
    State(s): State<AppState>,
    Path((id, vdp_id)): Path<(String, String)>,
) -> Result<Json<VisionSyncState>, ServerError> {
    let (mut vision, target) = load_or_seed_vision(&s, &id).await?;
    let accepted = accept_vision_proposal(&mut vision, &vdp_id).map_err(map_vision_error)?;
    persist_if_live(&s, &target, &id, &vision)?;

    let mut project_state = load_state(&target.store, &id).await?;
    audit_event(
        &mut project_state,
        target.stamp,
        AuditAction::Accept,
        &vdp_id,
        Some(vision.prd_revision.clone()),
        format!(
            "accepted vision delta {} ({})",
            accepted.id, accepted.target_id
        ),
    );
    target
        .store
        .save_state(&id, &project_state)
        .await
        .map_err(map_store_error)?;

    Ok(Json(vision))
}

/// `POST /api/projects/{id}/vision/proposals/{vdp_id}/fork`: non-mutating What-If fork.
pub(crate) async fn fork_proposal(
    State(s): State<AppState>,
    Path((id, vdp_id)): Path<(String, String)>,
) -> Result<Json<VisionSyncState>, ServerError> {
    let (mut vision, target) = load_or_seed_vision(&s, &id).await?;
    fork_vision_proposal(&mut vision, &vdp_id).map_err(map_vision_error)?;
    persist_if_live(&s, &target, &id, &vision)?;
    Ok(Json(vision))
}

/// `POST /api/projects/{id}/vision/proposals/{vdp_id}/undo`: 1-step Undo restoring prior state.
pub(crate) async fn undo_proposal(
    State(s): State<AppState>,
    Path((id, vdp_id)): Path<(String, String)>,
) -> Result<Json<VisionSyncState>, ServerError> {
    let (mut vision, target) = load_or_seed_vision(&s, &id).await?;
    let undone = undo_vision_proposal(&mut vision, &vdp_id).map_err(map_vision_error)?;
    persist_if_live(&s, &target, &id, &vision)?;

    let mut project_state = load_state(&target.store, &id).await?;
    audit_event(
        &mut project_state,
        target.stamp,
        AuditAction::Revert,
        &vdp_id,
        Some(vision.prd_revision.clone()),
        format!("undid vision delta {} ({})", undone.id, undone.target_id),
    );
    target
        .store
        .save_state(&id, &project_state)
        .await
        .map_err(map_store_error)?;

    Ok(Json(vision))
}

/// `POST /api/projects/{id}/vision/contradictions/{cnf_id}/resolve`: resolve contradiction + audit entry.
pub(crate) async fn resolve_vision_contradiction(
    State(s): State<AppState>,
    Path((id, cnf_id)): Path<(String, String)>,
    Json(req): Json<ResolveContradictionRequest>,
) -> Result<Json<VisionSyncState>, ServerError> {
    let (mut vision, target) = load_or_seed_vision(&s, &id).await?;
    let resolved =
        resolve_contradiction(&mut vision, &cnf_id, &req.choice).map_err(map_vision_error)?;
    persist_if_live(&s, &target, &id, &vision)?;

    let mut project_state = load_state(&target.store, &id).await?;
    audit_event(
        &mut project_state,
        target.stamp,
        AuditAction::Accept,
        &cnf_id,
        Some(vision.prd_revision.clone()),
        format!(
            "resolved contradiction {} ({}) via {}",
            resolved.id, resolved.target_id, req.choice
        ),
    );
    target
        .store
        .save_state(&id, &project_state)
        .await
        .map_err(map_store_error)?;

    Ok(Json(vision))
}
