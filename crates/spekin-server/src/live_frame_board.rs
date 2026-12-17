//! Item 103 & ENT-01 F752: capture a frame from the screen, group frames, and issue/revoke
//! 256-bit random TTL-bounded read-only shares with server-enforced cookie/header protection.

use axum::Json;
use axum::extract::{Path, Request, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::{Deserialize, Serialize};
use spekin_core::{
    AuditAction, AuditEvent, BoardError, DesignBoard, FrameGroup, ShareGrant, ShareScope, Store,
    WebCaptureFrame, capture_page, find_active_share, frame_key, group_frames,
    issue_share_with_expiry, move_group, remember_capture, rename_group, revoke_share,
    set_collapsed, take_context, web_capture_to_frame,
};
use spekin_store_fs::FsStore;

use crate::live::{projects, real_project};
use crate::live_frames_review::{OWNER, PERSON_HEADER};
use crate::{AppState, ServerError, map_store_error};

pub const SHARE_COOKIE: &str = "spk_share";
const DEFAULT_SHARE_TTL_SECONDS: i64 = 7 * 86_400;
const MIN_SHARE_TTL_SECONDS: i64 = 60;
const MAX_SHARE_TTL_SECONDS: i64 = 30 * 86_400;

fn person(headers: &HeaderMap) -> String {
    headers
        .get(PERSON_HEADER)
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|v| !v.is_empty() && v.len() <= 200 && !v.chars().any(char::is_control))
        .map_or_else(|| OWNER.to_owned(), str::to_owned)
}

fn refused(err: BoardError) -> ServerError {
    let status = StatusCode::from_u16(err.status()).unwrap_or(StatusCode::UNPROCESSABLE_ENTITY);
    ServerError::new(status, err.code(), err.to_string())
}

fn open(s: &AppState, id: &str) -> Result<FsStore, ServerError> {
    let store = projects(s)?;
    real_project(store, id)?;
    Ok(store.clone())
}

fn change<R>(
    store: &FsStore,
    id: &str,
    rule: impl FnOnce(&mut DesignBoard) -> Result<R, BoardError>,
) -> Result<R, ServerError> {
    store
        .update_design_board(id, rule)
        .map_err(map_store_error)?
        .map_err(refused)
}

async fn audit(
    s: &AppState,
    store: &FsStore,
    id: &str,
    by: &str,
    reason: String,
) -> Result<(), ServerError> {
    let target = s.target(id);
    let mut state = crate::load_state(&target.store, id).await?;
    let now = s.target(id).stamp.now;
    let entry = state.audit.append(
        AuditEvent {
            actor: by.to_owned(),
            action: AuditAction::Review,
            target_id: "frame-board".to_owned(),
            revision: None,
            reason,
        },
        now.max(0) as u64,
    );
    state.audit_head = entry.hash.clone();
    store.save_state(id, &state).await.map_err(map_store_error)
}

pub(crate) async fn board(
    State(s): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<DesignBoard>, ServerError> {
    let store = open(&s, &id)?;
    Ok(Json(store.design_board(&id).map_err(map_store_error)?))
}

#[derive(Deserialize)]
pub(crate) struct PathsBody {
    paths: Vec<String>,
}

pub(crate) async fn new_group(
    State(s): State<AppState>,
    Path(id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<PathsBody>,
) -> Result<Json<FrameGroup>, ServerError> {
    let store = open(&s, &id)?;
    let group = change(&store, &id, |board| group_frames(board, &body.paths))?;
    audit(
        &s,
        &store,
        &id,
        &person(&headers),
        format!("grouped {}", group.paths.join(", ")),
    )
    .await?;
    Ok(Json(group))
}

#[derive(Deserialize)]
pub(crate) struct NameBody {
    name: String,
}

pub(crate) async fn rename(
    State(s): State<AppState>,
    Path((id, gid)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<NameBody>,
) -> Result<StatusCode, ServerError> {
    let store = open(&s, &id)?;
    change(&store, &id, |board| rename_group(board, &gid, &body.name))?;
    audit(
        &s,
        &store,
        &id,
        &person(&headers),
        format!("renamed group {gid}"),
    )
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
pub(crate) struct CollapseBody {
    collapsed: bool,
}

pub(crate) async fn collapse(
    State(s): State<AppState>,
    Path((id, gid)): Path<(String, String)>,
    Json(body): Json<CollapseBody>,
) -> Result<StatusCode, ServerError> {
    let store = open(&s, &id)?;
    change(&store, &id, |board| {
        set_collapsed(board, &gid, body.collapsed)
    })?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
pub(crate) struct MoveBody {
    dx: i32,
    dy: i32,
}

pub(crate) async fn move_by(
    State(s): State<AppState>,
    Path((id, gid)): Path<(String, String)>,
    Json(body): Json<MoveBody>,
) -> Result<Json<FrameGroup>, ServerError> {
    let store = open(&s, &id)?;
    let group = change(&store, &id, |board| {
        move_group(board, &gid, body.dx, body.dy)
    })?;
    Ok(Json(group))
}

#[derive(Deserialize)]
pub(crate) struct CaptureBody {
    title: String,
    html: String,
    width: u32,
    height: u32,
}

#[derive(Serialize)]
pub(crate) struct CaptureOut {
    path: String,
    html: String,
}

pub(crate) async fn capture(
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(body): Json<CaptureBody>,
) -> Result<Json<CaptureOut>, ServerError> {
    let store = open(&s, &id)?;
    let board = store.design_board(&id).map_err(map_store_error)?;
    let page =
        capture_page(&board, &body.title, &body.html, body.width, body.height).map_err(refused)?;
    Ok(Json(CaptureOut {
        path: page.path,
        html: page.html,
    }))
}

#[derive(Deserialize)]
pub(crate) struct WebCaptureBody {
    raw: String,
    title: Option<String>,
}

pub(crate) async fn web_capture(
    State(s): State<AppState>,
    Path(id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<WebCaptureBody>,
) -> Result<Json<WebCaptureFrame>, ServerError> {
    let store = open(&s, &id)?;
    let board = store.design_board(&id).map_err(map_store_error)?;
    let made = web_capture_to_frame(&board, &body.raw, body.title.as_deref()).map_err(refused)?;
    audit(
        &s,
        &store,
        &id,
        &person(&headers),
        format!("web-capture {} ({} items)", made.path, made.items_count),
    )
    .await?;
    Ok(Json(made))
}

#[derive(Deserialize)]
pub(crate) struct PathBody {
    path: String,
}

pub(crate) async fn captured(
    State(s): State<AppState>,
    Path(id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<PathBody>,
) -> Result<Json<DesignBoard>, ServerError> {
    let store = open(&s, &id)?;
    let _ =
        frame_key(&body.path).map_err(|e| ServerError::unprocessable(e.code(), e.to_string()))?;
    change(&store, &id, |board| remember_capture(board, &body.path))?;
    audit(
        &s,
        &store,
        &id,
        &person(&headers),
        format!("captured {}", body.path),
    )
    .await?;
    Ok(Json(store.design_board(&id).map_err(map_store_error)?))
}

pub(crate) async fn take(
    State(s): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, ServerError> {
    let store = open(&s, &id)?;
    let text = change(&store, &id, |board| {
        Ok::<_, BoardError>(take_context(board))
    })?;
    Ok(Json(serde_json::json!({ "context": text })))
}

#[derive(Deserialize)]
pub(crate) struct ShareBody {
    scope: String,
    path: Option<String>,
    ttl_seconds: Option<i64>,
}

#[derive(Serialize)]
pub(crate) struct ShareOut {
    token: String,
    read_only: bool,
    href: String,
    project_id: String,
    frame: Option<String>,
    expires_at: Option<i64>,
}

/// 256-bit cryptographically random URL-safe share token (43 chars, no padding).
fn random_share_token() -> Result<String, ServerError> {
    let mut bytes = [0_u8; 32];
    getrandom::fill(&mut bytes).map_err(|_| {
        ServerError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "entropy_error",
            "Could not generate random share token",
        )
    })?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

pub(crate) async fn share(
    State(s): State<AppState>,
    Path(id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<ShareBody>,
) -> Result<Json<ShareOut>, ServerError> {
    let store = open(&s, &id)?;
    let scope = match body.scope.as_str() {
        "project" => ShareScope::Project,
        "frame" => ShareScope::Frame,
        _ => {
            return Err(ServerError::unprocessable(
                "bad_scope",
                "scope is project or frame",
            ));
        }
    };
    let ttl = body
        .ttl_seconds
        .unwrap_or(DEFAULT_SHARE_TTL_SECONDS)
        .clamp(MIN_SHARE_TTL_SECONDS, MAX_SHARE_TTL_SECONDS);
    let expires_at = Some(s.live_now().saturating_add(ttl));
    let token = random_share_token()?;
    let grant = change(&store, &id, |board| {
        issue_share_with_expiry(board, scope, body.path.clone(), &token, expires_at)
    })?;
    let hint = &grant.token[..grant.token.len().min(8)];
    audit(
        &s,
        &store,
        &id,
        &person(&headers),
        format!("shared {hint}…"),
    )
    .await?;
    Ok(Json(share_out(&id, &grant)))
}

pub(crate) async fn revoke(
    State(s): State<AppState>,
    Path((id, token)): Path<(String, String)>,
    headers: HeaderMap,
) -> Result<StatusCode, ServerError> {
    let store = open(&s, &id)?;
    change(&store, &id, |board| revoke_share(board, &token))?;
    let hint = &token[..token.len().min(8)];
    audit(
        &s,
        &store,
        &id,
        &person(&headers),
        format!("revoked share {hint}…"),
    )
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

fn share_out(project_id: &str, grant: &ShareGrant) -> ShareOut {
    ShareOut {
        token: grant.token.clone(),
        read_only: true,
        href: format!("/share/{}", grant.token),
        project_id: project_id.to_owned(),
        frame: grant.frame.clone(),
        expires_at: grant.expires_at,
    }
}

#[derive(Serialize)]
pub(crate) struct OpenedShare {
    project_id: String,
    scope: ShareScope,
    frame: Option<String>,
    read_only: bool,
    expires_at: Option<i64>,
}

pub(crate) async fn open_share(
    State(s): State<AppState>,
    Path(token): Path<String>,
) -> Result<Response, ServerError> {
    let store = projects(&s)?;
    let now = s.live_now();
    for record in store.list().map_err(map_store_error)? {
        let board = store.design_board(&record.id).map_err(map_store_error)?;
        match find_active_share(&board, &token, Some(now)) {
            Ok(grant) => {
                let max_age = grant
                    .expires_at
                    .map(|exp| (exp - now).max(0))
                    .unwrap_or(DEFAULT_SHARE_TTL_SECONDS);
                let cookie = format!(
                    "{SHARE_COOKIE}={}; Path=/; Max-Age={max_age}; HttpOnly; SameSite=Lax",
                    grant.token
                );
                let mut res = Json(OpenedShare {
                    project_id: record.id,
                    scope: grant.scope,
                    frame: grant.frame,
                    read_only: true,
                    expires_at: grant.expires_at,
                })
                .into_response();
                if let Ok(val) = HeaderValue::from_str(&cookie) {
                    res.headers_mut().insert(header::SET_COOKIE, val);
                }
                return Ok(res);
            }
            Err(BoardError::UnknownShare) => continue,
            Err(err) => return Err(refused(err)),
        }
    }
    Err(ServerError::not_found(
        "unknown_share",
        "That share link does not exist",
    ))
}

fn has_share_cookie(headers: &HeaderMap) -> bool {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|raw| raw.split(';'))
        .map(str::trim)
        .any(|pair| {
            pair.strip_prefix("spk_share=")
                .is_some_and(|val| !val.trim().is_empty())
        })
}

/// Any request carrying a share session cookie or share header is strictly read-only on the server.
pub async fn share_is_read_only(req: Request, next: Next) -> Response {
    let by_header = req
        .headers()
        .get("x-spekin-share")
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| !v.trim().is_empty());
    let by_auth = req
        .headers()
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.trim().starts_with("Share "));
    let shared = by_header || by_auth || has_share_cookie(req.headers());
    let write = !matches!(
        *req.method(),
        axum::http::Method::GET | axum::http::Method::HEAD | axum::http::Method::OPTIONS
    );
    if shared && write {
        return ServerError::new(
            StatusCode::FORBIDDEN,
            "read_only_share",
            "A share link cannot write.",
        )
        .into_response();
    }
    next.run(req).await
}
