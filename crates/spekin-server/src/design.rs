//! OD-A5: reference images and the design system of a real project (ADR 0009). Rules are in
//! `spekin_core::{references, design_system}`; these handlers load, call and save. An image is
//! checked here and only then handed to the engine, which keeps it in the project folder.

use std::time::Duration;

use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use serde_json::Value;
use spekin_core::{
    AcceptDesignRequest, AddReferenceRequest, AuditAction, DESIGN_ARTIFACT, DesignError,
    DesignRequest, DesignView, Intake, REFERENCE_DIR, REFERENCE_MAX_BYTES, Reference,
    ReferenceError, ReferencesView, Revision, Store, accept_design, check_reference, design_view,
};

use crate::live::{projects, real_project};
use crate::{AppState, ServerError, Target, audit_event, map_store_error};

/// The longest an upload to the engine on this computer may take.
const ENGINE_TIMEOUT: Duration = Duration::from_secs(10);

/// Every reference image of a real project, in the order added, with the limits.
pub(crate) async fn references(
    State(s): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<ReferencesView>, ServerError> {
    let store = projects(&s)?;
    real_project(store, &id)?;
    let kept = store.references(&id).map_err(map_store_error)?;
    Ok(Json(ReferencesView::new(kept)))
}

fn map_reference_error(err: ReferenceError) -> ServerError {
    let status = match err {
        ReferenceError::NoConsent | ReferenceError::Name | ReferenceError::Batch => {
            StatusCode::BAD_REQUEST
        }
        ReferenceError::TooLarge => StatusCode::PAYLOAD_TOO_LARGE,
        ReferenceError::Empty | ReferenceError::NotAnImage | ReferenceError::BatchFull => {
            StatusCode::UNPROCESSABLE_ENTITY
        }
    };
    ServerError::new(status, err.code(), err.to_string())
}

fn engine_failure(code: &'static str, message: impl Into<String>) -> ServerError {
    ServerError::new(StatusCode::BAD_GATEWAY, code, message)
}

/// Check one image and hand it to the engine. The same bytes are kept once.
pub(crate) async fn add_reference(
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<AddReferenceRequest>,
) -> Result<Json<Reference>, ServerError> {
    let store = projects(&s)?;
    real_project(store, &id)?;
    // Refused before it is decoded: base64 is four characters for three bytes.
    if req.content.len() > REFERENCE_MAX_BYTES.div_ceil(3) * 4 {
        return Err(map_reference_error(ReferenceError::TooLarge));
    }
    let bytes = STANDARD.decode(&req.content).map_err(|_| {
        ServerError::bad_request("invalid_content", "the content is not valid base64")
    })?;
    // One upload at a time: the check, the engine's write and the record belong together.
    let _turn = s.uploads.lock().await;
    let kept = store.references(&id).map_err(map_store_error)?;
    let (file_name, image, sha256) =
        match check_reference(&req, &bytes, &kept).map_err(map_reference_error)? {
            Intake::Kept(reference) => return Ok(Json(reference)),
            Intake::New {
                file_name,
                image,
                sha256,
            } => (file_name, image, sha256),
        };
    let size = u32::try_from(bytes.len()).unwrap_or(u32::MAX);
    let path = engine_upload(&s, &id, &file_name, image.mime(), &sha256, bytes).await?;
    let reference = Reference {
        path,
        name: req.name.trim().to_owned(),
        mime: image.mime().to_owned(),
        bytes: size,
        batch: req.batch,
        sha256,
        added_at: s.live_now(),
    };
    store
        .add_reference(&id, &reference)
        .map_err(map_store_error)?;
    Ok(Json(reference))
}

/// OpenDesign's own project upload (`POST /api/projects/{id}/upload`): a multipart body with the
/// `dir` field before the file part. Resolves the path the engine stored the file under.
async fn engine_upload(
    s: &AppState,
    id: &str,
    file_name: &str,
    mime: &str,
    sha256: &str,
    bytes: Vec<u8>,
) -> Result<String, ServerError> {
    let base = s.engine_url.as_deref().ok_or_else(|| {
        ServerError::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "engine_unavailable",
            "this server knows no engine: start it with SPEKIN_OD_URL (npm run app does)",
        )
    })?;
    // The id named a stored project and the file name is the checked, safe one.
    let boundary = format!("spekin-{sha256}");
    let mut body = format!(
        "--{boundary}\r\nContent-Disposition: form-data; name=\"dir\"\r\n\r\n{REFERENCE_DIR}\r\n\
         --{boundary}\r\nContent-Disposition: form-data; name=\"files\"; filename=\"{file_name}\"\r\n\
         Content-Type: {mime}\r\n\r\n"
    )
    .into_bytes();
    body.extend(bytes);
    body.extend(format!("\r\n--{boundary}--\r\n").into_bytes());

    let unreachable = |_| {
        engine_failure(
            "engine_unreachable",
            "the engine did not answer; check that npm run app is still running",
        )
    };
    let client = reqwest::Client::builder()
        .timeout(ENGINE_TIMEOUT)
        // The engine is on this computer: a proxy from the environment must not see the file.
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(unreachable)?;
    let url = format!("{}/api/projects/{id}/upload", base.trim_end_matches('/'));
    let answer = client
        .post(url)
        .header(
            "content-type",
            format!("multipart/form-data; boundary={boundary}"),
        )
        .body(body)
        .send()
        .await
        .map_err(unreachable)?;
    let status = answer.status();
    if !status.is_success() {
        return Err(engine_failure(
            "engine_refused",
            format!("the engine refused the file (HTTP {})", status.as_u16()),
        ));
    }
    let stored: Value = answer.json().await.map_err(unreachable)?;
    stored["files"][0]["path"]
        .as_str()
        .filter(|p| {
            p.starts_with(&format!("{REFERENCE_DIR}/")) && !p.split('/').any(|part| part == "..")
        })
        .map(str::to_owned)
        .ok_or_else(|| engine_failure("engine_refused", "the engine did not store the file"))
}

fn view(s: &AppState, id: &str, draft: Option<&str>) -> Result<DesignView, ServerError> {
    let store = projects(s)?;
    real_project(store, id)?;
    let mut revisions = store.revisions(id).map_err(map_store_error)?;
    Ok(design_view(
        revisions.remove(DESIGN_ARTIFACT).as_ref(),
        draft,
    ))
}

/// The accepted design system of a real project.
pub(crate) async fn design_system(
    State(s): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<DesignView>, ServerError> {
    view(&s, &id, None).map(Json)
}

/// The tokens of the draft the app sees in the engine, each with its state. Accepts nothing.
pub(crate) async fn review_design(
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<DesignRequest>,
) -> Result<Json<DesignView>, ServerError> {
    view(&s, &id, req.draft.as_deref()).map(Json)
}

fn map_design_error(err: DesignError) -> ServerError {
    let (code, message) = (err.code(), err.to_string());
    match err {
        DesignError::Empty | DesignError::TooLong { .. } | DesignError::UnknownToken { .. } => {
            ServerError::unprocessable(code, message)
        }
        DesignError::Stale { .. } | DesignError::Unchanged { .. } => {
            ServerError::conflict(code, message)
        }
    }
}

/// A person accepts the draft or one token: one new revision and exactly one audit entry, in one
/// write.
pub(crate) async fn accept(
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<AcceptDesignRequest>,
) -> Result<Json<Revision>, ServerError> {
    let store = projects(&s)?;
    real_project(store, &id)?;
    let Target { stamp, .. } = s.target(&id);
    let mut state = crate::load_state(&s.target(&id).store, &id).await?;
    let current = store
        .revision(&id, DESIGN_ARTIFACT)
        .await
        .map_err(map_store_error)?;
    let next = accept_design(current.as_ref(), &req).map_err(map_design_error)?;
    let what = match &req.token {
        Some(token) => format!("accepted token {token} as {}", next.label()),
        None => format!("accepted DESIGN.md as {}", next.label()),
    };
    audit_event(
        &mut state,
        stamp,
        AuditAction::Accept,
        DESIGN_ARTIFACT,
        Some(next.label()),
        what,
    );
    store
        .commit_revision(&id, DESIGN_ARTIFACT, req.base, &next, &state)
        .map_err(map_store_error)?;
    Ok(Json(next))
}
