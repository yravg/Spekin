//! Link-in-place (owner rule, 11 Dec 2026): connect a folder that already exists on this computer
//! to Spekin without copying, cloning or moving anything. The rules and the record types live in
//! `spekin_core::linked`; this module only walks, reads and runs git over the folder's own files.
//!
//! Storage follows house discipline: one JSON file per id under `$SPEKIN_DATA/links/`, written
//! through [`DocStore`]'s atomic temp+rename. Without `SPEKIN_DATA` there is no registry and the
//! routes refuse with their own code, the way the real-projects routes do.

use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use axum::{
    Json,
    extract::{Path as PathParam, Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde::Deserialize;
use spekin_core::{
    AuditLog, FileContentView, FilesResponse, FolderPick, FolderPicker, GitAction,
    GitCommitRequest, GitFile, GitPushRequest, GitStatus, LINKED_STAGE_ORDER, LinkCreateRequest,
    LinkDetail, LinkSummary, LinkUpdateRequest, LinkedEntry, LinkedHosting, LinkedProject,
    LinkedRelease, LinkedStage, LinkedTaskFile, LinksResponse, NameSuggestion, OutgoingResponse,
    PushUpstream, ReleasesResponse, RelinkRequest, SITE_DOWN, SiteOverrideRequest, SiteStatusView,
    UnlinkResponse, assign_stages, classify_site, clear_site_override, default_current_stage,
    detect_hosting, effective_site_status, is_task_file, link_id, link_summary,
    move_to_deploy_on_release, name_candidates, owner_sets_hosting, parse_outgoing,
    parse_task_items, plan_push, refresh_hosting, releases_from_tags, roots_after_relink,
    same_repository, set_site_override, site_status_without_check,
};
use spekin_store_fs::DocStore;
use tokio::process::Command;
use tokio::time::timeout;

use crate::{AppState, ServerError, map_store_error};

/// Where link records live under the data folder, one JSON file per id.
const LINKS_DIR: &str = "links";
/// A walk never carries more than this many files, so a huge folder cannot hang the page.
const SCAN_MAX_FILES: usize = 20_000;
/// One read never carries more than this many bytes into memory.
const READ_MAX_BYTES: u64 = 256 * 1024;
/// Raw board / asset reads for the canvas viewer (read-only, capped for safety).
const RAW_MAX_BYTES: u64 = 8 * 1024 * 1024;
/// A git command that runs longer than this is killed.
const GIT_TIMEOUT: Duration = Duration::from_secs(60);
/// A live site check that has no answer after this long is down (owner decision, 12 Dec 2026:
/// 10 seconds). Anything slower than `SLOW_AFTER_MS` (3 s) but within this is slow.
const LIVE_TIMEOUT: Duration = Duration::from_secs(10);

/// Folders never walked into: a walk that enters `node_modules` would bury the real files under
/// tens of thousands of others.
const IGNORE_DIRS: [&str; 12] = [
    ".git",
    ".venv",
    "venv",
    "node_modules",
    "target",
    "dist",
    "build",
    "out",
    "coverage",
    "__pycache__",
    ".next",
    "vendor",
];

/// File names whose contents decide hosting facts, whenever they sit.
const DETECT_FILES: [&str; 8] = [
    "package.json",
    "cname",
    "vercel.json",
    "netlify.toml",
    "fly.toml",
    "railway.json",
    "render.yaml",
    "docker-compose.yml",
];

/// One route path parameter, sent as the `{id}` segment.
#[derive(Deserialize)]
pub(crate) struct IdPath {
    pub(crate) id: String,
}

/// The question-mark pair the content route reads.
#[derive(Deserialize)]
pub(crate) struct ContentQuery {
    #[serde(default)]
    path: String,
}

/// What one git command printed, with its exit code, scrubbed of URL credentials.
pub(crate) struct GitOutput {
    pub(crate) code: i32,
    pub(crate) text: String,
}

impl GitOutput {
    pub(crate) fn success(&self) -> bool {
        self.code == 0
    }
}

pub(crate) fn data_root(s: &AppState) -> Option<PathBuf> {
    s.projects
        .as_ref()
        .map(|p| p.root().to_path_buf())
        .or_else(|| {
            std::env::var_os("SPEKIN_DATA")
                .filter(|v| !v.is_empty())
                .map(PathBuf::from)
        })
}

pub(crate) fn check_allowed_root(s: &AppState, canonical_folder: &Path) -> Result<(), ServerError> {
    if s.allowed_roots.is_empty() {
        return Ok(());
    }
    let allowed = s.allowed_roots.iter().any(|root| {
        let canon_root = root.canonicalize().unwrap_or_else(|_| root.clone());
        canonical_folder.starts_with(&canon_root)
    });
    if !allowed {
        return Err(ServerError::new(
            StatusCode::FORBIDDEN,
            "path_outside_allowed_roots",
            format!(
                "`{}` is outside SPEKIN_ALLOWED_ROOTS",
                canonical_folder.display()
            ),
        ));
    }
    Ok(())
}

/// The link records themselves: one JSON file per id under `$SPEKIN_DATA/links/`, opened the way
/// the real-project store is opened from `SPEKIN_DATA`. Without it there is no registry and every
/// route refuses, the way the real-projects routes do.
fn registry(s: &AppState) -> Result<DocStore, ServerError> {
    let root = data_root(s).ok_or_else(unavailable)?;
    DocStore::open(root.join(LINKS_DIR)).map_err(map_store_error)
}

fn unavailable() -> ServerError {
    ServerError::new(
        StatusCode::SERVICE_UNAVAILABLE,
        "links_unavailable",
        "this server keeps no link records: start it with SPEKIN_DATA (npm run app does)",
    )
}

/// Every record, each with whether its folder is still there.
pub(crate) async fn list(State(s): State<AppState>) -> Result<Json<LinksResponse>, ServerError> {
    let store = registry(&s)?;
    let links = store.list::<LinkedProject>().map_err(map_store_error)?;
    let mut entries: Vec<LinkedEntry> = links
        .into_iter()
        .map(|mut link| {
            prune_agent_paths(&mut link);
            let present = !link.path.is_empty() && Path::new(&link.path).is_dir();
            LinkedEntry { link, present }
        })
        .collect();
    entries.sort_by_key(|a| a.link.name.to_lowercase());
    Ok(Json(LinksResponse { links: entries }))
}

/// Link the folder that already exists at this path, in place: read its files, split them into
/// the eight stages, find its task lists and its hosting facts. Re-linking the same path
/// refreshes the detected halves and keeps the words a person typed.
pub(crate) async fn create(
    State(s): State<AppState>,
    body: Json<LinkCreateRequest>,
) -> Result<Json<LinkDetail>, ServerError> {
    let LinkCreateRequest {
        path,
        name,
        description,
    } = body.0;
    let folder = PathBuf::from(&path);
    if !folder.is_dir() {
        return Err(ServerError::unprocessable(
            "folder_not_found",
            format!("`{path}` is not a folder on this computer"),
        ));
    }
    let folder = folder.canonicalize().map_err(|_| {
        ServerError::unprocessable("folder_not_found", format!("`{path}` cannot be read"))
    })?;
    check_allowed_root(&s, &folder)?;
    let folder_name = folder
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "project".into());
    let store = registry(&s)?;
    // A folder that is already linked (also under another name, after a Relink) refreshes that
    // link; otherwise the id comes from the folder name.
    let canonical = folder.to_string_lossy().into_owned();
    let by_path = store
        .list::<LinkedProject>()
        .map_err(map_store_error)?
        .into_iter()
        .find(|link| link.path == canonical);
    let id = by_path
        .as_ref()
        .map_or_else(|| link_id(&folder_name), |link| link.id.clone());
    let existing = match by_path {
        Some(link) => Some(link),
        None => store.get::<LinkedProject>(&id).map_err(map_store_error)?,
    };
    if let Some(existing) = &existing {
        // An id links to exactly one folder: a different folder claiming the same id is refused,
        // never taken over.
        if existing.path != folder.to_string_lossy().as_ref() {
            return Err(ServerError::conflict(
                "link_id_taken",
                format!("the id `{id}` already links to `{}`", existing.path),
            ));
        }
    }
    // Relink in place: refresh the detected halves, keep the words a person typed.
    let (stages, tasks, hosting) = inspect(&folder);
    let had_existing = existing.is_some();
    let mut record = match existing {
        Some(mut existing) => {
            existing.name = chosen(name, &existing.name);
            existing.description = chosen(description, &existing.description);
            existing.stages = merge_summaries(stages, &existing.stages);
            existing.tasks = tasks;
            learn_repository(&mut existing, &folder).await;
            existing.hosting = refresh_hosting(hosting, &existing.hosting);
            existing.updated_at = unix_now();
            existing
        }
        None => LinkedProject {
            id: id.clone(),
            name: chosen(name, &folder_name),
            description: description
                .map(|d| d.trim().to_string())
                .filter(|d| !d.is_empty())
                .unwrap_or_default(),
            path: folder.to_string_lossy().into_owned(),
            stages,
            current_stage: default_current_stage(),
            tasks,
            hosting,
            audit: AuditLog::new(),
            repo_roots: repo_roots(&folder).await,
            autodeploy: None,
            created_at: unix_now(),
            updated_at: unix_now(),
        },
    };
    // A refresh is one of the two moments a release is noticed (the other is opening it).
    move_to_deploy_on_release(
        &mut record,
        git_releases(&folder).await.first(),
        unix_now_u64(),
    );
    let saved = if had_existing {
        store.put(&id, &record)
    } else {
        store.create(&id, &record)
    }
    .map_err(map_store_error)?;
    if !saved {
        return Err(ServerError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "link_write_failed",
            "the writing side of the link store could not keep the change",
        ));
    }
    let git = if Path::new(&record.path).is_dir() {
        Some(git_status(&folder).await)
    } else {
        None
    };
    Ok(Json(LinkDetail {
        entry: LinkedEntry {
            link: record,
            present: true,
        },
        git,
    }))
}

/// Change what a person typed about the link; the folder and its files are never touched.
pub(crate) async fn update(
    State(s): State<AppState>,
    PathParam(params): PathParam<IdPath>,
    body: Json<LinkUpdateRequest>,
) -> Result<Json<LinkDetail>, ServerError> {
    let LinkUpdateRequest {
        name,
        description,
        stages,
        hosting,
    } = body.0;
    let store = registry(&s)?;
    let mut link = load(&store, &params.id)?;
    if let Some(stages) = stages {
        for stage in &stages {
            if !LINKED_STAGE_ORDER.contains(&stage.stage.as_str()) {
                return Err(ServerError::bad_request(
                    "unknown_stage",
                    format!("`{}` is not one of the eight stages", stage.stage),
                ));
            }
        }
        link.stages = stages;
    }
    if let Some(hosting) = hosting {
        link.hosting = owner_sets_hosting(&link.hosting, hosting);
    }
    link.name = chosen(name, &link.name);
    link.description = chosen(description, &link.description);
    link.updated_at = unix_now();
    let id = link.id.clone();
    if !store.put(&id, &link).map_err(map_store_error)? {
        return Err(ServerError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "link_write_failed",
            "the writing side of the link store could not keep the change",
        ));
    }
    let folder = PathBuf::from(&link.path);
    let git = if folder.is_dir() {
        Some(git_status(&folder).await)
    } else {
        None
    };
    Ok(Json(LinkDetail {
        entry: LinkedEntry {
            present: folder.is_dir(),
            link,
        },
        git,
    }))
}

/// Remove the record. The folder on disk is never touched — that is the point of linking.
pub(crate) async fn remove(
    State(s): State<AppState>,
    PathParam(params): PathParam<IdPath>,
) -> Result<Json<UnlinkResponse>, ServerError> {
    let id = params.id;
    let store = registry(&s)?;
    let existed = store.remove(&id).map_err(map_store_error)?;
    Ok(Json(UnlinkResponse {
        removed: existed,
        id,
    }))
}

/// One link with everything the view shows: the record plus what the folder's own git says.
pub(crate) async fn detail(
    State(s): State<AppState>,
    PathParam(params): PathParam<IdPath>,
) -> Result<Json<LinkDetail>, ServerError> {
    let store = registry(&s)?;
    let mut link = load(&store, &params.id)?;
    let folder = PathBuf::from(&link.path);
    if folder.is_dir() {
        // Opening a project is one of the two moments a release is noticed (the forward-only
        // move), and one of the moments the link learns which repository it is (for Relink).
        // Also heal records written before AGENT_DIRS skipping (2a4466c) so .claude/worktrees
        // never leak from an older links/*.json file.
        let mut healed = false;
        if prune_agent_paths(&mut link) {
            let (stages, tasks, hosting) = inspect(&folder);
            link.stages = merge_summaries(stages, &link.stages);
            link.tasks = tasks;
            link.hosting = refresh_hosting(hosting, &link.hosting);
            healed = true;
        }
        let learned = learn_repository(&mut link, &folder).await;
        let moved = move_to_deploy_on_release(
            &mut link,
            git_releases(&folder).await.first(),
            unix_now_u64(),
        );
        if healed || learned || moved {
            link.updated_at = unix_now();
            save(&store, &link)?;
        }
    } else {
        prune_agent_paths(&mut link);
    }
    let git = if folder.is_dir() {
        Some(git_status(&folder).await)
    } else {
        None
    };
    Ok(Json(LinkDetail {
        entry: LinkedEntry {
            present: folder.is_dir(),
            link,
        },
        git,
    }))
}

/// The folder's file list, relative paths, sorted, capped.
pub(crate) async fn files(
    State(s): State<AppState>,
    PathParam(params): PathParam<IdPath>,
) -> Result<Json<FilesResponse>, ServerError> {
    let folder = folder_of(&s, &params.id)?;
    let (paths, truncated) = scan_cached(&folder);
    Ok(Json(FilesResponse {
        files: paths,
        truncated,
    }))
}

/// One file's text, capped and binary-flagged, resolved inside the linked folder.
pub(crate) async fn content(
    State(s): State<AppState>,
    PathParam(params): PathParam<IdPath>,
    Query(query): Query<ContentQuery>,
) -> Result<Json<FileContentView>, ServerError> {
    if query.path.trim().is_empty() {
        return Err(ServerError::bad_request(
            "path_required",
            "a position inside the folder is required",
        ));
    }
    let folder = folder_of(&s, &params.id)?;
    let full = match resolve_inside(&folder, &query.path) {
        Some(path) => path,
        None => {
            return Err(ServerError::bad_request(
                "invalid_path",
                "a position inside the folder is required",
            ));
        }
    };
    if !full.is_file() {
        return Err(ServerError::not_found(
            "file_not_found",
            format!("`{}` is not a file in this folder", query.path.trim()),
        ));
    }
    let (bytes, truncated, binary) = read_limited(&full);
    let content = if binary {
        String::new()
    } else {
        String::from_utf8_lossy(&bytes).into_owned()
    };
    Ok(Json(FileContentView {
        path: query.path,
        content,
        truncated,
        binary,
    }))
}

fn mime_for(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("html" | "htm") => "text/html; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("js" | "mjs") => "application/javascript; charset=utf-8",
        Some("json") => "application/json; charset=utf-8",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        Some("ico") => "image/x-icon",
        Some("woff2") => "font/woff2",
        Some("woff") => "font/woff",
        Some("ttf") => "font/ttf",
        Some("md" | "txt") => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

/// Bundled Design Canvas runtime (`support.js`) used as a read-only fallback when an archived
/// `.dc.html` board references `./support.js` that is no longer sitting beside it.
const DC_SUPPORT_JS: &str = include_str!("../../../docs/design/spekin-canvas/project/support.js");

/// Read-only raw bytes of a file inside the linked folder, for rendering HTML boards and their
/// relative stylesheets, scripts and images inside a sandboxed canvas frame. Never writes.
pub(crate) async fn raw(
    State(s): State<AppState>,
    PathParam((id, path)): PathParam<(String, String)>,
) -> Result<Response, ServerError> {
    if path.trim().is_empty() {
        return Err(ServerError::bad_request(
            "path_required",
            "a position inside the folder is required",
        ));
    }
    let folder = folder_of(&s, &id)?;
    let mut full = match resolve_inside(&folder, &path) {
        Some(resolved) => resolved,
        None => {
            return Err(ServerError::bad_request(
                "invalid_path",
                "a position inside the folder is required",
            ));
        }
    };
    // If an archived board (e.g. ARCHIVE/Pricing.dc.html) references ./assets/... that lives at
    // the repo root, try stripping the leading folder segment while staying strictly inside `folder`.
    if !full.is_file()
        && let Some((_, rest)) = path.split_once('/')
        && let Some(alt) = resolve_inside(&folder, rest)
        && alt.is_file()
    {
        full = alt;
    }
    if !full.is_file() {
        let lower = path.trim().to_ascii_lowercase();
        if lower == "support.js" || lower.ends_with("/support.js") {
            return Ok((
                StatusCode::OK,
                [
                    (
                        axum::http::header::CONTENT_TYPE,
                        "application/javascript; charset=utf-8",
                    ),
                    (axum::http::header::CACHE_CONTROL, "no-store"),
                ],
                DC_SUPPORT_JS,
            )
                .into_response());
        }
        return Ok((
            StatusCode::NOT_FOUND,
            [(axum::http::header::CONTENT_TYPE, mime_for(&full))],
            "",
        )
            .into_response());
    }
    let meta = std::fs::metadata(&full).map_err(|err| {
        ServerError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "file_read_failed",
            format!("could not inspect file: {err}"),
        )
    })?;
    if meta.len() > RAW_MAX_BYTES {
        return Err(ServerError::new(
            StatusCode::PAYLOAD_TOO_LARGE,
            "file_too_large",
            "this file is larger than the 8 MB canvas preview limit",
        ));
    }
    let bytes = std::fs::read(&full).map_err(|err| {
        ServerError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "file_read_failed",
            format!("could not read file: {err}"),
        )
    })?;
    let mime = mime_for(&full);
    Ok((
        StatusCode::OK,
        [
            (axum::http::header::CONTENT_TYPE, mime),
            (axum::http::header::CACHE_CONTROL, "no-store"),
            (axum::http::header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        ],
        bytes,
    )
        .into_response())
}

/// What the folder's own git reports, read through the folder's own git.
pub(crate) async fn git(
    State(s): State<AppState>,
    PathParam(params): PathParam<IdPath>,
) -> Result<Json<GitStatus>, ServerError> {
    let folder = folder_of(&s, &params.id)?;
    let status = git_status(&folder).await;
    Ok(Json(status))
}

/// Stage everything in the folder and commit it with the message given — the folder's own git,
/// its own identity, its own history.
pub(crate) async fn commit(
    State(s): State<AppState>,
    PathParam(params): PathParam<IdPath>,
    body: Json<GitCommitRequest>,
) -> Result<Json<GitAction>, ServerError> {
    let folder = folder_of(&s, &params.id)?;
    let message = body.0.message.trim().to_string();
    if message.is_empty() {
        return Err(ServerError::bad_request(
            "commit_message_required",
            "a message is required",
        ));
    }
    let staging = run(&folder, &["add", "-A"]).await?;
    if !staging.success() {
        return Ok(Json(GitAction {
            ok: false,
            code: staging.code,
            output: staging.text,
        }));
    }
    let result = run(&folder, &["commit", "-m", &message]).await?;
    Ok(Json(GitAction {
        ok: result.success(),
        code: result.code,
        output: result.text,
    }))
}

/// Push the current branch to its own upstream, and only after the owner confirmed the branch and
/// the number of commits the prompt showed (ADR 0011). Never forced, never a tag, never another
/// branch, never a new remote branch. A refusal answers 409 with the reason and the branch and
/// count as they are now, so the prompt can ask again. A push the remote rejects (for example a
/// non-fast-forward) is reported as it is and never retried.
pub(crate) async fn push(
    State(s): State<AppState>,
    PathParam(params): PathParam<IdPath>,
    body: Json<GitPushRequest>,
) -> Response {
    let folder = match folder_of(&s, &params.id) {
        Ok(folder) => folder,
        Err(e) => return e.into_response(),
    };
    let status = git_status(&folder).await;
    let upstream = PushUpstream {
        remote: git_line(
            &folder,
            &[
                "config",
                "--get",
                &format!("branch.{}.remote", status.branch),
            ],
        )
        .await,
        merge: git_line(
            &folder,
            &[
                "config",
                "--get",
                &format!("branch.{}.merge", status.branch),
            ],
        )
        .await,
    };
    let args = match plan_push(&status, &upstream, &body.0) {
        Ok(args) => args,
        Err(refusal) => return (StatusCode::CONFLICT, Json(refusal)).into_response(),
    };
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    match run(&folder, &args).await {
        Ok(result) => Json(GitAction {
            ok: result.success(),
            code: result.code,
            output: result.text,
        })
        .into_response(),
        Err(e) => e.into_response(),
    }
}

/// The trimmed output of one git command when it succeeds; blank when it fails, so git's error
/// text is never read as a value.
async fn git_line(folder: &Path, args: &[&str]) -> String {
    match run(folder, args).await {
        Ok(out) if out.success() => out.text.trim().to_string(),
        _ => String::new(),
    }
}

/// The commits Push would send (the push confirm lists them): `@{upstream}..HEAD`, newest first.
/// Without an upstream, or outside a repository, the list is empty.
pub(crate) async fn outgoing(
    State(s): State<AppState>,
    PathParam(params): PathParam<IdPath>,
) -> Result<Json<OutgoingResponse>, ServerError> {
    let folder = folder_of(&s, &params.id)?;
    let text = git_line(
        &folder,
        &["log", "--format=%h%x09%s", "@{upstream}..HEAD", "--"],
    )
    .await;
    Ok(Json(OutgoingResponse {
        commits: parse_outgoing(&text),
    }))
}

/// Every release of the linked folder, newest version first: its `vX.Y` and `vX.Y.Z` tags, read
/// through the folder's own git. A folder that is not a repository has none.
pub(crate) async fn releases(
    State(s): State<AppState>,
    PathParam(params): PathParam<IdPath>,
) -> Result<Json<ReleasesResponse>, ServerError> {
    let folder = folder_of(&s, &params.id)?;
    Ok(Json(ReleasesResponse {
        releases: git_releases(&folder).await,
    }))
}

#[derive(Deserialize)]
pub(crate) struct CreateReleaseRequest {
    pub tag: String,
    #[serde(default)]
    pub notes: String,
}

/// ENT-04 F768: Cut an annotated semver release tag (`vX.Y` or `vX.Y.Z`) inside the linked folder.
pub(crate) async fn create_release(
    State(s): State<AppState>,
    PathParam(params): PathParam<IdPath>,
    Json(req): Json<CreateReleaseRequest>,
) -> Result<(StatusCode, Json<LinkedRelease>), ServerError> {
    let tag = req.tag.trim().to_owned();
    if spekin_core::release_version(&tag).is_none() {
        return Err(ServerError::unprocessable(
            "invalid_release_tag",
            format!("`{tag}` must be a semantic version tag shaped vX.Y or vX.Y.Z"),
        ));
    }
    let folder = folder_of(&s, &params.id)?;
    let notes = if req.notes.trim().is_empty() {
        format!("Release {tag}")
    } else {
        req.notes.trim().to_owned()
    };
    let tag_out = run(&folder, &["tag", "-a", &tag, "-m", &notes]).await?;
    if !tag_out.success() {
        return Err(ServerError::conflict(
            "release_tag_failed",
            format!("git tag failed: {}", tag_out.text.trim()),
        ));
    }
    let all = git_releases(&folder).await;
    if let Ok(store) = registry(&s)
        && let Ok(mut link) = load(&store, &params.id)
        && move_to_deploy_on_release(&mut link, all.first(), unix_now_u64())
    {
        link.updated_at = unix_now();
        let _ = save(&store, &link);
    }
    let created = all
        .into_iter()
        .find(|r| r.tag == tag)
        .unwrap_or(LinkedRelease {
            tag,
            commit: git_line(&folder, &["rev-parse", "HEAD"]).await,
            date: unix_now(),
            notes,
        });
    Ok((StatusCode::CREATED, Json(created)))
}

#[derive(Deserialize)]
pub(crate) struct DeployWebhookRequest {
    pub tag: String,
    pub secret: Option<String>,
    pub url: Option<String>,
}

#[derive(serde::Serialize)]
pub(crate) struct DeployWebhookResponse {
    pub link_id: String,
    pub tag: String,
    pub commit: String,
    pub signature: String,
    pub algorithm: &'static str,
    pub dispatched: bool,
    pub delivery_status: Option<u16>,
}

/// ENT-04 F769: Sign a release deployment event with HMAC-SHA256 and optionally dispatch to CI/CD.
pub(crate) async fn trigger_deploy_webhook(
    State(s): State<AppState>,
    PathParam(params): PathParam<IdPath>,
    Json(req): Json<DeployWebhookRequest>,
) -> Result<Json<DeployWebhookResponse>, ServerError> {
    let tag = req.tag.trim().to_owned();
    if tag.is_empty() {
        return Err(ServerError::bad_request(
            "tag_required",
            "Deploy webhook requires a release tag.",
        ));
    }
    let folder = folder_of(&s, &params.id)?;
    let commit = git_line(&folder, &["rev-parse", "HEAD"]).await;
    let secret = req
        .secret
        .or_else(|| std::env::var("SPEKIN_DEPLOY_WEBHOOK_SECRET").ok())
        .map(|v| v.trim().to_owned())
        .filter(|v| !v.is_empty())
        .ok_or_else(|| {
            ServerError::bad_request(
                "webhook_secret_required",
                "Provide a signing secret or set SPEKIN_DEPLOY_WEBHOOK_SECRET.",
            )
        })?;
    let payload = serde_json::json!({
        "event": "spekin.release.deploy",
        "link_id": params.id,
        "tag": tag,
        "commit": commit,
        "timestamp": s.live_now(),
    });
    let body_bytes = serde_json::to_vec(&payload).unwrap_or_default();
    let key = ring::hmac::Key::new(ring::hmac::HMAC_SHA256, secret.as_bytes());
    let digest = ring::hmac::sign(&key, &body_bytes);
    let hex: String = digest.as_ref().iter().map(|b| format!("{b:02x}")).collect();
    let signature = format!("sha256={hex}");

    let mut dispatched = false;
    let mut delivery_status = None;
    if let Some(url) = req.url.as_deref().map(str::trim).filter(|u| !u.is_empty()) {
        if !(url.starts_with("http://") || url.starts_with("https://")) {
            return Err(ServerError::bad_request(
                "invalid_webhook_url",
                "Webhook destination must start with http:// or https://.",
            ));
        }
        if let Ok(client) = reqwest::Client::builder().timeout(LIVE_TIMEOUT).build()
            && let Ok(resp) = client
                .post(url)
                .header(axum::http::header::CONTENT_TYPE, "application/json")
                .header("X-Spekin-Signature-256", &signature)
                .body(body_bytes)
                .send()
                .await
        {
            dispatched = true;
            delivery_status = Some(resp.status().as_u16());
        }
    }

    Ok(Json(DeployWebhookResponse {
        link_id: params.id,
        tag,
        commit,
        signature,
        algorithm: "HMAC-SHA256",
        dispatched,
        delivery_status,
    }))
}

/// Check the live site once, now, because the owner asked (the Live tab opened, or a re-check):
/// one request to the stored address, no redirect followed, no background timer anywhere. The
/// result is stored on the record and returned. A blank address is `not_set` and requests nothing.
pub(crate) async fn live_check(
    State(s): State<AppState>,
    PathParam(params): PathParam<IdPath>,
) -> Result<Json<LinkedHosting>, ServerError> {
    let store = registry(&s)?;
    let mut link = load(&store, &params.id)?;
    let url = link.hosting.url.trim().to_string();
    let (status, response_ms) = match site_status_without_check(&url) {
        Some(status) => (status, 0),
        None => {
            if !(url.starts_with("http://") || url.starts_with("https://")) {
                return Err(ServerError::bad_request(
                    "invalid_site_address",
                    format!("`{url}` is not an http or https address"),
                ));
            }
            probe_site(&url).await
        }
    };
    link.hosting.status = status.to_string();
    link.hosting.response_ms = response_ms;
    link.hosting.last_checked = httpdate::fmt_http_date(SystemTime::now());
    link.updated_at = unix_now();
    save(&store, &link)?;
    Ok(Json(link.hosting))
}

/// Point a link at its folder's new location, chosen by the owner (D-3: never a disk search).
/// Only a folder of the same repository is accepted. The link keeps its id, stage, hosting,
/// stage summaries, audit and creation time; the files, task lists and detected hosting facts are
/// read fresh from the new place, the same way a refresh reads them.
pub(crate) async fn relink(
    State(s): State<AppState>,
    PathParam(params): PathParam<IdPath>,
    body: Json<RelinkRequest>,
) -> Result<Json<LinkDetail>, ServerError> {
    let store = registry(&s)?;
    let mut link = load(&store, &params.id)?;
    let path = body.0.path;
    let folder = PathBuf::from(path.trim());
    if !folder.is_dir() {
        return Err(ServerError::unprocessable(
            "folder_not_found",
            format!("`{path}` is not a folder on this computer"),
        ));
    }
    let folder = folder.canonicalize().map_err(|_| {
        ServerError::unprocessable("folder_not_found", format!("`{path}` cannot be read"))
    })?;
    check_allowed_root(&s, &folder)?;
    let new_path = folder.to_string_lossy().into_owned();
    let others = store.list::<LinkedProject>().map_err(map_store_error)?;
    if let Some(other) = others
        .iter()
        .find(|other| other.id != link.id && other.path == new_path)
    {
        return Err(ServerError::conflict(
            "path_already_linked",
            format!("`{new_path}` is already linked as `{}`", other.id),
        ));
    }
    let found = repo_roots(&folder).await;
    same_repository(&link.repo_roots, &found)
        .map_err(|(code, reason)| ServerError::conflict(code, reason))?;

    let (stages, tasks, hosting) = inspect(&folder);
    link.path = new_path;
    link.stages = merge_summaries(stages, &link.stages);
    link.tasks = tasks;
    link.hosting = refresh_hosting(hosting, &link.hosting);
    link.repo_roots = roots_after_relink(&link.repo_roots, &found);
    move_to_deploy_on_release(
        &mut link,
        git_releases(&folder).await.first(),
        unix_now_u64(),
    );
    link.updated_at = unix_now();
    save(&store, &link)?;
    let git = Some(git_status(&folder).await);
    Ok(Json(LinkDetail {
        entry: LinkedEntry {
            link,
            present: true,
        },
        git,
    }))
}

/// The ids of the repository's root commits, sorted; empty when the folder is not a repository
/// or has no commits. This is how a link knows which repository it is when its folder has gone.
async fn repo_roots(folder: &Path) -> Vec<String> {
    let mut roots: Vec<String> = match run(folder, &["rev-list", "--max-parents=0", "HEAD"]).await {
        Ok(out) if out.success() => out
            .text
            .lines()
            .map(|l| l.trim().to_string())
            .filter(|l| !l.is_empty())
            .collect(),
        _ => Vec::new(),
    };
    roots.sort();
    roots
}

/// Record which repository the folder holds, when it holds one; returns whether that changed.
async fn learn_repository(link: &mut LinkedProject, folder: &Path) -> bool {
    let roots = repo_roots(folder).await;
    if roots.is_empty() || roots == link.repo_roots {
        return false;
    }
    link.repo_roots = roots;
    true
}

/// The status summary of the Deployed view in one read: site status (with the override flag),
/// latest release, last push and uncommitted changes. A folder that has gone still answers, with
/// its git fields `null`, so the view can show the folder banner beside what the record knows.
pub(crate) async fn summary(
    State(s): State<AppState>,
    PathParam(params): PathParam<IdPath>,
) -> Result<Json<LinkSummary>, ServerError> {
    let store = registry(&s)?;
    let link = load(&store, &params.id)?;
    let folder = PathBuf::from(&link.path);
    if !folder.is_dir() {
        return Ok(Json(link_summary(&link, false, None, None, None)));
    }
    let status = git_status(&folder).await;
    if !status.is_repo {
        return Ok(Json(link_summary(&link, true, None, None, None)));
    }
    let latest = git_releases(&folder).await.into_iter().next();
    let uncommitted = i64::try_from(status.files.len()).unwrap_or(i64::MAX);
    Ok(Json(link_summary(
        &link,
        true,
        latest,
        last_push(&folder).await,
        Some(uncommitted),
    )))
}

/// "Last push" (owner, 12 Dec 2026): the commit time of the newest commit on the upstream
/// (remote-tracking) branch; `None` without an upstream.
async fn last_push(folder: &Path) -> Option<i64> {
    match run(folder, &["log", "-1", "--format=%ct", "@{upstream}", "--"]).await {
        Ok(out) if out.success() => out.text.trim().parse().ok(),
        _ => None,
    }
}

/// The owner overrides the site status by hand; it stays, marked as an override, until cleared.
pub(crate) async fn set_override(
    State(s): State<AppState>,
    PathParam(params): PathParam<IdPath>,
    body: Json<SiteOverrideRequest>,
) -> Result<Json<SiteStatusView>, ServerError> {
    let store = registry(&s)?;
    let mut link = load(&store, &params.id)?;
    set_site_override(&mut link.hosting, body.0.status.trim())
        .map_err(|reason| ServerError::bad_request("invalid_site_status", reason))?;
    link.updated_at = unix_now();
    save(&store, &link)?;
    Ok(Json(effective_site_status(&link.hosting)))
}

/// The owner clears the override; the last measured status shows again.
pub(crate) async fn clear_override(
    State(s): State<AppState>,
    PathParam(params): PathParam<IdPath>,
) -> Result<Json<SiteStatusView>, ServerError> {
    let store = registry(&s)?;
    let mut link = load(&store, &params.id)?;
    clear_site_override(&mut link.hosting);
    link.updated_at = unix_now();
    save(&store, &link)?;
    Ok(Json(effective_site_status(&link.hosting)))
}

/// One request to the site; the status it means and how long the answer took (0 for none).
async fn probe_site(url: &str) -> (&'static str, i64) {
    let client = match reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(LIVE_TIMEOUT)
        .build()
    {
        Ok(client) => client,
        Err(_) => return (SITE_DOWN, 0),
    };
    let started = std::time::Instant::now();
    match client.get(url).send().await {
        Ok(resp) => {
            let elapsed = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
            (
                classify_site(Some(resp.status().as_u16()), elapsed),
                i64::try_from(elapsed).unwrap_or(i64::MAX),
            )
        }
        Err(_) => (classify_site(None, 0), 0),
    }
}

/// One NUL-separated line per tag: name, object type, peeled commit (annotated tags), own object
/// (lightweight tags), creator date and, for an annotated tag, its message. Each record ends with
/// an ASCII record separator so a multi-line message cannot split it.
const TAG_FORMAT: &str = "%(refname:strip=2)%00%(objecttype)%00%(*objectname)%00%(objectname)%00%(creatordate:unix)%00%(contents)%1e";

/// The release tags of a folder, through its own git; empty when it is not a repository or git
/// cannot list them.
async fn git_releases(folder: &Path) -> Vec<LinkedRelease> {
    let out = match run(
        folder,
        &[
            "for-each-ref",
            "refs/tags",
            &format!("--format={TAG_FORMAT}"),
        ],
    )
    .await
    {
        Ok(out) if out.success() => out.text,
        _ => return Vec::new(),
    };
    let tags = out
        .split('\u{1e}')
        .filter_map(|record| {
            let record = record.trim_start_matches('\n');
            let mut fields = record.splitn(6, '\0');
            let name = fields.next()?.to_string();
            let kind = fields.next()?;
            let peeled = fields.next()?;
            let own = fields.next()?;
            let date = fields.next()?.trim().parse().unwrap_or(0);
            let contents = fields.next().unwrap_or_default();
            if name.is_empty() {
                return None;
            }
            let annotated = kind == "tag";
            Some(LinkedRelease {
                tag: name,
                commit: if annotated { peeled } else { own }.to_string(),
                date,
                notes: if annotated {
                    contents.trim_end().to_string()
                } else {
                    String::new()
                },
            })
        })
        .collect();
    releases_from_tags(tags)
}

/// The folder a record points at, established as still a folder on this computer.
/// How long the folder dialog may stay open before it is closed for the person.
const PICK_TIMEOUT: Duration = Duration::from_secs(300);
/// One folder dialog at a time: a second ask while one is open is refused, not queued.
static PICKING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// The names the Link a folder dialog offers for a folder, best first (owner, 12 Dec 2026):
/// `package.json`, `Cargo.toml`, the git remote, then the folder's own name. Read only.
pub(crate) async fn suggest_name(
    Query(query): Query<ContentQuery>,
) -> Result<Json<NameSuggestion>, ServerError> {
    let path = query.path.trim().to_string();
    let folder = PathBuf::from(&path);
    // A path still being typed is not an error (audit F-25: every keystroke logged a 422 in the console):
    // it has no suggestions. Link itself still refuses a path that is not a folder.
    if path.is_empty() || !folder.is_absolute() || !folder.is_dir() {
        return Ok(Json(NameSuggestion {
            path,
            candidates: Vec::new(),
        }));
    }
    let text = |name: &str| {
        let (bytes, _, binary) = read_limited(&folder.join(name));
        (!bytes.is_empty() && !binary).then(|| String::from_utf8_lossy(&bytes).into_owned())
    };
    let package_json = text("package.json");
    let cargo_toml = text("Cargo.toml");
    let remote = if folder.join(".git").exists() {
        let origin = git_line(&folder, &["remote", "get-url", "origin"]).await;
        if origin.is_empty() {
            let first = git_line(&folder, &["remote"]).await;
            match first.lines().next() {
                Some(name) if !name.trim().is_empty() => {
                    git_line(&folder, &["remote", "get-url", name.trim()]).await
                }
                _ => String::new(),
            }
        } else {
            origin
        }
    } else {
        String::new()
    };
    let folder_name = folder
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    Ok(Json(NameSuggestion {
        path,
        candidates: name_candidates(
            &folder_name,
            package_json.as_deref(),
            cargo_toml.as_deref(),
            Some(remote.as_str()).filter(|r| !r.is_empty()),
        ),
    }))
}

/// The program that shows the folder dialog. `SPEKIN_FOLDER_PICKER=off` turns the dialog off;
/// another value names a program to run instead (tests use a stub that prints a path).
fn picker_program() -> Result<Option<PathBuf>, String> {
    match std::env::var("SPEKIN_FOLDER_PICKER") {
        Ok(v) if v == "off" => Err("the folder dialog is turned off on this server".into()),
        Ok(v) if !v.is_empty() => Ok(Some(PathBuf::from(v))),
        _ if cfg!(target_os = "macos") => {
            if Path::new("/usr/bin/osascript").exists() {
                Ok(None)
            } else {
                Err("this Mac has no /usr/bin/osascript".into())
            }
        }
        _ => Err("the folder dialog needs Spekin to run on a Mac".into()),
    }
}

/// Whether this server can open a folder dialog. The dialog opens on the computer that runs
/// Spekin, so it only helps a browser on that same computer; the page says so.
pub(crate) async fn picker() -> Json<FolderPicker> {
    Json(match picker_program() {
        Ok(_) => FolderPicker {
            available: true,
            reason: String::new(),
        },
        Err(reason) => FolderPicker {
            available: false,
            reason,
        },
    })
}

/// Open the computer's own folder dialog (macOS "choose folder") and answer with the chosen
/// folder's absolute path. A browser cannot read a full local path from a file picker, so the
/// server asks the operating system instead. Closing the dialog answers `cancelled`.
pub(crate) async fn pick() -> Result<Json<FolderPick>, ServerError> {
    let program = picker_program().map_err(|reason| {
        ServerError::new(StatusCode::NOT_IMPLEMENTED, "picker_unavailable", reason)
    })?;
    let Ok(_one) = PICKING.try_lock() else {
        return Err(ServerError::new(
            StatusCode::CONFLICT,
            "picker_busy",
            "a folder dialog is already open on the computer that runs Spekin",
        ));
    };
    let mut command = match program {
        Some(stub) => Command::new(stub),
        None => {
            let mut c = Command::new("/usr/bin/osascript");
            c.args([
                "-e",
                "activate",
                "-e",
                "POSIX path of (choose folder with prompt \"Choose the folder to link in Spekin\")",
            ]);
            c
        }
    };
    command.kill_on_drop(true);
    let output = timeout(PICK_TIMEOUT, command.output())
        .await
        .map_err(|_| {
            ServerError::new(
                StatusCode::GATEWAY_TIMEOUT,
                "picker_timeout",
                "nobody chose a folder within 5 minutes; the dialog was closed",
            )
        })?
        .map_err(|e| {
            ServerError::new(
                StatusCode::NOT_IMPLEMENTED,
                "picker_unavailable",
                format!("could not open the folder dialog: {e}"),
            )
        })?;
    let chosen = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if !output.status.success() || chosen.is_empty() {
        // osascript exits 1 with "User canceled. (-128)" when the dialog is closed.
        return Ok(Json(FolderPick {
            path: String::new(),
            cancelled: true,
        }));
    }
    let trimmed = if chosen.len() > 1 {
        chosen.trim_end_matches('/').to_string()
    } else {
        chosen
    };
    Ok(Json(FolderPick {
        path: trimmed,
        cancelled: false,
    }))
}

pub(crate) fn folder_for_stage_chat(
    s: &AppState,
    id: &str,
) -> Result<Option<PathBuf>, ServerError> {
    let store = registry(s)?;
    let Some(link) = store.get::<LinkedProject>(id).map_err(map_store_error)? else {
        return Ok(None);
    };
    let folder = PathBuf::from(&link.path);
    if !folder.is_dir() {
        return Err(ServerError::new(
            StatusCode::CONFLICT,
            "folder_not_found",
            format!("the folder `{}` is no longer on this computer", link.path),
        ));
    }
    let canonical = folder.canonicalize().unwrap_or(folder);
    check_allowed_root(s, &canonical)?;
    Ok(Some(canonical))
}

pub(crate) fn folder_of(s: &AppState, id: &str) -> Result<PathBuf, ServerError> {
    folder_for_stage_chat(s, id)?
        .ok_or_else(|| ServerError::not_found("link_not_found", format!("no link called `{id}`")))
}

/// Check that a linked folder record exists (even if its folder on disk is currently missing).
pub(crate) fn ensure_link_exists(s: &AppState, id: &str) -> Result<(), ServerError> {
    let store = registry(s)?;
    load(&store, id)?;
    Ok(())
}

/// One record, or a 404.
fn load(store: &DocStore, id: &str) -> Result<LinkedProject, ServerError> {
    match store.get::<LinkedProject>(id).map_err(map_store_error)? {
        Some(link) => Ok(link),
        None => Err(ServerError::not_found(
            "link_not_found",
            format!("no link called `{id}`"),
        )),
    }
}

/// Folders a scan never enters besides [`IGNORE_DIRS`]: agent worktree copies and tool caches,
/// which hold full copies of the project (audit F-09: Milestonium's `.claude/worktrees`).
const AGENT_DIRS: [&str; 3] = [".claude", ".crafts-src", ".worktrees"];

fn has_agent_dir(rel_path: &str) -> bool {
    rel_path.split('/').any(|seg| AGENT_DIRS.contains(&seg))
}

/// Drops any stored stage file or task path under [`AGENT_DIRS`] (healing records written before
/// 2a4466c). Returns true when anything was removed.
fn prune_agent_paths(link: &mut LinkedProject) -> bool {
    let mut removed = false;
    for stage in &mut link.stages {
        let before = stage.files.len();
        stage.files.retain(|p| !has_agent_dir(p));
        if stage.files.len() != before {
            removed = true;
        }
    }
    let before = link.tasks.len();
    link.tasks.retain(|t| !has_agent_dir(&t.path));
    if link.tasks.len() != before {
        removed = true;
    }
    removed
}
/// A walk never enters more than this many folders.
const SCAN_MAX_DIRS: usize = 5_000;
/// How long a scanned file list is reused before the folder is walked again.
const SCAN_TTL: Duration = Duration::from_secs(30);

type Scanned = (Vec<String>, bool);

fn scan_cache()
-> &'static std::sync::Mutex<std::collections::HashMap<PathBuf, (std::time::Instant, Scanned)>> {
    static CACHE: std::sync::OnceLock<
        std::sync::Mutex<std::collections::HashMap<PathBuf, (std::time::Instant, Scanned)>>,
    > = std::sync::OnceLock::new();
    CACHE.get_or_init(Default::default)
}

/// The folder's file list, reused for [`SCAN_TTL`] (audit F-09: the list was walked on every request).
fn scan_cached(folder: &Path) -> Scanned {
    if let Ok(cache) = scan_cache().lock()
        && let Some((at, scanned)) = cache.get(folder)
        && at.elapsed() < SCAN_TTL
    {
        return scanned.clone();
    }
    scan(folder)
}

/// A folder inside the linked one that is its own checkout: a git worktree or submodule keeps a
/// `.git` file, not a folder.
fn is_nested_checkout(dir: &Path) -> bool {
    dir.join(".git").is_file()
}

/// Walk the folder as git sees it: `.gitignore` (and `.git/info/exclude`) honoured, built folders,
/// agent worktree copies and nested checkouts skipped, with hard caps so a huge folder cannot hang
/// the page. Paths are always relative to the folder, sorted, and never escape it. The answer
/// refreshes the cache.
fn scan(folder: &Path) -> Scanned {
    let root = folder.to_path_buf();
    let walker = ignore::WalkBuilder::new(folder)
        .hidden(false)
        .parents(false)
        .git_global(false)
        .require_git(false)
        .follow_links(false)
        .sort_by_file_name(std::cmp::Ord::cmp)
        .filter_entry(move |entry| {
            if !entry.file_type().is_some_and(|t| t.is_dir()) || entry.path() == root {
                return true;
            }
            let name = entry.file_name().to_string_lossy();
            !IGNORE_DIRS.contains(&name.as_ref())
                && !AGENT_DIRS.contains(&name.as_ref())
                && !is_nested_checkout(entry.path())
        })
        .build();
    let mut paths = Vec::new();
    let mut truncated = false;
    let mut dirs = 0usize;
    for entry in walker.flatten() {
        if entry.file_type().is_some_and(|t| t.is_dir()) {
            dirs += 1;
            if dirs > SCAN_MAX_DIRS {
                truncated = true;
                break;
            }
            continue;
        }
        if let Ok(rel) = entry.path().strip_prefix(folder) {
            paths.push(rel.to_string_lossy().replace('\\', "/"));
            if paths.len() >= SCAN_MAX_FILES {
                truncated = true;
                break;
            }
        }
    }
    paths.sort();
    let scanned = (paths, truncated);
    if let Ok(mut cache) = scan_cache().lock() {
        cache.retain(|_, (at, _)| at.elapsed() < SCAN_TTL);
        cache.insert(
            folder.to_path_buf(),
            (std::time::Instant::now(), scanned.clone()),
        );
    }
    scanned
}

/// Read at most [`READ_MAX_BYTES`], flagging longer files and binary containers.
fn read_limited(path: &Path) -> (Vec<u8>, bool, bool) {
    use std::io::Read;
    let mut buffer = Vec::new();
    let mut file = match std::fs::File::open(path) {
        Ok(file) => file,
        Err(_) => return (Vec::new(), false, false),
    };
    let mut limited = file.by_ref().take(READ_MAX_BYTES + 1);
    let _ = limited.read_to_end(&mut buffer);
    let truncated = buffer.len() as u64 > READ_MAX_BYTES;
    if truncated {
        buffer.truncate(READ_MAX_BYTES as usize);
    }
    let binary = buffer[..8192.min(buffer.len())].contains(&0);
    (buffer, truncated, binary)
}

/// One relative path inside the folder, resolved without ever leaving it.
fn resolve_inside(folder: &Path, relative: &str) -> Option<PathBuf> {
    let mut path = folder.to_path_buf();
    for part in relative.split('/') {
        if part.is_empty() || part == "." {
            continue;
        }
        if part == ".." {
            return None;
        }
        path.push(part);
    }
    Some(path)
}

/// What the folder itself confirms: its files, per stage, plus its task lists and hosting.
fn inspect(folder: &Path) -> (Vec<LinkedStage>, Vec<LinkedTaskFile>, LinkedHosting) {
    let (paths, _truncated) = scan(folder);
    let stages = assign_stages(&paths);
    let tasks = task_files(folder, &paths);
    let hosting = detect_hosting(&hosting_files(folder, &paths));
    (stages, tasks, hosting)
}

/// The task-shaped files in the folder, with their items parsed out.
fn task_files(folder: &Path, paths: &[String]) -> Vec<LinkedTaskFile> {
    let mut files = Vec::new();
    for rel in paths.iter().filter(|r| is_task_file(r)) {
        let (bytes, _truncated, binary) =
            read_limited(&resolve_inside(folder, rel).unwrap_or_default());
        let text = if binary {
            String::new()
        } else {
            String::from_utf8_lossy(&bytes).into_owned()
        };
        files.push(LinkedTaskFile {
            path: rel.clone(),
            items: parse_task_items(rel, &text),
        });
    }
    files
}

/// The files whose contents decide hosting facts, read whichever the folder carries.
fn hosting_files(folder: &Path, paths: &[String]) -> Vec<(String, String)> {
    let mut pairs = Vec::new();
    for rel in paths.iter().filter(|r| is_detect_file(r)) {
        let (bytes, _truncated, binary) =
            read_limited(&resolve_inside(folder, rel).unwrap_or_default());
        if binary {
            continue;
        }
        pairs.push((rel.clone(), String::from_utf8_lossy(&bytes).into_owned()));
    }
    pairs
}

fn is_detect_file(rel: &str) -> bool {
    let name = rel.rsplit('/').next().unwrap_or(rel).to_lowercase();
    DETECT_FILES.contains(&name.as_str())
}

/// The first non-blank of the two: what the request said, or what the record said.
fn chosen(incoming: Option<String>, existing: &str) -> String {
    incoming
        .map(|n| n.trim().to_string())
        .filter(|n| !n.is_empty())
        .unwrap_or_else(|| existing.to_string())
}

/// Keep the summary a person wrote when a relink refreshes the file lists.
fn merge_summaries(fresh: Vec<LinkedStage>, old: &[LinkedStage]) -> Vec<LinkedStage> {
    fresh
        .into_iter()
        .map(|stage| {
            let summary = old
                .iter()
                .find(|s| s.stage == stage.stage)
                .map(|s| s.summary.clone())
                .unwrap_or_default();
            LinkedStage {
                stage: stage.stage,
                summary,
                files: stage.files,
            }
        })
        .collect()
}

/// UTC Unix seconds, the same clock the audit stamps use.
fn unix_now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| i64::try_from(d.as_secs()).unwrap_or(i64::MAX))
        .unwrap_or(i64::MAX)
}

/// The same clock as [`unix_now`], unsigned, as the audit log takes it.
fn unix_now_u64() -> u64 {
    u64::try_from(unix_now()).unwrap_or(0)
}

/// Keep a changed record, or say the store could not.
fn save(store: &DocStore, link: &LinkedProject) -> Result<(), ServerError> {
    if !store.put(&link.id, link).map_err(map_store_error)? {
        return Err(ServerError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "link_write_failed",
            "the writing side of the link store could not keep the change",
        ));
    }
    Ok(())
}

/// Run one git command in the folder's own working directory, never interactive: a command that
/// would ask for credentials fails instead of waiting for a keyboard.
pub(crate) async fn run(folder: &Path, args: &[&str]) -> Result<GitOutput, ServerError> {
    let mut command = Command::new("git");
    command
        .args(args)
        .current_dir(folder)
        .env("GIT_TERMINAL_PROMPT", "0")
        .kill_on_drop(true);
    let output = timeout(GIT_TIMEOUT, command.output())
        .await
        .map_err(|_| {
            ServerError::new(
                StatusCode::GATEWAY_TIMEOUT,
                "git_timeout",
                "git did not finish within 60s",
            )
        })?
        .map_err(|e| {
            ServerError::new(
                StatusCode::BAD_REQUEST,
                "git_could_not_run",
                format!("could not run git: {e}"),
            )
        })?;
    let mut text = String::from_utf8_lossy(&output.stdout).into_owned();
    let err = String::from_utf8_lossy(&output.stderr);
    if !err.trim().is_empty() {
        if !text.is_empty() {
            text.push('\n');
        }
        text.push_str(&err);
    }
    Ok(GitOutput {
        code: output.status.code().unwrap_or(-1),
        text: scrub(&text),
    })
}

/// Remove URL credentials before anything reaches a browser or a log.
pub(crate) fn scrub(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for token in text.split_inclusive(char::is_whitespace) {
        match token.find("://") {
            Some(scheme_end) => {
                let rest = &token[scheme_end + 3..];
                match rest.find('@') {
                    Some(at) if !rest[at..].contains('/') => {
                        out.push_str(
                            &token[..token.len() - token[scheme_end + 3..].len() + at + 1],
                        );
                        out.push_str("***@");
                    }
                    _ => out.push_str(token),
                }
            }
            None => out.push_str(token),
        }
    }
    out
}

/// What the folder's own git says: is it a repository, which branch, what changed, and the
/// state of its remote. Plain commands, plain output, no interpretation.
async fn git_status(folder: &Path) -> GitStatus {
    let is_repo = run(folder, &["rev-parse", "--is-inside-work-tree"])
        .await
        .map(|o| o.success())
        .unwrap_or(false);
    if !is_repo {
        return GitStatus {
            is_repo: false,
            branch: String::new(),
            upstream: String::new(),
            ahead: 0,
            behind: 0,
            files: Vec::new(),
            remote: String::new(),
            head: String::new(),
            last_commit: String::new(),
        };
    }
    // A failed command prints its error, never a name: a detached HEAD has no branch, and a
    // branch without an upstream has a blank upstream (the push guard relies on both).
    let branch = git_line(folder, &["symbolic-ref", "--short", "HEAD"]).await;
    let upstream = git_line(folder, &["rev-parse", "--abbrev-ref", "@{upstream}"]).await;
    let (ahead, behind) = match run(
        folder,
        &["rev-list", "--left-right", "--count", "HEAD...@{upstream}"],
    )
    .await
    {
        Ok(out) if out.success() => {
            let mut it = out.text.split_whitespace();
            let a = it.next().and_then(|v| v.parse().ok()).unwrap_or(0);
            let b = it.next().and_then(|v| v.parse().ok()).unwrap_or(0);
            (a, b)
        }
        _ => (0, 0),
    };
    let files = match run(folder, &["status", "--porcelain"]).await {
        Ok(out) if out.success() => out
            .text
            .lines()
            .filter_map(|line| {
                let (status, path) = line.split_once(' ')?;
                Some(GitFile {
                    path: path.to_string(),
                    status: status.to_string(),
                })
            })
            .collect(),
        _ => Vec::new(),
    };
    let remote_name = run(folder, &["remote"]).await.ok().and_then(|o| {
        o.text
            .lines()
            .map(|l| l.trim().to_string())
            .find(|n| !n.is_empty())
    });
    let remote = match remote_name {
        Some(name) => run(folder, &["remote", "get-url", "--push", &name])
            .await
            .map(|o| o.text.trim().to_string())
            .unwrap_or_default(),
        None => String::new(),
    };
    let head = run(folder, &["rev-parse", "HEAD"])
        .await
        .map(|o| o.text.trim().to_string())
        .unwrap_or_default();
    let last_commit = run(folder, &["log", "-1", "--pretty=format:%h %s"])
        .await
        .map(|o| o.text.trim().to_string())
        .unwrap_or_default();
    GitStatus {
        is_repo: true,
        branch,
        upstream,
        ahead,
        behind,
        files,
        remote,
        head,
        last_commit,
    }
}
