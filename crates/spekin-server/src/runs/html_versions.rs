//! AI HTML versions (.file-versions) and inferred manifest sidecars at the end of a run.
//!
//! OD-B13 (in progress). Ported from the OpenDesign daemon (Apache-2.0, copyright the OpenDesign authors; see NOTICE).
//!
//! Two pieces of the daemon's run finalisation, byte for byte:
//!
//! 1. [`snapshot_ai_html_versions_for_run`] ports `snapshotAiHtmlVersionsForRun`
//!    (apps/daemon/src/run-html-version-snapshots.ts 82-133) and the parts of
//!    apps/daemon/src/project-file-versions.ts it drives (`ensureCurrentProjectFileVersion` 664-719,
//!    `createProjectFileVersionUnlocked` 491-561, the manifest reader and writer 182-395). Each
//!    touched page gets `<projectsRoot>/<projectId>/.file-versions/<first 24 hex of
//!    sha256(name)>/NNNN-<id>.html` and `manifest.json` (schemaVersion 2), unless its content is
//!    the current version's already. [latest_run_prompt] is server.ts 12362-12391, the prompt the
//!    versions record.
//! 2. [`reconcile_run_html_manifests`] ports the loop server.ts 17420-17445 runs when a run closes, with
//!    `listFiles` (projects.ts 149-161, 283-323), `isRunTouchedProjectFile` (projects.ts 61-64)
//!    and `reconcileHtmlArtifactManifest` (projects.ts 969-1025, artifacts/manifest.ts 86-308):
//!    every page changed since the run began (mtime + 1000 >= start) that has no
//!    `<page>.artifact.json` gets an inferred one.
//!
//! The golden `golden/html_versions.json` comes from tools/parity/html-versions-golden.mjs over
//! the compiled daemon.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;
use std::time::{SystemTime, UNIX_EPOCH};

use regex::bytes::Regex;
use sha2::{Digest, Sha256};

use super::js::{self, Js};

/// project-file-versions.ts 15-16.
const VERSION_ROOT: &str = ".file-versions";
const VERSION_MANIFEST: &str = "manifest.json";
/// projects.ts 41.
const RESERVED_PROJECT_FILE_SEGMENTS: [&str; 2] = [".file-versions", ".live-artifacts"];
/// projects.ts 43.
pub(crate) const RUN_ARTIFACT_RECONCILE_MTIME_GRACE_MS: f64 = 1000.0;
/// project-ignored-dirs.ts 4-32.
const IGNORED_PROJECT_DIR_NAMES: [&str; 27] = [
    ".git",
    "node_modules",
    "vendor",
    ".od",
    "debug",
    "dist",
    "build",
    ".build",
    "deriveddata",
    "target",
    ".next",
    ".nuxt",
    ".turbo",
    ".cache",
    ".output",
    "out",
    "coverage",
    ".gradle",
    ".swiftpm",
    ".tmp",
    ".venv",
    "venv",
    "__pycache__",
    ".mypy_cache",
    ".pytest_cache",
    ".tox",
    ".ruff_cache",
];
/// The error code the daemon gives a failed snapshot (run-html-version-snapshots.ts 61).
pub(crate) const HTML_VERSION_SNAPSHOT_FAILED: &str = "HTML_VERSION_SNAPSHOT_FAILED";

/// The query server.ts 12365-12374 runs for the newest user message of the run's conversation;
/// its `content` is what [latest_run_prompt] takes as `latest_user_message`. SQLite's `TRIM`
/// strips spaces only, so a row of other whitespace is still chosen (and then yields no prompt).
pub(crate) const LATEST_USER_MESSAGE_SQL: &str = "SELECT content
               FROM messages
              WHERE conversation_id = ?
                AND role = 'user'
                AND LENGTH(TRIM(content)) > 0
              ORDER BY COALESCE(ended_at, started_at, created_at, 0) DESC,
                       position DESC
              LIMIT 1";

// ---------------------------------------------------------------- JavaScript helpers

/// `String.prototype.trim`'s whitespace: WhiteSpace and LineTerminator (not U+0085).
fn js_space(c: char) -> bool {
    matches!(
        c,
        '\u{9}' | '\u{a}' | '\u{b}' | '\u{c}' | '\u{d}' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200a}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{202f}'
                | '\u{205f}'
                | '\u{3000}'
                | '\u{feff}'
    )
}

fn js_trim(s: &str) -> &str {
    s.trim_matches(js_space)
}

/// `value.length` (UTF-16 units).
fn js_len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// `String(value)` of a JSON value, as `Number(array)` reads it through `Array.prototype.join`.
fn js_string(value: &Js) -> String {
    match value {
        Js::Null => "null".into(),
        Js::Bool(b) => b.to_string(),
        Js::Num(n) => js::number(*n),
        Js::Str(s) => s.clone(),
        Js::Arr(items) => items
            .iter()
            .map(|item| match item {
                Js::Null => String::new(),
                other => js_string(other),
            })
            .collect::<Vec<_>>()
            .join(","),
        Js::Obj(_) => "[object Object]".into(),
    }
}

/// `Number(text)` (StringToNumber).
fn string_to_number(text: &str) -> f64 {
    let s = js_trim(text);
    if s.is_empty() {
        return 0.0;
    }
    match s {
        "Infinity" | "+Infinity" => return f64::INFINITY,
        "-Infinity" => return f64::NEG_INFINITY,
        _ => {}
    }
    let radix = match s.get(..2) {
        Some("0x" | "0X") => Some(16),
        Some("0o" | "0O") => Some(8),
        Some("0b" | "0B") => Some(2),
        _ => None,
    };
    if let Some(radix) = radix {
        let digits = &s[2..];
        if digits.is_empty() || !digits.chars().all(|c| c.is_digit(radix)) {
            return f64::NAN;
        }
        return match u128::from_str_radix(digits, radix) {
            #[allow(clippy::cast_precision_loss)] // As JavaScript rounds it.
            Ok(n) => n as f64,
            Err(_) => digits.chars().fold(0.0, |acc, c| {
                acc * f64::from(radix) + f64::from(c.to_digit(radix).unwrap_or(0))
            }),
        };
    }
    // StrDecimalLiteral: sign, digits with at most one point (some digit somewhere), exponent.
    let body = s.strip_prefix(['+', '-']).unwrap_or(s);
    let (mantissa, exponent) = match body.find(['e', 'E']) {
        Some(at) => (&body[..at], Some(&body[at + 1..])),
        None => (body, None),
    };
    let mut parts = mantissa.splitn(2, '.');
    let whole = parts.next().unwrap_or_default();
    let fraction = parts.next().unwrap_or_default();
    let digits = |t: &str| t.bytes().all(|b| b.is_ascii_digit());
    if !digits(whole) || !digits(fraction) || whole.len() + fraction.len() == 0 {
        return f64::NAN;
    }
    if let Some(exponent) = exponent {
        let e = exponent.strip_prefix(['+', '-']).unwrap_or(exponent);
        if e.is_empty() || !digits(e) {
            return f64::NAN;
        }
    }
    s.parse::<f64>().unwrap_or(f64::NAN)
}

/// `Number(value)`; an absent key is `undefined` (NaN).
fn to_number(value: Option<&Js>) -> f64 {
    match value {
        None | Some(Js::Obj(_)) => f64::NAN,
        Some(Js::Null) => 0.0,
        Some(Js::Bool(b)) => f64::from(u8::from(*b)),
        Some(Js::Num(n)) => *n,
        Some(Js::Str(s)) => string_to_number(s),
        Some(arr @ Js::Arr(_)) => string_to_number(&js_string(arr)),
    }
}

/// `JSON.stringify(value, null, 2)`.
pub(crate) fn stringify_pretty(value: &Js) -> String {
    fn write(value: &Js, depth: usize, out: &mut String) {
        let pad = |out: &mut String, n: usize| out.extend(std::iter::repeat_n(' ', n * 2));
        match value {
            Js::Arr(items) if !items.is_empty() => {
                out.push_str("[\n");
                for (i, item) in items.iter().enumerate() {
                    if i > 0 {
                        out.push_str(",\n");
                    }
                    pad(out, depth + 1);
                    write(item, depth + 1, out);
                }
                out.push('\n');
                pad(out, depth);
                out.push(']');
            }
            Js::Obj(entries) if !entries.is_empty() => {
                out.push_str("{\n");
                for (i, (key, item)) in entries.iter().enumerate() {
                    if i > 0 {
                        out.push_str(",\n");
                    }
                    pad(out, depth + 1);
                    out.push_str(&Js::Str(key.clone()).stringify());
                    out.push_str(": ");
                    write(item, depth + 1, out);
                }
                out.push('\n');
                pad(out, depth);
                out.push('}');
            }
            leaf => out.push_str(&leaf.stringify()),
        }
    }
    let mut out = String::new();
    write(value, 0, &mut out);
    out
}

/// The message Node gives a failed `fs` call, for the codes these paths meet.
fn node_error(err: &io::Error, path: &Path) -> String {
    let (code, text, syscall) = match err.kind() {
        io::ErrorKind::NotFound => ("ENOENT", "no such file or directory", "open"),
        io::ErrorKind::IsADirectory => ("EISDIR", "illegal operation on a directory", "read"),
        io::ErrorKind::NotADirectory => ("ENOTDIR", "not a directory", "open"),
        io::ErrorKind::PermissionDenied => ("EACCES", "permission denied", "open"),
        _ => return err.to_string(),
    };
    format!("{code}: {text}, {syscall} '{}'", path.display())
}

/// `fs.readFile(path, 'utf8')`: invalid UTF-8 becomes U+FFFD.
fn read_text(path: &Path) -> io::Result<String> {
    fs::read(path).map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
}

/// Node's `path.extname` of a `/` path.
fn extname(name: &str) -> &str {
    let base = name.rsplit('/').next().unwrap_or(name);
    match base.rfind('.') {
        Some(at) if at > 0 && base != ".." => &base[at..],
        _ => "",
    }
}

/// `/\.html?$/i`.
fn is_html_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.ends_with(".html") || lower.ends_with(".htm")
}

/// `isSafeId` (projects.ts 1600-1605).
fn is_safe_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && !id.bytes().all(|b| b == b'.')
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

/// `validateProjectPath` (projects.ts 1526-1540).
fn validate_project_path(raw: &str) -> Result<String, String> {
    let invalid = || "invalid file name".to_owned();
    if js_trim(raw).is_empty() {
        return Err(invalid());
    }
    let normalized = raw.replace('\\', "/");
    let drive = {
        let b = normalized.as_bytes();
        b.len() >= 2 && b[0].is_ascii_alphabetic() && b[1] == b':'
    };
    if raw.contains('\0') || drive || normalized.starts_with('/') {
        return Err(invalid());
    }
    let parts: Vec<&str> = normalized.split('/').filter(|p| !p.is_empty()).collect();
    if parts.is_empty() || parts.iter().any(|p| *p == "." || *p == "..") {
        return Err(invalid());
    }
    if parts
        .iter()
        .any(|p| RESERVED_PROJECT_FILE_SEGMENTS.contains(p))
    {
        return Err("reserved project path".into());
    }
    Ok(parts.join("/"))
}

/// `isIgnoredProjectDirName` (project-ignored-dirs.ts 34-40).
fn is_ignored_dir_name(name: &str) -> bool {
    let lower = name.to_lowercase();
    IGNORED_PROJECT_DIR_NAMES.contains(&lower.as_str()) || lower.starts_with("deriveddata-")
}

/// Node's posix `path.resolve` of one path (against the working directory when relative).
fn resolve_posix(p: &str) -> Vec<String> {
    let full = if p.starts_with('/') {
        p.to_owned()
    } else {
        let cwd = std::env::current_dir().unwrap_or_default();
        format!("{}/{p}", cwd.to_string_lossy())
    };
    let mut parts: Vec<String> = Vec::new();
    for part in full.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            other => parts.push(other.to_owned()),
        }
    }
    parts
}

/// Node's posix `path.relative(from, to)`.
fn relative_posix(from: &str, to: &str) -> String {
    let from = resolve_posix(from);
    let to = resolve_posix(to);
    let common = from.iter().zip(&to).take_while(|(a, b)| a == b).count();
    let mut out: Vec<&str> = vec![".."; from.len() - common];
    out.extend(to[common..].iter().map(String::as_str));
    out.join("/")
}

// ---------------------------------------------------------------- the version store

/// One stored version (project-file-versions.ts 26-43). `fresh` marks the entry this call made:
/// its keys are written in the order `createProjectFileVersionUnlocked` builds them
/// (contentDigest before promptSource), every other entry in `normalizeManifestEntry`'s order.
#[derive(Debug, Clone)]
struct Entry {
    id: String,
    file_name: String,
    version: f64,
    label: String,
    created_at: f64,
    source: String,
    prompt: Option<String>,
    size: f64,
    mime: String,
    kind: String,
    content_path: String,
    prompt_source: Option<String>,
    restore_from: Option<String>,
    content_digest: Option<String>,
    parent: Option<String>,
    origin: Option<Js>,
    fresh: bool,
}

struct State {
    entries: Vec<Entry>,
    current: Option<String>,
    deleted: bool,
}

/// `VERSION_ID_RE`.
fn version_id(value: Option<&Js>) -> Option<String> {
    let s = value?.as_str()?;
    (!s.is_empty()
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-')))
    .then(|| s.to_owned())
}

/// `normalizePrompt`.
fn normalize_prompt(value: Option<&str>) -> Option<String> {
    let trimmed = js_trim(value?);
    (!trimmed.is_empty()).then(|| trimmed.to_owned())
}

/// `normalizeVersionNumber`.
fn version_number(value: Option<&Js>, fallback: impl FnOnce() -> f64) -> f64 {
    let n = to_number(value);
    if n.is_finite() { n } else { fallback() }
}

/// `ORIGIN_ID_RE`: `^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$`.
fn origin_id(value: &Js) -> Option<String> {
    let s = value.as_str()?;
    let b = s.as_bytes();
    let ok = !b.is_empty()
        && b.len() <= 128
        && b[0].is_ascii_alphanumeric()
        && b[1..]
            .iter()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'_' | b':' | b'-'));
    ok.then(|| s.to_owned())
}

/// `normalizeArtifactOrigin` (project-file-versions.ts 212-245).
fn normalize_origin(value: Option<&Js>) -> Option<Js> {
    let raw = value.filter(|v| v.is_record())?;
    let surface = raw.get("entrySurface")?.as_str()?;
    if !["open_design_ui", "od_cli", "external_mcp", "unknown"].contains(&surface) {
        return None;
    }
    let mut origin = Js::obj().with("entrySurface", surface);
    if surface == "unknown" {
        return Some(origin);
    }
    let plugin = raw.get("externalPluginId");
    if let Some(plugin) = plugin
        && plugin.as_str() != Some("open-design")
    {
        return None;
    }
    let workflow = raw.get("pluginWorkflowId").map(origin_id);
    let run = raw.get("runId").map(origin_id);
    if matches!(workflow, Some(None)) || matches!(run, Some(None)) {
        return None;
    }
    if let Some(plugin) = plugin.and_then(Js::as_str) {
        origin.set("externalPluginId", plugin.into());
    }
    if let Some(Some(workflow)) = workflow {
        origin.set("pluginWorkflowId", workflow.into());
    }
    if let Some(Some(run)) = run {
        origin.set("runId", run.into());
    }
    Some(origin)
}

/// `inferVersionSource` for a stored entry.
fn infer_source(raw: Option<&str>, prompt_source: Option<&str>, restore: bool) -> String {
    if let Some(s) = raw.filter(|s| ["ai", "manual", "restore", "sync"].contains(s)) {
        return s.to_owned();
    }
    if restore || prompt_source == Some("restore") {
        "restore".into()
    } else if prompt_source == Some("manual") {
        "manual".into()
    } else {
        "ai".into()
    }
}

/// `mimeFor` / `kindFor` for the names that reach here (they end in .htm or .html).
fn mime_for(name: &str) -> &'static str {
    match extname(name).to_lowercase().as_str() {
        ".html" | ".htm" => "text/html; charset=utf-8",
        _ => "application/octet-stream",
    }
}

fn kind_for(name: &str) -> &'static str {
    match extname(name).to_lowercase().as_str() {
        ".html" | ".htm" => "html",
        _ => "binary",
    }
}

/// `normalizeManifestEntry` (project-file-versions.ts 285-315).
fn normalize_entry(
    raw: &Js,
    file_name: &str,
    index: usize,
    now: &mut dyn FnMut() -> f64,
) -> Option<Entry> {
    let id = version_id(raw.get("id"))?;
    #[allow(clippy::cast_precision_loss)] // An index of a parsed array.
    let version = version_number(raw.get("version"), || (index + 1) as f64);
    let text = |key: &str| raw.get(key).and_then(Js::as_str);
    let prompt_source = text("promptSource")
        .filter(|s| ["message", "project", "manual", "restore"].contains(s))
        .map(str::to_owned);
    let restore_from = version_id(raw.get("restoreFromVersionId"));
    let content_digest = text("contentDigest")
        .filter(|d| d.len() == 64 && d.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')))
        .map(str::to_owned);
    let parent = version_id(raw.get("parentVersionId"));
    let origin = normalize_origin(raw.get("origin"));
    let label = match text("label") {
        Some(label) if !js_trim(label).is_empty() => label.to_owned(),
        _ => format!("Version {}", js::number(version)),
    };
    let content_path = text("contentPath")
        .filter(|p| {
            p.len() > 5
                && p.ends_with(".html")
                && p[..p.len() - 5]
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
                && !p.contains("..")
        })
        .map_or_else(|| format!("{id}.html"), str::to_owned);
    Some(Entry {
        file_name: file_name.to_owned(),
        version,
        label,
        created_at: version_number(raw.get("createdAt"), &mut *now),
        source: infer_source(
            text("source"),
            prompt_source.as_deref(),
            restore_from.is_some(),
        ),
        prompt: normalize_prompt(text("prompt")),
        size: version_number(raw.get("size"), || 0.0),
        mime: text("mime").unwrap_or(mime_for(file_name)).to_owned(),
        kind: text("kind").unwrap_or(kind_for(file_name)).to_owned(),
        content_path,
        prompt_source,
        restore_from,
        content_digest,
        parent,
        origin,
        fresh: false,
        id,
    })
}

/// `normalizeManifestState` (project-file-versions.ts 317-350).
fn normalize_state(raw: &Js, file_name: &str, now: &mut dyn FnMut() -> f64) -> State {
    let entries: Vec<Entry> = match raw.get("entries").and_then(Js::as_array) {
        Some(items) => items
            .iter()
            .enumerate()
            .filter(|(_, item)| item.is_record())
            .filter_map(|(index, item)| normalize_entry(item, file_name, index, now))
            .collect(),
        None => Vec::new(),
    };
    let current = if to_number(raw.get("schemaVersion")) >= 2.0 {
        version_id(raw.get("currentVersionId")).filter(|id| entries.iter().any(|e| &e.id == id))
    } else {
        entries.last().map(|e| e.id.clone())
    };
    let deleted_at = to_number(raw.get("deletedAt"));
    State {
        entries,
        current,
        deleted: deleted_at.is_finite() && deleted_at > 0.0,
    }
}

/// The message `JSON.parse` throws, as near as serde_json tells it (V8's own wording for an
/// unexpected token names the token; that is not reproduced).
fn json_parse_error(text: &str) -> String {
    match serde_json::from_str::<serde::de::IgnoredAny>(text) {
        Err(e) if e.classify() == serde_json::error::Category::Eof => {
            "Unexpected end of JSON input".into()
        }
        _ => "Unexpected token in JSON".into(),
    }
}

/// `readVersionManifestState` (project-file-versions.ts 356-368).
fn read_state(root: &Path, file_name: &str, now: &mut dyn FnMut() -> f64) -> Result<State, String> {
    let path = root.join(VERSION_MANIFEST);
    match read_text(&path) {
        Ok(text) => match Js::parse(&text) {
            Some(raw) => Ok(normalize_state(&raw, file_name, now)),
            None => Err(json_parse_error(&text)),
        },
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(State {
            entries: Vec::new(),
            current: None,
            deleted: false,
        }),
        Err(e) => Err(node_error(&e, &path)),
    }
}

impl Entry {
    /// The stored entry, in the key order the daemon writes it.
    fn stored(&self) -> Js {
        let mut out = Js::obj()
            .with("id", self.id.as_str())
            .with("fileName", self.file_name.as_str())
            .with("version", self.version)
            .with("label", self.label.as_str())
            .with("createdAt", self.created_at)
            .with("source", self.source.as_str())
            .with("prompt", self.prompt.as_deref())
            .with("size", self.size)
            .with("mime", self.mime.as_str())
            .with("kind", self.kind.as_str())
            .with("contentPath", self.content_path.as_str());
        if self.fresh {
            out.set("contentDigest", self.content_digest.as_deref().into());
        }
        self.optional(&mut out, !self.fresh);
        out
    }

    fn optional(&self, out: &mut Js, with_digest: bool) {
        if let Some(s) = &self.prompt_source {
            out.set("promptSource", s.as_str().into());
        }
        if let Some(s) = &self.restore_from {
            out.set("restoreFromVersionId", s.as_str().into());
        }
        if with_digest && let Some(s) = &self.content_digest {
            out.set("contentDigest", s.as_str().into());
        }
        if let Some(s) = &self.parent {
            out.set("parentVersionId", s.as_str().into());
        }
        if let Some(origin) = &self.origin {
            out.set("origin", origin.clone());
        }
    }

    /// `publicVersion` (project-file-versions.ts 397-417).
    fn public(&self, current: Option<&str>) -> Js {
        let mut out = Js::obj()
            .with("id", self.id.as_str())
            .with("fileName", self.file_name.as_str())
            .with("version", self.version)
            .with("label", self.label.as_str())
            .with("createdAt", self.created_at)
            .with("source", self.source.as_str())
            .with("prompt", self.prompt.as_deref())
            .with("size", self.size)
            .with("mime", self.mime.as_str())
            .with("kind", self.kind.as_str())
            .with("current", current == Some(self.id.as_str()));
        self.optional(&mut out, true);
        out
    }
}

/// `fileVersionKey`: the first 24 hex digits of sha256(name).
fn file_version_key(file_name: &str) -> String {
    Sha256::digest(file_name.as_bytes())
        .iter()
        .take(12)
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// `projectFileVersionContentDigest`.
fn content_digest(text: &str) -> String {
    Sha256::digest(text.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// `writeVersionManifest` (project-file-versions.ts 370-395), without `deletedAt` (a new
/// version never writes one).
fn write_manifest(
    root: &Path,
    file_name: &str,
    entries: &[Entry],
    current: &str,
) -> Result<(), String> {
    fs::create_dir_all(root).map_err(|e| node_error(&e, root))?;
    let manifest = Js::obj()
        .with("schemaVersion", 2.0)
        .with("fileName", file_name)
        .with("currentVersionId", current)
        .with(
            "entries",
            Js::Arr(entries.iter().map(Entry::stored).collect()),
        );
    let path = root.join(VERSION_MANIFEST);
    fs::write(&path, stringify_pretty(&manifest)).map_err(|e| node_error(&e, &path))
}

/// What a new AI version records (`CreateProjectFileVersionOptions` with source `ai`).
struct AiOptions<'a> {
    prompt: Option<&'a str>,
    prompt_source: Option<&'a str>,
}

/// `createProjectFileVersionUnlocked` (project-file-versions.ts 491-561) for an AI version with
/// no origin, no label, no restore and no parent.
fn create_version(
    root: &Path,
    safe_name: &str,
    text: &str,
    options: &AiOptions<'_>,
    ids: &mut dyn FnMut() -> String,
    now: &mut dyn FnMut() -> f64,
) -> Result<Js, String> {
    fs::create_dir_all(root).map_err(|e| node_error(&e, root))?;
    let state = read_state(root, safe_name, now)?;
    let mut entries = state.entries;
    if state.deleted {
        fs::remove_dir_all(root).map_err(|e| node_error(&e, root))?;
        fs::create_dir_all(root).map_err(|e| node_error(&e, root))?;
        entries.clear();
    }
    let at = now();
    let version = entries.iter().fold(0.0_f64, |max, e| {
        let v = if e.version == 0.0 || e.version.is_nan() {
            0.0
        } else {
            e.version
        };
        if v > max { v } else { max }
    }) + 1.0;
    let id = ids();
    #[allow(clippy::cast_precision_loss)] // A byte count, as JavaScript holds it.
    let byte_len = text.len() as f64;
    let number = js::number(version);
    let pad = "0".repeat(4usize.saturating_sub(js_len(&number)));
    let entry = Entry {
        id: id.clone(),
        file_name: safe_name.to_owned(),
        version,
        label: format!("Version {number}"),
        created_at: at,
        source: "ai".into(),
        prompt: normalize_prompt(options.prompt),
        size: byte_len,
        mime: mime_for(safe_name).into(),
        kind: kind_for(safe_name).into(),
        content_path: format!("{pad}{number}-{id}.html"),
        prompt_source: options
            .prompt_source
            .filter(|s| !s.is_empty())
            .map(str::to_owned),
        restore_from: None,
        content_digest: Some(content_digest(text)),
        parent: None,
        origin: None,
        fresh: true,
    };
    let content = root.join(&entry.content_path);
    fs::write(&content, text).map_err(|e| node_error(&e, &content))?;
    let public = entry.public(Some(&id));
    entries.push(entry);
    write_manifest(root, safe_name, &entries, &id)?;
    Ok(public)
}

/// `ensureCurrentProjectFileVersion` (project-file-versions.ts 664-719) for an AI version with
/// no origin: the current version when its content is `text` already, else a new one.
fn ensure_version(
    projects_root: &Path,
    project_id: &str,
    file_name: &str,
    text: &str,
    options: &AiOptions<'_>,
    ids: &mut dyn FnMut() -> String,
    now: &mut dyn FnMut() -> f64,
) -> Result<Option<Js>, String> {
    let safe_name = validate_project_path(file_name)?;
    if safe_name.split('/').any(|p| p == VERSION_ROOT) {
        return Err("file not found".into());
    }
    if !is_html_name(&safe_name) {
        return Ok(None);
    }
    if !is_safe_id(project_id) {
        return Err("invalid project id".into());
    }
    let root = projects_root
        .join(project_id)
        .join(VERSION_ROOT)
        .join(file_version_key(&safe_name));
    let state = read_state(&root, &safe_name, now)?;
    if !state.deleted
        && let Some(current) = state
            .current
            .as_deref()
            .and_then(|id| state.entries.iter().find(|e| e.id == id))
    {
        let prior_path = root.join(&current.content_path);
        match read_text(&prior_path) {
            // An AI version with no origin matches a current version with none.
            Ok(prior) if prior == text && current.origin.is_none() => {
                return Ok(Some(current.public(state.current.as_deref())));
            }
            Ok(_) => {}
            Err(e) if e.kind() == io::ErrorKind::NotFound => {}
            Err(e) => return Err(node_error(&e, &prior_path)),
        }
    }
    create_version(&root, &safe_name, text, options, ids, now).map(Some)
}

// ---------------------------------------------------------------- 1. snapshots

/// What [snapshot_ai_html_versions_for_run] works on (`AiHtmlVersionSnapshotInput`,
/// run-html-version-snapshots.ts 14-23, without `origin` and `metadata`).
pub(crate) struct SnapshotInput<'a> {
    /// The daemon's `PROJECTS_DIR`: versions live in `<projects_root>/<project_id>/.file-versions`
    /// even for an imported folder.
    pub projects_root: &'a Path,
    pub project_id: &'a str,
    /// The folder the run wrote in (`outcome.projectRoot`).
    pub project_root: &'a Path,
    /// `diff.touchedPaths`: the run's touched files, absolute, as the artifact diff gives them.
    pub touched_paths: &'a [String],
    pub prompt: Option<&'a str>,
    pub prompt_source: Option<&'a str>,
}

/// One page versioned (`AiHtmlVersionSnapshot`): its project path and the version as the API
/// answers it (`publicVersion`, with `current`).
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct AiHtmlVersionSnapshot {
    pub file_name: String,
    pub version: Js,
}

/// One page that could not be versioned (`AiHtmlVersionSnapshotFailure`).
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct SnapshotFailure {
    pub file_name: String,
    pub message: String,
}

/// `AiHtmlVersionSnapshotError` (run-html-version-snapshots.ts 60-77): the pages that failed.
/// The other pages were versioned all the same, as `Promise.allSettled` lets them be.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct SnapshotError {
    pub failures: Vec<SnapshotFailure>,
}

impl SnapshotError {
    /// `formatAiHtmlVersionSnapshotError`.
    pub(crate) fn message(&self) -> String {
        if let [one] = self.failures.as_slice() {
            return format!(
                "HTML version snapshot failed for {}: {}",
                one.file_name, one.message
            );
        }
        format!(
            "HTML version snapshots failed for {} files",
            self.failures.len()
        )
    }

    /// The `details` of the run's `html_version_snapshot_failed` diagnostic
    /// (server.ts 17788-17800): `{ failures: [{ fileName, message }] }`.
    pub(crate) fn details(&self) -> Js {
        let failures = self
            .failures
            .iter()
            .map(|f| {
                Js::obj()
                    .with("fileName", f.file_name.as_str())
                    .with("message", f.message.as_str())
            })
            .collect();
        Js::obj().with("failures", Js::Arr(failures))
    }
}

/// The function's return value as JSON: `{ snapshots: [{ fileName, version }] }`.
#[cfg_attr(not(test), allow(dead_code))] // Read by the golden test; not wired yet.
pub(crate) fn snapshots_js(snapshots: &[AiHtmlVersionSnapshot]) -> Js {
    let items = snapshots
        .iter()
        .map(|s| {
            Js::obj()
                .with("fileName", s.file_name.as_str())
                .with("version", s.version.clone())
        })
        .collect();
    Js::obj().with("snapshots", Js::Arr(items))
}

/// `snapshotAiHtmlVersionsForRun` (run-html-version-snapshots.ts 82-133) for a run with no
/// plugin origin: every touched `.htm`/`.html` inside `project_root` (once each, in touched
/// order) gets an AI version unless its content is its current version already, whose
/// `{fileName, version}` is then returned instead. `ids` stands for `randomUUID` (one call per
/// new version, in the order of the touched paths) and `now` for `Date.now` (once per new
/// version, and for each stored entry that lacks a usable `createdAt`). The daemon runs the pages
/// in parallel under a per-file lock; this runs them one after another.
pub(crate) fn snapshot_ai_html_versions_for_run(
    input: &SnapshotInput<'_>,
    ids: &mut dyn FnMut() -> String,
    now: &mut dyn FnMut() -> f64,
) -> Result<Vec<AiHtmlVersionSnapshot>, SnapshotError> {
    if input.project_id.is_empty() || input.touched_paths.is_empty() {
        return Ok(Vec::new());
    }
    let project_root = input.project_root.to_string_lossy();
    let mut seen: Vec<String> = Vec::new();
    let mut work: Vec<(&str, String)> = Vec::new();
    for file_path in input.touched_paths {
        if !is_html_name(file_path) {
            continue;
        }
        let relative = relative_posix(&project_root, file_path);
        if relative.is_empty() || relative.starts_with("..") || relative.starts_with('/') {
            continue;
        }
        if seen.contains(&relative) {
            continue;
        }
        seen.push(relative.clone());
        work.push((file_path, relative));
    }
    let options = AiOptions {
        prompt: input.prompt,
        prompt_source: input.prompt_source,
    };
    let mut snapshots = Vec::new();
    let mut failures = Vec::new();
    for (file_path, rel) in work {
        let path = Path::new(file_path);
        let outcome = read_text(path)
            .map_err(|e| node_error(&e, path))
            .and_then(|content| {
                ensure_version(
                    input.projects_root,
                    input.project_id,
                    &rel,
                    &content,
                    &options,
                    ids,
                    now,
                )
            });
        match outcome {
            Ok(Some(version)) => snapshots.push(AiHtmlVersionSnapshot {
                file_name: rel,
                version,
            }),
            Ok(None) => {}
            Err(message) => failures.push(SnapshotFailure {
                file_name: rel,
                message,
            }),
        }
    }
    if failures.is_empty() {
        Ok(snapshots)
    } else {
        Err(SnapshotError { failures })
    }
}

/// The prompt a run's versions record (`latestRunPromptForHtmlVersionSnapshot`, server.ts
/// 12362-12391).
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct RunPrompt {
    pub prompt: Option<String>,
    /// `message` whenever there is a prompt.
    pub prompt_source: Option<&'static str>,
}

/// `latest_user_message` is the `content` of [LATEST_USER_MESSAGE_SQL]'s row (none when the run
/// has no conversation, no row matched, or the query failed); when it is blank after a trim the
/// run's own `currentPrompt`, then its `message`, are used.
pub(crate) fn latest_run_prompt(
    latest_user_message: Option<&str>,
    current_prompt: Option<&str>,
    message: Option<&str>,
) -> RunPrompt {
    let chosen = [latest_user_message, current_prompt, message]
        .into_iter()
        .flatten()
        .map(js_trim)
        .find(|s| !s.is_empty());
    RunPrompt {
        prompt_source: chosen.map(|_| "message"),
        prompt: chosen.map(str::to_owned),
    }
}

// ---------------------------------------------------------------- 2. sidecars at run close

/// `isRunTouchedProjectFile` (projects.ts 61-64).
pub(crate) fn is_run_touched_project_file(mtime_ms: f64, run_start_ms: f64) -> bool {
    mtime_ms.is_finite()
        && run_start_ms.is_finite()
        && mtime_ms + RUN_ARTIFACT_RECONCILE_MTIME_GRACE_MS >= run_start_ms
}

/// Node's `stats.mtimeMs`: seconds * 1000 + nanoseconds / 1e6 of the timespec.
#[allow(clippy::cast_precision_loss)] // As Node computes it.
fn mtime_ms(meta: &fs::Metadata) -> f64 {
    let Ok(at) = meta.modified() else {
        return f64::NAN;
    };
    match at.duration_since(UNIX_EPOCH) {
        Ok(d) => d.as_secs() as f64 * 1000.0 + f64::from(d.subsec_nanos()) / 1e6,
        Err(e) => {
            let d = e.duration();
            let (mut sec, mut nsec) = (-(d.as_secs() as f64), -f64::from(d.subsec_nanos()));
            if nsec < 0.0 {
                sec -= 1.0;
                nsec += 1e9;
            }
            sec * 1000.0 + nsec / 1e6
        }
    }
}

/// `new Date(ms).toISOString()`; `None` where it throws (an invalid date).
fn iso_string(ms: f64) -> Option<String> {
    if !ms.is_finite() || ms.abs() > 8.64e15 {
        return None;
    }
    #[allow(clippy::cast_possible_truncation)] // Bounded above.
    let t = ms.trunc() as i64;
    let days = t.div_euclid(86_400_000);
    let rem = t.rem_euclid(86_400_000);
    // Howard Hinnant's civil_from_days.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    let year = if (0..=9999).contains(&year) {
        format!("{year:04}")
    } else if year < 0 {
        format!("-{:06}", -year)
    } else {
        format!("+{year:06}")
    };
    Some(format!(
        "{year}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{:03}Z",
        rem / 3_600_000,
        rem / 60_000 % 60,
        rem / 1000 % 60,
        rem % 1000
    ))
}

/// `collectFiles` (projects.ts 283-323): the project path of every regular file, skipping
/// dot-names, ignored folders, links and `.artifact.json` sidecars.
fn collect_files(dir: &Path, rel: &str, out: &mut Vec<String>) -> io::Result<()> {
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(e),
    };
    for entry in entries {
        let entry = entry?;
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        if name.starts_with('.') {
            continue;
        }
        let child = if rel.is_empty() {
            name.clone()
        } else {
            format!("{rel}/{name}")
        };
        let full = dir.join(&name);
        let kind = entry.file_type()?;
        if kind.is_dir() {
            if is_ignored_dir_name(&name) {
                continue;
            }
            collect_files(&full, &child, out)?;
            continue;
        }
        if !kind.is_file() || name.ends_with(".artifact.json") {
            continue;
        }
        match fs::metadata(&full) {
            Ok(_) => out.push(child),
            Err(e) if e.kind() == io::ErrorKind::NotFound => {}
            Err(e) => return Err(e),
        }
    }
    Ok(())
}

/// `resolveSafeReal` (projects.ts 1486-1504) for a validated name: the real path, or for a
/// missing one the real path of its nearest existing folder with the rest added back.
fn resolve_safe_real(dir: &Path, safe_name: &str) -> io::Result<PathBuf> {
    let candidate = dir.join(safe_name);
    let root_real = fs::canonicalize(dir).unwrap_or_else(|_| dir.to_path_buf());
    let real = match fs::canonicalize(&candidate) {
        Ok(real) => real,
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            let mut found = None;
            for ancestor in candidate.ancestors().skip(1) {
                match fs::canonicalize(ancestor) {
                    Ok(real) => {
                        let rest = candidate.strip_prefix(ancestor).unwrap_or(&candidate);
                        found = Some(real.join(rest));
                        break;
                    }
                    Err(e) if e.kind() == io::ErrorKind::NotFound => {}
                    Err(e) => return Err(e),
                }
            }
            found.unwrap_or(candidate)
        }
        Err(e) => return Err(e),
    };
    if !real.starts_with(&root_real) {
        return Err(io::Error::other("path escapes project dir via symlink"));
    }
    Ok(real)
}

/// `isViteDevHtmlEntry` (projects.ts 1289-1323).
fn is_vite_dev_html_entry(dir: &Path, safe_name: &str, target: &Path) -> bool {
    static MODULE_SRC: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r#"(?i-u)<script\b[^>]*\btype=["']module["'][^>]*\bsrc=["']/src/"#)
            .expect("a fixed pattern")
    });
    let lower = safe_name.to_ascii_lowercase();
    let base = lower.rsplit('/').next().unwrap_or(&lower);
    if base != "index.html" && base != "index.htm" {
        return false;
    }
    let Ok(body) = fs::read(target) else {
        return false;
    };
    if !MODULE_SRC.is_match(&body) {
        return false;
    }
    for candidate in [
        "vite.config.js",
        "vite.config.mjs",
        "vite.config.cjs",
        "vite.config.ts",
        "vite.config.mts",
        "vite.config.cts",
    ] {
        match fs::metadata(dir.join(candidate)) {
            Ok(meta) if meta.is_file() => return true,
            Ok(_) => {}
            Err(e) if e.kind() == io::ErrorKind::NotFound => {}
            Err(_) => return false,
        }
    }
    let Ok(raw) = read_text(&dir.join("package.json")) else {
        return false;
    };
    let Some(pkg) = Js::parse(&raw) else {
        return false;
    };
    ["dependencies", "devDependencies"].iter().any(|key| {
        pkg.get(key)
            .and_then(|deps| deps.get("vite"))
            .is_some_and(Js::truthy)
    })
}

/// `validateSupportingPath` (artifacts/manifest.ts 67-84): whether a path may be an entry.
fn supporting_path_ok(value: &str) -> bool {
    if value.is_empty() || js_len(value) > 260 {
        return false;
    }
    let b = value.as_bytes();
    if (b.len() >= 2 && b[0].is_ascii_alphabetic() && b[1] == b':') || value.starts_with('/') {
        return false;
    }
    if value.contains('\0') {
        return false;
    }
    let normalized = value.replace('\\', "/");
    if normalized.contains("..") {
        return false;
    }
    let parts: Vec<&str> = normalized.split('/').filter(|p| !p.is_empty()).collect();
    !parts.is_empty() && !parts.iter().any(|p| *p == "." || *p == "..")
}

/// The sidecar `reconcileHtmlArtifactManifest` writes for a page with none: `inferLegacyManifest`
/// with the page's mtime as createdAt/updatedAt and `metadata.reconciled`, after
/// `validateArtifactManifestInput`/`sanitizeManifest`; `None` where validation refuses it.
fn inferred_manifest(safe_name: &str, mtime_ms: f64) -> Option<Js> {
    let lower = safe_name.to_lowercase();
    let ext = extname(&lower);
    let deck = ext == ".html"
        && (lower.contains("deck") || lower.contains("slides") || lower.contains("pitch"));
    if ext != ".html" && ext != ".htm" {
        return None;
    }
    // The title is the name (at most 200 units); the entry the trimmed name, a safe path.
    if js_len(safe_name) > 200 {
        return None;
    }
    let trimmed = js_trim(safe_name);
    let entry = if trimmed.is_empty() {
        safe_name
    } else {
        trimmed
    };
    if !supporting_path_ok(entry) {
        return None;
    }
    let at = iso_string(mtime_ms)?;
    let exports = Js::Arr(vec!["html".into(), "pdf".into(), "zip".into()]);
    Some(
        Js::obj()
            .with("version", 1.0)
            .with("kind", if deck { "deck" } else { "html" })
            .with("title", safe_name)
            .with("entry", entry.replace('\\', "/"))
            .with("renderer", if deck { "deck-html" } else { "html" })
            .with("status", "complete")
            .with("exports", exports)
            .with("createdAt", at.as_str())
            .with("updatedAt", at.as_str())
            .with(
                "metadata",
                Js::obj().with("inferred", true).with("reconciled", true),
            ),
    )
}

/// `reconcileHtmlArtifactManifest` (projects.ts 969-1025): writes `<name>.artifact.json` when
/// the page exists and has none; `Ok(true)` when it wrote one.
fn reconcile_html_artifact_manifest(dir: &Path, name: &str) -> io::Result<bool> {
    let safe_name = validate_project_path(name).map_err(io::Error::other)?;
    if safe_name.split('/').any(is_ignored_dir_name) {
        return Ok(false);
    }
    let ext = extname(&safe_name).to_lowercase();
    if ext != ".html" && ext != ".htm" {
        return Ok(false);
    }
    let target = match resolve_safe_real(dir, &safe_name) {
        Ok(target) => target,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(false),
        Err(e) => return Err(e),
    };
    let meta = match fs::metadata(&target) {
        Ok(meta) => meta,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(false),
        Err(e) => return Err(e),
    };
    if !meta.is_file() || is_vite_dev_html_entry(dir, &safe_name, &target) {
        return Ok(false);
    }
    let manifest_target = resolve_safe_real(dir, &format!("{safe_name}.artifact.json"))?;
    match fs::read(&manifest_target) {
        Ok(_) => return Ok(false),
        Err(e) if e.kind() == io::ErrorKind::NotFound => {}
        Err(e) => return Err(e),
    }
    let Some(manifest) = inferred_manifest(&safe_name, mtime_ms(&meta)) else {
        return Ok(false);
    };
    fs::write(&manifest_target, stringify_pretty(&manifest))?;
    Ok(true)
}

/// The run-close pass (server.ts 17420-17445): for every listed `.htm`/`.html` file of
/// `project_dir` (the project's folder, `resolveProjectDir`) changed since `run_start_ms`
/// (with a second's grace), write an inferred `<file>.artifact.json` where none is. Best effort
/// as in the daemon: a page that fails is skipped, a folder that cannot be listed writes
/// nothing. Returns the project paths of the pages that got a sidecar.
pub(crate) fn reconcile_run_html_manifests(project_dir: &Path, run_start_ms: f64) -> Vec<String> {
    let mut files = Vec::new();
    if collect_files(project_dir, "", &mut files).is_err() {
        return Vec::new();
    }
    let mut written = Vec::new();
    for name in files {
        let ext = name.rfind('.').map_or("", |at| &name[at..]).to_lowercase();
        if ext != ".html" && ext != ".htm" {
            continue;
        }
        let Ok(meta) = fs::metadata(project_dir.join(&name)) else {
            continue;
        };
        if !is_run_touched_project_file(mtime_ms(&meta), run_start_ms) {
            continue;
        }
        if matches!(
            reconcile_html_artifact_manifest(project_dir, &name),
            Ok(true)
        ) {
            written.push(name);
        }
    }
    written
}

/// Milliseconds since the epoch now, as `Date.now()`: the clock to pass in production.
#[allow(clippy::cast_precision_loss)] // As JavaScript holds it.
pub(crate) fn date_now() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0.0, |d| d.as_millis() as f64)
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;
    use std::fs;
    use std::path::Path;
    use std::time::{Duration, UNIX_EPOCH};

    use base64::Engine as _;
    use base64::engine::general_purpose::STANDARD;

    use super::*;

    const GOLDEN: &str = include_str!("golden/html_versions.json");

    fn s<'a>(v: &'a Js, key: &str) -> &'a str {
        v.get(key).and_then(Js::as_str).unwrap_or_default()
    }

    fn list<'a>(v: &'a Js, key: &str) -> &'a [Js] {
        v.get(key).and_then(Js::as_array).map_or(&[], Vec::as_slice)
    }

    /// The golden's setup items: {path, text|base64, mtime?} | {dir} | {link, target} | {remove}.
    fn lay(root: &Path, items: &[Js]) {
        for item in items {
            if let Some(dir) = item.get("dir").and_then(Js::as_str) {
                fs::create_dir_all(root.join(dir)).unwrap();
                continue;
            }
            if let Some(link) = item.get("link").and_then(Js::as_str) {
                let at = root.join(link);
                fs::create_dir_all(at.parent().unwrap()).unwrap();
                std::os::unix::fs::symlink(s(item, "target"), at).unwrap();
                continue;
            }
            if let Some(gone) = item.get("remove").and_then(Js::as_str) {
                let _ = fs::remove_dir_all(root.join(gone));
                let _ = fs::remove_file(root.join(gone));
                continue;
            }
            let full = root.join(s(item, "path"));
            fs::create_dir_all(full.parent().unwrap()).unwrap();
            let bytes = match item.get("base64").and_then(Js::as_str) {
                Some(b64) => STANDARD.decode(b64).unwrap(),
                None => s(item, "text").as_bytes().to_vec(),
            };
            fs::write(&full, bytes).unwrap();
            if let Some(ms) = item.get("mtime").and_then(Js::as_f64) {
                #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
                let at = UNIX_EPOCH + Duration::from_millis(ms.trunc() as u64);
                fs::File::options()
                    .write(true)
                    .open(&full)
                    .unwrap()
                    .set_modified(at)
                    .unwrap();
            }
        }
    }

    /// Every folder, file and link under root, as the golden records them.
    fn tree(root: &Path) -> BTreeMap<String, String> {
        fn walk(root: &Path, rel: &str, out: &mut BTreeMap<String, String>) {
            let dir = if rel.is_empty() {
                root.to_path_buf()
            } else {
                root.join(rel)
            };
            for entry in fs::read_dir(dir).unwrap() {
                let name = entry.unwrap().file_name().into_string().unwrap();
                let child = if rel.is_empty() {
                    name
                } else {
                    format!("{rel}/{name}")
                };
                let full = root.join(&child);
                let meta = fs::symlink_metadata(&full).unwrap();
                if meta.file_type().is_symlink() {
                    let target = fs::read_link(&full).unwrap();
                    out.insert(child, format!("link {}", target.display()));
                } else if meta.is_dir() {
                    out.insert(child.clone(), "dir".into());
                    walk(root, &child, out);
                } else {
                    let bytes = fs::read(&full).unwrap();
                    let shown = match String::from_utf8(bytes.clone()) {
                        Ok(text) => format!("text {text}"),
                        Err(_) => format!("base64 {}", STANDARD.encode(bytes)),
                    };
                    out.insert(child, shown);
                }
            }
        }
        let mut out = BTreeMap::new();
        walk(root, "", &mut out);
        out
    }

    fn golden_tree(items: &[Js]) -> BTreeMap<String, String> {
        items
            .iter()
            .map(|e| {
                let shown = if let Some(link) = e.get("link").and_then(Js::as_str) {
                    format!("link {link}")
                } else if e.get("dir").is_some() {
                    "dir".into()
                } else if let Some(b64) = e.get("base64").and_then(Js::as_str) {
                    format!("base64 {b64}")
                } else {
                    format!("text {}", s(e, "text"))
                };
                (s(e, "path").to_owned(), shown)
            })
            .collect()
    }

    fn scrub(text: &str, root: &Path) -> String {
        let real = fs::canonicalize(root).unwrap();
        text.replace(&*real.to_string_lossy(), "<root>")
            .replace(&*root.to_string_lossy(), "<root>")
    }

    fn snapshot_case(case: &Js) {
        let name = s(case, "name");
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        lay(root, list(case, "setup"));
        let messages_vary = case.get("messageVaries") == Some(&Js::Bool(true));
        for (index, step) in list(case, "steps").iter().enumerate() {
            let label = format!("{name}, step {}", index + 1);
            lay(root, list(step, "lay"));
            let touched: Vec<String> = list(step, "touched")
                .iter()
                .map(|t| {
                    root.join(t.as_str().unwrap())
                        .to_string_lossy()
                        .into_owned()
                })
                .collect();
            let mut ids = list(step, "ids")
                .iter()
                .map(|i| i.as_str().unwrap().to_owned());
            let at = step.get("now").and_then(Js::as_f64).unwrap();
            let projects_root = root.join("projects");
            let project_root = root.join(s(case, "projectRoot"));
            let input = SnapshotInput {
                projects_root: &projects_root,
                project_id: s(case, "projectId"),
                project_root: &project_root,
                touched_paths: &touched,
                prompt: step.get("prompt").and_then(Js::as_str),
                prompt_source: step.get("promptSource").and_then(Js::as_str),
            };
            let outcome = snapshot_ai_html_versions_for_run(
                &input,
                &mut || ids.next().expect("an id the golden recorded"),
                &mut || at,
            );
            assert!(ids.next().is_none(), "{label}: ids left over");
            match (outcome, step.get("result"), step.get("error")) {
                (Ok(snapshots), Some(result), None) => {
                    assert_eq!(
                        snapshots_js(&snapshots).stringify(),
                        result.stringify(),
                        "{label}: result"
                    );
                }
                (Err(err), None, Some(golden)) => {
                    let failures = list(golden, "failures");
                    assert_eq!(err.failures.len(), failures.len(), "{label}: failures");
                    for (ours, theirs) in err.failures.iter().zip(failures) {
                        assert_eq!(ours.file_name, s(theirs, "fileName"), "{label}");
                        if !messages_vary {
                            assert_eq!(scrub(&ours.message, root), s(theirs, "message"), "{label}");
                        }
                    }
                    if !messages_vary {
                        assert_eq!(scrub(&err.message(), root), s(golden, "message"), "{label}");
                    }
                    assert_eq!(s(golden, "code"), HTML_VERSION_SNAPSHOT_FAILED, "{label}");
                }
                (outcome, result, error) => panic!(
                    "{label}: got {outcome:?}, golden result {} error {}",
                    result.map(Js::stringify).unwrap_or_default(),
                    error.map(Js::stringify).unwrap_or_default()
                ),
            }
            let golden = golden_tree(list(step, "after"));
            let ours = tree(root);
            for (path, shown) in &golden {
                assert_eq!(ours.get(path), Some(shown), "{label}: {path}");
            }
            assert_eq!(
                ours.len(),
                golden.len(),
                "{label}: extra files {:?}",
                ours.keys()
                    .filter(|k| !golden.contains_key(*k))
                    .collect::<Vec<_>>()
            );
        }
    }

    fn reconcile_case(case: &Js) {
        let name = s(case, "name");
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        lay(root, list(case, "setup"));
        let project_dir = s(case, "projectDir");
        let start = case.get("runStart").and_then(Js::as_f64).unwrap();
        let written = reconcile_run_html_manifests(&root.join(project_dir), start);
        let golden = golden_tree(list(case, "after"));
        let ours = tree(root);
        for (path, shown) in &golden {
            assert_eq!(ours.get(path), Some(shown), "{name}: {path}");
        }
        assert_eq!(ours.len(), golden.len(), "{name}: extra files");
        let has_links = list(case, "setup").iter().any(|i| i.get("link").is_some());
        if !has_links {
            let mut ours: Vec<String> = written
                .iter()
                .map(|n| format!("{project_dir}/{n}.artifact.json"))
                .collect();
            ours.sort();
            let theirs: Vec<&str> = list(case, "written")
                .iter()
                .filter_map(Js::as_str)
                .collect();
            assert_eq!(ours, theirs, "{name}: written");
        }
    }

    #[test]
    fn golden_cases_replay_byte_for_byte() {
        let golden = Js::parse(GOLDEN).expect("the golden parses");
        let cases = list(&golden, "cases");
        assert!(cases.len() >= 30, "{} cases", cases.len());
        for case in cases {
            match s(case, "kind") {
                "snapshot" => snapshot_case(case),
                "reconcile" => reconcile_case(case),
                other => panic!("unknown kind {other}"),
            }
        }
    }

    #[test]
    fn latest_run_prompt_picks_the_first_non_blank() {
        let none = RunPrompt {
            prompt: None,
            prompt_source: None,
        };
        assert_eq!(latest_run_prompt(None, None, None), none);
        assert_eq!(
            latest_run_prompt(Some(" \n"), Some("\u{a0}"), Some("")),
            none
        );
        let chosen = |p: &str| RunPrompt {
            prompt: Some(p.into()),
            prompt_source: Some("message"),
        };
        assert_eq!(
            latest_run_prompt(Some("  Quay map \n"), Some("b"), None),
            chosen("Quay map")
        );
        assert_eq!(
            latest_run_prompt(Some("\n\t"), Some(" Berths "), Some("c")),
            chosen("Berths")
        );
        assert_eq!(
            latest_run_prompt(None, None, Some("\u{2028}Tide\u{feff}")),
            chosen("Tide")
        );
        // U+0085 is not JavaScript whitespace.
        assert_eq!(
            latest_run_prompt(Some("\u{85}"), None, None),
            chosen("\u{85}")
        );
    }

    #[test]
    fn number_and_dates_follow_javascript() {
        let n = |t: &str| string_to_number(t);
        assert_eq!(n(" 12 "), 12.0);
        assert_eq!(n(""), 0.0);
        assert_eq!(n("0x10"), 16.0);
        assert_eq!(n("1e3"), 1000.0);
        assert_eq!(n(".5"), 0.5);
        assert_eq!(n("5."), 5.0);
        assert!(n("-0x10").is_nan());
        assert!(n("1_000").is_nan());
        assert!(n("inf").is_nan());
        assert!(n("nan").is_nan());
        assert!(n("e5").is_nan());
        assert_eq!(n("-Infinity"), f64::NEG_INFINITY);
        assert_eq!(
            to_number(Some(&Js::Arr(vec![Js::Arr(vec![Js::Num(3.0)])]))),
            3.0
        );
        assert_eq!(to_number(Some(&Js::Arr(vec![Js::Null]))), 0.0);
        assert!(to_number(None).is_nan());
        assert_eq!(iso_string(0.0).unwrap(), "1970-01-01T00:00:00.000Z");
        assert_eq!(iso_string(-1.5).unwrap(), "1969-12-31T23:59:59.999Z");
        assert_eq!(
            iso_string(1_767_225_600_999.5).unwrap(),
            "2026-01-01T00:00:00.999Z"
        );
        assert_eq!(
            iso_string(-62_198_755_200_000.0).unwrap(),
            "-000001-01-01T00:00:00.000Z"
        );
        assert_eq!(
            iso_string(253_402_300_800_000.0).unwrap(),
            "+010000-01-01T00:00:00.000Z"
        );
        assert!(iso_string(8.64e15 + 1.0).is_none());
        assert_eq!(relative_posix("/a/b", "/a/b/c/d.html"), "c/d.html");
        assert_eq!(relative_posix("/a/b", "/a/bc/d.html"), "../bc/d.html");
        assert_eq!(relative_posix("/a/b", "/a/b"), "");
    }
}
