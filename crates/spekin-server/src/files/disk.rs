//! The files of one project folder: list, read, write, delete, rename and folders, as the
//! engine's `projects.ts` does them. Every name goes through `names::resolve_real`.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;
use std::time::UNIX_EPOCH;

use regex::Regex;
use serde_json::{Map, Value, json};
use spekin_store_fs::write_atomic;

use super::fail::Fail;
use super::manifest;
use super::names::{
    self, is_html, is_ignored_dir, join, kind_for, mime_for, project_path, resolve_real,
    sanitize_path, validate_path,
};

/// A file's time of last change, in milliseconds with a fraction, as Node gives it.
pub(crate) fn mtime_ms(meta: &fs::Metadata) -> f64 {
    meta.modified().map_or(0.0, node_ms)
}

/// Node's sum, in its order: another order rounds the last digit differently.
fn node_ms(at: std::time::SystemTime) -> f64 {
    at.duration_since(UNIX_EPOCH).map_or(0.0, |d| {
        d.as_secs() as f64 * 1e3 + f64::from(d.subsec_nanos()) / 1e6
    })
}

/// What the engine says of one file. `artifactKind` is left out when there is no manifest.
fn describe(dir: &Path, name: &str, meta: &fs::Metadata) -> Map<String, Value> {
    let manifest = manifest::read(dir, name);
    let mut file = Map::new();
    file.insert("name".into(), json!(name));
    file.insert("path".into(), json!(name));
    file.insert("size".into(), json!(meta.len()));
    file.insert("mtime".into(), json!(mtime_ms(meta)));
    file.insert("kind".into(), json!(kind_for(name)));
    file.insert("mime".into(), json!(mime_for(name)));
    if let Some(kind) = manifest.get("kind") {
        file.insert("artifactKind".into(), kind.clone());
    }
    file.insert("artifactManifest".into(), manifest);
    file
}

/// One entry of a folder walk: its path from the root, and whether it is a folder.
struct Entry {
    path: String,
    full: PathBuf,
    folder: bool,
}

/// The plain files and folders of a project, without hidden ones, links and build folders.
fn walk(dir: &Path) -> Result<Vec<Entry>, Fail> {
    fn visit(root: &Path, relative: &str, out: &mut Vec<Entry>) -> Result<(), Fail> {
        let here = root.join(relative);
        let entries = match fs::read_dir(&here) {
            Ok(entries) => entries,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(e) => return Err(Fail::io(&e, "scandir", &here)),
        };
        for entry in entries {
            let entry = entry.map_err(|e| Fail::io(&e, "scandir", &here))?;
            let name = entry.file_name().to_string_lossy().into_owned();
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if name.starts_with('.') || (kind.is_dir() && is_ignored_dir(&name)) {
                continue;
            }
            if !kind.is_dir() && !kind.is_file() {
                continue;
            }
            let path = if relative.is_empty() {
                name
            } else {
                format!("{relative}/{name}")
            };
            out.push(Entry {
                path: path.clone(),
                full: entry.path(),
                folder: kind.is_dir(),
            });
            if kind.is_dir() {
                visit(root, &path, out)?;
            }
        }
        Ok(())
    }
    let mut out = Vec::new();
    visit(dir, "", &mut out)?;
    Ok(out)
}

/// How much of a page is read for its `<title>`: the head of any page the board shows.
const TITLE_READ_BYTES: u64 = 64 * 1024;

/// A page's own title, read from the start of the file; `None` when it has none or cannot be read.
fn page_title_of(path: &Path) -> Option<String> {
    use std::io::Read;
    let mut head = Vec::new();
    fs::File::open(path)
        .ok()?
        .take(TITLE_READ_BYTES)
        .read_to_end(&mut head)
        .ok()?;
    super::bridges::page_title(&String::from_utf8_lossy(&head))
}

/// Every file, the latest changed first.
pub(crate) fn list(dir: &Path, since: Option<f64>) -> Result<Vec<Value>, Fail> {
    let mut files = Vec::new();
    for entry in walk(dir)? {
        if entry.folder || entry.path.ends_with(".artifact.json") {
            continue;
        }
        let Ok(meta) = fs::metadata(&entry.full) else {
            continue;
        };
        let mut file = describe(dir, &entry.path, &meta);
        file.insert("type".into(), json!("file"));
        file.insert("localPath".into(), json!(entry.full.to_string_lossy()));
        if is_html(&entry.path)
            && let Some(title) = page_title_of(&entry.full)
        {
            file.insert("pageTitle".into(), json!(title));
        }
        files.push((mtime_ms(&meta), entry.path, Value::Object(file)));
    }
    files.sort_by(|a, b| b.0.total_cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    let since = since.filter(|s| s.is_finite() && *s > 0.0);
    Ok(files
        .into_iter()
        .filter(|(mtime, ..)| since.is_none_or(|s| *mtime > s))
        .map(|(.., file)| file)
        .collect())
}

fn folder_entry(name: &str, meta: &fs::Metadata) -> Value {
    json!({"name": name, "path": name, "type": "dir", "size": 0, "mtime": mtime_ms(meta)})
}

/// Every folder, in name order.
pub(crate) fn folders(dir: &Path) -> Result<Vec<Value>, Fail> {
    let mut folders: Vec<Entry> = walk(dir)?.into_iter().filter(|e| e.folder).collect();
    // Near the engine's `localeCompare`: letters without case first, then lower case first.
    folders.sort_by_cached_key(|e| {
        (
            e.path.to_lowercase(),
            e.path.chars().map(char::is_uppercase).collect::<Vec<_>>(),
        )
    });
    Ok(folders
        .iter()
        .filter_map(|e| Some(folder_entry(&e.path, &fs::metadata(&e.full).ok()?)))
        .collect())
}

pub(crate) fn make_dir(path: &Path) -> Result<(), Fail> {
    fs::create_dir_all(path).map_err(|e| Fail::io(&e, "mkdir", path))
}

/// Make a folder inside the project, and say what it is.
pub(crate) fn create_folder(dir: &Path, name: &str) -> Result<Value, Fail> {
    make_dir(dir)?;
    let safe = sanitize_path(name)?;
    let target = resolve_real(dir, &safe)?;
    make_dir(&target)?;
    let meta = fs::metadata(&target).map_err(|e| Fail::io(&e, "stat", &target))?;
    Ok(folder_entry(&safe, &meta))
}

/// The folder an upload goes into, made if need be: its real path and its name.
pub(crate) fn upload_folder(dir: &Path, requested: &str) -> Result<(PathBuf, String), Fail> {
    make_dir(dir)?;
    let requested = requested.trim();
    if requested.is_empty() {
        return Ok((dir.to_path_buf(), String::new()));
    }
    let safe = sanitize_path(requested)?;
    let target = resolve_real(dir, &safe)?;
    make_dir(&target)?;
    Ok((target, safe))
}

pub(crate) fn delete_folder(dir: &Path, name: &str) -> Result<(), Fail> {
    let target = resolve_real(dir, name)?;
    let not_a_folder = || Fail::other("target must be a non-root folder");
    if project_path(dir, &target).is_empty() {
        return Err(not_a_folder());
    }
    let meta = fs::metadata(&target).map_err(|e| Fail::io(&e, "stat", &target))?;
    if !meta.is_dir() {
        return Err(not_a_folder());
    }
    fs::remove_dir_all(&target).map_err(|e| Fail::io(&e, "rm", &target))
}

pub(crate) struct Found {
    pub real: PathBuf,
    pub name: String,
    pub meta: fs::Metadata,
}

impl Found {
    pub fn mime(&self) -> &'static str {
        mime_for(&self.name)
    }
}

/// The file (or folder) a name points at.
pub(crate) fn find(dir: &Path, name: &str) -> Result<Found, Fail> {
    let real = resolve_real(dir, name)?;
    let meta = fs::metadata(&real).map_err(|e| Fail::io(&e, "stat", &real))?;
    let name = project_path(dir, &real);
    Ok(Found { real, name, meta })
}

pub(crate) fn read_bytes(real: &Path) -> Result<Vec<u8>, Fail> {
    fs::read(real).map_err(|e| {
        let call = if e.kind() == std::io::ErrorKind::IsADirectory {
            "read"
        } else {
            "open"
        };
        Fail::io(&e, call, real)
    })
}

/// A file's bytes with what the engine says of it.
pub(crate) fn read(dir: &Path, name: &str) -> Result<(Vec<u8>, Map<String, Value>), Fail> {
    let real = resolve_real(dir, name)?;
    let bytes = read_bytes(&real)?;
    let meta = fs::metadata(&real).map_err(|e| Fail::io(&e, "stat", &real))?;
    let file = describe(dir, &project_path(dir, &real), &meta);
    Ok((bytes, file))
}

/// The engine mends two script tags of the motion library in a page that needs them.
fn mend_motion_imports(name: &str, body: Vec<u8>) -> Vec<u8> {
    const CDN: &str = r"https://(?:unpkg\.com|cdn\.jsdelivr\.net/npm)";
    static HOOK: LazyLock<Regex> = LazyLock::new(|| {
        let hooks = "useScroll|useTransform|useMotionTemplate|useMotionValue|useAnimationFrame";
        Regex::new(&format!(
            r"\bMotion\b[\s\S]*\b(?:{hooks})\b|\b(?:{hooks})\s*\("
        ))
        .expect("a fixed pattern")
    });
    static VANILLA: LazyLock<Regex> = LazyLock::new(|| {
        let src = format!(r#"{CDN}/(?:framer-)?motion@[^/"']+/dist/motion(?:\.min)?\.js"#);
        Regex::new(&format!(
            r#"(?i)<script\b[^>]*\bsrc=(?:"{src}"|'{src}')[^>]*>\s*</script>"#
        ))
        .expect("a fixed pattern")
    });
    static SOURCE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(&format!(
            r#"(?i)({CDN}/)(?:framer-)?motion@([^/"']+)/dist/motion(?:\.min)?\.js"#
        ))
        .expect("a fixed pattern")
    });
    static INTEGRITY: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r#"(?i)\s+integrity=(?:"[^"']*"|'[^"']*')"#).expect("a fixed pattern")
    });
    static FRAMER: LazyLock<Regex> = LazyLock::new(|| {
        let src = format!(r#"{CDN}/framer-motion@[^/"']+/dist/framer-motion(?:\.min)?\.js"#);
        Regex::new(&format!(
            r#"(?i)<script\b[^>]*\bsrc=(?:"{src}"|'{src}')[^>]*>\s*</script>"#
        ))
        .expect("a fixed pattern")
    });
    static GLOBAL: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"\bFramerMotion\b").expect("a fixed pattern"));
    const ALIAS: &str =
        "<script>window.FramerMotion = window.FramerMotion || window.Motion;</script>";

    if !is_html(name) {
        return body;
    }
    let text = String::from_utf8_lossy(&body);
    if !HOOK.is_match(&text) && !GLOBAL.is_match(&text) {
        return body;
    }
    let mut mended = VANILLA
        .replace_all(&text, |tag: &regex::Captures<'_>| {
            let tag = SOURCE.replace(&tag[0], "${1}framer-motion@${2}/dist/framer-motion.js");
            INTEGRITY.replace(&tag, "").into_owned()
        })
        .into_owned();
    if GLOBAL.is_match(&mended) && !mended.contains(ALIAS) {
        mended = FRAMER
            .replace(&mended, |tag: &regex::Captures<'_>| {
                format!("{}\n{ALIAS}", &tag[0])
            })
            .into_owned();
    }
    mended.into_bytes()
}

/// Write a file in one step (a temporary file, then a rename).
pub(crate) fn write(
    dir: &Path,
    name: &str,
    body: Vec<u8>,
    overwrite: bool,
) -> Result<Map<String, Value>, Fail> {
    make_dir(dir)?;
    let safe = sanitize_path(name)?;
    let target = resolve_real(dir, &safe)?;
    let body = mend_motion_imports(&safe, body);
    if !overwrite && target.exists() {
        return Err(Fail::coded("EEXIST", "file already exists"));
    }
    if let Some(parent) = target.parent() {
        make_dir(parent)?;
    }
    write_atomic(&target, &body).map_err(|e| Fail::io(&e, "open", &target))?;
    let meta = fs::metadata(&target).map_err(|e| Fail::io(&e, "stat", &target))?;
    Ok(describe(dir, &safe, &meta))
}

/// The real path and name a delete is about.
pub(crate) fn delete(dir: &Path, name: &str) -> Result<(), Fail> {
    let real = resolve_real(dir, name)?;
    fs::remove_file(&real).map_err(|e| Fail::io(&e, "unlink", &real))
}

/// Move a file that is there to a name that is free, never over another file.
fn move_file(source: &Path, target: &Path) -> Result<(), Fail> {
    // Through a second name, so that a change of case alone works on a case-blind disk.
    let temp = source.with_file_name(format!(
        ".od-rename-{}-{}.tmp",
        std::process::id(),
        super::now()
    ));
    fs::rename(source, &temp).map_err(|e| Fail::io(&e, "rename", source))?;
    // A hard link fails when the target is there; a rename would replace it.
    match fs::hard_link(&temp, target) {
        Ok(()) => {
            let _ = fs::remove_file(&temp);
            Ok(())
        }
        Err(e) => {
            let _ = fs::rename(&temp, source);
            Err(Fail::io(&e, "link", target))
        }
    }
}

/// `{file, oldName, newName}`, with the file's manifests following it.
pub(crate) fn rename(dir: &Path, from: &str, to: &str) -> Result<(Value, String, String), Fail> {
    let old = validate_path(from)?;
    let new = sanitize_path(to)?;
    if let Err(e) = fs::metadata(dir) {
        return Err(if e.kind() == std::io::ErrorKind::NotFound {
            Fail::coded("ENOENT", "source file not found")
        } else {
            Fail::io(&e, "stat", dir)
        });
    }
    let source = resolve_real(dir, &old)?;
    let meta = fs::metadata(&source).map_err(|e| Fail::io(&e, "stat", &source))?;
    if !meta.is_file() {
        return Err(Fail::coded("EISDIR", "source is not a regular file"));
    }
    if old == new {
        let file = Value::Object(describe(dir, &old, &meta));
        return Ok((file, old.clone(), old));
    }
    let mut target = resolve_real(dir, &new)?;
    if source == target {
        target = join(dir, &new)?;
    } else if target.exists() {
        return Err(Fail::coded("EEXIST", "target file already exists"));
    }
    let old_sidecar = resolve_real(dir, &manifest::sidecar_name(&old))?;
    let new_sidecar = resolve_real(dir, &manifest::sidecar_name(&new))?;
    if old_sidecar.is_file() && old_sidecar != new_sidecar && new_sidecar.exists() {
        return Err(Fail::coded("EEXIST", "file already exists"));
    }
    if let Some(parent) = target.parent() {
        make_dir(parent)?;
    }
    move_file(&source, &target)?;
    if old_sidecar.is_file() {
        if let Some(parent) = new_sidecar.parent() {
            make_dir(parent)?;
        }
        move_file(&old_sidecar, &new_sidecar)?;
    }
    manifest::follow_rename(dir, &old, &new, &|path, bytes| write_atomic(path, bytes))
        .map_err(|e| Fail::io(&e, "open", dir))?;
    let meta = fs::metadata(&target).map_err(|e| Fail::io(&e, "stat", &target))?;
    Ok((Value::Object(describe(dir, &new, &meta)), old, new))
}

fn is_textual(mime: &str) -> bool {
    mime.starts_with("text/")
        || mime.starts_with("application/json")
        || mime.starts_with("image/svg+xml")
}

/// `*` matches any run of characters.
fn glob(pattern: &str) -> Result<Regex, Fail> {
    let parts: Vec<String> = pattern.split('*').map(regex::escape).collect();
    Regex::new(&format!("^{}$", parts.join(".*"))).map_err(|_| Fail::other("invalid pattern"))
}

/// Lines of the text files that hold `query`, without case.
pub(crate) fn search(
    dir: &Path,
    query: &str,
    pattern: Option<&str>,
    max: usize,
) -> Result<Vec<Value>, Fail> {
    let wanted = Regex::new(&format!("(?i){}", regex::escape(query)))
        .map_err(|_| Fail::other("invalid query"))?;
    let pattern = pattern.map(glob).transpose()?;
    let mut found = Vec::new();
    for file in list(dir, None)? {
        let name = file["name"].as_str().unwrap_or_default();
        if !is_textual(names::mime_for(name)) || pattern.as_ref().is_some_and(|p| !p.is_match(name))
        {
            continue;
        }
        let Ok(bytes) = fs::read(dir.join(name)) else {
            continue;
        };
        for (at, line) in String::from_utf8_lossy(&bytes).split('\n').enumerate() {
            if wanted.is_match(line) {
                let units: Vec<u16> = line.encode_utf16().collect();
                let snippet = if units.len() > 220 {
                    String::from_utf16_lossy(&units[..220]) + "…"
                } else {
                    line.to_owned()
                };
                found.push(json!({"file": name, "line": at + 1, "snippet": snippet}));
                if found.len() >= max {
                    return Ok(found);
                }
            }
        }
    }
    Ok(found)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_time_of_change_has_the_engines_fraction_of_a_millisecond() {
        // Node's `mtimeMs` for this time on disk (OD-B5: the live comparison found a difference).
        let at = UNIX_EPOCH + std::time::Duration::new(1_795_994_647, 239_474_443);
        assert_eq!(node_ms(at), 1_795_994_647_239.474_4);
    }

    #[test]
    fn a_page_using_motion_hooks_gets_the_bundle_that_has_them() {
        let page = br#"<script src="https://unpkg.com/motion@11/dist/motion.js" integrity="x"></script><script>useScroll()</script>"#;
        let mended = String::from_utf8(mend_motion_imports("a.html", page.to_vec())).expect("text");
        assert!(
            mended.contains(
                r#"src="https://unpkg.com/framer-motion@11/dist/framer-motion.js"></script>"#
            ),
            "{mended}"
        );
        assert_eq!(mend_motion_imports("a.js", page.to_vec()), page);
        let plain = b"<p>Motion</p>".to_vec();
        assert_eq!(mend_motion_imports("a.html", plain.clone()), plain);
    }
}
