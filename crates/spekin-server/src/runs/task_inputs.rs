//! OD-B21 (card A4): the attachments of an OD Next task's input snapshot
//! (strategies/od-next/task-input-snapshot.ts, `createOdNextTaskInputSnapshot`,
//! `loadOdNextTaskInputSnapshot`, `createOdNextRunInputProjection`), and the facts the bundle states
//! about them (contracts prompts/od-next-task-inputs.ts).
//!
//! A turn's project references (the body's `attachments`, project-relative paths) are read without
//! following a symlink, inside the project folder, under the per-file, per-task byte and count caps,
//! typed by their bytes and frozen as read-only copies `attachments/attachment-NNN.ext` with their
//! SHA-256; a follow-up inherits the files of the task it continues. Anything the daemon's freeze
//! refuses (a symlink, a path outside the project, a missing file, a file over a cap, too many
//! files) is an `Err` here: the daemon's automatic rollout then runs the turn on its legacy
//! composer, so such a turn stays the daemon's.

use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

use crate::runs::js::Js;
use crate::runs::od_next_create::canonical;

/// `DEFAULT_OD_NEXT_ATTACHMENT_FILE_CAP_BYTES`, `..._TOTAL_CAP_BYTES`, `..._COUNT_CAP`,
/// `DEFAULT_OD_NEXT_INPUT_MANIFEST_CAP_BYTES`.
pub(crate) const FILE_CAP: u64 = 16 * 1024 * 1024;
pub(crate) const TOTAL_CAP: u64 = 32 * 1024 * 1024;
pub(crate) const COUNT_CAP: usize = 32;
const MANIFEST_CAP: u64 = 1024 * 1024;
const SNAPSHOT_SCHEMA: &str = "open-design.od-next-task-input-snapshot/v1";
const FACTS_SCHEMA: &str = "open-design.od-next-request-input-facts/v1";

fn sha256_hex(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

/// One frozen attachment.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Frozen {
    /// The SHA-256 of the project-relative path (a project reference's; an inherited file keeps
    /// the one it had, an image upload has none).
    pub source_path_hash: Option<String>,
    /// `file` (a project reference) or `image` (an upload).
    pub kind: String,
    pub media_type: String,
    pub extension: String,
    pub content: Vec<u8>,
    pub sha256: String,
}

impl Frozen {
    fn bytes(&self) -> f64 {
        #[allow(clippy::cast_precision_loss)] // At most 16 MiB.
        let n = self.content.len() as f64;
        n
    }
}

/// What a task's input snapshot holds: its frozen files and the turn's comment count.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct TaskInputs {
    pub files: Vec<Frozen>,
    pub comment_count: usize,
}

// ---------------------------------------------------------------------------------------------
// Paths, as Node's path module (POSIX) treats them
// ---------------------------------------------------------------------------------------------

/// `path.resolve(base, input)` for an absolute `base`: segments joined, `.` and `..` folded.
pub(crate) fn resolve(base: &str, input: &str) -> String {
    let joined = if input.starts_with('/') {
        input.to_owned()
    } else {
        format!("{base}/{input}")
    };
    let mut parts: Vec<&str> = Vec::new();
    for seg in joined.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            s => parts.push(s),
        }
    }
    format!("/{}", parts.join("/"))
}

/// `path.relative(from, to)` for two resolved paths.
pub(crate) fn relative(from: &str, to: &str) -> String {
    let split = |p: &str| -> Vec<String> {
        p.split('/')
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
            .collect()
    };
    let (a, b) = (split(from), split(to));
    let common = a.iter().zip(b.iter()).take_while(|(x, y)| x == y).count();
    let mut out: Vec<String> = std::iter::repeat_n("..".to_owned(), a.len() - common).collect();
    out.extend(b[common..].iter().cloned());
    out.join("/")
}

/// `within(root, candidate)`.
pub(crate) fn within(root: &str, candidate: &str) -> bool {
    let rel = relative(root, candidate);
    rel.is_empty() || (!rel.starts_with("..") && !rel.starts_with('/'))
}

fn real(path: &str) -> Result<String, String> {
    std::fs::canonicalize(path)
        .map(|p| p.to_string_lossy().into_owned())
        .map_err(|e| format!("realpath: {e}"))
}

/// `assertManagedPathHasNoSymlinkComponents`.
fn no_symlink_components(root: &str, target: &str) -> Result<(), String> {
    if !within(root, target) {
        return Err("an attachment that escapes its managed root".into());
    }
    let rel = relative(root, target);
    let segments: Vec<&str> = rel.split('/').filter(|s| !s.is_empty()).collect();
    let mut current = root.to_owned();
    for seg in segments.iter().take(segments.len().saturating_sub(1)) {
        current = format!("{current}/{seg}");
        let meta = std::fs::symlink_metadata(&current).map_err(|e| format!("lstat: {e}"))?;
        if meta.file_type().is_symlink() || !meta.is_dir() {
            return Err("an attachment path with a symlink or non-directory component".into());
        }
    }
    if !within(&real(root)?, &real(target)?) {
        return Err("an attachment whose realpath escapes its managed root".into());
    }
    Ok(())
}

/// `readSourceWithoutFollowingSymlinks` for a project reference.
fn read_source(root: &str, source: &str) -> Result<Vec<u8>, String> {
    let declared = resolve("/", root);
    let resolved = resolve(&declared, source);
    if !within(&declared, &resolved) {
        return Err("an attachment outside the project".into());
    }
    no_symlink_components(&declared, &resolved)?;
    let link = std::fs::symlink_metadata(&resolved).map_err(|e| format!("lstat: {e}"))?;
    if link.file_type().is_symlink() || !link.is_file() {
        return Err("an attachment that is not a regular non-symlink file".into());
    }
    if !within(&real(&declared)?, &real(&resolved)?) {
        return Err("an attachment whose realpath escapes the project".into());
    }
    let mut options = std::fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(nofollow());
    }
    let mut file = options.open(&resolved).map_err(|e| format!("open: {e}"))?;
    let before = file.metadata().map_err(|e| format!("fstat: {e}"))?;
    if !before.is_file() || !same_identity(&link, &before) {
        return Err("an attachment that changed between its check and its open".into());
    }
    if before.len() > FILE_CAP {
        return Err("an attachment over the per-file byte cap".into());
    }
    let mut bytes = Vec::new();
    Read::by_ref(&mut file)
        .take(FILE_CAP + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("read: {e}"))?;
    let after = file.metadata().map_err(|e| format!("fstat: {e}"))?;
    if bytes.len() as u64 != before.len()
        || after.len() != before.len()
        || !same_identity(&before, &after)
        || after.modified().ok() != before.modified().ok()
    {
        return Err("an attachment that changed while it was frozen".into());
    }
    Ok(bytes)
}

/// `O_NOFOLLOW`: 0o400000 on Linux, 0x100 on macOS and the BSDs.
#[cfg(unix)]
fn nofollow() -> i32 {
    if cfg!(target_os = "linux") {
        0o400_000
    } else {
        0x100
    }
}

#[cfg(unix)]
fn same_identity(a: &std::fs::Metadata, b: &std::fs::Metadata) -> bool {
    use std::os::unix::fs::MetadataExt;
    a.dev() == b.dev() && a.ino() == b.ino()
}

#[cfg(not(unix))]
fn same_identity(_: &std::fs::Metadata, _: &std::fs::Metadata) -> bool {
    false
}

// ---------------------------------------------------------------------------------------------
// The type by the bytes
// ---------------------------------------------------------------------------------------------

/// `buffer.toString('ascii', from, to)`: each byte with its high bit unset.
fn ascii(bytes: &[u8], from: usize, to: usize) -> String {
    bytes[from..to.min(bytes.len())]
        .iter()
        .map(|b| char::from(b & 0x7f))
        .collect()
}

/// `mediaTypeFromBytes`: the media type and the copy's extension.
pub(crate) fn media_type(bytes: &[u8]) -> (&'static str, &'static str) {
    if bytes.len() >= 8 && bytes[..8] == [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] {
        return ("image/png", ".png");
    }
    if bytes.len() >= 3 && bytes[..3] == [0xff, 0xd8, 0xff] {
        return ("image/jpeg", ".jpg");
    }
    if bytes.len() >= 6 {
        let head = ascii(bytes, 0, 6);
        if head == "GIF87a" || head == "GIF89a" {
            return ("image/gif", ".gif");
        }
    }
    if bytes.len() >= 12 && ascii(bytes, 0, 4) == "RIFF" && ascii(bytes, 8, 12) == "WEBP" {
        return ("image/webp", ".webp");
    }
    if bytes.len() >= 5 && ascii(bytes, 0, 5) == "%PDF-" {
        return ("application/pdf", ".pdf");
    }
    if bytes.len() >= 4 && bytes[0] == 0x50 && bytes[1] == 0x4b && [3, 5, 7].contains(&bytes[2]) {
        return ("application/zip", ".zip");
    }
    if let Ok(text) = std::str::from_utf8(bytes) {
        if !text.contains('\u{FFFD}') {
            let head = text
                .trim_start_matches(crate::runs::prompt::is_js_space)
                .to_lowercase();
            if head.starts_with("<svg") {
                return ("image/svg+xml", ".svg");
            }
            if head.starts_with("<!doctype html") || head.starts_with("<html") {
                return ("text/html", ".html");
            }
            if (head.starts_with('{') || head.starts_with('[')) && Js::parse(text).is_some() {
                return ("application/json", ".json");
            }
            return ("text/plain", ".txt");
        }
    }
    ("application/octet-stream", ".bin")
}

// ---------------------------------------------------------------------------------------------
// The freeze
// ---------------------------------------------------------------------------------------------

impl TaskInputs {
    /// `createOdNextTaskInputSnapshot` before it writes: the project references (`attachments`,
    /// empty strings left out as the route leaves them out), then the inherited files of the task a
    /// follow-up continues (one already frozen with the same kind and digest is skipped).
    pub(crate) fn freeze(
        project_root: &Path,
        attachments: &[String],
        inherited: &[Frozen],
        comment_count: usize,
    ) -> Result<TaskInputs, String> {
        let root = resolve("/", &project_root.to_string_lossy());
        let sources: Vec<&String> = attachments.iter().filter(|a| !a.is_empty()).collect();
        if sources.len() > COUNT_CAP {
            return Err("more attachments than the task cap".into());
        }
        let mut files: Vec<Frozen> = Vec::new();
        let mut total: u64 = 0;
        let mut add = |frozen: Frozen, files: &mut Vec<Frozen>| -> Result<(), String> {
            if files.len() >= COUNT_CAP || frozen.content.len() as u64 > FILE_CAP {
                return Err("inherited attachments over the task cap".into());
            }
            total += frozen.content.len() as u64;
            if total > TOTAL_CAP {
                return Err("attachments over the task byte cap".into());
            }
            if frozen.kind == "image" && !frozen.media_type.starts_with("image/") {
                return Err("an image attachment whose bytes are not an image".into());
            }
            files.push(frozen);
            Ok(())
        };
        for source in sources {
            let content = read_source(&root, source)?;
            let rel = relative(&root, &resolve(&root, source)).replace('\\', "/");
            let (media, ext) = media_type(&content);
            let frozen = Frozen {
                source_path_hash: Some(sha256_hex(rel.as_bytes())),
                kind: "file".into(),
                media_type: media.into(),
                extension: ext.into(),
                sha256: sha256_hex(&content),
                content,
            };
            add(frozen, &mut files)?;
        }
        for file in inherited {
            if files
                .iter()
                .any(|f| f.kind == file.kind && f.sha256 == file.sha256)
            {
                continue;
            }
            let (media, ext) = media_type(&file.content);
            let frozen = Frozen {
                media_type: media.into(),
                extension: ext.into(),
                ..file.clone()
            };
            add(frozen, &mut files)?;
        }
        Ok(TaskInputs {
            files,
            comment_count,
        })
    }

    fn id(index: usize) -> String {
        format!("attachment-{:03}", index + 1)
    }

    fn relative_path(&self, index: usize) -> String {
        format!(
            "attachments/{}{}",
            Self::id(index),
            self.files[index].extension
        )
    }

    /// The run's `attachmentReferences`: `task-input:attachments/attachment-NNN.ext`.
    #[cfg(test)]
    pub(crate) fn references(&self) -> Vec<String> {
        (0..self.files.len())
            .map(|i| format!("task-input:{}", self.relative_path(i)))
            .collect()
    }

    fn facts(&self) -> Vec<Js> {
        (0..self.files.len())
            .map(|i| {
                let f = &self.files[i];
                #[allow(clippy::cast_precision_loss)] // At most 32.
                let order = (i + 1) as f64;
                Js::obj()
                    .with("id", Self::id(i))
                    .with("order", order)
                    .with("kind", f.kind.as_str())
                    .with("reference", format!("task-input:{}", self.relative_path(i)))
                    .with("mediaType", f.media_type.as_str())
                    .with("bytes", f.bytes())
                    .with("sha256", f.sha256.as_str())
            })
            .collect()
    }

    fn transport() -> Js {
        Js::obj()
            .with("scheme", "task-input")
            .with("rootEnvironmentVariable", "OD_TASK_INPUT_DIR")
            .with("access", "out_of_band")
    }

    /// The manifest's `requestInputFacts` (`OdNextRequestInputFactsV1`).
    pub(crate) fn request_input_facts(&self) -> Js {
        #[allow(clippy::cast_precision_loss)] // A count of comments.
        let comments = self.comment_count as f64;
        Js::obj()
            .with("schema", FACTS_SCHEMA)
            .with("attachmentTransport", Self::transport())
            .with("attachments", Js::Arr(self.facts()))
            .with("comments", Js::obj().with("count", comments))
            .with(
                "workspace",
                Js::obj()
                    .with(
                        "project",
                        Js::obj()
                            .with("reference", "workspace:project")
                            .with("access", "out_of_band"),
                    )
                    .with("linkedDirectories", Js::Arr(Vec::new())),
            )
            .with(
                "mcp",
                Js::obj()
                    .with("serverCount", 0.0)
                    .with("registration", "out_of_band"),
            )
    }

    /// `manifest.json`, as `JSON.stringify(manifest)` writes it.
    pub(crate) fn manifest(&self, task_execution_id: &str, configuration: &Js) -> String {
        let files = (0..self.files.len())
            .map(|i| {
                let f = &self.files[i];
                let mut entry = Js::obj();
                if let Some(hash) = &f.source_path_hash {
                    entry.set("sourcePathHash", Js::Str(hash.clone()));
                }
                entry
                    .with("id", Self::id(i))
                    .with("relativePath", self.relative_path(i))
                    .with("kind", f.kind.as_str())
                    .with("mediaType", f.media_type.as_str())
                    .with("bytes", f.bytes())
                    .with("sha256", f.sha256.as_str())
            })
            .collect();
        Js::obj()
            .with("schema", SNAPSHOT_SCHEMA)
            .with("taskExecutionId", task_execution_id)
            .with("taskConfiguration", configuration.clone())
            .with("requestInputFacts", self.request_input_facts())
            .with("files", Js::Arr(files))
            .stringify()
    }

    /// `serializeOdNextAttachmentFactsV1`: the bundle's `task_metadata/attachments` slot, empty
    /// when nothing is attached.
    pub(crate) fn attachment_facts(&self) -> String {
        if self.files.is_empty() {
            return String::new();
        }
        canonical(
            &Js::obj()
                .with("schema", FACTS_SCHEMA)
                .with("attachmentTransport", Self::transport())
                .with("attachments", Js::Arr(self.facts())),
        )
        .stringify()
    }

    /// `serializeOdNextWorkspaceInputFactsV1`: the bundle's `context/request_input_facts` slot,
    /// empty when the request carried no attachment, comment, MCP server or linked folder.
    pub(crate) fn workspace_facts(&self) -> String {
        if self.files.is_empty() && self.comment_count == 0 {
            return String::new();
        }
        let facts = self.request_input_facts();
        let pick = |k: &str| facts.get(k).cloned().unwrap_or(Js::Null);
        canonical(
            &Js::obj()
                .with("schema", FACTS_SCHEMA)
                .with("comments", pick("comments"))
                .with("mcp", pick("mcp"))
                .with("workspace", pick("workspace")),
        )
        .stringify()
    }

    /// The frozen copies: `attachments/attachment-NNN.ext`, read-only (0400), each read back and
    /// checked against its digest. The caller made the folders and writes the manifest after.
    pub(crate) fn write_files(&self, snapshot_dir: &Path) -> Result<(), String> {
        for (i, f) in self.files.iter().enumerate() {
            let path = snapshot_dir.join(self.relative_path(i));
            let mut options = std::fs::OpenOptions::new();
            options.write(true).create_new(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                options.mode(0o400);
            }
            let mut file = options
                .open(&path)
                .map_err(|e| format!("a frozen attachment: {e}"))?;
            file.write_all(&f.content)
                .and_then(|()| file.sync_all())
                .map_err(|e| format!("a frozen attachment: {e}"))?;
            let back = std::fs::read(&path).map_err(|e| format!("a frozen attachment: {e}"))?;
            if back.len() != f.content.len() || sha256_hex(&back) != f.sha256 {
                return Err("a frozen attachment failed its digest check".into());
            }
        }
        Ok(())
    }

    /// `loadOdNextTaskInputSnapshot`'s files: the manifest must have the digest the task's frozen
    /// identity names and every file its declared size and digest. Anything else (a tampered or
    /// unreadable snapshot) is an `Err`. Each file comes with its `relativePath`.
    pub(crate) fn load(
        snapshots_root: &Path,
        task_execution_id: &str,
        manifest_sha256: &str,
    ) -> Result<Vec<(String, Frozen)>, String> {
        let dir = snapshots_root.join(task_execution_id);
        let meta = std::fs::symlink_metadata(&dir).map_err(|e| format!("the snapshot: {e}"))?;
        if meta.file_type().is_symlink() || !meta.is_dir() {
            return Err("an inherited snapshot that is not a plain folder".into());
        }
        let manifest_path = dir.join("manifest.json");
        let manifest_meta = std::fs::symlink_metadata(&manifest_path)
            .map_err(|e| format!("the inherited manifest: {e}"))?;
        if !manifest_meta.is_file() || manifest_meta.len() > MANIFEST_CAP {
            return Err("an inherited manifest that is not a plain file under its cap".into());
        }
        let bytes =
            std::fs::read(&manifest_path).map_err(|e| format!("the inherited manifest: {e}"))?;
        if sha256_hex(&bytes) != manifest_sha256 {
            return Err("an inherited manifest whose digest changed".into());
        }
        let text = std::str::from_utf8(&bytes).map_err(|_| "an inherited manifest not UTF-8")?;
        let manifest = Js::parse(text).ok_or("an inherited manifest that is not JSON")?;
        let str_of = |v: &Js, k: &str| v.get(k).and_then(Js::as_str).map(str::to_owned);
        if str_of(&manifest, "schema").as_deref() != Some(SNAPSHOT_SCHEMA)
            || str_of(&manifest, "taskExecutionId").as_deref() != Some(task_execution_id)
        {
            return Err("an inherited manifest of another schema or task".into());
        }
        let files = manifest
            .get("files")
            .and_then(Js::as_array)
            .ok_or("an inherited manifest without files")?;
        let facts = manifest
            .get("requestInputFacts")
            .and_then(|f| f.get("attachments"))
            .and_then(Js::as_array)
            .ok_or("an inherited manifest without facts")?;
        if files.len() > COUNT_CAP || facts.len() != files.len() {
            return Err("an inherited manifest whose files and facts disagree".into());
        }
        let mut out = Vec::new();
        let mut total = 0u64;
        for f in files {
            let rel = str_of(f, "relativePath").ok_or("an inherited file without a path")?;
            let kind = str_of(f, "kind").ok_or("an inherited file without a kind")?;
            let sha = str_of(f, "sha256").ok_or("an inherited file without a digest")?;
            let size = f.get("bytes").and_then(Js::as_f64).ok_or("no size")?;
            let well_formed = rel
                .strip_prefix("attachments/attachment-")
                .and_then(|r| r.split_once('.'))
                .is_some_and(|(n, ext)| {
                    n.len() == 3
                        && n.bytes().all(|b| b.is_ascii_digit())
                        && !ext.is_empty()
                        && ext
                            .bytes()
                            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
                });
            if !well_formed
                || (kind != "file" && kind != "image")
                || sha.len() != 64
                || !sha
                    .bytes()
                    .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
            {
                return Err("an inherited file reference that is not well formed".into());
            }
            let path = dir.join(&rel);
            let m =
                std::fs::symlink_metadata(&path).map_err(|e| format!("an inherited file: {e}"))?;
            if !m.is_file() {
                return Err("an inherited file that is not a plain file".into());
            }
            let content = std::fs::read(&path).map_err(|e| format!("an inherited file: {e}"))?;
            #[allow(clippy::cast_precision_loss)] // At most 16 MiB.
            let len = content.len() as f64;
            total += content.len() as u64;
            #[allow(clippy::float_cmp)] // Whole byte counts.
            let same_size = len == size;
            if !same_size
                || content.len() as u64 > FILE_CAP
                || total > TOTAL_CAP
                || sha256_hex(&content) != sha
            {
                return Err("an inherited file whose size or digest changed".into());
            }
            out.push((
                rel,
                Frozen {
                    source_path_hash: str_of(f, "sourcePathHash"),
                    kind,
                    media_type: str_of(f, "mediaType").unwrap_or_default(),
                    extension: String::new(),
                    content,
                    sha256: sha,
                },
            ));
        }
        Ok(out)
    }
}

/// OD-B21: the frozen files of a task a follow-up continues, by the input manifest digest its
/// frozen identity names (`strategy_task_executions.frozen_input_identity_json`).
pub(crate) fn inherited(
    db: &rusqlite::Connection,
    data: &Path,
    task: &str,
) -> Result<Vec<Frozen>, String> {
    let identity: String = db
        .query_row(
            "SELECT frozen_input_identity_json FROM strategy_task_executions WHERE task_execution_id = ?1",
            [task],
            |row| row.get(0),
        )
        .map_err(|e| format!("the continued task's identity: {e}"))?;
    let sha = Js::parse(&identity)
        .and_then(|j| {
            j.get("taskInputManifestSha256")
                .and_then(Js::as_str)
                .map(str::to_owned)
        })
        .ok_or("a continued task without its input manifest digest")?;
    TaskInputs::load(&data.join("od-next-task-inputs"), task, &sha)
        .map(|files| files.into_iter().map(|(_, f)| f).collect())
        .map_err(|why| format!("a continued task whose inputs do not load ({why})"))
}

impl TaskInputs {
    /// The frozen copies as the parity tools list them: `attachments/<name>` with the SHA-256.
    pub(crate) fn listed(&self) -> Vec<(String, String)> {
        (0..self.files.len())
            .map(|i| (self.relative_path(i), self.files[i].sha256.clone()))
            .collect()
    }
}

// ---------------------------------------------------------------------------------------------
// The run's projection (createOdNextRunInputProjection, removeOdNextRunInputProjection)
// ---------------------------------------------------------------------------------------------

/// A run's read-only copy of its task's inputs: `<data>/od-next-run-inputs/<task>/<run>/`
/// (`OD_TASK_INPUT_DIR`), and the task folder above it the agent may read (`projectionAccessRoot`).
#[derive(Debug, Clone)]
pub(crate) struct Projection {
    pub dir: PathBuf,
    pub access_root: PathBuf,
}

#[cfg(unix)]
fn chmod(path: &Path, mode: u32) -> std::io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode))
}

#[cfg(not(unix))]
fn chmod(_: &Path, _: u32) -> std::io::Result<()> {
    Ok(())
}

impl Projection {
    /// `createOdNextRunInputProjection`: the task's frozen files (verified again) copied 0444 into
    /// the run's folder, its folders 0555, the task folder 0700.
    pub(crate) fn create(
        data: &Path,
        task_execution_id: &str,
        manifest_sha256: &str,
        run: &str,
    ) -> Result<Projection, String> {
        let files = TaskInputs::load(
            &data.join("od-next-task-inputs"),
            task_execution_id,
            manifest_sha256,
        )?;
        let root = data.join("od-next-run-inputs");
        let task_root = root.join(task_execution_id);
        let dir = task_root.join(run);
        let io = |e: std::io::Error| format!("the run's task inputs: {e}");
        std::fs::create_dir_all(&root).map_err(io)?;
        if !task_root.exists() {
            std::fs::create_dir(&task_root).map_err(io)?;
        }
        chmod(&task_root, 0o700).map_err(io)?;
        let projection = Projection {
            dir: dir.clone(),
            access_root: task_root.clone(),
        };
        let made = (|| -> std::io::Result<()> {
            remove_tree(&dir);
            std::fs::create_dir(&dir)?;
            chmod(&dir, 0o700)?;
            let attachments = dir.join("attachments");
            std::fs::create_dir(&attachments)?;
            chmod(&attachments, 0o700)?;
            for (rel, file) in &files {
                let target = dir.join(rel);
                let mut out = std::fs::OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .open(&target)?;
                out.write_all(&file.content)?;
                drop(out);
                chmod(&target, 0o444)?;
            }
            chmod(&attachments, 0o555)?;
            chmod(&dir, 0o555)?;
            chmod(&task_root, 0o700)
        })();
        if let Err(e) = made {
            projection.remove();
            return Err(io(e));
        }
        Ok(projection)
    }

    /// `removeOdNextRunInputProjection`: the run's folder, then the task folder when empty.
    pub(crate) fn remove(&self) {
        remove_tree(&self.dir);
        let _ = std::fs::remove_dir(&self.access_root);
    }
}

/// A projection folder made writable again, then removed.
fn remove_tree(dir: &Path) {
    if !dir.exists() {
        return;
    }
    let _ = chmod(dir, 0o700);
    let attachments = dir.join("attachments");
    if attachments.exists() {
        let _ = chmod(&attachments, 0o700);
    }
    let _ = std::fs::remove_dir_all(dir);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_as_node_resolves_them() {
        assert_eq!(resolve("/a/b", "c/../d"), "/a/b/d");
        assert_eq!(resolve("/a/b", "../../../x"), "/x");
        assert_eq!(resolve("/a/b", "/etc/passwd"), "/etc/passwd");
        assert_eq!(relative("/a/b", "/a/b"), "");
        assert_eq!(relative("/a/b", "/a/c/d"), "../c/d");
        assert!(within("/a/b", "/a/b/c"));
        assert!(!within("/a/b", "/a/bc"));
        assert!(!within("/a/b", &resolve("/a/b", "../x")));
    }

    #[test]
    fn types_by_the_bytes() {
        let png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0];
        assert_eq!(media_type(&png), ("image/png", ".png"));
        assert_eq!(
            media_type(&[0xff, 0xd8, 0xff, 0xe0]),
            ("image/jpeg", ".jpg")
        );
        assert_eq!(media_type(b"GIF89a.."), ("image/gif", ".gif"));
        assert_eq!(media_type(b"RIFF\0\0\0\0WEBPVP8 "), ("image/webp", ".webp"));
        assert_eq!(media_type(b"%PDF-1.7"), ("application/pdf", ".pdf"));
        assert_eq!(media_type(b"PK\x03\x04"), ("application/zip", ".zip"));
        assert_eq!(media_type(b"  <SVG x>"), ("image/svg+xml", ".svg"));
        assert_eq!(media_type(b"<!DOCTYPE html>"), ("text/html", ".html"));
        assert_eq!(media_type(b" {\"a\":1}"), ("application/json", ".json"));
        assert_eq!(media_type(b"{nope"), ("text/plain", ".txt"));
        assert_eq!(
            media_type(&[0xc3, 0x28]),
            ("application/octet-stream", ".bin")
        );
        assert_eq!(media_type(b""), ("text/plain", ".txt"));
    }
}
