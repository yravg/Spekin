//! OD-B3: the `files` group of the engine's API (ADR 0009): a project's files, folders, uploads,
//! page versions and preview addresses, with the engine's answers, on the engine's own folders
//! under `SPEKIN_DATA/od/projects/<id>`. Routes are under `/od/api/projects/{id}`, as the
//! `projects` group's are.
//!
//! OD-B4 (`bridges.rs`): a page asked with `odPreviewBridge` or `odMotionPreview=1` gets the
//! engine's preview scripts, and a Vite entry page is sent as its built copy.
//!
//! Not ported, so refused: the workspace rewrite of a page's asset links, and writing artifact
//! manifests (501). Not served (404): text, powered and document previews, comment identities,
//! design token suggestions, the package audit, archive and export.

mod bridges;
pub(crate) mod disk;
mod fail;
mod manifest;
mod names;
mod preview;
mod upload;
mod versions;
mod write;

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, UNIX_EPOCH};

use axum::{
    Json, Router,
    body::Bytes,
    extract::{DefaultBodyLimit, Path, Query, Request, State},
    http::{HeaderMap, HeaderValue, Method, StatusCode, Uri, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};

use crate::AppState;
use crate::local::{foreign_host, local_only};
use crate::projects::{ProjectDoc, Refusal, new_id, now};
use fail::Fail;

pub(crate) use upload::UPLOAD_REQUEST_LIMIT;
pub(crate) use write::WRITE_REQUEST_LIMIT;

/// What the file routes keep in memory: one lock for every change to a project's files, and
/// the open preview scopes.
#[derive(Default)]
pub(crate) struct Files {
    writes: Mutex<()>,
    scopes: preview::Scopes,
}

impl Files {
    /// Whether this server gave out that preview scope for that project, and it is still open.
    pub(crate) fn has_scope(&self, scope: &str, project: &str, now: i64) -> bool {
        self.scopes.is_open(scope, project, now)
    }

    /// Hold this while changing files or their history.
    fn writing(&self) -> MutexGuard<'_, ()> {
        self.writes
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }
}

type Answer = Result<Response, Refusal>;
type Params = Query<HashMap<String, String>>;

/// `new Date(ms).toISOString()`.
fn iso_time(ms: i64) -> String {
    let (days, in_day) = (ms.div_euclid(86_400_000), ms.rem_euclid(86_400_000));
    // Days to a calendar date (Howard Hinnant's `civil_from_days`).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{:03}Z",
        in_day / 3_600_000,
        in_day / 60_000 % 60,
        in_day / 1000 % 60,
        in_day % 1000
    )
}

fn refuse(status: StatusCode, code: &'static str, message: impl Into<String>) -> Refusal {
    Refusal::new(status, code, message)
}

fn not_served() -> Response {
    StatusCode::NOT_FOUND.into_response()
}

fn file_not_found() -> Refusal {
    refuse(StatusCode::NOT_FOUND, "FILE_NOT_FOUND", "file not found")
}

/// The version store is not a project file.
fn no_version_path(name: &str) -> Result<(), Refusal> {
    if names::is_version_path(name) {
        return Err(file_not_found());
    }
    Ok(())
}

/// A failed read: a missing file is 404, anything else 400, both with `message`.
fn read_refusal(fail: &Fail, missing: &'static str, message: String) -> Refusal {
    if fail.is_missing() {
        refuse(StatusCode::NOT_FOUND, missing, message)
    } else {
        Refusal::bad(message)
    }
}

/// The read routes' own words: `String(error)`.
fn unreadable(fail: Fail) -> Refusal {
    read_refusal(&fail, "FILE_NOT_FOUND", fail.titled())
}

/// A project that has a record, and where its files are.
struct Project {
    doc: ProjectDoc,
    dir: PathBuf,
}

impl Project {
    /// The prompt a version is credited to. Messages are the `runs` group's, not ported, so
    /// only the project's first prompt is known here.
    fn prompt(&self) -> Option<String> {
        let prompt = self.doc.project.get("pendingPrompt")?.as_str()?.trim();
        (!prompt.is_empty()).then(|| prompt.to_owned())
    }
}

fn store(state: &AppState) -> Result<&crate::projects::EngineProjects, Refusal> {
    state.engine_projects.as_ref().ok_or_else(|| {
        refuse(
            StatusCode::SERVICE_UNAVAILABLE,
            "projects_unavailable",
            "this server keeps no real projects: start it with SPEKIN_DATA (npm run app does)",
        )
    })
}

fn find_project(state: &AppState, id: &str) -> Result<Option<Project>, Refusal> {
    let store = store(state)?;
    if !names::is_safe_id(id) {
        return Ok(None);
    }
    let doc: Option<ProjectDoc> = store.get(id)?;
    Ok(doc.map(|doc| Project {
        doc,
        dir: store.folder(id),
    }))
}

/// The file names (paths inside the folder) of a project's engine folder; empty when it has none
/// (Item 94: a thread, mark or pair names a frame or a `before/` image that must be there).
pub(crate) fn project_file_names(state: &AppState, id: &str) -> Vec<String> {
    let Some(project) = find_project(state, id).ok().flatten() else {
        return Vec::new();
    };
    disk::list(&project.dir, None)
        .map(|files| {
            files
                .iter()
                .filter_map(|f| f.get("name").and_then(Value::as_str).map(str::to_owned))
                .collect()
        })
        .unwrap_or_default()
}

/// How many frame pages the agent drew in a project's folder (audit F-02): HTML pages that are
/// not takes and not hidden. None when the project has no engine folder.
pub(crate) fn drafted_frames(state: &AppState, id: &str) -> Option<usize> {
    let project = find_project(state, id).ok()??;
    let files = disk::list(&project.dir, None).ok()?;
    Some(
        files
            .iter()
            .filter_map(|f| f.get("name").and_then(Value::as_str))
            .filter(|name| spekin_core::frame_key(name).is_ok())
            .count(),
    )
}

fn project(state: &AppState, id: &str) -> Result<Project, Refusal> {
    find_project(state, id)?.ok_or_else(|| {
        refuse(
            StatusCode::NOT_FOUND,
            "PROJECT_NOT_FOUND",
            "project not found",
        )
    })
}

/// A request's JSON body, or nothing, as Express reads it.
fn json_fields(headers: &HeaderMap, body: &[u8]) -> Result<Map<String, Value>, Refusal> {
    let mime = headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split(';').next())
        .map_or("", str::trim)
        .to_ascii_lowercase();
    let json_body = mime == "application/json" || mime.ends_with("+json");
    if !json_body || body.is_empty() {
        return Ok(Map::new());
    }
    if body.len() > write::JSON_LIMIT {
        return Err(refuse(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            "request body too large",
        ));
    }
    match serde_json::from_slice(body) {
        Ok(Value::Object(fields)) => Ok(fields),
        Ok(_) => Ok(Map::new()),
        Err(_) => Err(Refusal::bad("the body is not valid JSON")),
    }
}

fn string<'a>(fields: &'a Map<String, Value>, key: &str) -> Option<&'a str> {
    fields.get(key).and_then(Value::as_str)
}

fn trimmed<'a>(fields: &'a Map<String, Value>, key: &str) -> Option<&'a str> {
    string(fields, key).map(str::trim).filter(|s| !s.is_empty())
}

/// `decodeURIComponent`.
fn decode(raw: &str) -> Result<String, Refusal> {
    let bad = || Refusal::bad(format!("Failed to decode param '{raw}'"));
    let mut bytes = raw.bytes();
    let mut out = Vec::with_capacity(raw.len());
    while let Some(b) = bytes.next() {
        if b != b'%' {
            out.push(b);
            continue;
        }
        let mut digit = || bytes.next().and_then(|d| char::from(d).to_digit(16));
        let (Some(high), Some(low)) = (digit(), digit()) else {
            return Err(bad());
        };
        out.push(u8::try_from(high * 16 + low).map_err(|_| bad())?);
    }
    String::from_utf8(out).map_err(|_| bad())
}

/// `encodeURIComponent`, for each part of a path.
fn encode_path(path: &str) -> String {
    let part = |segment: &str| {
        segment
            .bytes()
            .map(|b| {
                if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
                    char::from(b).to_string()
                } else {
                    format!("%{b:02X}")
                }
            })
            .collect::<String>()
    };
    path.split('/').map(part).collect::<Vec<_>>().join("/")
}

/// What follows `/od/api/projects/{id}/<route>/`, as it was sent.
fn rest(uri: &Uri) -> &str {
    uri.path().splitn(7, '/').nth(6).unwrap_or_default()
}

async fn list(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(query): Params,
) -> Answer {
    let project = project(&state, &id)?;
    let since = query
        .get("since")
        .and_then(|s| s.trim().parse::<f64>().ok());
    let files = disk::list(&project.dir, since).map_err(|e| Refusal::bad(e.titled()))?;
    Ok(Json(json!({"files": files})).into_response())
}

async fn search(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(query): Params,
) -> Answer {
    let project = project(&state, &id)?;
    let wanted = query.get("q").cloned().unwrap_or_default();
    if wanted.is_empty() {
        return Err(Refusal::bad("q query parameter is required"));
    }
    let pattern = query.get("pattern").filter(|p| !p.is_empty());
    let max = query
        .get("max")
        .and_then(|m| m.trim().parse::<usize>().ok())
        .filter(|m| *m > 0)
        .unwrap_or(200)
        .min(1000);
    let matches = disk::search(&project.dir, &wanted, pattern.map(String::as_str), max)
        .map_err(|e| Refusal::bad(e.titled()))?;
    Ok(Json(json!({"query": wanted, "matches": matches})).into_response())
}

async fn folders(State(state): State<AppState>, Path(id): Path<String>) -> Answer {
    let project = project(&state, &id)?;
    let folders = disk::folders(&project.dir).map_err(|e| Refusal::bad(e.titled()))?;
    Ok(Json(json!({"folders": folders})).into_response())
}

async fn make_folder(
    State(state): State<AppState>,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let fields = json_fields(&headers, &body)?;
    let Some(name) = string(&fields, "name").filter(|n| !n.trim().is_empty()) else {
        return Err(Refusal::bad("name required"));
    };
    let project = project(&state, &id)?;
    let _writing = state.engine_files.writing();
    let folder = disk::create_folder(&project.dir, name).map_err(|e| Refusal::bad(e.message))?;
    Ok(Json(json!({"folder": folder})).into_response())
}

async fn delete_folder(
    State(state): State<AppState>,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let fields = json_fields(&headers, &body)?;
    let Some(path) = string(&fields, "path").filter(|p| !p.trim().is_empty()) else {
        return Err(Refusal::bad("path required"));
    };
    let project = project(&state, &id)?;
    let _writing = state.engine_files.writing();
    disk::delete_folder(&project.dir, path).map_err(|e| Refusal::bad(e.message))?;
    Ok(Json(json!({"ok": true})).into_response())
}

/// A byte range of a file: `None` for the whole file, `Err` for one past its end.
fn byte_range(header: Option<&str>, size: u64) -> Result<Option<(u64, u64)>, ()> {
    let Some((start, end)) = header
        .and_then(|h| h.strip_prefix("bytes="))
        .map(str::trim)
        .filter(|spec| !spec.contains(','))
        .and_then(|spec| spec.split_once('-'))
    else {
        return Ok(None);
    };
    if start.is_empty() {
        return match end.parse::<u64>() {
            Ok(suffix) if suffix > 0 => Ok(Some((size.saturating_sub(suffix), size - 1))),
            _ => Err(()),
        };
    }
    let Ok(start) = start.parse::<u64>() else {
        return Ok(None);
    };
    if start >= size {
        return Err(());
    }
    if end.is_empty() {
        return Ok(Some((start, size - 1)));
    }
    Ok(end
        .parse::<u64>()
        .ok()
        .filter(|end| *end >= start)
        .map(|end| (start, end.min(size - 1))))
}

fn typed(mime: &'static str, status: StatusCode, body: Vec<u8>) -> Response {
    let mut response = (status, body).into_response();
    response
        .headers_mut()
        .insert(header::CONTENT_TYPE, HeaderValue::from_static(mime));
    response
}

fn set(response: &mut Response, name: header::HeaderName, value: &str) {
    if let Ok(value) = HeaderValue::from_str(value) {
        response.headers_mut().insert(name, value);
    }
}

fn is_media(mime: &str) -> bool {
    mime.starts_with("video/") || mime.starts_with("audio/")
}

/// Video and sound are sent in the parts asked for; every other file whole.
fn send_media(found: &disk::Found, headers: &HeaderMap) -> Answer {
    let bytes = disk::read_bytes(&found.real).map_err(unreadable)?;
    let size = bytes.len() as u64;
    let asked = headers.get(header::RANGE).and_then(|v| v.to_str().ok());
    let range = if size == 0 {
        Ok(None)
    } else {
        byte_range(asked, size)
    };
    let mut response = match range {
        Ok(None) => typed(found.mime(), StatusCode::OK, bytes),
        Ok(Some((start, end))) => {
            let part = bytes
                .get(start as usize..=end as usize)
                .unwrap_or_default()
                .to_vec();
            let mut response = typed(found.mime(), StatusCode::PARTIAL_CONTENT, part);
            set(
                &mut response,
                header::CONTENT_RANGE,
                &format!("bytes {start}-{end}/{size}"),
            );
            response
        }
        Err(()) => {
            let mut response = StatusCode::RANGE_NOT_SATISFIABLE.into_response();
            set(
                &mut response,
                header::CONTENT_RANGE,
                &format!("bytes */{size}"),
            );
            response
        }
    };
    set(&mut response, header::ACCEPT_RANGES, "bytes");
    Ok(response)
}

/// The built copy the engine shows instead of a Vite entry page, when there is one it may read.
fn built_page(dir: &std::path::Path, relative: &str, page: &str) -> Option<String> {
    if !bridges::is_vite_entry(page) {
        return None;
    }
    let built = match relative.rsplit_once('/') {
        Some((folder, _)) => format!("{folder}/dist/index.html"),
        None => "dist/index.html".to_owned(),
    };
    let found = disk::find(dir, &built).ok().filter(|f| f.meta.is_file())?;
    let bytes = disk::read_bytes(&found.real).ok()?;
    Some(bridges::rewrite_vite_assets(&String::from_utf8_lossy(
        &bytes,
    )))
}

fn is_page(mime: &str) -> bool {
    mime == "text/html" || mime.starts_with("text/html;")
}

/// Bytes as the engine reads text: what is not UTF-8 becomes U+FFFD.
fn into_text(bytes: Vec<u8>) -> String {
    String::from_utf8(bytes).unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned())
}

/// Whether the caller's copy, named by `If-None-Match` or dated, is still right.
fn is_fresh(headers: &HeaderMap, tag: &str, changed_secs: u64) -> bool {
    let text = |name| {
        headers
            .get(name)
            .and_then(|v: &HeaderValue| v.to_str().ok())
    };
    if let Some(tags) = text(header::IF_NONE_MATCH) {
        return tags.split(',').any(|t| t.trim() == tag || t.trim() == "*");
    }
    text(header::IF_MODIFIED_SINCE)
        .and_then(|since| httpdate::parse_http_date(since).ok())
        .and_then(|since| since.duration_since(UNIX_EPOCH).ok())
        .is_some_and(|since| changed_secs <= since.as_secs())
}

/// A project file as it is stored, with the headers a browser needs to keep a copy. A page may be
/// changed on the way out, as the engine changes it: see [`page_as_previewed`].
async fn raw(
    State(state): State<AppState>,
    Path((id, _)): Path<(String, String)>,
    Query(query): Query<Vec<(String, String)>>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Answer {
    let name = decode(rest(&uri))?;
    no_version_path(&name)?;
    let project = project(&state, &id)?;
    let found = disk::find(&project.dir, &name).map_err(unreadable)?;
    let mime = found.mime();
    let changed = (disk::mtime_ms(&found.meta) / 1000.0) as u64;
    let large = found.meta.len() > bridges::MAX_BRIDGED_BYTES;
    // A large page is not changed: it goes out as stored, in the parts asked for.
    if is_page(mime) && !large {
        let bytes = disk::read_bytes(&found.real).map_err(unreadable)?;
        let (mut page, motion) = page_as_previewed(&state, &project, &id, &name, &query, bytes)?;
        // Spekin's Preview asks a page how tall and wide it is, also when the page is picked from
        // (finding 7): the frame is then as tall as the page and never scrolls inside.
        if query.iter().any(|(k, v)| k == "spkPageSize" && v == "1") {
            page = bridges::with_page_size(page);
        }
        let digest = Sha256::digest(page.as_bytes());
        let hex: String = digest.iter().take(8).map(|b| format!("{b:02x}")).collect();
        // The engine names a page's copy by the bytes sent; a date alone does not make it current.
        let tag = format!("W/\"{hex}\"");
        let mut response = if has_tag(&headers, &tag) {
            StatusCode::NOT_MODIFIED.into_response()
        } else {
            typed(mime, StatusCode::OK, page.into_bytes())
        };
        set(&mut response, MOTION_OUTPUT, motion);
        return Ok(cacheable(response, &tag, changed));
    }
    let tag = format!(
        "W/\"{:x}-{:x}\"",
        found.meta.len(),
        disk::mtime_ms(&found.meta) as u64
    );
    let mut response = if found.meta.is_file() && is_fresh(&headers, &tag, changed) {
        StatusCode::NOT_MODIFIED.into_response()
    } else if is_media(mime) || is_page(mime) {
        send_media(&found, &headers)?
    } else {
        let bytes = disk::read_bytes(&found.real).map_err(unreadable)?;
        typed(mime, StatusCode::OK, bytes)
    };
    if is_page(mime) && method == Method::HEAD {
        let bytes = disk::read_bytes(&found.real).map_err(unreadable)?;
        set(
            &mut response,
            MOTION_OUTPUT,
            bridges::motion_output(&into_text(bytes)),
        );
    }
    Ok(cacheable(response, &tag, changed))
}

const MOTION_OUTPUT: header::HeaderName = header::HeaderName::from_static("x-od-motion-output");

fn cacheable(mut response: Response, tag: &str, changed_secs: u64) -> Response {
    set(&mut response, header::ETAG, tag);
    set(&mut response, header::CACHE_CONTROL, "no-cache");
    let modified = UNIX_EPOCH + Duration::from_secs(changed_secs);
    set(
        &mut response,
        header::LAST_MODIFIED,
        &httpdate::fmt_http_date(modified),
    );
    response
}

/// The page `raw` sends, and what it is for a motion preview: the built copy of a Vite entry page,
/// the bridges asked for, and, when `odPreviewBridge` is there at all, a `<base>` on a preview scope.
fn page_as_previewed(
    state: &AppState,
    project: &Project,
    id: &str,
    name: &str,
    query: &[(String, String)],
    stored: Vec<u8>,
) -> Result<(String, &'static str), Refusal> {
    let values = |key: &str| {
        query
            .iter()
            .filter(|(k, _)| k == key)
            .map(|(_, v)| v.clone())
            .collect::<Vec<_>>()
    };
    let given = |key: &str| matches!(values(key).as_slice(), [one] if !one.is_empty());
    if given("workspaceId") && given("workspaceMemberId") {
        return Err(Refusal::not_ported(
            "rewriting a page's links for a workspace",
        ));
    }
    let mut page = into_text(stored);
    if let Some(built) = built_page(&project.dir, name, &page) {
        page = built;
    }
    let motion = bridges::motion_output(&page);
    let asked = values("odPreviewBridge");
    let still = values("odMotionPreview") == ["1"];
    if let Some(bridged) = bridges::apply(&page, &asked, still) {
        page = bridged;
    }
    if !asked.is_empty() {
        let (scope, ends) = state.engine_files.scopes.acquire(id, now(), new_id);
        if let Some(based) = bridges::with_preview_base(&page, id, name, &scope, ends) {
            page = based;
        }
    }
    Ok((page, motion))
}

/// Whether `If-None-Match` names this copy.
fn has_tag(headers: &HeaderMap, tag: &str) -> bool {
    headers
        .get(header::IF_NONE_MATCH)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|tags| tags.split(',').any(|t| t.trim() == tag))
}

/// A file for reading, without the preview's headers.
fn read_file(state: &AppState, id: &str, name: &str) -> Answer {
    no_version_path(name)?;
    let project = project(state, id)?;
    let (bytes, file) = disk::read(&project.dir, name).map_err(unreadable)?;
    let mime = names::mime_for(file["name"].as_str().unwrap_or_default());
    Ok(typed(mime, StatusCode::OK, bytes))
}

/// Delete one file; a page's history is kept and marked.
fn delete_file(state: &AppState, id: &str, name: &str) -> Answer {
    no_version_path(name)?;
    let project = project(state, id)?;
    let _writing = state.engine_files.writing();
    disk::delete(&project.dir, name)
        .and_then(|()| versions::mark_deleted(&project.dir, name))
        .map_err(|e| {
            if e.is_missing() {
                file_not_found()
            } else {
                Refusal::bad("file could not be deleted")
            }
        })?;
    Ok(Json(json!({"ok": true})).into_response())
}

async fn raw_delete(
    State(state): State<AppState>,
    Path((id, _)): Path<(String, String)>,
    uri: Uri,
) -> Answer {
    delete_file(&state, &id, &decode(rest(&uri))?)
}

/// `(name, version id)` of `<name>/versions/<id>`.
fn one_version(path: &str) -> Option<(&str, &str)> {
    let (start, id) = path.rsplit_once('/')?;
    let name = start.strip_suffix("/versions")?;
    (!name.is_empty() && !id.is_empty()).then_some((name, id))
}

async fn files_get(
    State(state): State<AppState>,
    Path((id, _)): Path<(String, String)>,
    Query(query): Params,
    uri: Uri,
) -> Answer {
    let path = rest(&uri);
    // The engine's document preview (`files/<name>/preview`) is not served.
    if path
        .strip_suffix("/preview")
        .is_some_and(|n| !n.contains('/'))
    {
        return Ok(not_served());
    }
    if let Some(name) = path.strip_suffix("/versions").filter(|n| !n.is_empty()) {
        let bootstrap = query.get("bootstrap").is_none_or(|b| b != "0");
        return write::list_versions(&state, &id, &decode(name)?, bootstrap);
    }
    if let Some((name, version)) = one_version(path) {
        return write::read_version(&state, &id, &decode(name)?, &decode(version)?);
    }
    read_file(&state, &id, &decode(path)?)
}

async fn files_post(
    State(state): State<AppState>,
    Path((id, _)): Path<(String, String)>,
    uri: Uri,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let path = rest(&uri);
    if path == "rename" {
        return write::rename(&state, &id, &json_fields(&headers, &body)?);
    }
    if let Some(name) = path.strip_suffix("/versions").filter(|n| !n.is_empty()) {
        let fields = json_fields(&headers, &body)?;
        return write::new_version(&state, &id, &decode(name)?, &fields);
    }
    if let Some((name, version)) = path.strip_suffix("/restore").and_then(one_version) {
        let fields = json_fields(&headers, &body)?;
        return write::restore(&state, &id, &decode(name)?, &decode(version)?, &fields);
    }
    Ok(not_served())
}

/// `DELETE files/<name>` takes one part of a path, as the engine's route does.
async fn files_delete(
    State(state): State<AppState>,
    Path((id, _)): Path<(String, String)>,
    uri: Uri,
) -> Answer {
    let path = rest(&uri);
    if path.contains('/') {
        return Ok(not_served());
    }
    delete_file(&state, &id, &decode(path)?)
}

/// Give out a preview address for a file (`?file=`, else the project's entry page).
async fn preview_url(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(query): Params,
) -> Answer {
    let project = project(&state, &id)?;
    let entry = project
        .doc
        .project
        .get("metadata")
        .and_then(|m| m["entryFile"].as_str());
    let requested = query
        .get("file")
        .map(String::as_str)
        .filter(|f| !f.trim().is_empty())
        .or(entry.filter(|e| !e.is_empty()))
        .unwrap_or("index.html");
    let found = disk::find(&project.dir, requested).map_err(unreadable)?;
    let scope = new_id();
    let url = format!(
        "/api/projects/{}/preview/{scope}/{}",
        encode_path(&id),
        encode_path(&found.name)
    );
    let ends = state.engine_files.scopes.open(scope, &id, now());
    Ok(Json(json!({
        "url": url,
        "file": found.name,
        "csp": preview::CSP,
        "iframeSandbox": preview::SANDBOX,
        "opaqueOrigin": true,
        "expiresAt": ends,
    }))
    .into_response())
}

fn bad_scope() -> Refusal {
    Refusal::bad("invalid preview scope")
}

fn no_scope() -> Refusal {
    refuse(
        StatusCode::NOT_FOUND,
        "PREVIEW_SCOPE_NOT_FOUND",
        "preview scope not found",
    )
}

/// A project file under a preview scope, for a sandboxed frame.
async fn previewed(
    State(state): State<AppState>,
    Path((id, scope, _)): Path<(String, String, String)>,
    uri: Uri,
    headers: HeaderMap,
) -> Answer {
    if !preview::is_scope(&scope) {
        return Err(bad_scope());
    }
    let project = project(&state, &id)?;
    if !state.engine_files.scopes.is_open(&scope, &id, now()) {
        return Err(no_scope());
    }
    let path = uri.path().splitn(8, '/').nth(7).unwrap_or_default();
    let name = decode(path)?;
    let found = disk::find(&project.dir, &name).map_err(unreadable)?;
    let mut response = if is_media(found.mime()) {
        send_media(&found, &headers)?
    } else {
        let mut bytes = disk::read_bytes(&found.real).map_err(unreadable)?;
        if is_page(found.mime())
            && let Some(built) = built_page(&project.dir, &name, &String::from_utf8_lossy(&bytes))
        {
            bytes = built.into_bytes();
        }
        // The Design board asks a page how tall it is (`spkPageSize=1`); a large page goes as stored.
        let sized = uri
            .query()
            .is_some_and(|q| q.split('&').any(|pair| pair == "spkPageSize=1"));
        if sized && is_page(found.mime()) && bytes.len() as u64 <= bridges::MAX_BRIDGED_BYTES {
            bytes = bridges::with_page_size(into_text(bytes)).into_bytes();
        }
        typed(found.mime(), StatusCode::OK, bytes)
    };
    set(&mut response, header::CACHE_CONTROL, "no-store");
    set(&mut response, header::X_CONTENT_TYPE_OPTIONS, "nosniff");
    set(&mut response, header::CONTENT_SECURITY_POLICY, preview::CSP);
    Ok(response)
}

/// `POST …/preview/{scope}/renew`, from the app's own pages only: it needs a header no other
/// site can send.
async fn renew(
    State(state): State<AppState>,
    Path((id, scope, rest)): Path<(String, String, String)>,
    headers: HeaderMap,
) -> Answer {
    if rest != "renew" {
        return Ok(not_served());
    }
    if headers
        .get("x-od-preview-scope-renewal")
        .is_none_or(|v| v != "1")
    {
        return Err(refuse(
            StatusCode::FORBIDDEN,
            "FORBIDDEN",
            "preview scope renewal requires host authorization",
        ));
    }
    if !preview::is_scope(&scope) {
        return Err(bad_scope());
    }
    project(&state, &id)?;
    let ends = state
        .engine_files
        .scopes
        .renew(&scope, &id, now())
        .ok_or_else(no_scope)?;
    Ok(Json(json!({"expiresAt": ends})).into_response())
}

/// The guard of the engine's routes, with the engine's one opening: a sandboxed frame has no
/// origin (`null`) and may read what is under a preview scope, nothing else.
async fn files_guard(State(state): State<AppState>, request: Request, next: Next) -> Response {
    let sandboxed = [Method::GET, Method::HEAD].contains(request.method())
        && request.uri().path().split('/').nth(5) == Some("preview")
        && request
            .headers()
            .get(header::ORIGIN)
            .is_some_and(|o| o == "null");
    if !sandboxed {
        return local_only(State(state), request, next).await;
    }
    if let Some(refused) = foreign_host(request.headers()) {
        return refused;
    }
    let mut response = next.run(request).await;
    response.headers_mut().insert(
        header::ACCESS_CONTROL_ALLOW_ORIGIN,
        HeaderValue::from_static("*"),
    );
    response
}

pub(crate) fn routes(state: &AppState) -> Router<AppState> {
    let base = "/od/api/projects/{id}";
    let at = |path: &str| format!("{base}/{path}");
    Router::new()
        .route(
            &at("files"),
            get(list)
                .post(write::write_file)
                .layer(DefaultBodyLimit::max(WRITE_REQUEST_LIMIT)),
        )
        .route(
            &at("files/{*rest}"),
            get(files_get)
                .post(files_post)
                .delete(files_delete)
                .layer(DefaultBodyLimit::max(write::JSON_LIMIT)),
        )
        .route(&at("raw/{*rest}"), get(raw).delete(raw_delete))
        .route(
            &at("folders"),
            get(folders).post(make_folder).delete(delete_folder),
        )
        .route(&at("search"), get(search))
        .route(&at("preview-url"), get(preview_url))
        .route(
            &at("preview/{scope}/{*rest}"),
            get(previewed).merge(post(renew)),
        )
        .route(
            &at("upload"),
            post(upload::upload).layer(DefaultBodyLimit::max(UPLOAD_REQUEST_LIMIT)),
        )
        .route_layer(middleware::from_fn_with_state(state.clone(), files_guard))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn times_are_written_as_javascript_writes_them() {
        assert_eq!(iso_time(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(iso_time(1_795_000_000_123), "2026-11-18T11:06:40.123Z");
        assert_eq!(iso_time(951_826_154_005), "2000-02-29T12:09:14.005Z");
    }

    #[test]
    fn url_parts_are_encoded_and_decoded_as_javascript_does() {
        assert_eq!(encode_path("a b/é(1).html"), "a%20b/%C3%A9(1).html");
        assert_eq!(decode("a%20b%2F%C3%A9").expect("valid"), "a b/é");
        for bad in ["%", "%2", "%zz", "%ff"] {
            assert!(decode(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn byte_ranges_follow_the_engine() {
        assert_eq!(byte_range(Some("bytes=2-4"), 10), Ok(Some((2, 4))));
        assert_eq!(byte_range(Some("bytes=-3"), 10), Ok(Some((7, 9))));
        assert_eq!(byte_range(Some("bytes=5-99"), 10), Ok(Some((5, 9))));
        assert_eq!(byte_range(Some("bytes=4-2"), 10), Ok(None));
        assert_eq!(byte_range(Some("bytes=0-1,2-3"), 10), Ok(None));
        assert_eq!(byte_range(Some("bytes=10-"), 10), Err(()));
        assert_eq!(byte_range(None, 10), Ok(None));
    }
}
