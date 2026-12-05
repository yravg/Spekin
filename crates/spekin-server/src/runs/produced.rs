//! produced_files_json and the chat artifact rows of a finished run (card OD-B13).
//!
//! What OpenDesign's daemon writes into its database about the files a successful run touched, at
//! the run's terminal chokepoint (vendor/open-design/apps/daemon/src/server.ts:12491-12545,
//! `captureChatArtifactsBeforeSuccess`), and the lineage pass after it (server.ts:12583-12593):
//!
//! 1. [`associate_run_produced_files`] writes `messages.produced_files_json`, filled only while NULL
//!    (runtimes/run-produced-files.ts:126-152).
//! 2. [`capture_run_chat_artifact_snapshots`] writes the rows of `workspace_artifacts`,
//!    `chat_artifact_snapshots`, `chat_artifact_blobs` and `message_artifacts`, and the
//!    content-addressed blob files under `<data root>/chat-artifact-blobs`
//!    (chat-artifacts/run-capture.ts, capture.ts, store.ts, blob-store.ts, quota.ts, policy.ts).
//! 3. [`freeze_chat_artifact_covers`] is `freezeAndRenderChatArtifactCovers` (chat-artifacts/cover.ts)
//!    as a plain daemon runs it, where `desktopArtifactExporter` is null: an HTML card gets no cover
//!    and nothing is written for it; a video card gets its first frame (the daemon's bundled ffmpeg,
//!    here [`ffmpeg_frame_extractor`]) stored as a thumbnail snapshot, or a failed snapshot row.
//! 4. [`set_message_artifact_html_version_ids`] fills `message_artifacts.html_version_id` backfilled
//!    (chat-artifacts/store.ts:749-769).
//!
//! Every id the daemon makes with `randomUUID` and every `Date.now()` it reads come from the
//! [`Deps`] generators, called in the daemon's order, so the golden
//! (tools/parity/produced-golden.mjs, golden/produced.json) replays row for row.
//!
//! Not ported: Motion covers (chat-artifacts/motion-cover.ts, an HTML page that declares
//! `<meta name="od-motion-output" content="video">` and a `data-poster-time`), which need an HTML
//! parser and ffmpeg's stream probe; such a page is treated here as any other HTML card.
//!
//! Ported from the OpenDesign daemon (Apache-2.0, copyright the OpenDesign authors; see NOTICE).

use std::collections::HashMap;
use std::fs;
use std::io::{self, Read as _, Write as _};
use std::os::unix::fs::MetadataExt as _;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;
use std::time::{Duration, Instant};

use regex::Regex;
use rusqlite::{Connection, OptionalExtension, ToSql, params};
use sha2::{Digest as _, Sha256};

use super::js::Js;

/// A failure the daemon would throw; the caller logs it and the run still succeeds.
pub(crate) type Failure = String;

fn sql(e: rusqlite::Error) -> Failure {
    format!("sqlite: {e}")
}

// ---------------------------------------------------------------------------------------------
// File kinds (projects.ts:1645 mimeFor, 1741 kindFor; chat-artifacts/mime.ts)
// ---------------------------------------------------------------------------------------------

/// Node's `path.extname`, lower-cased.
fn extension(name: &str) -> String {
    let base = name.rsplit('/').next().unwrap_or(name);
    match base.rfind('.') {
        Some(at) if at > 0 => base[at..].to_lowercase(),
        _ => String::new(),
    }
}

/// `mimeForArtifactPath` (projects.ts:1645 `mimeFor`, which always answers).
pub(crate) fn mime_for(name: &str) -> &'static str {
    match extension(name).as_str() {
        ".html" | ".htm" => "text/html; charset=utf-8",
        ".css" => "text/css; charset=utf-8",
        ".js" | ".mjs" | ".cjs" | ".jsx" | ".tsx" => "text/javascript; charset=utf-8",
        ".ts" => "text/typescript; charset=utf-8",
        ".py" => "text/x-python; charset=utf-8",
        ".json" => "application/json; charset=utf-8",
        ".md" => "text/markdown; charset=utf-8",
        ".txt" => "text/plain; charset=utf-8",
        ".pdf" => "application/pdf",
        ".docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        ".pptx" => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        ".xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        ".svg" => "image/svg+xml",
        ".png" => "image/png",
        ".jpg" | ".jpeg" => "image/jpeg",
        ".gif" => "image/gif",
        ".webp" => "image/webp",
        ".avif" => "image/avif",
        ".mp4" => "video/mp4",
        ".mov" => "video/quicktime",
        ".webm" => "video/webm",
        ".mp3" => "audio/mpeg",
        ".wav" => "audio/wav",
        ".m4a" => "audio/mp4",
        _ => "application/octet-stream",
    }
}

/// `kindForArtifactPath` (projects.ts:1741 `kindFor`).
pub(crate) fn kind_for(name: &str) -> &'static str {
    if name.ends_with(".sketch.json") {
        return "sketch";
    }
    match extension(name).as_str() {
        ".html" | ".htm" => "html",
        ".svg" => "sketch",
        ".png" | ".jpg" | ".jpeg" | ".gif" | ".webp" | ".avif" => {
            if name.starts_with("sketch-") {
                "sketch"
            } else {
                "image"
            }
        }
        ".mp4" | ".mov" | ".webm" => "video",
        ".mp3" | ".wav" | ".m4a" => "audio",
        ".md" | ".txt" => "text",
        ".js" | ".mjs" | ".cjs" | ".ts" | ".tsx" | ".json" | ".css" | ".py" => "code",
        ".pdf" => "pdf",
        ".docx" => "document",
        ".pptx" => "presentation",
        ".xlsx" => "spreadsheet",
        _ => "binary",
    }
}

/// `chatArtifactPolicyForKind` (policy.ts:56): only images and sketches keep their bytes.
fn captures_content(kind: &str) -> bool {
    matches!(kind, "image" | "sketch")
}

fn display_policy(kind: &str) -> &'static str {
    if captures_content(kind) {
        "immutable_snapshot"
    } else {
        "latest_with_static_preview"
    }
}

// ---------------------------------------------------------------------------------------------
// Paths and stats as Node sees them (POSIX)
// ---------------------------------------------------------------------------------------------

/// Node's `fs.Stats.mtimeMs`: `sec * 1e3 + nsec / 1e6` in doubles.
#[allow(clippy::cast_precision_loss)] // As Node computes it.
pub(crate) fn mtime_ms(meta: &fs::Metadata) -> f64 {
    meta.mtime() as f64 * 1000.0 + meta.mtime_nsec() as f64 / 1e6
}

/// Node's `path.resolve` of one path: made absolute from the working directory, `.` and `..`
/// folded, no trailing slash.
fn resolve(path: &str) -> String {
    let joined = if path.starts_with('/') {
        path.to_owned()
    } else {
        let cwd = std::env::current_dir().unwrap_or_default();
        format!("{}/{path}", cwd.to_string_lossy())
    };
    let mut parts: Vec<&str> = Vec::new();
    for part in joined.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            p => parts.push(p),
        }
    }
    format!("/{}", parts.join("/"))
}

/// The project-relative, forward-slash key of a path strictly inside the root, or `None`
/// (`projectRelativeKey`, run-produced-files.ts:83; `projectRelativePath`, run-capture.ts:335):
/// `path.relative` refused when empty, `..` or above the root.
fn project_relative(root: &str, path: &str) -> Option<String> {
    let root = resolve(root);
    let path = resolve(path);
    let prefix = if root == "/" {
        "/".to_owned()
    } else {
        format!("{root}/")
    };
    path.strip_prefix(&prefix)
        .filter(|rest| !rest.is_empty())
        .map(str::to_owned)
}

// ---------------------------------------------------------------------------------------------
// 1. produced_files_json (runtimes/run-produced-files.ts)
// ---------------------------------------------------------------------------------------------

/// `DEFAULT_MAX_FILES` (run-produced-files.ts:73) and `DEFAULT_MAX_REFS` (run-capture.ts:79).
pub(crate) const DEFAULT_MAX_FILES: usize = 64;

/// One entry of `produced_files_json` (`RunProducedFile`, run-produced-files.ts:47).
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct ProducedFile {
    pub(crate) name: String,
    pub(crate) local_path: String,
    pub(crate) size: u64,
    pub(crate) mtime: f64,
    pub(crate) kind: &'static str,
    pub(crate) mime: &'static str,
}

impl ProducedFile {
    /// The entry as `JSON.stringify` writes it.
    #[allow(clippy::cast_precision_loss)] // A file size, as JavaScript holds it.
    pub(crate) fn to_js(&self) -> Js {
        Js::obj()
            .with("name", self.name.as_str())
            .with("path", self.name.as_str())
            .with("localPath", self.local_path.as_str())
            .with("type", "file")
            .with("size", self.size as f64)
            .with("mtime", self.mtime)
            .with("kind", self.kind)
            .with("mime", self.mime)
    }
}

/// `AssociateRunProducedFilesOutcome` (run-produced-files.ts:67).
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum ProducedOutcome {
    /// `reason` is `no-paths`, `unreadable` or `client-owned`.
    NotWritten(&'static str),
    Written(Vec<ProducedFile>),
}

impl ProducedOutcome {
    #[cfg_attr(not(test), allow(dead_code))] // Read by the golden test; not wired yet.
    pub(crate) fn to_js(&self) -> Js {
        match self {
            ProducedOutcome::NotWritten(reason) => {
                Js::obj().with("written", false).with("reason", *reason)
            }
            ProducedOutcome::Written(files) => Js::obj().with("written", true).with(
                "files",
                Js::Arr(files.iter().map(ProducedFile::to_js).collect()),
            ),
        }
    }
}

/// `describeTouchedFile` (run-produced-files.ts:94-118): a regular file inside the root, as it is
/// now (`stat` follows links), or `None`.
fn describe_touched_file(root: &str, absolute: &str) -> Option<ProducedFile> {
    let rel = project_relative(root, absolute)?;
    let meta = fs::metadata(absolute).ok()?;
    if !meta.is_file() {
        return None;
    }
    Some(ProducedFile {
        kind: kind_for(&rel),
        mime: mime_for(&rel),
        local_path: resolve(absolute),
        size: meta.len(),
        mtime: mtime_ms(&meta),
        name: rel,
    })
}

/// `associateRunProducedFiles` (run-produced-files.ts:126-152): describe the first `max_files`
/// (default 64) touched paths, drop what is outside the project, gone or not a file, sort newest
/// first (ties keep their order), and write the list into `messages.produced_files_json` only
/// while that is NULL. Duplicated paths stay duplicated, as in the daemon.
pub(crate) fn associate_run_produced_files(
    db: &Connection,
    message_id: &str,
    project_root: &Path,
    touched_paths: &[String],
    max_files: Option<usize>,
) -> Result<ProducedOutcome, Failure> {
    if touched_paths.is_empty() {
        return Ok(ProducedOutcome::NotWritten("no-paths"));
    }
    let root = project_root.to_string_lossy();
    let mut files: Vec<ProducedFile> = touched_paths
        .iter()
        .take(max_files.unwrap_or(DEFAULT_MAX_FILES))
        .filter_map(|absolute| describe_touched_file(&root, absolute))
        .collect();
    files.sort_by(|a, b| {
        b.mtime
            .partial_cmp(&a.mtime)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    if files.is_empty() {
        return Ok(ProducedOutcome::NotWritten("unreadable"));
    }
    let json = Js::Arr(files.iter().map(ProducedFile::to_js).collect()).stringify();
    let changes = db
        .execute(
            "UPDATE messages
          SET produced_files_json = ?
        WHERE id = ? AND produced_files_json IS NULL",
            params![json, message_id],
        )
        .map_err(sql)?;
    if changes == 0 {
        return Ok(ProducedOutcome::NotWritten("client-owned"));
    }
    Ok(ProducedOutcome::Written(files))
}

// ---------------------------------------------------------------------------------------------
// Dependencies: database, blob root, budget, ids, clock (capture.ts:35 ChatArtifactCaptureDeps)
// ---------------------------------------------------------------------------------------------

/// The blob root's folder under the daemon data root (blob-store.ts:22): the daemon's
/// `CHAT_ARTIFACT_BLOBS` is `createChatArtifactBlobStore({ dataDir: RUNTIME_DATA_DIR })`
/// (server.ts:1465), rooted at `<RUNTIME_DATA_DIR>/chat-artifact-blobs`.
pub(crate) const BLOB_ROOT_DIRNAME: &str = "chat-artifact-blobs";

/// `<data_dir>/chat-artifact-blobs`.
pub(crate) fn blob_root(data_dir: &Path) -> PathBuf {
    data_dir.join(BLOB_ROOT_DIRNAME)
}

/// `ChatArtifactQuota` (quota.ts:9-27), in bytes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Quota {
    pub(crate) per_blob_max_bytes: u64,
    pub(crate) thumbnail_max_bytes: u64,
    pub(crate) project_max_bytes: u64,
    pub(crate) total_max_bytes: u64,
}

const MIB: u64 = 1024 * 1024;

impl Quota {
    /// `DEFAULT_CHAT_ARTIFACT_QUOTA` (quota.ts:22).
    pub(crate) const DEFAULT: Quota = Quota {
        per_blob_max_bytes: 64 * MIB,
        thumbnail_max_bytes: 8 * MIB,
        project_max_bytes: 2048 * MIB,
        total_max_bytes: 8192 * MIB,
    };

    /// `resolveChatArtifactQuota(process.env)` (quota.ts:39-62): `OD_CHAT_ARTIFACT_BLOB_MAX_BYTES`,
    /// `..._THUMBNAIL_MAX_BYTES`, `..._PROJECT_MAX_BYTES`, `..._TOTAL_MAX_BYTES`, each read as
    /// `parseInt` and kept only when positive.
    pub(crate) fn from_env(get: impl Fn(&str) -> Option<String>) -> Quota {
        let read = |key: &str, fallback: u64| {
            get(key)
                .and_then(|raw| positive_int(&raw))
                .unwrap_or(fallback)
        };
        Quota {
            per_blob_max_bytes: read(
                "OD_CHAT_ARTIFACT_BLOB_MAX_BYTES",
                Self::DEFAULT.per_blob_max_bytes,
            ),
            thumbnail_max_bytes: read(
                "OD_CHAT_ARTIFACT_THUMBNAIL_MAX_BYTES",
                Self::DEFAULT.thumbnail_max_bytes,
            ),
            project_max_bytes: read(
                "OD_CHAT_ARTIFACT_PROJECT_MAX_BYTES",
                Self::DEFAULT.project_max_bytes,
            ),
            total_max_bytes: read(
                "OD_CHAT_ARTIFACT_TOTAL_MAX_BYTES",
                Self::DEFAULT.total_max_bytes,
            ),
        }
    }
}

/// `Number.parseInt(raw.trim(), 10)` when finite and above zero (quota.ts:29). Past 2^53
/// JavaScript rounds; such a budget is not a real one.
fn positive_int(raw: &str) -> Option<u64> {
    let t = raw.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}');
    let (negative, digits) = match t.as_bytes().first() {
        Some(b'-') => (true, &t[1..]),
        Some(b'+') => (false, &t[1..]),
        _ => (false, t),
    };
    let end = digits
        .find(|c: char| !c.is_ascii_digit())
        .unwrap_or(digits.len());
    let n: u64 = digits[..end].parse().ok()?;
    (!negative && n > 0).then_some(n)
}

/// What the capture passes need (`ChatArtifactCaptureDeps`, capture.ts:35, plus the
/// `randomUUID` and `Date.now` the daemon calls inline).
pub(crate) struct Deps<'a> {
    pub(crate) db: &'a Connection,
    /// The blob root itself ([`blob_root`]).
    pub(crate) blob_root: &'a Path,
    pub(crate) quota: Quota,
    /// `randomUUID()`: workspace artifact ids, snapshot ids, temp keys (`tmp/<id>.part`) and ref ids.
    pub(crate) ids: &'a mut dyn FnMut() -> String,
    /// `Date.now()`.
    pub(crate) now: &'a mut dyn FnMut() -> i64,
}

// ---------------------------------------------------------------------------------------------
// Store (chat-artifacts/store.ts)
// ---------------------------------------------------------------------------------------------

/// A `message_artifacts` row (`MessageArtifactRow`, store.ts:59).
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct MessageArtifactRow {
    pub(crate) id: String,
    pub(crate) message_id: String,
    pub(crate) ordinal: i64,
    pub(crate) snapshot_id: Option<String>,
    pub(crate) workspace_artifact_id: Option<String>,
    pub(crate) display_policy: String,
    pub(crate) label_at_capture: String,
    pub(crate) kind: String,
    pub(crate) html_version_id: Option<String>,
    pub(crate) created_at: i64,
}

impl MessageArtifactRow {
    /// The row as better-sqlite3 hands it to the daemon (`MESSAGE_ARTIFACT_COLS`, store.ts:118).
    #[cfg_attr(not(test), allow(dead_code))] // Read by the golden test; not wired yet.
    pub(crate) fn to_js(&self) -> Js {
        Js::obj()
            .with("id", self.id.as_str())
            .with("messageId", self.message_id.as_str())
            .with("ordinal", self.ordinal)
            .with("snapshotId", self.snapshot_id.clone())
            .with("workspaceArtifactId", self.workspace_artifact_id.clone())
            .with("displayPolicy", self.display_policy.as_str())
            .with("labelAtCapture", self.label_at_capture.as_str())
            .with("kind", self.kind.as_str())
            .with("htmlVersionId", self.html_version_id.clone())
            .with("createdAt", self.created_at)
    }

    fn from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<MessageArtifactRow> {
        Ok(MessageArtifactRow {
            id: row.get(0)?,
            message_id: row.get(1)?,
            ordinal: row.get(2)?,
            snapshot_id: row.get(3)?,
            workspace_artifact_id: row.get(4)?,
            display_policy: row.get(5)?,
            label_at_capture: row.get(6)?,
            kind: row.get(7)?,
            html_version_id: row.get(8)?,
            created_at: row.get(9)?,
        })
    }
}

const MESSAGE_ARTIFACT_COLS: &str = "id, message_id, ordinal, snapshot_id, workspace_artifact_id, display_policy, label_at_capture, kind, html_version_id, created_at";

/// `listMessageArtifactRows` (store.ts:691).
fn list_message_artifact_rows(
    db: &Connection,
    message_id: &str,
) -> Result<Vec<MessageArtifactRow>, Failure> {
    let mut stmt = db
        .prepare(&format!(
            "SELECT {MESSAGE_ARTIFACT_COLS} FROM message_artifacts WHERE message_id = ? ORDER BY ordinal ASC"
        ))
        .map_err(sql)?;
    let rows = stmt
        .query_map([message_id], MessageArtifactRow::from_row)
        .map_err(sql)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(sql)?;
    Ok(rows)
}

/// `getMessageArtifactRowById` (store.ts:728).
fn message_artifact_row(db: &Connection, id: &str) -> Result<Option<MessageArtifactRow>, Failure> {
    db.query_row(
        &format!("SELECT {MESSAGE_ARTIFACT_COLS} FROM message_artifacts WHERE id = ?"),
        [id],
        MessageArtifactRow::from_row,
    )
    .optional()
    .map_err(sql)
}

/// What `ensureWorkspaceArtifactForPath` is told (`EnsureWorkspaceArtifactInput`, store.ts:318).
#[derive(Default)]
struct Ensure<'a> {
    mime: Option<&'a str>,
    digest: Option<&'a str>,
    size: Option<u64>,
    mtime: Option<f64>,
    /// `None`: the function reads the clock itself.
    now: Option<i64>,
}

/// `assertCommentFileNotPending(db, projectId, { sourceFileId })`
/// (collab/comment-file-retirements.ts:20-39): a live identity a managed comment-file deletion
/// may still own is never reused. The daemon parses every row of the project and sorts them by
/// `fact.sourceFilePath` (which throws past the first row when that is not a string), then refuses
/// a row whose `sourceFileId` is this id or which has no `sourceFilePath` at all.
fn assert_comment_file_not_pending(
    db: &Connection,
    project_id: &str,
    source_file_id: &str,
) -> Result<(), Failure> {
    let mut stmt = db
        .prepare(
            "SELECT workspace_id, creator_member_id, fact_json, committed
    FROM comment_file_retirements WHERE project_id = ?",
        )
        .map_err(sql)?;
    let facts = stmt
        .query_map([project_id], |row| row.get::<_, String>(2))
        .map_err(sql)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(sql)?;
    let mut parsed = Vec::with_capacity(facts.len());
    for text in &facts {
        let fact = Js::parse(text).ok_or("COMMENT_FILE_RETIREMENT_PENDING")?;
        if matches!(fact, Js::Null) {
            return Err("COMMENT_FILE_RETIREMENT_PENDING (null fact)".into());
        }
        parsed.push(fact);
    }
    if parsed.len() > 1
        && parsed[1..]
            .iter()
            .any(|fact| fact.get("sourceFilePath").and_then(Js::as_str).is_none())
    {
        return Err("comment file retirement without a sourceFilePath".into());
    }
    let pending = parsed.iter().any(|fact| {
        fact.get("sourceFileId").and_then(Js::as_str) == Some(source_file_id)
            || fact.get("sourceFilePath").is_none()
    });
    if pending {
        return Err("COMMENT_FILE_RETIREMENT_PENDING".into());
    }
    Ok(())
}

/// `ensureWorkspaceArtifactForPath` (store.ts:335-385): the live identity at a project path,
/// advanced with whatever is given, or a new one. Returns its id.
fn ensure_workspace_artifact(
    deps: &mut Deps<'_>,
    project_id: &str,
    path: &str,
    kind: &str,
    input: &Ensure<'_>,
) -> Result<String, Failure> {
    let now = match input.now {
        Some(now) => now,
        None => (deps.now)(),
    };
    let existing: Option<String> = deps
        .db
        .query_row(
            "SELECT id FROM workspace_artifacts
        WHERE project_id = ? AND current_path = ? AND deleted_at IS NULL",
            params![project_id, path],
            |row| row.get(0),
        )
        .optional()
        .map_err(sql)?;
    let size = input.size.map(|s| i64::try_from(s).unwrap_or(i64::MAX));
    if let Some(id) = existing {
        assert_comment_file_not_pending(deps.db, project_id, &id)?;
        deps.db
            .execute(
                "UPDATE workspace_artifacts
          SET kind = ?, mime = COALESCE(?, mime),
              current_digest = COALESCE(?, current_digest),
              current_size = COALESCE(?, current_size),
              current_mtime = COALESCE(?, current_mtime),
              updated_at = ?
        WHERE id = ?",
                params![kind, input.mime, input.digest, size, input.mtime, now, id],
            )
            .map_err(sql)?;
        return Ok(id);
    }
    let id = (deps.ids)();
    deps.db
        .execute(
            "INSERT INTO workspace_artifacts
       (id, project_id, current_path, kind, mime, current_digest,
        current_size, current_mtime, created_at, updated_at, deleted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)",
            params![
                id,
                project_id,
                path,
                kind,
                input.mime,
                input.digest,
                size,
                input.mtime,
                now,
                now
            ],
        )
        .map_err(sql)?;
    Ok(id)
}

/// `SnapshotIntentInput` (store.ts:524).
struct Intent<'a> {
    id: &'a str,
    project_id: &'a str,
    workspace_artifact_id: Option<&'a str>,
    source_path: &'a str,
    kind: &'a str,
    mime: Option<&'a str>,
    run_id: Option<&'a str>,
    expected_size: Option<u64>,
    expected_mtime: Option<f64>,
    expected_digest: Option<&'a str>,
    temp_key: Option<&'a str>,
    now: i64,
}

/// `insertSnapshotIntent` (store.ts:540-572): the pending row, written before any bytes;
/// `source_size`/`source_mtime` start as the expectation.
fn insert_snapshot_intent(db: &Connection, i: &Intent<'_>) -> Result<(), Failure> {
    let size = i
        .expected_size
        .map(|s| i64::try_from(s).unwrap_or(i64::MAX));
    let media_task_id: Option<&str> = None;
    db.execute(
        "INSERT INTO chat_artifact_snapshots
       (id, project_id, workspace_artifact_id, source_path_at_capture, kind, mime,
        content_digest, thumbnail_digest, source_size, source_mtime,
        expected_size, expected_mtime, expected_digest, temp_key,
        run_id, media_task_id, capture_state, failure_code, created_at, ready_at)
     VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', NULL, ?, NULL)",
        params![
            i.id,
            i.project_id,
            i.workspace_artifact_id,
            i.source_path,
            i.kind,
            i.mime,
            size,
            i.expected_mtime,
            size,
            i.expected_mtime,
            i.expected_digest,
            i.temp_key,
            i.run_id,
            media_task_id,
            i.now
        ],
    )
    .map_err(sql)?;
    Ok(())
}

/// `markSnapshotFailed` (store.ts:617).
fn mark_snapshot_failed(db: &Connection, id: &str, code: &str) -> Result<(), Failure> {
    db.execute(
        "UPDATE chat_artifact_snapshots
        SET capture_state = 'failed', failure_code = ?, temp_key = NULL
      WHERE id = ?",
        params![code, id],
    )
    .map_err(sql)?;
    Ok(())
}

/// `markSnapshotReady` (store.ts:594-615).
fn mark_snapshot_ready(
    db: &Connection,
    id: &str,
    content_digest: Option<&str>,
    thumbnail_digest: Option<&str>,
    source_size: Option<u64>,
    source_mtime: Option<f64>,
    now: i64,
) -> Result<(), Failure> {
    let size = source_size.map(|s| i64::try_from(s).unwrap_or(i64::MAX));
    db.execute(
        "UPDATE chat_artifact_snapshots
        SET capture_state = 'ready',
            failure_code = NULL,
            content_digest = COALESCE(?, content_digest),
            thumbnail_digest = COALESCE(?, thumbnail_digest),
            source_size = COALESCE(?, source_size),
            source_mtime = COALESCE(?, source_mtime),
            temp_key = NULL,
            ready_at = ?
      WHERE id = ?",
        params![
            content_digest,
            thumbnail_digest,
            size,
            source_mtime,
            now,
            id
        ],
    )
    .map_err(sql)?;
    Ok(())
}

/// `upsertChatArtifactBlob` (store.ts:496-516).
fn upsert_blob(
    db: &Connection,
    digest: &str,
    storage_key: &str,
    byte_size: u64,
    mime: Option<&str>,
    now: i64,
) -> Result<(), Failure> {
    db.execute(
        "INSERT INTO chat_artifact_blobs
       (digest, storage_key, byte_size, mime, created_at, last_verified_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(digest) DO UPDATE SET
       storage_key = excluded.storage_key,
       byte_size = excluded.byte_size,
       mime = COALESCE(chat_artifact_blobs.mime, excluded.mime),
       last_verified_at = excluded.last_verified_at",
        params![
            digest,
            storage_key,
            i64::try_from(byte_size).unwrap_or(i64::MAX),
            mime,
            now,
            now
        ],
    )
    .map_err(sql)?;
    Ok(())
}

/// One snapshot row's fields this port reads (`getChatArtifactSnapshot`, store.ts:574).
struct SnapshotFacts {
    id: String,
    project_id: String,
    capture_state: String,
    content_digest: Option<String>,
}

fn snapshot_facts(db: &Connection, id: &str) -> Result<Option<SnapshotFacts>, Failure> {
    db.query_row(
        "SELECT id, project_id, capture_state, content_digest FROM chat_artifact_snapshots WHERE id = ?",
        [id],
        |row| {
            Ok(SnapshotFacts {
                id: row.get(0)?,
                project_id: row.get(1)?,
                capture_state: row.get(2)?,
                content_digest: row.get(3)?,
            })
        },
    )
    .optional()
    .map_err(sql)
}

/// One message-artifact input (`MessageArtifactInput`, store.ts:643).
struct RefInput {
    snapshot_id: Option<String>,
    workspace_artifact_id: Option<String>,
    display_policy: &'static str,
    label: String,
    kind: &'static str,
    html_version_id: Option<String>,
}

/// `replaceMessageArtifacts` (store.ts:663-689): the message's refs rewritten in one transaction,
/// every row stamped with one clock reading; returns them as read back.
fn replace_message_artifacts(
    deps: &mut Deps<'_>,
    message_id: &str,
    refs: &[RefInput],
) -> Result<Vec<MessageArtifactRow>, Failure> {
    let now = (deps.now)();
    let tx = deps.db.unchecked_transaction().map_err(sql)?;
    tx.execute(
        "DELETE FROM message_artifacts WHERE message_id = ?",
        [message_id],
    )
    .map_err(sql)?;
    for (ordinal, r) in refs.iter().enumerate() {
        let id = (deps.ids)();
        tx.execute(
            "INSERT INTO message_artifacts
           (message_id, ordinal, id, snapshot_id, workspace_artifact_id,
            display_policy, label_at_capture, kind,
            html_version_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            params![
                message_id,
                i64::try_from(ordinal).unwrap_or(i64::MAX),
                id,
                r.snapshot_id,
                r.workspace_artifact_id,
                r.display_policy,
                r.label,
                r.kind,
                r.html_version_id,
                now
            ],
        )
        .map_err(sql)?;
    }
    tx.commit().map_err(sql)?;
    list_message_artifact_rows(deps.db, message_id)
}

/// `setMessageArtifactHtmlVersionIds` (store.ts:749-769): for each `(label, version id)` in order,
/// fill `html_version_id` on this message's refs with that label that have none yet; empty labels
/// or ids are passed over. Returns how many rows were filled.
pub(crate) fn set_message_artifact_html_version_ids(
    db: &Connection,
    message_id: &str,
    version_id_by_label: &[(String, String)],
) -> Result<usize, Failure> {
    if version_id_by_label.is_empty() {
        return Ok(0);
    }
    let tx = db.unchecked_transaction().map_err(sql)?;
    let mut filled = 0;
    for (label, version_id) in version_id_by_label {
        if label.is_empty() || version_id.is_empty() {
            continue;
        }
        filled += tx
            .execute(
                "UPDATE message_artifacts
        SET html_version_id = ?
      WHERE message_id = ? AND label_at_capture = ? AND html_version_id IS NULL",
                params![version_id, message_id, label],
            )
            .map_err(sql)?;
    }
    tx.commit().map_err(sql)?;
    Ok(filled)
}

// ---------------------------------------------------------------------------------------------
// Budget (quota.ts:69-97, capture.ts:425-446)
// ---------------------------------------------------------------------------------------------

fn sum(db: &Connection, query: &str, args: &[&dyn ToSql]) -> Result<u64, Failure> {
    let total: i64 = db.query_row(query, args, |row| row.get(0)).map_err(sql)?;
    Ok(u64::try_from(total).unwrap_or(0))
}

/// `projectSnapshotBytes` (quota.ts:69).
fn project_snapshot_bytes(db: &Connection, project_id: &str) -> Result<u64, Failure> {
    sum(
        db,
        "SELECT COALESCE(SUM(b.byte_size), 0) AS total
         FROM chat_artifact_blobs b
        WHERE b.digest IN (
                SELECT content_digest FROM chat_artifact_snapshots
                 WHERE project_id = ? AND capture_state = 'ready'
                   AND content_digest IS NOT NULL
                UNION
                SELECT thumbnail_digest FROM chat_artifact_snapshots
                 WHERE project_id = ? AND capture_state = 'ready'
                   AND thumbnail_digest IS NOT NULL
              )",
        &[&project_id, &project_id],
    )
}

/// `totalSnapshotBytes` (quota.ts:92).
fn total_snapshot_bytes(db: &Connection) -> Result<u64, Failure> {
    sum(
        db,
        "SELECT COALESCE(SUM(byte_size), 0) AS total FROM chat_artifact_blobs",
        &[],
    )
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Role {
    Content,
    Thumbnail,
}

/// `checkBudget` (capture.ts:425-446): the failure code to record, or `None`. A digest already
/// installed costs nothing and always passes.
fn check_budget(
    deps: &Deps<'_>,
    project_id: &str,
    byte_size: u64,
    role: Role,
    digest: Option<&str>,
) -> Result<Option<&'static str>, Failure> {
    let cap = match role {
        Role::Thumbnail => deps.quota.thumbnail_max_bytes,
        Role::Content => deps.quota.per_blob_max_bytes,
    };
    if byte_size > cap {
        return Ok(Some("too_large"));
    }
    if let Some(digest) = digest {
        let known: Option<String> = deps
            .db
            .query_row(
                "SELECT digest FROM chat_artifact_blobs WHERE digest = ?",
                [digest],
                |row| row.get(0),
            )
            .optional()
            .map_err(sql)?;
        if known.is_some() {
            return Ok(None);
        }
    }
    if project_snapshot_bytes(deps.db, project_id)? + byte_size > deps.quota.project_max_bytes {
        return Ok(Some("quota_exceeded"));
    }
    if total_snapshot_bytes(deps.db)? + byte_size > deps.quota.total_max_bytes {
        return Ok(Some("quota_exceeded"));
    }
    Ok(None)
}

// ---------------------------------------------------------------------------------------------
// Blob store (blob-store.ts)
// ---------------------------------------------------------------------------------------------

static OBJECT_KEY_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^objects/[0-9a-f]{2}/[0-9a-f]{2}/[0-9a-f]{64}$").expect("object key pattern")
});
static TEMP_KEY_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^tmp/[0-9a-f-]{36}\.part$").expect("temp key pattern"));
static DIGEST_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^sha256:[0-9a-f]{64}$").expect("digest pattern"));

fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write as _;
    bytes
        .iter()
        .fold(String::with_capacity(bytes.len() * 2), |mut out, b| {
            let _ = write!(out, "{b:02x}");
            out
        })
}

fn digest_of(bytes: &[u8]) -> String {
    format!("sha256:{}", hex(&Sha256::digest(bytes)))
}

/// `resolveStorageKey` (blob-store.ts:82-92): only a well-formed object or temp key becomes a path.
fn resolve_storage_key(root: &Path, key: &str) -> io::Result<PathBuf> {
    if !OBJECT_KEY_RE.is_match(key) && !TEMP_KEY_RE.is_match(key) {
        return Err(io::Error::other(format!(
            "invalid blob storage key: {key:?}"
        )));
    }
    Ok(root.join(key))
}

/// `storageKeyFor` (blob-store.ts:76).
fn storage_key_for(digest: &str) -> Option<String> {
    let hex = digest
        .strip_prefix("sha256:")
        .filter(|_| DIGEST_RE.is_match(digest))?;
    Some(format!("objects/{}/{}/{hex}", &hex[..2], &hex[2..4]))
}

fn ensure_parent(path: &Path) -> io::Result<()> {
    match path.parent() {
        Some(dir) => fs::create_dir_all(dir),
        None => Ok(()),
    }
}

/// `writeTempFromBytes` (blob-store.ts:94-110): exclusive create, write, sync.
fn write_temp_from_bytes(root: &Path, temp_key: &str, bytes: &[u8]) -> io::Result<()> {
    let target = resolve_storage_key(root, temp_key)?;
    ensure_parent(&target)?;
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&target)?;
    file.write_all(bytes)?;
    file.sync_all()
}

/// `writeTempFromPath` (blob-store.ts:112-126): copy while hashing; the digest and byte count.
fn write_temp_from_path(root: &Path, temp_key: &str, source: &Path) -> io::Result<(String, u64)> {
    let target = resolve_storage_key(root, temp_key)?;
    ensure_parent(&target)?;
    let mut sink = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&target)?;
    let mut input = fs::File::open(source)?;
    let mut hash = Sha256::new();
    let mut size = 0u64;
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        let n = input.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hash.update(&buf[..n]);
        sink.write_all(&buf[..n])?;
        size += n as u64;
    }
    Ok((format!("sha256:{}", hex(&hash.finalize())), size))
}

/// `discardTemp` (blob-store.ts:162-168): best effort.
fn discard_temp(root: &Path, temp_key: &str) {
    if let Ok(path) = resolve_storage_key(root, temp_key) {
        let _ = fs::remove_file(path);
    }
}

/// `installTemp` (blob-store.ts:128-160): re-hash the temp, hard-link it at its content address
/// (an existing object is the same bytes), drop the temp. Returns the storage key.
fn install_temp(root: &Path, temp_key: &str, digest: &str) -> io::Result<String> {
    let temp = resolve_storage_key(root, temp_key)?;
    let Some(storage_key) = storage_key_for(digest) else {
        discard_temp(root, temp_key);
        return Err(io::Error::other("invalid content digest"));
    };
    let actual = digest_of(&fs::read(&temp)?);
    if actual != digest {
        discard_temp(root, temp_key);
        return Err(io::Error::other(format!(
            "blob digest mismatch: temp hashed to {actual}, caller claimed {digest}"
        )));
    }
    let target = resolve_storage_key(root, &storage_key)?;
    ensure_parent(&target)?;
    if let Err(e) = fs::hard_link(&temp, &target)
        && e.kind() != io::ErrorKind::AlreadyExists
    {
        discard_temp(root, temp_key);
        return Err(e);
    }
    discard_temp(root, temp_key);
    Ok(storage_key)
}

// ---------------------------------------------------------------------------------------------
// Capture (chat-artifacts/capture.ts)
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum State {
    Ready,
    Failed,
    Skipped,
}

/// `ChatArtifactCaptureResult` (capture.ts:76).
struct Captured {
    snapshot_id: String,
    workspace_artifact_id: String,
    state: State,
    failure_code: Option<&'static str>,
}

fn failed(snapshot_id: String, workspace_artifact_id: String, code: &'static str) -> Captured {
    Captured {
        snapshot_id,
        workspace_artifact_id,
        state: State::Failed,
        failure_code: Some(code),
    }
}

/// `commitReady` (capture.ts:448-480): the blob row and the ready snapshot in one transaction.
#[allow(clippy::too_many_arguments)]
fn commit_ready(
    deps: &Deps<'_>,
    snapshot_id: &str,
    role: Role,
    digest: &str,
    storage_key: &str,
    byte_size: u64,
    mime: Option<&str>,
    source_size: Option<u64>,
    source_mtime: Option<f64>,
    now: i64,
) -> Result<(), Failure> {
    let tx = deps.db.unchecked_transaction().map_err(sql)?;
    upsert_blob(&tx, digest, storage_key, byte_size, mime, now)?;
    let (content, thumbnail) = match role {
        Role::Content => (Some(digest), None),
        Role::Thumbnail => (None, Some(digest)),
    };
    mark_snapshot_ready(
        &tx,
        snapshot_id,
        content,
        thumbnail,
        source_size,
        source_mtime,
        now,
    )?;
    tx.commit().map_err(sql)
}

/// `captureChatArtifactSnapshotFromBytes` as `attachChatArtifactThumbnail` calls it
/// (capture.ts:126-226 with `role: 'thumbnail'`, `advanceWorkspaceLatest: false`, no run): the
/// workspace identity is only ensured, never advanced, and the bytes become a thumbnail blob.
fn capture_thumbnail_bytes(
    deps: &mut Deps<'_>,
    project_id: &str,
    path: &str,
    kind: &str,
    mime: Option<&str>,
    bytes: &[u8],
) -> Result<Captured, Failure> {
    let now = (deps.now)();
    let digest = digest_of(bytes);
    let byte_size = bytes.len() as u64;
    let workspace = ensure_workspace_artifact(
        deps,
        project_id,
        path,
        kind,
        &Ensure {
            now: Some(now),
            ..Ensure::default()
        },
    )?;
    let temp_key = format!("tmp/{}.part", (deps.ids)());
    let snapshot_id = (deps.ids)();
    insert_snapshot_intent(
        deps.db,
        &Intent {
            id: &snapshot_id,
            project_id,
            workspace_artifact_id: Some(&workspace),
            source_path: path,
            kind,
            mime,
            run_id: None,
            expected_size: Some(byte_size),
            expected_mtime: None,
            expected_digest: Some(&digest),
            temp_key: Some(&temp_key),
            now,
        },
    )?;
    if let Some(code) = check_budget(deps, project_id, byte_size, Role::Thumbnail, Some(&digest))? {
        mark_snapshot_failed(deps.db, &snapshot_id, code)?;
        return Ok(failed(snapshot_id, workspace, code));
    }
    let stored = write_temp_from_bytes(deps.blob_root, &temp_key, bytes)
        .and_then(|()| install_temp(deps.blob_root, &temp_key, &digest))
        .map_err(|e| e.to_string())
        .and_then(|key| {
            commit_ready(
                deps,
                &snapshot_id,
                Role::Thumbnail,
                &digest,
                &key,
                byte_size,
                mime,
                Some(byte_size),
                None,
                now,
            )
        });
    if stored.is_err() {
        discard_temp(deps.blob_root, &temp_key);
        mark_snapshot_failed(deps.db, &snapshot_id, "internal_error")?;
        return Ok(failed(snapshot_id, workspace, "internal_error"));
    }
    Ok(Captured {
        snapshot_id,
        workspace_artifact_id: workspace,
        state: State::Ready,
        failure_code: None,
    })
}

/// `recordImmediateFailure` (capture.ts:389-418): a failed row with no expectation and no temp.
fn record_immediate_failure(
    deps: &mut Deps<'_>,
    input: &PathCapture<'_>,
    workspace: &str,
    now: i64,
    code: &'static str,
) -> Result<String, Failure> {
    let snapshot_id = (deps.ids)();
    insert_snapshot_intent(
        deps.db,
        &Intent {
            id: &snapshot_id,
            project_id: input.project_id,
            workspace_artifact_id: Some(workspace),
            source_path: input.relative,
            kind: input.kind,
            mime: Some(input.mime),
            run_id: input.run_id,
            expected_size: None,
            expected_mtime: None,
            expected_digest: None,
            temp_key: None,
            now,
        },
    )?;
    mark_snapshot_failed(deps.db, &snapshot_id, code)?;
    Ok(snapshot_id)
}

struct PathCapture<'a> {
    project_id: &'a str,
    relative: &'a str,
    kind: &'static str,
    mime: &'static str,
    absolute: &'a str,
    run_id: Option<&'a str>,
}

/// `captureChatArtifactSnapshotFromPath` (capture.ts:232-377) for an image or sketch, as
/// `captureRunChatArtifactSnapshots` calls it (role `content`, no expected fingerprint): stat,
/// intent, budget, copy while hashing, stat again (any drift fails as `source_changed`), install,
/// ready, and the workspace identity advanced to the bytes it now holds.
fn capture_from_path(deps: &mut Deps<'_>, input: &PathCapture<'_>) -> Result<Captured, Failure> {
    let now = (deps.now)();
    let workspace = ensure_workspace_artifact(
        deps,
        input.project_id,
        input.relative,
        input.kind,
        &Ensure {
            mime: Some(input.mime),
            now: Some(now),
            ..Ensure::default()
        },
    )?;
    if !captures_content(input.kind) {
        return Ok(Captured {
            snapshot_id: String::new(),
            workspace_artifact_id: workspace,
            state: State::Skipped,
            failure_code: None,
        });
    }
    let Ok(before) = fs::metadata(input.absolute) else {
        let id = record_immediate_failure(deps, input, &workspace, now, "source_missing")?;
        return Ok(failed(id, workspace, "source_missing"));
    };
    let before_mtime = mtime_ms(&before);
    let temp_key = format!("tmp/{}.part", (deps.ids)());
    let snapshot_id = (deps.ids)();
    insert_snapshot_intent(
        deps.db,
        &Intent {
            id: &snapshot_id,
            project_id: input.project_id,
            workspace_artifact_id: Some(&workspace),
            source_path: input.relative,
            kind: input.kind,
            mime: Some(input.mime),
            run_id: input.run_id,
            expected_size: Some(before.len()),
            expected_mtime: Some(before_mtime),
            expected_digest: None,
            temp_key: Some(&temp_key),
            now,
        },
    )?;
    if let Some(code) = check_budget(deps, input.project_id, before.len(), Role::Content, None)? {
        mark_snapshot_failed(deps.db, &snapshot_id, code)?;
        return Ok(failed(snapshot_id, workspace, code));
    }
    let Ok((digest, byte_size)) =
        write_temp_from_path(deps.blob_root, &temp_key, Path::new(input.absolute))
    else {
        discard_temp(deps.blob_root, &temp_key);
        mark_snapshot_failed(deps.db, &snapshot_id, "source_unreadable")?;
        return Ok(failed(snapshot_id, workspace, "source_unreadable"));
    };
    let unchanged = fs::metadata(input.absolute).is_ok_and(|after| {
        after.len() == before.len()
            && mtime_ms(&after).to_bits() == before_mtime.to_bits()
            && byte_size == before.len()
    });
    if !unchanged {
        discard_temp(deps.blob_root, &temp_key);
        mark_snapshot_failed(deps.db, &snapshot_id, "source_changed")?;
        return Ok(failed(snapshot_id, workspace, "source_changed"));
    }
    let stored = install_temp(deps.blob_root, &temp_key, &digest)
        .map_err(|e| e.to_string())
        .and_then(|key| {
            commit_ready(
                deps,
                &snapshot_id,
                Role::Content,
                &digest,
                &key,
                byte_size,
                Some(input.mime),
                Some(before.len()),
                Some(before_mtime),
                now,
            )
        });
    if stored.is_err() {
        discard_temp(deps.blob_root, &temp_key);
        mark_snapshot_failed(deps.db, &snapshot_id, "internal_error")?;
        return Ok(failed(snapshot_id, workspace, "internal_error"));
    }
    ensure_workspace_artifact(
        deps,
        input.project_id,
        input.relative,
        input.kind,
        &Ensure {
            mime: Some(input.mime),
            digest: Some(&digest),
            size: Some(byte_size),
            mtime: Some(before_mtime),
            now: Some(now),
        },
    )?;
    Ok(Captured {
        snapshot_id,
        workspace_artifact_id: workspace,
        state: State::Ready,
        failure_code: None,
    })
}

// ---------------------------------------------------------------------------------------------
// 2. The run's refs (chat-artifacts/run-capture.ts)
// ---------------------------------------------------------------------------------------------

/// `CaptureRunChatArtifactsInput` (run-capture.ts:37-50).
pub(crate) struct CaptureInput<'a> {
    pub(crate) project_id: &'a str,
    /// The project folder the run wrote into.
    pub(crate) project_root: &'a Path,
    /// The assistant message that carries the refs.
    pub(crate) message_id: &'a str,
    pub(crate) run_id: Option<&'a str>,
    /// Absolute paths the run created or modified, in the run's order.
    pub(crate) touched_paths: &'a [String],
    /// `htmlVersionIds`: lineage per project path (the server passes none).
    pub(crate) html_version_ids: Option<&'a HashMap<String, String>>,
    /// `maxRefs`, default 64.
    pub(crate) max_refs: Option<usize>,
}

/// `CaptureRunChatArtifactsReport` (run-capture.ts:52-77).
#[derive(Debug, Clone, PartialEq, Default)]
pub(crate) struct CaptureReport {
    pub(crate) refs: u32,
    pub(crate) captured: u32,
    pub(crate) reused: u32,
    pub(crate) failed: u32,
    /// Failure codes counted, in the order first seen.
    pub(crate) failure_codes: Vec<(&'static str, u32)>,
    /// The ref rows as written, in card order.
    pub(crate) rows: Vec<MessageArtifactRow>,
}

impl CaptureReport {
    #[cfg_attr(not(test), allow(dead_code))] // Read by the golden test; not wired yet.
    pub(crate) fn to_js(&self) -> Js {
        let codes = self
            .failure_codes
            .iter()
            .fold(Js::obj(), |out, (code, n)| out.with(code, i64::from(*n)));
        Js::obj()
            .with("refs", i64::from(self.refs))
            .with("captured", i64::from(self.captured))
            .with("reused", i64::from(self.reused))
            .with("failed", i64::from(self.failed))
            .with("failureCodes", codes)
            .with(
                "rows",
                Js::Arr(self.rows.iter().map(MessageArtifactRow::to_js).collect()),
            )
    }
}

/// `findRunSnapshotForPath` (run-capture.ts:257-279): the ready snapshot the media path already
/// froze for this run and path.
fn find_run_snapshot(
    db: &Connection,
    project_id: &str,
    run_id: Option<&str>,
    relative: &str,
) -> Result<Option<(String, Option<String>)>, Failure> {
    let Some(run_id) = run_id else {
        return Ok(None);
    };
    db.query_row(
        "SELECT id, workspace_artifact_id AS workspaceArtifactId,
              content_digest AS contentDigest
         FROM chat_artifact_snapshots
        WHERE project_id = ?
          AND run_id = ?
          AND source_path_at_capture = ?
          AND capture_state = 'ready'
          AND content_digest IS NOT NULL
        ORDER BY created_at DESC
        LIMIT 1",
        params![project_id, run_id, relative],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )
    .optional()
    .map_err(sql)
}

/// `captureRunChatArtifactSnapshots` (run-capture.ts:81-189): one ref per touched project path
/// (outside paths and repeats passed over, at most `max_refs`). An image or sketch gets this
/// turn's exact bytes (the run's media snapshot reused when there is one, else copied from disk,
/// fingerprint-guarded); every other kind points at the live workspace identity. The message's
/// refs are then replaced. A failed capture is a ref too, pointing at its failed snapshot.
///
/// An `Err` is what the daemon throws (a database error, or a comment-file retirement pending on a
/// live identity); rows written before it stay, as in the daemon.
pub(crate) fn capture_run_chat_artifact_snapshots(
    deps: &mut Deps<'_>,
    input: &CaptureInput<'_>,
) -> Result<CaptureReport, Failure> {
    let mut report = CaptureReport::default();
    let max_refs = input.max_refs.unwrap_or(DEFAULT_MAX_FILES);
    let root = resolve(&input.project_root.to_string_lossy());
    let mut seen: Vec<String> = Vec::new();
    let mut refs: Vec<RefInput> = Vec::new();
    for absolute in input.touched_paths {
        if refs.len() >= max_refs {
            break;
        }
        let Some(relative) = project_relative(&root, absolute) else {
            continue;
        };
        if seen.contains(&relative) {
            continue;
        }
        seen.push(relative.clone());
        let kind = kind_for(&relative);
        let mime = mime_for(&relative);
        if !captures_content(kind) {
            // ensureLatestPointer (run-capture.ts:281-310).
            let meta = fs::metadata(absolute).ok();
            let workspace = ensure_workspace_artifact(
                deps,
                input.project_id,
                &relative,
                kind,
                &Ensure {
                    mime: Some(mime),
                    size: meta.as_ref().map(fs::Metadata::len),
                    mtime: meta.as_ref().map(mtime_ms),
                    ..Ensure::default()
                },
            )?;
            let lineage = input
                .html_version_ids
                .and_then(|ids| ids.get(&relative))
                .filter(|id| !id.is_empty())
                .cloned();
            refs.push(RefInput {
                snapshot_id: None,
                workspace_artifact_id: Some(workspace),
                display_policy: display_policy(kind),
                label: relative,
                kind,
                html_version_id: lineage,
            });
            report.refs += 1;
            continue;
        }
        let result = if let Some((id, workspace)) =
            find_run_snapshot(deps.db, input.project_id, input.run_id, &relative)?
        {
            report.reused += 1;
            Captured {
                snapshot_id: id,
                workspace_artifact_id: workspace.unwrap_or_default(),
                state: State::Ready,
                failure_code: None,
            }
        } else {
            let result = capture_from_path(
                deps,
                &PathCapture {
                    project_id: input.project_id,
                    relative: &relative,
                    kind,
                    mime,
                    absolute,
                    run_id: input.run_id,
                },
            )?;
            match result.state {
                State::Ready => report.captured += 1,
                State::Failed => {
                    report.failed += 1;
                    if let Some(code) = result.failure_code {
                        match report.failure_codes.iter_mut().find(|(c, _)| *c == code) {
                            Some(entry) => entry.1 += 1,
                            None => report.failure_codes.push((code, 1)),
                        }
                    }
                }
                State::Skipped => {}
            }
            result
        };
        refs.push(RefInput {
            snapshot_id: Some(result.snapshot_id),
            workspace_artifact_id: Some(result.workspace_artifact_id).filter(|id| !id.is_empty()),
            display_policy: display_policy(kind),
            label: relative,
            kind,
            html_version_id: None,
        });
        report.refs += 1;
    }
    if !refs.is_empty() {
        report.rows = replace_message_artifacts(deps, input.message_id, &refs)?;
    }
    Ok(report)
}

// ---------------------------------------------------------------------------------------------
// 3. Covers with no renderer (chat-artifacts/cover.ts, video-cover.ts)
// ---------------------------------------------------------------------------------------------

/// `CHAT_ARTIFACT_VIDEO_FRAME_MAX_PER_RUN` (video-cover.ts:57).
pub(crate) const VIDEO_FRAME_MAX_PER_RUN: usize = 4;
/// `CHAT_ARTIFACT_VIDEO_FRAME_BUDGET_MS` (video-cover.ts:50).
pub(crate) const VIDEO_FRAME_BUDGET_MS: u64 = 10_000;
/// `CHAT_ARTIFACT_VIDEO_FRAME_MIME` (video-cover.ts:66).
const VIDEO_FRAME_MIME: &str = "image/jpeg";

/// Writes one frame of the video (first argument) as a JPEG file (second argument) within the
/// budget in ms (`ChatArtifactVideoFrameExtractor`, video-cover.ts:68). An error whose text says
/// `exceeded <n>ms` is recorded as a timeout.
pub(crate) type FrameExtractor<'a> = dyn FnMut(&Path, &Path, u64) -> Result<(), String> + 'a;

/// `extractVideoFirstFrameWithFfmpeg` (video-cover.ts:86-140) over the given ffmpeg binary (the
/// daemon uses `@ffmpeg-installer/ffmpeg`): the same arguments, killed at the budget.
pub(crate) fn ffmpeg_frame_extractor(
    ffmpeg: PathBuf,
) -> impl FnMut(&Path, &Path, u64) -> Result<(), String> {
    move |video: &Path, output: &Path, budget_ms: u64| {
        let mut child = std::process::Command::new(&ffmpeg)
            .args(["-y", "-nostdin", "-hide_banner", "-loglevel", "error", "-i"])
            .arg(video)
            .args([
                "-frames:v",
                "1",
                "-an",
                "-sn",
                "-f",
                "image2",
                "-c:v",
                "mjpeg",
                "-q:v",
                "4",
            ])
            .arg(output)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::piped())
            .spawn()
            .map_err(|e| e.to_string())?;
        let deadline = Instant::now() + Duration::from_millis(budget_ms);
        let status = loop {
            if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
                break status;
            }
            if Instant::now() >= deadline {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("video first frame exceeded {budget_ms}ms"));
            }
            std::thread::sleep(Duration::from_millis(10));
        };
        if status.success() {
            return Ok(());
        }
        let mut stderr = String::new();
        if let Some(mut pipe) = child.stderr.take() {
            let _ = pipe.read_to_string(&mut stderr);
        }
        let keep = stderr
            .char_indices()
            .rev()
            .nth(3999)
            .map_or(0, |(at, _)| at);
        let how = {
            use std::os::unix::process::ExitStatusExt as _;
            match (status.code(), status.signal()) {
                (_, Some(signal)) => format!("signal {signal}"),
                (code, None) => format!(
                    "exit {}",
                    code.map_or_else(|| "null".to_owned(), |c| c.to_string())
                ),
            }
        };
        Err(format!(
            "ffmpeg first frame failed ({how}): {}",
            stderr[keep..].trim()
        ))
    }
}

/// `CoverReport` (`FreezeChatArtifactCoversReport`, cover.ts:121).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub(crate) struct CoverReport {
    pub(crate) frozen: u32,
    pub(crate) skipped: u32,
    pub(crate) failed: u32,
}

impl CoverReport {
    #[cfg_attr(not(test), allow(dead_code))] // Read by the golden test; not wired yet.
    pub(crate) fn to_js(self) -> Js {
        Js::obj()
            .with("frozen", i64::from(self.frozen))
            .with("skipped", i64::from(self.skipped))
            .with("failed", i64::from(self.failed))
    }
}

/// A file inside the project for a ref label, or `None` (`resolveInsideProject`, cover.ts:548-565).
fn resolve_inside_project(root: &str, label: &str) -> Option<String> {
    let cleaned = label.trim_start_matches('/');
    if cleaned.is_empty() {
        return None;
    }
    let absolute = resolve(&format!("{root}/{cleaned}"));
    project_relative(root, &absolute).map(|_| absolute)
}

/// A temporary folder of our own (`fs.mkdtemp(os.tmpdir()/od-video-frame-)`).
fn make_work_dir() -> io::Result<PathBuf> {
    let mut bytes = [0u8; 6];
    getrandom::fill(&mut bytes).map_err(|e| io::Error::other(e.to_string()))?;
    let dir = std::env::temp_dir().join(format!("od-video-frame-{}", hex(&bytes)));
    fs::create_dir(&dir)?;
    Ok(dir)
}

/// `freezeVideoFirstFrame` (video-cover.ts:150-209): the frame's bytes, or the failure code.
fn freeze_video_first_frame(
    absolute: &Path,
    extract: &mut FrameExtractor<'_>,
) -> Result<Vec<u8>, &'static str> {
    let before = fs::metadata(absolute).map_err(|_| "source_missing")?;
    if !before.is_file() {
        return Err("source_missing");
    }
    let work = make_work_dir().map_err(|_| "internal_error")?;
    let output = work.join("frame.jpg");
    let outcome = (|| {
        if let Err(message) = extract(absolute, &output, VIDEO_FRAME_BUDGET_MS) {
            static TIMEOUT: LazyLock<Regex> =
                LazyLock::new(|| Regex::new(r"exceeded \d+ms").expect("timeout pattern"));
            return Err(if TIMEOUT.is_match(&message) {
                "timeout"
            } else {
                "renderer_unavailable"
            });
        }
        let bytes = fs::read(&output).map_err(|_| "renderer_unavailable")?;
        if bytes.is_empty() {
            return Err("renderer_unavailable");
        }
        let after = fs::metadata(absolute).map_err(|_| "source_changed")?;
        if after.len() != before.len() || mtime_ms(&after).to_bits() != mtime_ms(&before).to_bits()
        {
            return Err("source_changed");
        }
        Ok(bytes)
    })();
    let _ = fs::remove_dir_all(&work);
    outcome
}

/// The project of a ref (`projectIdForRef`, run-capture.ts:312-333).
fn project_id_for_ref(
    db: &Connection,
    workspace_artifact_id: Option<&str>,
    snapshot_id: Option<&str>,
) -> Result<Option<String>, Failure> {
    if let Some(id) = snapshot_id
        && let Some(snapshot) = snapshot_facts(db, id)?
    {
        return Ok(Some(snapshot.project_id));
    }
    project_id_for_workspace(db, workspace_artifact_id)
}

/// `projectIdForWorkspaceArtifact` (cover.ts:494-505).
fn project_id_for_workspace(
    db: &Connection,
    workspace_artifact_id: Option<&str>,
) -> Result<Option<String>, Failure> {
    let Some(id) = workspace_artifact_id else {
        return Ok(None);
    };
    db.query_row(
        "SELECT project_id AS projectId FROM workspace_artifacts WHERE id = ?",
        [id],
        |row| row.get(0),
    )
    .optional()
    .map_err(sql)
}

/// `attachChatArtifactThumbnail` (run-capture.ts:198-250): the cover bytes stored as a thumbnail
/// snapshot and the ref pointed at it (folded into the ref's own ready snapshot when that has a
/// content digest to take it).
fn attach_thumbnail(
    deps: &mut Deps<'_>,
    message_artifact_id: &str,
    bytes: &[u8],
    mime: &str,
) -> Result<Captured, Failure> {
    let row = message_artifact_row(deps.db, message_artifact_id)?
        .ok_or_else(|| format!("unknown message artifact ref: {message_artifact_id}"))?;
    let project_id = project_id_for_ref(
        deps.db,
        row.workspace_artifact_id.as_deref(),
        row.snapshot_id.as_deref(),
    )?
    .ok_or("message artifact ref is not bound to a project")?;
    let existing = match row.snapshot_id.as_deref() {
        Some(id) => snapshot_facts(deps.db, id)?,
        None => None,
    };
    let captured = capture_thumbnail_bytes(
        deps,
        &project_id,
        &row.label_at_capture,
        &row.kind,
        Some(mime),
        bytes,
    )?;
    if captured.state != State::Ready {
        return Ok(captured);
    }
    if let Some(existing) = existing.filter(|e| e.capture_state == "ready")
        && let Some(blob_digest) =
            snapshot_facts(deps.db, &captured.snapshot_id)?.and_then(|s| s.content_digest)
    {
        mark_snapshot_ready(
            deps.db,
            &existing.id,
            None,
            Some(&blob_digest),
            None,
            None,
            (deps.now)(),
        )?;
        deps.db
            .execute(
                "DELETE FROM chat_artifact_snapshots WHERE id = ?",
                [&captured.snapshot_id],
            )
            .map_err(sql)?;
        return Ok(Captured {
            snapshot_id: existing.id,
            ..captured
        });
    }
    if snapshot_facts(deps.db, &captured.snapshot_id)?.is_some_and(|s| s.content_digest.is_some()) {
        deps.db
            .execute(
                "UPDATE chat_artifact_snapshots
            SET thumbnail_digest = content_digest, content_digest = NULL
          WHERE id = ?",
                [&captured.snapshot_id],
            )
            .map_err(sql)?;
    }
    deps.db
        .execute(
            "UPDATE message_artifacts SET snapshot_id = ? WHERE id = ?",
            params![captured.snapshot_id, row.id],
        )
        .map_err(sql)?;
    Ok(captured)
}

/// `recordCoverFailure` (cover.ts:463-492): a failed snapshot row for the ref, which the ref then
/// points at if it had none.
fn record_cover_failure(
    deps: &mut Deps<'_>,
    row: &MessageArtifactRow,
    code: &'static str,
) -> Result<(), Failure> {
    let Some(project_id) = project_id_for_workspace(deps.db, row.workspace_artifact_id.as_deref())?
    else {
        return Ok(());
    };
    let snapshot_id = (deps.ids)();
    let now = (deps.now)();
    insert_snapshot_intent(
        deps.db,
        &Intent {
            id: &snapshot_id,
            project_id: &project_id,
            workspace_artifact_id: row.workspace_artifact_id.as_deref(),
            source_path: &row.label_at_capture,
            kind: &row.kind,
            mime: Some(mime_for(&row.label_at_capture)),
            run_id: None,
            expected_size: None,
            expected_mtime: None,
            expected_digest: None,
            temp_key: None,
            now,
        },
    )?;
    mark_snapshot_failed(deps.db, &snapshot_id, code)?;
    deps.db
        .execute(
            "UPDATE message_artifacts SET snapshot_id = ? WHERE id = ? AND snapshot_id IS NULL",
            params![snapshot_id, row.id],
        )
        .map_err(sql)?;
    Ok(())
}

/// `freezeVideoFrameCover` (cover.ts:251-288): true when frozen.
fn freeze_video_frame_cover(
    deps: &mut Deps<'_>,
    root: &str,
    row: &MessageArtifactRow,
    extract: &mut FrameExtractor<'_>,
) -> Result<bool, Failure> {
    let Some(absolute) = resolve_inside_project(root, &row.label_at_capture) else {
        record_cover_failure(deps, row, "source_missing")?;
        return Ok(false);
    };
    let bytes = match freeze_video_first_frame(Path::new(&absolute), extract) {
        Ok(bytes) => bytes,
        Err(code) => {
            record_cover_failure(deps, row, code)?;
            return Ok(false);
        }
    };
    if attach_thumbnail(deps, &row.id, &bytes, VIDEO_FRAME_MIME).is_err() {
        let _ = record_cover_failure(deps, row, "internal_error");
        return Ok(false);
    }
    Ok(true)
}

/// `freezeAndRenderChatArtifactCovers` (cover.ts:145-203) in a daemon with no
/// `desktopArtifactExporter` (the plain, non-desktop daemon: server.ts:3223 defaults it to null).
///
/// What that writes: for each `video` ref with no snapshot yet (at most four a run), the first
/// frame (via `extract`, the daemon's bundled ffmpeg) frozen inside a stat-verified window and
/// stored as a `thumbnail_digest` snapshot (`image/jpeg` blob) the ref then points at; when that
/// fails, a `failed` snapshot row with `source_missing`, `source_changed`, `timeout`,
/// `renderer_unavailable` or `internal_error`. HTML refs are only counted as skipped: with no
/// renderer the daemon records nothing for them (cover.ts:178-184), and every other kind is
/// skipped too. Motion pages are not ported (see the module notes).
pub(crate) fn freeze_chat_artifact_covers(
    deps: &mut Deps<'_>,
    project_root: &Path,
    rows: &[MessageArtifactRow],
    extract: &mut FrameExtractor<'_>,
) -> Result<CoverReport, Failure> {
    let mut report = CoverReport::default();
    let root = resolve(&project_root.to_string_lossy());
    let mut video_frames = 0;
    for row in rows {
        // coverable (cover.ts:239): wants a static cover and owns no snapshot yet.
        let coverable = !captures_content(&row.kind)
            && row.snapshot_id.is_none()
            && row.workspace_artifact_id.is_some();
        if row.kind == "video" && coverable {
            if video_frames >= VIDEO_FRAME_MAX_PER_RUN {
                report.skipped += 1;
                continue;
            }
            video_frames += 1;
            if freeze_video_frame_cover(deps, &root, row, extract)? {
                report.frozen += 1;
            } else {
                report.failed += 1;
            }
            continue;
        }
        // An HTML ref would be frozen and handed to the renderer; there is none.
        report.skipped += 1;
    }
    Ok(report)
}

/// `captureChatArtifactsBeforeSuccess` (server.ts:12491-12545) without its telemetry and its
/// `chat-artifact-refs-changed` nudge (nothing is rendered later with no renderer): the produced
/// files (its failure only logged), the refs, then the covers. Never fails the run: an `Err` here
/// is what the daemon logs as `[chat-artifacts] run terminal capture failed`.
pub(crate) fn capture_chat_artifacts_before_success(
    deps: &mut Deps<'_>,
    input: &CaptureInput<'_>,
    extract: &mut FrameExtractor<'_>,
) -> Result<CaptureReport, Failure> {
    if input.touched_paths.is_empty() {
        return Ok(CaptureReport::default());
    }
    if let Err(e) = associate_run_produced_files(
        deps.db,
        input.message_id,
        input.project_root,
        input.touched_paths,
        None,
    ) {
        eprintln!("[chat-artifacts] produced-file association failed {e}");
    }
    let report = capture_run_chat_artifact_snapshots(deps, input)?;
    freeze_chat_artifact_covers(deps, input.project_root, &report.rows, extract)?;
    Ok(report)
}

#[cfg(test)]
mod tests {
    use std::cell::Cell;
    use std::os::unix::fs::PermissionsExt as _;
    use std::time::{Duration, SystemTime};

    use base64::{Engine as _, engine::general_purpose::STANDARD};
    use rusqlite::types::{Value, ValueRef};

    use super::super::js::number;
    use super::*;

    const GOLDEN: &str = include_str!("golden/produced.json");
    const DUMPED: [&str; 5] = [
        "messages",
        "workspace_artifacts",
        "chat_artifact_blobs",
        "chat_artifact_snapshots",
        "message_artifacts",
    ];

    fn id_for(n: u64) -> String {
        format!("00000000-0000-4000-8000-{n:012x}")
    }

    fn text<'a>(v: &'a Js, key: &str) -> &'a str {
        v.get(key).and_then(Js::as_str).unwrap_or_default()
    }

    fn list<'a>(v: &'a Js, key: &str) -> &'a [Js] {
        v.get(key).and_then(Js::as_array).map_or(&[], Vec::as_slice)
    }

    #[allow(clippy::cast_possible_truncation)] // Whole numbers well inside i64.
    fn bind(v: &Js) -> Value {
        match v {
            Js::Str(s) => Value::Text(s.clone()),
            Js::Num(n) if n.fract() == 0.0 && n.abs() < 9e15 => Value::Integer(*n as i64),
            Js::Num(n) => Value::Real(*n),
            Js::Bool(b) => Value::Integer(i64::from(*b)),
            _ => Value::Null,
        }
    }

    fn set_mtime(path: &Path, ns: &str) {
        let ns: u64 = ns.parse().expect("mtimeNs");
        let file = if path.is_dir() {
            fs::File::open(path)
        } else {
            fs::OpenOptions::new().write(true).open(path)
        }
        .expect("open for mtime");
        file.set_modified(SystemTime::UNIX_EPOCH + Duration::from_nanos(ns))
            .expect("set mtime");
    }

    fn table(db: &Connection, name: &str) -> Js {
        let mut stmt = db
            .prepare(&format!("SELECT * FROM \"{name}\" ORDER BY rowid"))
            .expect("dump");
        let width = stmt.column_count();
        let mut rows = stmt.query([]).expect("rows");
        let mut out = Vec::new();
        while let Some(row) = rows.next().expect("row") {
            let cells = (0..width)
                .map(|i| match row.get_ref(i).expect("cell") {
                    ValueRef::Null => Js::Null,
                    ValueRef::Integer(n) => Js::Arr(vec!["integer".into(), n.to_string().into()]),
                    ValueRef::Real(f) => Js::Arr(vec!["real".into(), number(f).into()]),
                    ValueRef::Text(t) => Js::Arr(vec![
                        "text".into(),
                        String::from_utf8_lossy(t).into_owned().into(),
                    ]),
                    ValueRef::Blob(b) => Js::Arr(vec!["blob".into(), hex(b).into()]),
                })
                .collect();
            out.push(Js::Arr(cells));
        }
        Js::Arr(out)
    }

    fn tree(dir: &Path) -> Js {
        fn walk(root: &Path, at: &Path, out: &mut Vec<(String, Js)>) {
            for entry in fs::read_dir(at).expect("read dir") {
                let path = entry.expect("entry").path();
                let rel = path
                    .strip_prefix(root)
                    .expect("inside")
                    .to_string_lossy()
                    .into_owned();
                if path.is_dir() {
                    out.push((rel.clone(), Js::Arr(vec![rel.into(), "dir".into()])));
                    walk(root, &path, out);
                } else {
                    let bytes = fs::read(&path).expect("blob file");
                    #[allow(clippy::cast_precision_loss)]
                    let size = Js::Num(bytes.len() as f64);
                    out.push((
                        rel.clone(),
                        Js::Arr(vec![rel.into(), hex(&Sha256::digest(&bytes)).into(), size]),
                    ));
                }
            }
        }
        let mut out = Vec::new();
        if dir.exists() {
            walk(dir, dir, &mut out);
        }
        out.sort_by(|a, b| a.0.cmp(&b.0));
        Js::Arr(out.into_iter().map(|(_, v)| v).collect())
    }

    fn touched(base: &str, project: &str, p: &str) -> String {
        if p == "@root" {
            project.to_owned()
        } else if let Some(name) = p.strip_prefix("@out:") {
            format!("{base}/{name}")
        } else {
            format!("{project}/{p}")
        }
    }

    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    fn quota(args: &Js) -> Quota {
        let mut q = Quota::DEFAULT;
        if let Some(over) = args.get("quota") {
            let read = |key: &str, into: &mut u64| {
                if let Some(n) = over.get(key).and_then(Js::as_f64) {
                    *into = n as u64;
                }
            };
            read("perBlobMaxBytes", &mut q.per_blob_max_bytes);
            read("thumbnailMaxBytes", &mut q.thumbnail_max_bytes);
            read("projectMaxBytes", &mut q.project_max_bytes);
            read("totalMaxBytes", &mut q.total_max_bytes);
        }
        q
    }

    #[allow(
        clippy::too_many_lines,
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss
    )]
    fn replay(case: &Js, golden: &Js) -> Vec<String> {
        let name = text(case, "name");
        let mut failures = Vec::new();
        let dir = tempfile::tempdir().expect("temp dir");
        let base = dir.path().to_string_lossy().into_owned();
        let project = format!("{base}/project");
        let data = PathBuf::from(format!("{base}/data"));
        let blobs = blob_root(&data);
        fs::create_dir_all(&project).expect("project dir");

        let db = Connection::open_in_memory().expect("db");
        db.execute_batch("PRAGMA foreign_keys = ON")
            .expect("foreign keys");
        for statement in list(golden, "schema") {
            db.execute_batch(statement.as_str().expect("schema sql"))
                .expect("schema");
        }
        for row in list(case, "rows") {
            let Some(Js::Obj(values)) = row.get("values") else {
                panic!("row values")
            };
            let cols: Vec<&str> = values.iter().map(|(k, _)| k.as_str()).collect();
            let binds: Vec<Value> = values.iter().map(|(_, v)| bind(v)).collect();
            let insert = format!(
                "INSERT INTO {} ({}) VALUES ({})",
                text(row, "table"),
                cols.join(", "),
                vec!["?"; cols.len()].join(", ")
            );
            db.execute(&insert, rusqlite::params_from_iter(binds.iter()))
                .expect("seed row");
        }
        for blob in list(case, "blobs") {
            let path = blobs.join(text(blob, "key"));
            fs::create_dir_all(path.parent().expect("parent")).expect("blob dir");
            fs::write(&path, STANDARD.decode(text(blob, "b64")).expect("b64")).expect("blob");
        }

        let ids_used = Cell::new(0u64);
        let clock_step = golden
            .get("clockStep")
            .and_then(Js::as_f64)
            .expect("clockStep") as i64;
        let clock = Cell::new(
            case.get("clockStart")
                .and_then(Js::as_f64)
                .expect("clockStart") as i64,
        );
        let clock_calls = Cell::new(0u64);
        let mut ids = || {
            ids_used.set(ids_used.get() + 1);
            id_for(ids_used.get())
        };
        let mut now = || {
            clock_calls.set(clock_calls.get() + 1);
            let at = clock.get();
            clock.set(at + clock_step);
            at
        };

        let mut results = Vec::new();
        let mut last_rows: Vec<MessageArtifactRow> = Vec::new();
        let mut locked = Vec::new();
        for step in list(case, "steps") {
            for f in list(step, "files") {
                let path = PathBuf::from(format!("{project}/{}", text(f, "path")));
                fs::create_dir_all(path.parent().expect("parent")).expect("file dir");
                let bytes = match f.get("b64").and_then(Js::as_str) {
                    Some(b64) => STANDARD.decode(b64).expect("b64"),
                    None => text(f, "text").as_bytes().to_vec(),
                };
                fs::write(&path, bytes).expect("write file");
                set_mtime(&path, text(f, "mtimeNs"));
            }
            for d in list(step, "dirs") {
                set_mtime(
                    Path::new(&format!("{project}/{}", text(d, "path"))),
                    text(d, "mtimeNs"),
                );
            }
            for p in list(step, "remove") {
                fs::remove_file(format!("{project}/{}", p.as_str().expect("path")))
                    .expect("remove");
            }
            for m in list(step, "chmod") {
                let path = format!("{project}/{}", text(m, "path"));
                let mode = m.get("mode").and_then(Js::as_f64).expect("mode") as u32;
                fs::set_permissions(&path, fs::Permissions::from_mode(mode)).expect("chmod");
                locked.push(path);
            }
            let args = step.get("args").expect("args");
            let paths: Vec<String> = list(args, "touched")
                .iter()
                .map(|p| touched(&base, &project, p.as_str().expect("touched")))
                .collect();
            let mut deps = Deps {
                db: &db,
                blob_root: &blobs,
                quota: quota(args),
                ids: &mut ids,
                now: &mut now,
            };
            let result = match text(step, "call") {
                "produced" => associate_run_produced_files(
                    &db,
                    text(args, "messageId"),
                    Path::new(&project),
                    &paths,
                    args.get("maxFiles")
                        .and_then(Js::as_f64)
                        .map(|n| n as usize),
                )
                .expect("produced")
                .to_js(),
                "capture" => {
                    let lineage: Option<HashMap<String, String>> = match args.get("htmlVersionIds")
                    {
                        Some(Js::Obj(entries)) => Some(
                            entries
                                .iter()
                                .map(|(k, v)| {
                                    (k.clone(), v.as_str().unwrap_or_default().to_owned())
                                })
                                .collect(),
                        ),
                        _ => None,
                    };
                    let input = CaptureInput {
                        project_id: "meranti-yard",
                        project_root: Path::new(&project),
                        message_id: text(args, "messageId"),
                        run_id: args.get("runId").and_then(Js::as_str),
                        touched_paths: &paths,
                        html_version_ids: lineage.as_ref(),
                        max_refs: args.get("maxRefs").and_then(Js::as_f64).map(|n| n as usize),
                    };
                    match capture_run_chat_artifact_snapshots(&mut deps, &input) {
                        Ok(report) => {
                            last_rows.clone_from(&report.rows);
                            report.to_js()
                        }
                        Err(_) => Js::obj().with("threw", true),
                    }
                }
                "covers" => {
                    let frames = args.get("frames").cloned().unwrap_or_else(Js::obj);
                    let root = project.clone();
                    let mut extract =
                        |video: &Path, output: &Path, _budget: u64| -> Result<(), String> {
                            let rel = project_relative(&root, &video.to_string_lossy())
                                .unwrap_or_default();
                            match frames.get(&rel).and_then(Js::as_str).unwrap_or("frame") {
                                "throw" => Err(format!("decoder refused {rel}")),
                                "timeout" => Err("video first frame exceeded 10000ms".to_owned()),
                                "none" => Ok(()),
                                "empty" => fs::write(output, b"").map_err(|e| e.to_string()),
                                "same" => {
                                    fs::write(output, b"JPEGFRAME:same").map_err(|e| e.to_string())
                                }
                                _ => {
                                    let size =
                                        fs::metadata(video).map_err(|e| e.to_string())?.len();
                                    fs::write(output, format!("JPEGFRAME:{rel}:{size}"))
                                        .map_err(|e| e.to_string())
                                }
                            }
                        };
                    freeze_chat_artifact_covers(
                        &mut deps,
                        Path::new(&project),
                        &last_rows,
                        &mut extract,
                    )
                    .expect("covers")
                    .to_js()
                }
                "html" => {
                    let versions: Vec<(String, String)> = list(args, "versions")
                        .iter()
                        .map(|pair| {
                            let pair = pair.as_array().expect("pair");
                            (
                                pair[0].as_str().unwrap_or_default().to_owned(),
                                pair[1].as_str().unwrap_or_default().to_owned(),
                            )
                        })
                        .collect();
                    Js::Num(
                        set_message_artifact_html_version_ids(
                            &db,
                            text(args, "messageId"),
                            &versions,
                        )
                        .expect("html") as f64,
                    )
                }
                other => panic!("unknown call {other}"),
            };
            results.push(result);
        }
        for path in &locked {
            let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o644));
        }

        let expected = case.get("expected").expect("expected");
        let mut check = |what: &str, found: String, want: &Js| {
            let found = found.replace(&base, "{BASE}");
            let want = want.stringify();
            if found != want {
                failures.push(format!("{name}: {what}\n  found {found}\n  want  {want}"));
            }
        };
        for (i, (found, want)) in results.iter().zip(list(expected, "results")).enumerate() {
            check(&format!("step {i}"), found.stringify(), want);
        }
        #[allow(clippy::cast_precision_loss)]
        let counts = Js::obj()
            .with("ids", ids_used.get() as f64)
            .with("clockCalls", clock_calls.get() as f64);
        let want_counts = Js::obj()
            .with("ids", expected.get("ids").cloned().unwrap_or(Js::Null))
            .with(
                "clockCalls",
                expected.get("clockCalls").cloned().unwrap_or(Js::Null),
            );
        check("counts", counts.stringify(), &want_counts);
        let tables = expected.get("tables").expect("tables");
        for t in DUMPED {
            let mut found = table(&db, t);
            let mut want = tables.get(t).expect("table").clone();
            if t == "workspace_artifacts" {
                for rows in [&mut found, &mut want] {
                    without_dir_sizes(rows, Path::new(&project));
                }
            }
            check(t, found.stringify(), &want);
        }
        check(
            "blob files",
            tree(&data).stringify(),
            expected.get("blobFiles").expect("blob files"),
        );
        failures
    }

    /// A directory's stat size depends on the file system (96 on APFS, 4096 on ext4), so a
    /// `workspace_artifacts` row for a directory is compared without its `current_size`.
    fn without_dir_sizes(rows: &mut Js, project: &Path) {
        let Js::Arr(rows) = rows else { return };
        for row in rows {
            let Js::Arr(cols) = row else { continue };
            let is_dir = cols
                .get(2)
                .and_then(Js::as_array)
                .and_then(|pair| pair.get(1))
                .and_then(Js::as_str)
                .is_some_and(|path| project.join(path).is_dir());
            if is_dir && cols.len() > 6 {
                cols[6] = Js::Str("<directory size>".to_owned());
            }
        }
    }

    #[test]
    fn golden_cases_match_the_daemon() {
        let golden = Js::parse(GOLDEN).expect("golden file");
        let cases = list(&golden, "cases");
        assert!(cases.len() >= 25, "{} cases", cases.len());
        let failures: Vec<String> = cases
            .iter()
            .flat_map(|case| replay(case, &golden))
            .collect();
        assert!(
            failures.is_empty(),
            "{} differences, first:\n{}",
            failures.len(),
            failures[..failures.len().min(12)].join("\n")
        );
    }

    #[test]
    fn kinds_policies_and_paths() {
        assert_eq!(
            (kind_for("sketch-2.PNG"), mime_for("a/b.Mp4")),
            ("sketch", "video/mp4")
        );
        assert_eq!(display_policy("sketch"), "immutable_snapshot");
        assert_eq!(display_policy("video"), "latest_with_static_preview");
        assert_eq!(
            project_relative("/m/yard", "/m/yard/./a/../b.png").as_deref(),
            Some("b.png")
        );
        assert_eq!(project_relative("/m/yard", "/m/yard-2/b.png"), None);
        assert_eq!(project_relative("/m/yard", "/m/yard/.."), None);
        assert_eq!(
            resolve_inside_project("/m/yard", "/clips/a.mp4").as_deref(),
            Some("/m/yard/clips/a.mp4")
        );
        assert_eq!(resolve_inside_project("/m/yard", "../a.mp4"), None);
        assert_eq!(
            storage_key_for(&digest_of(b"meranti")).map(|k| k.len()),
            Some("objects/ab/cd/".len() + 64)
        );
        assert!(resolve_storage_key(Path::new("/b"), "tmp/../../etc.part").is_err());
    }

    #[test]
    fn quota_reads_the_environment_as_parse_int() {
        let env = |key: &str| match key {
            "OD_CHAT_ARTIFACT_BLOB_MAX_BYTES" => Some(" 1024kb".to_owned()),
            "OD_CHAT_ARTIFACT_THUMBNAIL_MAX_BYTES" => Some("0".to_owned()),
            "OD_CHAT_ARTIFACT_PROJECT_MAX_BYTES" => Some("-5".to_owned()),
            "OD_CHAT_ARTIFACT_TOTAL_MAX_BYTES" => Some("+7".to_owned()),
            _ => None,
        };
        let q = Quota::from_env(env);
        assert_eq!(q.per_blob_max_bytes, 1024);
        assert_eq!(q.thumbnail_max_bytes, Quota::DEFAULT.thumbnail_max_bytes);
        assert_eq!(q.project_max_bytes, Quota::DEFAULT.project_max_bytes);
        assert_eq!(q.total_max_bytes, 7);
    }
}
