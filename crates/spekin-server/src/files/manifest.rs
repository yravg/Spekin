//! The artifact manifest the engine answers with a file: a `<name>.artifact.json` beside it, or
//! one inferred from the extension. Writing manifests is the `artifacts` group's, not ported.

use std::path::Path;
use std::sync::LazyLock;

use regex::Regex;
use serde_json::{Map, Value, json};

use super::names::{is_ignored_dir, validate_path};

const SUFFIX: &str = ".artifact.json";
const KINDS: [&str; 9] = [
    "html",
    "deck",
    "react-component",
    "markdown-document",
    "svg",
    "diagram",
    "code-snippet",
    "mini-app",
    "design-system",
];
const RENDERERS: [&str; 9] = [
    "html",
    "deck-html",
    "react-component",
    "markdown",
    "svg",
    "diagram",
    "code",
    "mini-app",
    "design-system",
];
const EXPORTS: [&str; 7] = ["html", "pdf", "zip", "jsx", "md", "svg", "txt"];
const STATUSES: [&str; 3] = ["streaming", "complete", "error"];

pub(crate) fn sidecar_name(name: &str) -> String {
    format!("{name}{SUFFIX}")
}

/// The manifest of a file in the project folder `dir`, or `null`.
pub(crate) fn read(dir: &Path, name: &str) -> Value {
    if name.split('/').any(is_ignored_dir) || is_vite_dev_entry(dir, name) {
        return Value::Null;
    }
    // A sidecar that is a link is not read: it could lead anywhere.
    let sidecar = dir.join(sidecar_name(name));
    let plain = sidecar.symlink_metadata().is_ok_and(|m| m.is_file());
    plain
        .then(|| std::fs::read(&sidecar).ok())
        .flatten()
        .and_then(|raw| parse(&raw))
        .or_else(|| infer(name))
        .unwrap_or(Value::Null)
}

/// A stored manifest, cleaned as the engine cleans it, or `None` when it is not a usable one.
pub(crate) fn parse(raw: &[u8]) -> Option<Value> {
    let parsed: Value = serde_json::from_slice(raw).ok()?;
    let manifest = parsed.as_object()?;
    if manifest.get("version").and_then(Value::as_f64) != Some(1.0) {
        return None;
    }
    let entry = manifest.get("entry").and_then(Value::as_str).unwrap_or("");
    clean(manifest, entry)
}

fn short_text(value: &Value, max: usize, allow_empty: bool) -> bool {
    value
        .as_str()
        .is_some_and(|s| (allow_empty || !s.is_empty()) && s.encode_utf16().count() <= max)
}

fn is_relative_ref(value: &Value) -> bool {
    let Some(text) = value.as_str() else {
        return false;
    };
    let drive = text.as_bytes().get(1) == Some(&b':') && text.as_bytes()[0].is_ascii_alphabetic();
    let normal = text.replace('\\', "/");
    !text.is_empty()
        && text.encode_utf16().count() <= 260
        && !drive
        && !text.starts_with('/')
        && !text.contains('\0')
        && !normal.contains("..")
        && normal.split('/').any(|p| !p.is_empty())
        && !normal.split('/').any(|p| p == ".")
}

fn one_of(value: Option<&Value>, allowed: &[&str]) -> bool {
    value
        .and_then(Value::as_str)
        .is_some_and(|s| allowed.contains(&s))
}

/// `validateArtifactManifestInput` and `sanitizeManifest`, keeping the stored time stamps.
pub(crate) fn clean(manifest: &Map<String, Value>, entry: &str) -> Option<Value> {
    let exports = manifest.get("exports")?.as_array()?;
    if !one_of(manifest.get("kind"), &KINDS)
        || !one_of(manifest.get("renderer"), &RENDERERS)
        || exports.is_empty()
        || !exports.iter().all(|e| one_of(Some(e), &EXPORTS))
    {
        return None;
    }
    let fits = |key: &str, ok: &dyn Fn(&Value) -> bool| manifest.get(key).is_none_or(ok);
    let valid = fits("status", &|v| one_of(Some(v), &STATUSES))
        && fits("primary", &|v| {
            v == &Value::Bool(true) || is_relative_ref(v)
        })
        && fits("supportingFiles", &|v| {
            v.as_array()
                .is_some_and(|list| list.len() <= 128 && list.iter().all(is_relative_ref))
        })
        && fits("title", &|v| short_text(v, 200, false))
        && fits("sourceSkillId", &|v| short_text(v, 128, true))
        && fits("designSystemId", &|v| {
            v.is_null() || short_text(v, 128, true)
        })
        && fits("metadata", &|v| {
            v.is_object() && v.to_string().len() <= 16 * 1024
        });
    if !valid {
        return None;
    }
    let entry = manifest
        .get("entry")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|e| !e.is_empty())
        .unwrap_or(entry);
    if !is_relative_ref(&json!(entry)) {
        return None;
    }
    let entry = entry.replace('\\', "/");
    let now = super::iso_time(super::now());
    let slashed = |v: &Value| json!(v.as_str().unwrap_or_default().replace('\\', "/"));
    let mut out = Map::new();
    out.insert("version".into(), json!(1));
    out.insert("kind".into(), manifest["kind"].clone());
    let title = manifest.get("title").cloned().unwrap_or(json!(entry));
    out.insert("title".into(), title);
    out.insert("entry".into(), json!(entry));
    out.insert("renderer".into(), manifest["renderer"].clone());
    let status = manifest.get("status").cloned().unwrap_or(json!("complete"));
    out.insert("status".into(), status);
    out.insert("exports".into(), manifest["exports"].clone());
    match manifest.get("primary") {
        Some(Value::Bool(true)) => {
            out.insert("primary".into(), json!(true));
        }
        Some(other) => {
            out.insert("primary".into(), slashed(other));
        }
        None => {}
    }
    if let Some(list) = manifest.get("supportingFiles").and_then(Value::as_array) {
        out.insert(
            "supportingFiles".into(),
            Value::Array(list.iter().map(slashed).collect()),
        );
    }
    for key in ["createdAt", "updatedAt"] {
        let kept = manifest.get(key).filter(|v| v.is_string()).cloned();
        out.insert(key.into(), kept.unwrap_or_else(|| json!(now)));
    }
    if let Some(skill) = manifest.get("sourceSkillId") {
        out.insert("sourceSkillId".into(), skill.clone());
    }
    if let Some(system) = manifest.get("designSystemId").filter(|v| !v.is_null()) {
        out.insert("designSystemId".into(), system.clone());
    }
    if let Some(metadata) = manifest.get("metadata") {
        out.insert("metadata".into(), metadata.clone());
    }
    Some(Value::Object(out))
}

/// What the engine assumes of a page, a Markdown file or a drawing with no sidecar.
fn infer(entry: &str) -> Option<Value> {
    let lower = entry.to_lowercase();
    let (kind, renderer, exports): (&str, &str, &[&str]) =
        if lower.ends_with(".html") || lower.ends_with(".htm") {
            let deck = ["deck", "slides", "pitch"]
                .iter()
                .any(|w| lower.contains(w));
            let (kind, renderer) = if deck {
                ("deck", "deck-html")
            } else {
                ("html", "html")
            };
            (kind, renderer, &["html", "pdf", "zip"])
        } else if lower.ends_with(".md") {
            (
                "markdown-document",
                "markdown",
                &["md", "html", "pdf", "zip"],
            )
        } else if lower.ends_with(".svg") {
            ("svg", "svg", &["svg", "zip"])
        } else {
            return None;
        };
    // A file named by its extension alone has none, to Node.
    let base = lower.rsplit('/').next().unwrap_or_default();
    if base.rfind('.') == Some(0) {
        return None;
    }
    Some(json!({
        "version": 1, "kind": kind, "title": entry, "entry": entry, "renderer": renderer,
        "status": "complete", "exports": exports, "metadata": {"inferred": true},
    }))
}

/// A Vite app's own `index.html`: the engine shows no manifest for it.
fn is_vite_dev_entry(dir: &Path, name: &str) -> bool {
    static ENTRY: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)(^|/)index\.html?$").expect("a fixed pattern"));
    if !ENTRY.is_match(name) || validate_path(name).is_err() {
        return false;
    }
    let path = dir.join(name);
    if !path.symlink_metadata().is_ok_and(|m| m.is_file()) {
        return false;
    }
    let Ok(body) = std::fs::read(&path) else {
        return false;
    };
    if !is_vite_dev_page(&String::from_utf8_lossy(&body)) {
        return false;
    }
    let config = ["js", "mjs", "cjs", "ts", "mts", "cts"]
        .iter()
        .any(|ext| dir.join(format!("vite.config.{ext}")).is_file());
    config
        || std::fs::read(dir.join("package.json"))
            .ok()
            .and_then(|raw| serde_json::from_slice::<Value>(&raw).ok())
            .is_some_and(|pkg| {
                ["dependencies", "devDependencies"]
                    .iter()
                    .any(|key| pkg[key].get("vite").is_some())
            })
}

/// Whether a page loads a module straight from `/src/`, as a Vite dev entry does.
pub(crate) fn is_vite_dev_page(html: &str) -> bool {
    static MODULE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r#"(?i)<script\b[^>]*\btype=["']module["'][^>]*\bsrc=["']/src/"#)
            .expect("a fixed pattern")
    });
    MODULE.is_match(html)
}

/// Move a file's sidecar with it, and point other manifests' references at the new name.
pub(crate) fn follow_rename(
    dir: &Path,
    old: &str,
    new: &str,
    write: &dyn Fn(&Path, &[u8]) -> std::io::Result<()>,
) -> std::io::Result<()> {
    let mut sidecars = Vec::new();
    collect(dir, "", &mut sidecars);
    for relative in sidecars {
        let path = dir.join(&relative);
        let owner = relative.strip_suffix(SUFFIX).unwrap_or_default();
        let Some(mut parsed) = std::fs::read(&path).ok().and_then(|raw| parse(&raw)) else {
            continue;
        };
        let Some(manifest) = parsed.as_object_mut() else {
            continue;
        };
        if !rewrite_refs(manifest, owner, old, new) {
            continue;
        }
        let Some(cleaned) = clean(manifest, owner) else {
            continue;
        };
        write(&path, &serde_json::to_vec_pretty(&cleaned)?)?;
    }
    Ok(())
}

fn collect(dir: &Path, relative: &str, out: &mut Vec<String>) {
    let Ok(entries) = std::fs::read_dir(dir.join(relative)) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        let path = if relative.is_empty() {
            name
        } else {
            format!("{relative}/{name}")
        };
        match entry.file_type() {
            Ok(kind) if kind.is_dir() => collect(dir, &path, out),
            Ok(kind) if kind.is_file() && path.ends_with(SUFFIX) => out.push(path),
            _ => {}
        }
    }
}

/// `ref` seen from the folder of `owner`, as a path from the project's root.
fn from_root(reference: &str, owner: &str) -> Option<String> {
    let value = reference.trim().replace('\\', "/");
    let scheme = value.split_once(':').is_some_and(|(s, _)| {
        s.starts_with(|c: char| c.is_ascii_alphabetic())
            && s.chars()
                .all(|c| c.is_ascii_alphanumeric() || "+.-".contains(c))
    });
    if value.is_empty() || value.contains('\0') || value.starts_with('/') || scheme {
        return None;
    }
    let joined = match owner.rsplit_once('/') {
        Some((folder, _)) => format!("{folder}/{value}"),
        None => value,
    };
    let mut parts: Vec<&str> = Vec::new();
    for part in joined.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            part => parts.push(part),
        }
    }
    (!parts.is_empty()).then(|| parts.join("/"))
}

fn rewrite_refs(manifest: &mut Map<String, Value>, owner: &str, old: &str, new: &str) -> bool {
    let relative = || match owner.rsplit_once('/') {
        Some((folder, _)) => new
            .strip_prefix(&format!("{folder}/"))
            .unwrap_or(new)
            .to_owned(),
        None => new.to_owned(),
    };
    let rewrite = |value: &Value, from_project_root: bool| -> Option<Value> {
        let text = value.as_str()?.replace('\\', "/");
        let text = text.trim();
        if from_project_root && from_root(text, "").as_deref() == Some(old) {
            return Some(json!(new));
        }
        if from_root(text, owner).as_deref() == Some(old) {
            return Some(json!(relative()));
        }
        (text == old).then(|| json!(new))
    };
    let mut changed = false;
    for key in ["entry", "primary"] {
        if let Some(next) = manifest.get(key).and_then(|v| rewrite(v, true)) {
            manifest.insert(key.into(), next);
            changed = true;
        }
    }
    if let Some(Value::Array(list)) = manifest.get_mut("supportingFiles") {
        for item in list {
            if let Some(next) = rewrite(item, false) {
                *item = next;
                changed = true;
            }
        }
    }
    changed
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_page_without_a_sidecar_gets_the_inferred_manifest() {
        let page = infer("screens/Pitch.html").expect("inferred");
        assert_eq!(
            (page["kind"].as_str(), page["renderer"].as_str()),
            (Some("deck"), Some("deck-html"))
        );
        assert_eq!(infer("a.md").expect("md")["exports"][0], "md");
        assert!(infer("a.css").is_none() && infer(".md").is_none());
    }

    #[test]
    fn a_stored_manifest_is_cleaned_or_ignored() {
        let good = br#"{"version":1,"kind":"html","renderer":"html","exports":["html"],"entry":"a.html","extra":1,"createdAt":"x","updatedAt":"y"}"#;
        let cleaned = parse(good).expect("valid");
        assert_eq!(cleaned["title"], "a.html");
        assert!(cleaned.get("extra").is_none());
        assert_eq!(cleaned["updatedAt"], "y");
        for bad in [
            &br#"{"version":2}"#[..],
            br#"{"version":1,"kind":"nope","renderer":"html","exports":["html"],"entry":"a"}"#,
            br#"{"version":1,"kind":"html","renderer":"html","exports":["html"],"entry":"../a"}"#,
            b"not json",
        ] {
            assert!(parse(bad).is_none());
        }
    }

    #[test]
    fn a_rename_moves_references_to_the_file() {
        let mut manifest = json!({"entry": "docs/a.html", "supportingFiles": ["a.html", "b.css"]});
        let manifest = manifest.as_object_mut().expect("object");
        assert!(rewrite_refs(
            manifest,
            "docs/page.html",
            "docs/a.html",
            "docs/c.html"
        ));
        assert_eq!(manifest["entry"], "docs/c.html");
        assert_eq!(manifest["supportingFiles"], json!(["c.html", "b.css"]));
    }
}
