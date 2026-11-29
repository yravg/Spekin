//! File names, kinds and the path rules of a project folder, as the engine's `projects.ts` has them.

use std::path::{Component, Path, PathBuf};
use std::sync::LazyLock;

use regex::Regex;

use super::fail::Fail;

/// Folders the engine keeps for itself inside a project.
const RESERVED: [&str; 2] = [".file-versions", ".live-artifacts"];
pub(crate) const VERSION_ROOT: &str = ".file-versions";

/// Build and dependency folders the engine neither lists nor reads manifests from.
const IGNORED_DIRS: [&str; 27] = [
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

pub(crate) fn is_ignored_dir(name: &str) -> bool {
    let name = name.to_lowercase();
    IGNORED_DIRS.contains(&name.as_str()) || name.starts_with("deriveddata-")
}

/// An id that is one folder name: letters, digits, `.`, `_` and `-`, and never dots alone.
pub(crate) fn is_safe_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && !id.chars().all(|c| c == '.')
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

/// Compared without case: on a case-blind disk `.File-Versions` is the same folder.
fn is_reserved(segment: &str) -> bool {
    RESERVED.iter().any(|r| segment.eq_ignore_ascii_case(r))
}

/// Whether a requested name reaches into the version store.
pub(crate) fn is_version_path(raw: &str) -> bool {
    raw.split(['/', '\\'])
        .any(|s| s.eq_ignore_ascii_case(VERSION_ROOT))
}

/// A relative path inside a project, with `/` between its parts.
pub(crate) fn validate_path(raw: &str) -> Result<String, Fail> {
    let invalid = || Fail::other("invalid file name");
    if raw.trim().is_empty() {
        return Err(invalid());
    }
    let normal = raw.replace('\\', "/");
    let drive = {
        let mut chars = normal.chars();
        chars.next().is_some_and(|c| c.is_ascii_alphabetic()) && chars.next() == Some(':')
    };
    if raw.contains('\0') || drive || normal.starts_with('/') {
        return Err(invalid());
    }
    let parts: Vec<&str> = normal.split('/').filter(|p| !p.is_empty()).collect();
    if parts.is_empty() || parts.iter().any(|p| *p == "." || *p == "..") {
        return Err(invalid());
    }
    if parts.iter().any(|p| is_reserved(p)) {
        return Err(Fail::other("reserved project path"));
    }
    Ok(parts.join("/"))
}

/// One part of a name, as the engine writes it to disk.
pub(crate) fn sanitize_name(raw: &str) -> String {
    static SPACES: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"[\s\x{FEFF}]+").expect("a fixed pattern"));
    static OTHERS: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"[^\p{L}\p{N}._-]").expect("a fixed pattern"));
    let cleaned = raw.replace(['\\', '/'], "_");
    let cleaned = SPACES.replace_all(&cleaned, "-");
    let mut cleaned = OTHERS.replace_all(&cleaned, "_").into_owned();
    if cleaned.starts_with('.') {
        cleaned = format!("_{}", cleaned.trim_start_matches('.'));
    }
    if cleaned.is_empty() {
        return format!("file-{}", super::now());
    }
    cleaned
}

/// A valid path with every part sanitised.
pub(crate) fn sanitize_path(raw: &str) -> Result<String, Fail> {
    Ok(validate_path(raw)?
        .split('/')
        .map(sanitize_name)
        .collect::<Vec<_>>()
        .join("/"))
}

/// The path a valid name has inside `dir`, before links are looked at.
pub(crate) fn join(dir: &Path, name: &str) -> Result<PathBuf, Fail> {
    let safe = validate_path(name)?;
    let relative = Path::new(&safe);
    // `validate_path` leaves plain parts only; this holds the rule where the path is built.
    if !relative
        .components()
        .all(|c| matches!(c, Component::Normal(_)))
    {
        return Err(Fail::other("path escapes project dir"));
    }
    Ok(dir.join(relative))
}

/// The real path of a name in a project: links are resolved and must stay inside the folder.
///
/// A link that leads nowhere is refused too: a write would follow it out of the project.
pub(crate) fn resolve_real(dir: &Path, name: &str) -> Result<PathBuf, Fail> {
    let candidate = join(dir, name)?;
    let root = std::fs::canonicalize(dir).unwrap_or_else(|_| dir.to_path_buf());
    let escape = || Fail::coded("EPATHESCAPE", "path escapes project dir via symlink");
    let mut existing = candidate.as_path();
    let mut missing = Vec::new();
    let real = loop {
        match std::fs::canonicalize(existing) {
            Ok(real) => break real,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                if existing.symlink_metadata().is_ok() {
                    return Err(escape());
                }
                let (Some(parent), Some(name)) = (existing.parent(), existing.file_name()) else {
                    break existing.to_path_buf();
                };
                missing.push(name);
                existing = parent;
            }
            Err(e) => return Err(Fail::io(&e, "realpath", &candidate)),
        }
    };
    let real = missing
        .iter()
        .rev()
        .fold(real, |path, name| path.join(name));
    if real.starts_with(&root) {
        Ok(real)
    } else {
        Err(escape())
    }
}

/// A path inside the folder, named from its root with `/`.
pub(crate) fn project_path(dir: &Path, real: &Path) -> String {
    let root = std::fs::canonicalize(dir).unwrap_or_else(|_| dir.to_path_buf());
    real.strip_prefix(&root)
        .unwrap_or(real)
        .components()
        .map(|c| c.as_os_str().to_string_lossy())
        .collect::<Vec<_>>()
        .join("/")
}

/// The extension with its dot, in lower case, as Node's `path.extname` finds it.
fn extension(name: &str) -> String {
    let base = name.rsplit('/').next().unwrap_or(name);
    match base.rfind('.') {
        Some(at) if at > 0 => base[at..].to_lowercase(),
        _ => String::new(),
    }
}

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

pub(crate) fn is_html(name: &str) -> bool {
    matches!(extension_any(name).as_str(), ".html" | ".htm")
}

/// The engine's `/\.html?$/i`: it also matches a file named `.html`.
fn extension_any(name: &str) -> String {
    name.rfind('.')
        .map_or_else(String::new, |at| name[at..].to_lowercase())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_sanitised_as_the_engine_does() {
        assert_eq!(sanitize_name("gate photo (2).png"), "gate-photo-_2_.png");
        assert_eq!(sanitize_name("../..\\a b"), "__.._a-b");
        assert_eq!(sanitize_name(".env"), "_env");
        assert_eq!(
            sanitize_name("catatan gerbang é 門.md"),
            "catatan-gerbang-é-門.md"
        );
        assert!(sanitize_name("").starts_with("file-"));
    }

    #[test]
    fn only_plain_relative_paths_are_valid() {
        assert_eq!(validate_path("a//b\\c.txt").expect("valid"), "a/b/c.txt");
        for bad in [
            "",
            "  ",
            "..",
            "a/..",
            "./a",
            "/a",
            "\\a",
            "C:/a",
            "a\0",
            ".file-versions/a",
            "a/.FILE-Versions/b",
            ".live-artifacts",
        ] {
            assert!(validate_path(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn ids_are_one_folder_name() {
        assert!(is_safe_id("meranti-gate_1.a"));
        for bad in ["", ".", "..", "a/b", "a b", "é"] {
            assert!(!is_safe_id(bad), "{bad:?}");
        }
    }

    #[test]
    fn kinds_and_types_follow_the_extension() {
        assert_eq!(
            (kind_for("a/b.HTML"), mime_for("a/b.HTML")),
            ("html", "text/html; charset=utf-8")
        );
        assert_eq!(kind_for("sketch-1.png"), "sketch");
        assert_eq!(kind_for("a.sketch.json"), "sketch");
        assert_eq!(
            (kind_for(".md"), mime_for("Makefile")),
            ("binary", "application/octet-stream")
        );
        assert!(is_ignored_dir("Node_Modules") && is_ignored_dir("DerivedData-x"));
    }
}
