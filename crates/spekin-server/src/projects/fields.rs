//! Checks on the fields create and update share, with the engine's own messages.

use std::path::{Component, Path, PathBuf};

use axum::http::StatusCode;
use serde_json::{Map, Value, json};

use super::catalog::catalog;
use super::refusal::Refusal;

const LONGEST_INSTRUCTIONS: usize = 5000;
/// Folders the engine never lets an agent into (POSIX).
const SYSTEM_DIRS: [&str; 5] = ["/etc", "/proc", "/sys", "/dev", "/boot"];

/// Whether JavaScript would take this value as true.
pub(crate) fn truthy(value: &Value) -> bool {
    match value {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64() != Some(0.0),
        Value::String(s) => !s.is_empty(),
        Value::Array(_) | Value::Object(_) => true,
    }
}

/// A string with something in it once trimmed, trimmed.
pub(crate) fn filled(value: Option<&Value>) -> Option<&str> {
    value
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

/// The engine's rule for a project or conversation id: it can name a folder.
pub(crate) fn is_safe_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && !id.chars().all(|c| c == '.')
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

/// `customInstructions`, when sent, is a string of at most 5000 (UTF-16) units, or null.
pub(crate) fn check_instructions(value: Option<&Value>) -> Result<(), Refusal> {
    match value {
        None | Some(Value::Null) => Ok(()),
        Some(Value::String(s)) if s.encode_utf16().count() <= LONGEST_INSTRUCTIONS => Ok(()),
        Some(Value::String(_)) => Err(Refusal::bad(
            "customInstructions exceeds 5 000 character limit",
        )),
        Some(_) => Err(Refusal::bad("customInstructions must be a string or null")),
    }
}

/// An id that names nothing: absent, null or empty.
fn blank(value: Option<&Value>) -> bool {
    matches!(value, None | Some(Value::Null)) || value.and_then(Value::as_str) == Some("")
}

/// A design system id from the bundled catalog, or null. Systems the user made live in the
/// engine's catalog, which is not ported.
pub(crate) fn design_system(value: Option<&Value>) -> Result<Value, Refusal> {
    if blank(value) {
        return Ok(Value::Null);
    }
    let Some(id) = value.and_then(Value::as_str) else {
        return Err(Refusal::new(
            StatusCode::BAD_REQUEST,
            "INVALID_DESIGN_SYSTEM",
            "designSystemId must be a string or null",
        ));
    };
    if !catalog().design_systems.contains(id) {
        return Err(Refusal::new(
            StatusCode::BAD_REQUEST,
            "DESIGN_SYSTEM_NOT_FOUND",
            "design system not found",
        ));
    }
    Ok(json!(id))
}

/// A bundled skill's id (an old name gives the new one), or null.
pub(crate) fn skill(value: Option<&Value>) -> Result<Value, Refusal> {
    if blank(value) {
        return Ok(Value::Null);
    }
    let Some(id) = value.and_then(Value::as_str) else {
        return Err(Refusal::new(
            StatusCode::BAD_REQUEST,
            "INVALID_SKILL_ID",
            "skillId must be a string or null",
        ));
    };
    let id = catalog().skill_aliases.get(id).map_or(id, String::as_str);
    if !catalog().skills.contains(id) {
        return Err(Refusal::new(
            StatusCode::BAD_REQUEST,
            "SKILL_NOT_FOUND",
            "skill not found",
        ));
    }
    Ok(json!(id))
}

fn is_system_dir(real: &Path) -> bool {
    let blocked: Vec<PathBuf> = SYSTEM_DIRS
        .iter()
        .flat_map(|dir| [Some(PathBuf::from(dir)), std::fs::canonicalize(dir).ok()])
        .flatten()
        .collect();
    // The root, a system folder, anything in one, and any folder that holds one.
    !real.components().any(|c| matches!(c, Component::Normal(_)))
        || blocked
            .iter()
            .any(|b| real.starts_with(b) || b.starts_with(real))
}

/// The folders an agent may also read: real directories on this computer, resolved and
/// without repeats.
pub(crate) fn linked_dirs(value: &Value) -> Result<Value, Refusal> {
    let refuse =
        |message: String| Refusal::new(StatusCode::BAD_REQUEST, "INVALID_LINKED_DIR", message);
    let Some(dirs) = value.as_array() else {
        return Err(refuse("linkedDirs must be an array".into()));
    };
    let mut real_dirs: Vec<Value> = Vec::new();
    for dir in dirs {
        let Some(dir) = dir.as_str().filter(|d| !d.trim().is_empty()) else {
            return Err(refuse("each linked dir must be a non-empty string".into()));
        };
        if !Path::new(dir).is_absolute() {
            return Err(refuse(format!(
                "linked dir must be an absolute path: {dir}"
            )));
        }
        let real = std::fs::canonicalize(dir).map_err(|_| {
            refuse(format!(
                "directory does not exist or is not accessible: {dir}"
            ))
        })?;
        if !real.is_dir() {
            return Err(refuse(format!("not a directory: {dir}")));
        }
        if is_system_dir(&real) {
            return Err(refuse(format!("system directory not allowed: {dir}")));
        }
        let real = json!(real.to_string_lossy());
        if !real_dirs.contains(&real) {
            real_dirs.push(real);
        }
    }
    Ok(Value::Array(real_dirs))
}

/// The fields of a body; anything but an object has none.
pub(crate) fn object(body: Value) -> Map<String, Value> {
    match body {
        Value::Object(map) => map,
        _ => Map::new(),
    }
}
