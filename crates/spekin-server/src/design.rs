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
    ASSET_MAX_BYTES, AcceptDesignRequest, AddReferenceRequest, AssetFile, AuditAction,
    ChooseTokenRequest, DESIGN_ARTIFACT, DesignError, DesignRequest, DesignView, DraftChoice,
    Intake, ListedReference, REFERENCE_DIR, REFERENCE_MAX_BYTES, Reference, ReferenceError,
    ReferencesView, RemoveReferenceRequest, Revision, Store, accept_design, check_reference,
    choose_token, design_view, is_expired,
};
use spekin_store_fs::FsStore;

use crate::live::{projects, real_project};
use crate::{AppState, ServerError, Target, audit_event, map_store_error};

/// The longest an upload to the engine on this computer may take.
const ENGINE_TIMEOUT: Duration = Duration::from_secs(10);

/// What the list answers now: expired references are never in it.
fn listed(s: &AppState, store: &FsStore, id: &str) -> Result<Json<ReferencesView>, ServerError> {
    let kept = store.references(id).map_err(map_store_error)?;
    Ok(Json(ReferencesView::new(kept, s.live_now())))
}

/// Every reference image of a real project, in the order added, with the limits. Expired ones are
/// removed first; one the engine cannot delete now stays recorded, unlisted, for a later try.
pub(crate) async fn references(
    State(s): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<ReferencesView>, ServerError> {
    let store = projects(&s)?;
    real_project(store, &id)?;
    let _ = purge_expired(&s, store, &id, &mut 0).await;
    listed(&s, store, &id)
}

/// Delete the file in the engine, then forget it. The record stays when the engine keeps the file.
async fn drop_reference(
    s: &AppState,
    store: &FsStore,
    id: &str,
    path: &str,
) -> Result<(), ServerError> {
    engine_delete(s, id, path).await?;
    store.remove_reference(id, path).map_err(map_store_error)
}

/// Remove a project's references older than thirty days, counting each into `removed`. Stops at the
/// first one the engine cannot delete.
pub(crate) async fn purge_expired(
    s: &AppState,
    store: &FsStore,
    id: &str,
    removed: &mut usize,
) -> Result<(), ServerError> {
    let now = s.live_now();
    let due = |store: &FsStore| -> Result<Vec<Reference>, ServerError> {
        let kept = store.references(id).map_err(map_store_error)?;
        Ok(kept.into_iter().filter(|r| is_expired(r, now)).collect())
    };
    if due(store)?.is_empty() {
        return Ok(());
    }
    // One change to the references at a time; read again once it is this one's turn.
    let _turn = s.uploads.lock().await;
    for reference in due(store)? {
        drop_reference(s, store, id, &reference.path).await?;
        *removed += 1;
    }
    Ok(())
}

/// A person removes one reference: its file in the project folder and its record.
pub(crate) async fn remove_reference(
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<RemoveReferenceRequest>,
) -> Result<Json<ReferencesView>, ServerError> {
    let store = projects(&s)?;
    real_project(store, &id)?;
    let _turn = s.uploads.lock().await;
    let kept = store.references(&id).map_err(map_store_error)?;
    // Only a path this server recorded is ever handed to the engine.
    let reference = kept.iter().find(|r| r.path == req.path).ok_or_else(|| {
        ServerError::not_found("reference_not_found", "this project has no such reference")
    })?;
    drop_reference(&s, store, &id, &reference.path).await?;
    listed(&s, store, &id)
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
) -> Result<Json<ListedReference>, ServerError> {
    let store = projects(&s)?;
    real_project(store, &id)?;
    // The same bytes must not be answered with a reference that is due to go.
    purge_expired(&s, store, &id, &mut 0).await?;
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
            Intake::Kept(reference) => {
                return Ok(Json(ListedReference::new(reference, s.live_now())));
            }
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
    Ok(Json(ListedReference::new(reference, s.live_now())))
}

fn engine_base(s: &AppState) -> Result<&str, ServerError> {
    let base = s.engine_url.as_deref().ok_or_else(|| {
        ServerError::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "engine_unavailable",
            "this server knows no engine: start it with SPEKIN_OD_URL (npm run app does)",
        )
    })?;
    Ok(base.trim_end_matches('/'))
}

fn unreachable<E>(_: E) -> ServerError {
    engine_failure(
        "engine_unreachable",
        "the engine did not answer; check that npm run app is still running",
    )
}

fn engine_client() -> Result<reqwest::Client, ServerError> {
    reqwest::Client::builder()
        .timeout(ENGINE_TIMEOUT)
        // The engine is on this computer: a proxy from the environment must not see the file.
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(unreachable)
}

/// The engine's address of one file of a project folder, one encoded segment at a time.
fn raw_url(base: &str, id: &str, path: &str) -> Result<reqwest::Url, ServerError> {
    let mut url = reqwest::Url::parse(base).map_err(unreachable)?;
    url.path_segments_mut()
        .map_err(unreachable)?
        .pop_if_empty()
        .extend(["api", "projects", id, "raw"])
        .extend(path.split('/'));
    Ok(url)
}

/// The files of one project folder, read through the engine (OD-A8: a hand-off's linked files).
pub(crate) struct ProjectFiles<'a> {
    client: reqwest::Client,
    base: &'a str,
    id: &'a str,
}

impl<'a> ProjectFiles<'a> {
    pub(crate) fn open(s: &'a AppState, id: &'a str) -> Result<Self, ServerError> {
        Ok(Self {
            client: engine_client()?,
            base: engine_base(s)?,
            id,
        })
    }

    /// One file by its project path (`GET /api/projects/{id}/raw/{path}`), up to the size a
    /// bundle takes. A path the engine has no file for is missing.
    pub(crate) async fn read(&self, path: &str) -> Result<AssetFile, ServerError> {
        let url = raw_url(self.base, self.id, path)?;
        let mut answer = self.client.get(url).send().await.map_err(unreachable)?;
        let status = answer.status();
        if matches!(
            status,
            reqwest::StatusCode::NOT_FOUND | reqwest::StatusCode::BAD_REQUEST
        ) {
            return Ok(AssetFile::Missing);
        }
        if !status.is_success() {
            return Err(engine_failure(
                "engine_refused",
                format!(
                    "the engine did not give a linked file (HTTP {})",
                    status.as_u16()
                ),
            ));
        }
        let mut data = Vec::new();
        while let Some(chunk) = answer.chunk().await.map_err(unreachable)? {
            if data.len() + chunk.len() > ASSET_MAX_BYTES {
                return Ok(AssetFile::TooLarge);
            }
            data.extend_from_slice(&chunk);
        }
        Ok(AssetFile::Found(data))
    }
}

/// OpenDesign's own file delete (`DELETE /api/projects/{id}/raw/{path}`). A file that is already
/// gone (404) counts as deleted.
async fn engine_delete(s: &AppState, id: &str, path: &str) -> Result<(), ServerError> {
    let refused = |detail: String| engine_failure("engine_refused", detail);
    let inside = path.starts_with(&format!("{REFERENCE_DIR}/"))
        && !path.split('/').any(|part| matches!(part, "" | "." | ".."));
    if !inside {
        return Err(refused("that file is not a reference".to_owned()));
    }
    let answer = engine_client()?
        .delete(raw_url(engine_base(s)?, id, path)?)
        .send()
        .await
        .map_err(unreachable)?;
    let status = answer.status();
    if status.is_success() || status == reqwest::StatusCode::NOT_FOUND {
        Ok(())
    } else {
        Err(refused(format!(
            "the engine did not delete the file (HTTP {})",
            status.as_u16()
        )))
    }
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
    let base = engine_base(s)?;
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

    let url = format!("{base}/api/projects/{id}/upload");
    let answer = engine_client()?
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
    let marks = store.design_marks(id).map_err(map_store_error)?;
    Ok(design_view(
        revisions.remove(DESIGN_ARTIFACT).as_ref(),
        draft,
        &marks,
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
        DesignError::Stale { .. }
        | DesignError::Unchanged { .. }
        | DesignError::AlreadyChosen { .. } => ServerError::conflict(code, message),
    }
}

/// A person accepts or dismisses one token. The choice stays in the draft: no revision. A reject
/// adds exactly one audit entry (C-03).
pub(crate) async fn choose(
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<ChooseTokenRequest>,
) -> Result<Json<DesignView>, ServerError> {
    let store = projects(&s)?;
    real_project(store, &id)?;
    // One decision at a time, so a choice never lands between an accept's read and its write.
    let _turn = s.design.lock().await;
    let current = store
        .revision(&id, DESIGN_ARTIFACT)
        .await
        .map_err(map_store_error)?;
    let marks = store.design_marks(&id).map_err(map_store_error)?;
    let kept = choose_token(current.as_ref(), &marks, &req).map_err(map_design_error)?;
    if req.choice == DraftChoice::Dismiss {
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
            DESIGN_ARTIFACT,
            current.map(|r| r.label()),
            format!("dismissed token {} in the style draft", req.token),
        );
        store
            .save_state(&id, &state)
            .await
            .map_err(map_store_error)?;
    }
    store
        .save_design_marks(&id, &kept)
        .map_err(map_store_error)?;
    view(&s, &id, Some(&req.draft)).map(Json)
}

/// A person accepts the whole draft: one new revision and exactly one audit entry, in one write.
/// Nothing else makes a design revision (D-S30-1).
pub(crate) async fn accept(
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(req): Json<AcceptDesignRequest>,
) -> Result<Json<Revision>, ServerError> {
    let store = projects(&s)?;
    real_project(store, &id)?;
    let _turn = s.design.lock().await;
    let Target { stamp, .. } = s.target(&id);
    let mut state = crate::load_state(&s.target(&id).store, &id).await?;
    let current = store
        .revision(&id, DESIGN_ARTIFACT)
        .await
        .map_err(map_store_error)?;
    let marks = store.design_marks(&id).map_err(map_store_error)?;
    let next = accept_design(current.as_ref(), &marks, &req).map_err(map_design_error)?;
    let what = format!("accepted DESIGN.md as {}", next.label());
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
