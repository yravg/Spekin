//! The versions of a page, kept where and how the engine keeps them:
//! `<project>/.file-versions/<first 24 hex of sha256(name)>/manifest.json` and one file per
//! version beside it. Both servers can therefore read each other's history.

use std::fs;
use std::path::{Path, PathBuf};

use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use spekin_store_fs::write_atomic;

use super::fail::Fail;
use super::names::{VERSION_ROOT, is_html, is_version_path, kind_for, mime_for, validate_path};

const MANIFEST: &str = "manifest.json";
/// Fields a stored entry may carry beside the ones every version has.
const OPTIONAL: [&str; 5] = [
    "promptSource",
    "restoreFromVersionId",
    "contentDigest",
    "parentVersionId",
    "origin",
];

/// The kept history of one file: entries as stored, and which one is current.
pub(crate) struct History {
    entries: Vec<Map<String, Value>>,
    current: Option<String>,
    deleted: bool,
}

/// What a new version is made with.
#[derive(Default)]
pub(crate) struct Options {
    pub prompt: Option<String>,
    pub prompt_source: Option<&'static str>,
    /// `ai`, `manual` or `restore`; none is inferred as the engine infers it.
    pub source: Option<&'static str>,
    pub label: Option<String>,
    pub restore_from: Option<String>,
    pub parent: Option<String>,
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn digest(text: &str) -> String {
    hex(&Sha256::digest(text.as_bytes()))
}

fn is_version_id(id: &str) -> bool {
    !id.is_empty()
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-'))
}

/// A file name that may have versions, in its clean form.
pub(crate) fn user_file_name(name: &str) -> Result<String, Fail> {
    let safe = validate_path(name)?;
    if is_version_path(&safe) {
        return Err(Fail::coded("ENOENT", "file not found"));
    }
    Ok(safe)
}

/// The folder of one file's history. Neither it nor the store may be a link: a write would
/// follow it out of the project.
fn root(project: &Path, name: &str) -> Result<PathBuf, Fail> {
    let store = project.join(VERSION_ROOT);
    let root = store.join(&hex(&Sha256::digest(name.as_bytes()))[..24]);
    for path in [&store, &root] {
        if path.symlink_metadata().is_ok_and(|m| m.is_symlink()) {
            return Err(Fail::coded(
                "EPATHESCAPE",
                "path escapes project dir via symlink",
            ));
        }
    }
    Ok(root)
}

/// Read a file of the history; a link in its place is refused.
fn read_kept(path: &Path) -> Result<Vec<u8>, Fail> {
    if path.symlink_metadata().is_ok_and(|m| m.is_symlink()) {
        return Err(Fail::coded(
            "EPATHESCAPE",
            "path escapes project dir via symlink",
        ));
    }
    fs::read(path).map_err(|e| Fail::io(&e, "open", path))
}

/// One stored entry, with the fields a damaged one lacks filled in as the engine fills them.
fn normalise(raw: &Value, name: &str, index: usize) -> Option<Map<String, Value>> {
    let raw = raw.as_object()?;
    let id = raw.get("id")?.as_str().filter(|id| is_version_id(id))?;
    let text = |key: &str| raw.get(key).and_then(Value::as_str);
    let version = raw
        .get("version")
        .filter(|v| v.is_number())
        .cloned()
        .unwrap_or(json!(index + 1));
    let prompt_source =
        text("promptSource").filter(|s| ["message", "project", "manual", "restore"].contains(s));
    let restore = text("restoreFromVersionId").filter(|v| is_version_id(v));
    let source = text("source")
        .filter(|s| ["ai", "manual", "restore", "sync"].contains(s))
        .unwrap_or_else(|| infer_source(prompt_source, restore));
    let content = text("contentPath")
        .filter(|p| {
            p.ends_with(".html")
                && !p.contains("..")
                && p.chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
        })
        .map_or_else(|| format!("{id}.html"), str::to_owned);
    let mut entry = Map::new();
    entry.insert("id".into(), json!(id));
    entry.insert("fileName".into(), json!(name));
    entry.insert("version".into(), version.clone());
    let label = text("label").filter(|l| !l.trim().is_empty());
    entry.insert(
        "label".into(),
        label.map_or_else(|| json!(format!("Version {version}")), |l| json!(l)),
    );
    let number = |key: &str| raw.get(key).filter(|v| v.is_number()).cloned();
    entry.insert(
        "createdAt".into(),
        number("createdAt").unwrap_or_else(|| json!(super::now())),
    );
    entry.insert("source".into(), json!(source));
    let prompt = text("prompt").map(str::trim).filter(|p| !p.is_empty());
    entry.insert("prompt".into(), json!(prompt));
    entry.insert("size".into(), number("size").unwrap_or(json!(0)));
    entry.insert("mime".into(), json!(text("mime").unwrap_or(mime_for(name))));
    entry.insert("kind".into(), json!(text("kind").unwrap_or(kind_for(name))));
    entry.insert("contentPath".into(), json!(content));
    if let Some(source) = prompt_source {
        entry.insert("promptSource".into(), json!(source));
    }
    if let Some(restore) = restore {
        entry.insert("restoreFromVersionId".into(), json!(restore));
    }
    if let Some(digest) = text("contentDigest").filter(|d| {
        d.len() == 64
            && d.chars()
                .all(|c| c.is_ascii_digit() || ('a'..='f').contains(&c))
    }) {
        entry.insert("contentDigest".into(), json!(digest));
    }
    if let Some(parent) = text("parentVersionId").filter(|v| is_version_id(v)) {
        entry.insert("parentVersionId".into(), json!(parent));
    }
    // Where an agent's version came from; kept as it was stored.
    if let Some(origin) = raw.get("origin").filter(|o| o.is_object()) {
        entry.insert("origin".into(), origin.clone());
    }
    Some(entry)
}

fn infer_source(prompt_source: Option<&str>, restore: Option<&str>) -> &'static str {
    if restore.is_some() || prompt_source == Some("restore") {
        "restore"
    } else if prompt_source == Some("manual") {
        "manual"
    } else {
        "ai"
    }
}

fn text<'a>(entry: &'a Map<String, Value>, key: &str) -> &'a str {
    entry.get(key).and_then(Value::as_str).unwrap_or_default()
}

impl History {
    pub fn read(project: &Path, name: &str) -> Result<Self, Fail> {
        let path = root(project, name)?.join(MANIFEST);
        let raw = match read_kept(&path) {
            Ok(raw) => raw,
            Err(e) if e.is_missing() => {
                return Ok(Self {
                    entries: Vec::new(),
                    current: None,
                    deleted: false,
                });
            }
            Err(e) => return Err(e),
        };
        let raw: Value = serde_json::from_slice(&raw)
            .map_err(|e| Fail::other(format!("the version manifest is damaged: {e}")))?;
        let entries: Vec<_> = raw["entries"]
            .as_array()
            .into_iter()
            .flatten()
            .enumerate()
            .filter_map(|(index, entry)| normalise(entry, name, index))
            .collect();
        let current = if raw["schemaVersion"].as_f64().is_some_and(|v| v >= 2.0) {
            raw["currentVersionId"]
                .as_str()
                .filter(|id| entries.iter().any(|e| text(e, "id") == *id))
                .map(str::to_owned)
        } else {
            entries.last().map(|e| text(e, "id").to_owned())
        };
        let deleted = raw["deletedAt"].as_f64().is_some_and(|at| at > 0.0);
        Ok(Self {
            entries,
            current,
            deleted,
        })
    }

    /// The version as the API answers it.
    fn public(&self, entry: &Map<String, Value>) -> Value {
        let mut version = Map::new();
        for key in [
            "id",
            "fileName",
            "version",
            "label",
            "createdAt",
            "source",
            "prompt",
            "size",
            "mime",
            "kind",
        ]
        .iter()
        .chain(&OPTIONAL)
        {
            if let Some(value) = entry.get(*key) {
                version.insert((*key).to_owned(), value.clone());
            }
        }
        let current = self.current.as_deref() == Some(text(entry, "id"));
        version.insert("current".into(), json!(current));
        Value::Object(version)
    }

    pub fn versions(&self) -> Vec<Value> {
        self.entries.iter().map(|e| self.public(e)).collect()
    }

    fn find(&self, id: &str) -> Option<&Map<String, Value>> {
        self.entries.iter().find(|e| text(e, "id") == id)
    }
}

fn write_manifest(
    root: &Path,
    name: &str,
    entries: &[Map<String, Value>],
    current: Option<&str>,
    deleted_at: Option<i64>,
) -> Result<(), Fail> {
    let mut manifest = json!({
        "schemaVersion": 2, "fileName": name, "currentVersionId": current, "entries": entries,
    });
    if let Some(at) = deleted_at {
        manifest["deletedAt"] = json!(at);
    }
    let path = root.join(MANIFEST);
    let bytes = serde_json::to_vec_pretty(&manifest)
        .map_err(|e| Fail::other(format!("cannot encode the version manifest: {e}")))?;
    write_atomic(&path, &bytes).map_err(|e| Fail::io(&e, "open", &path))
}

/// One kept version and its content.
pub(crate) fn read_one(project: &Path, name: &str, id: &str) -> Result<(Value, String), Fail> {
    let name = user_file_name(name)?;
    let id = id.trim();
    if !is_version_id(id) {
        return Err(Fail::coded("EINVAL", "version id required"));
    }
    let history = History::read(project, &name)?;
    let entry = history
        .find(id)
        .ok_or_else(|| Fail::coded("ENOENT", "version not found"))?;
    let path = root(project, &name)?.join(text(entry, "contentPath"));
    let content = String::from_utf8_lossy(&read_kept(&path)?).into_owned();
    Ok((history.public(entry), content))
}

/// Keep `content` as a new version, which becomes the current one. The caller holds the lock.
pub(crate) fn create(
    project: &Path,
    name: &str,
    content: &str,
    options: Options,
    new_id: &mut dyn FnMut() -> String,
) -> Result<Value, Fail> {
    let root = root(project, name)?;
    let made = |root: &Path| fs::create_dir_all(root).map_err(|e| Fail::io(&e, "mkdir", root));
    made(&root)?;
    let mut history = History::read(project, name)?;
    let restore = options.restore_from.as_deref();
    // A new file under a deleted one's name starts its own history, unless it restores it.
    if history.deleted && restore.is_none_or(|id| history.find(id).is_none()) {
        fs::remove_dir_all(&root).map_err(|e| Fail::io(&e, "rm", &root))?;
        made(&root)?;
        history.entries.clear();
        history.current = None;
    }
    let restored = restore.and_then(|id| history.find(id)).cloned();
    let explicit_parent = options
        .parent
        .as_deref()
        .filter(|id| history.current.as_deref() == Some(*id))
        .and_then(|id| history.find(id))
        .cloned();
    let number = history
        .entries
        .iter()
        .filter_map(|e| e.get("version").and_then(Value::as_i64))
        .max()
        .unwrap_or(0)
        .max(0)
        + 1;
    let id = new_id();
    let content_path = format!("{number:04}-{id}.html");
    let source = options
        .source
        .unwrap_or_else(|| infer_source(options.prompt_source, restore));
    let label = options
        .label
        .as_deref()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .map_or_else(
            || match restored.as_ref().and_then(|r| r.get("version")) {
                Some(from) => format!("Version {number} · restored from v{from}"),
                None => format!("Version {number}"),
            },
            str::to_owned,
        );
    let prompt = options
        .prompt
        .as_deref()
        .map(str::trim)
        .filter(|p| !p.is_empty());
    let Value::Object(mut entry) = json!({
        "id": id, "fileName": name, "version": number, "label": label, "createdAt": super::now(),
        "source": source, "prompt": prompt, "size": content.len(), "mime": mime_for(name),
        "kind": kind_for(name), "contentPath": content_path, "contentDigest": digest(content),
    }) else {
        return Err(Fail::other("a version is an object"));
    };
    if let Some(prompt_source) = options.prompt_source {
        entry.insert("promptSource".into(), json!(prompt_source));
    }
    if let Some(restore) = restore.filter(|id| is_version_id(id)) {
        entry.insert("restoreFromVersionId".into(), json!(restore));
    }
    // A restored or hand-edited version names the one it came from, and keeps its origin.
    let parent = match source {
        "restore" => restored,
        "manual" => explicit_parent,
        _ => None,
    };
    if let Some(parent) = parent.filter(|p| p.contains_key("contentDigest")) {
        entry.insert("parentVersionId".into(), json!(text(&parent, "id")));
        if let Some(origin) = parent.get("origin") {
            entry.insert("origin".into(), origin.clone());
        }
    }
    let path = root.join(&content_path);
    write_atomic(&path, content.as_bytes()).map_err(|e| Fail::io(&e, "open", &path))?;
    history.entries.push(entry);
    write_manifest(&root, name, &history.entries, Some(&id), None)?;
    history.current = Some(id);
    Ok(history.public(&history.entries[history.entries.len() - 1]))
}

/// The current version when it already holds `content`, else a new one. `None` for a file
/// that is not a page. The caller holds the lock.
pub(crate) fn ensure_current(
    project: &Path,
    name: &str,
    content: &str,
    options: Options,
    new_id: &mut dyn FnMut() -> String,
) -> Result<Option<Value>, Fail> {
    if !is_html(name) {
        return Ok(None);
    }
    let history = History::read(project, name)?;
    let current = history.current.as_deref().and_then(|id| history.find(id));
    if let Some(entry) = current.filter(|_| !history.deleted) {
        let path = root(project, name)?.join(text(entry, "contentPath"));
        let kept = match read_kept(&path) {
            Ok(kept) => Some(kept),
            Err(e) if e.is_missing() => None,
            Err(e) => return Err(e),
        };
        let source = options.source.unwrap_or_else(|| {
            infer_source(options.prompt_source, options.restore_from.as_deref())
        });
        // An agent's version is new when what it came from differs; this server records none.
        if kept.is_some_and(|k| k == content.as_bytes())
            && (source != "ai" || !entry.contains_key("origin"))
        {
            return Ok(Some(history.public(entry)));
        }
    }
    create(project, name, content, options, new_id).map(Some)
}

/// `Some(id)` when the version `id` is the file's content, so that a save may follow it.
pub(crate) fn matching_parent(
    project: &Path,
    name: &str,
    content: &str,
    id: &str,
) -> Option<String> {
    let history = History::read(project, name).ok()?;
    let entry = history.find(id.trim())?;
    (entry.get("contentDigest")?.as_str()? == digest(content)).then(|| id.trim().to_owned())
}

/// Note that a page was deleted: its history stays until a new file takes the name.
pub(crate) fn mark_deleted(project: &Path, name: &str) -> Result<(), Fail> {
    let name = user_file_name(name)?;
    if !is_html(&name) {
        return Ok(());
    }
    let history = History::read(project, &name)?;
    if history.entries.is_empty() {
        return Ok(());
    }
    write_manifest(
        &root(project, &name)?,
        &name,
        &history.entries,
        history.current.as_deref(),
        Some(super::now()),
    )
}

/// Move a renamed page's history to its new name.
pub(crate) fn rename(project: &Path, from: &str, to: &str) -> Result<(), Fail> {
    let (from, to) = (user_file_name(from)?, user_file_name(to)?);
    if from == to || !is_html(&from) || !is_html(&to) {
        return Ok(());
    }
    let (old_root, new_root) = (root(project, &from)?, root(project, &to)?);
    if !old_root.exists() {
        return Ok(());
    }
    let remove = |path: &Path| fs::remove_dir_all(path).map_err(|e| Fail::io(&e, "rm", path));
    let history = History::read(project, &from)?;
    if history.deleted {
        remove(&old_root)?;
        if History::read(project, &to)?.deleted {
            remove(&new_root)?;
        }
        return Ok(());
    }
    let renamed: Vec<_> = history
        .entries
        .iter()
        .cloned()
        .map(|mut entry| {
            entry.insert("fileName".into(), json!(to));
            entry
        })
        .collect();
    let existing = History::read(project, &to)?;
    if existing.deleted {
        remove(&new_root)?;
    }
    if !new_root.exists() {
        fs::rename(&old_root, &new_root).map_err(|e| Fail::io(&e, "rename", &old_root))?;
        return write_manifest(&new_root, &to, &renamed, history.current.as_deref(), None);
    }
    // Two histories meet: keep both.
    let mut entries = if existing.deleted {
        Vec::new()
    } else {
        existing.entries
    };
    for entry in renamed {
        if entries.iter().any(|e| text(e, "id") == text(&entry, "id")) {
            continue;
        }
        let file = text(&entry, "contentPath");
        let source = old_root.join(file);
        match fs::rename(&source, new_root.join(file)) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(Fail::io(&e, "rename", &source)),
        }
        entries.push(entry);
    }
    let current = history.current.or(existing.current);
    write_manifest(&new_root, &to, &entries, current.as_deref(), None)?;
    remove(&old_root)
}
