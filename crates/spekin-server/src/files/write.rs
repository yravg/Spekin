//! The routes that change files: write, rename, and a page's versions.

use axum::{
    Json,
    body::Body,
    extract::{FromRequest, Multipart, Path, Request, State},
    http::{HeaderMap, StatusCode, header},
    response::IntoResponse,
};
use serde_json::{Map, Value, json};

use super::fail::Fail;
use super::names::{self, is_html};
use super::upload::{Form, read_form};
use super::versions::{self, Options};
use super::{
    Answer, Project, disk, file_not_found, find_project, json_fields, no_version_path, project,
    read_refusal, refuse, string, trimmed,
};
use crate::AppState;
use crate::projects::{Refusal, new_id};

/// The engine's limit for a JSON body.
pub(super) const JSON_LIMIT: usize = 4 * 1024 * 1024;
/// The engine's limit for one file sent as a form, plus room for the form around it.
const FORM_FILE_LIMIT: usize = 20 * 1024 * 1024;
pub(crate) const WRITE_REQUEST_LIMIT: usize = FORM_FILE_LIMIT + 1024 * 1024;

const SOURCES: [&str; 3] = ["ai", "manual", "restore"];

/// A version source from a request; none means a person saved it.
fn source(fields: &Map<String, Value>, key: &str) -> Result<&'static str, Refusal> {
    let value = fields.get(key).filter(|v| !v.is_null());
    let Some(value) = value else {
        return Ok("manual");
    };
    SOURCES
        .into_iter()
        .find(|s| value.as_str() == Some(s))
        .ok_or_else(|| {
            Refusal::bad(format!(
                "invalid {key}; expected one of: ai, manual, restore"
            ))
        })
}

fn is_form(headers: &HeaderMap) -> bool {
    headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| {
            v.trim_start()
                .to_ascii_lowercase()
                .starts_with("multipart/form-data")
        })
}

/// Anything else that goes wrong while writing is the engine's one 500.
fn failed() -> Refusal {
    refuse(
        StatusCode::INTERNAL_SERVER_ERROR,
        "INTERNAL_ERROR",
        "upload failed",
    )
}

fn write_refusal(fail: Fail) -> Refusal {
    if fail.code == "EEXIST" {
        refuse(StatusCode::CONFLICT, "FILE_EXISTS", "file already exists")
    } else {
        failed()
    }
}

/// What a request asked to be written.
struct Wanted {
    /// The name as given (the writer sanitises it).
    name: String,
    body: Vec<u8>,
    overwrite: bool,
    /// Sent as a form: the version's prompt is then the sender's, or none.
    form: bool,
}

/// Base64 as Node reads it: what is not of the alphabet is skipped.
fn base64(text: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(text.len() / 4 * 3);
    let (mut bits, mut held) = (0_u32, 0_u32);
    for c in text.bytes().take_while(|c| *c != b'=') {
        let value = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            _ => continue,
        };
        bits = (bits << 6) | u32::from(value);
        held += 6;
        if held >= 8 {
            held -= 8;
            out.push((bits >> held) as u8);
        }
    }
    out
}

/// The body of a JSON write.
fn from_json(fields: &Map<String, Value>) -> Result<Wanted, Refusal> {
    let (Some(name), Some(content)) = (string(fields, "name"), string(fields, "content")) else {
        return Err(Refusal::bad("name and content required"));
    };
    no_version_path(name)?;
    let asked = |key: &str| fields.get(key).is_some_and(|v| !v.is_null());
    if asked("artifactManifest") || fields.get("artifact") == Some(&Value::Bool(true)) {
        return Err(Refusal::not_ported("writing an artifact and its manifest"));
    }
    let body = if string(fields, "encoding") == Some("base64") {
        base64(content)
    } else {
        content.as_bytes().to_vec()
    };
    Ok(Wanted {
        name: name.to_owned(),
        body,
        overwrite: fields.get("overwrite") != Some(&Value::Bool(false)),
        form: false,
    })
}

/// Write the file, and keep a page's version of it.
fn save(
    state: &AppState,
    project: Option<&Project>,
    dir: &std::path::Path,
    fields: &Map<String, Value>,
    wanted: Wanted,
) -> Answer {
    let safe = names::sanitize_path(&wanted.name).map_err(|_| failed())?;
    no_version_path(&safe)?;
    // Versions are kept for the pages of a project that has a record.
    let page = project.filter(|_| is_html(&safe));
    let source = match page {
        Some(_) => {
            let key = if fields.get("versionSource").is_some_and(|v| !v.is_null()) {
                "versionSource"
            } else {
                "source"
            };
            Some(source(fields, key)?)
        }
        None => None,
    };
    let _writing = state.engine_files.writing();
    // A hand edit follows the version it started from, if the file still holds it.
    let parent = trimmed(fields, "parentVersionId")
        .filter(|_| source == Some("manual"))
        .and_then(|parent| {
            let (bytes, _) = disk::read(dir, &safe).ok()?;
            versions::matching_parent(dir, &safe, &String::from_utf8_lossy(&bytes), parent)
        });
    let name = if wanted.form { &safe } else { &wanted.name };
    let meta = disk::write(dir, name, wanted.body, wanted.overwrite).map_err(write_refusal)?;
    let mut answer = json!({"file": meta});
    let (Some(project), Some(source)) = (page, source) else {
        return Ok(Json(answer).into_response());
    };
    let written = answer["file"]["name"]
        .as_str()
        .unwrap_or_default()
        .to_owned();
    if !is_html(&written) {
        return Ok(Json(answer).into_response());
    }
    let (bytes, _) = disk::read(dir, &written).map_err(write_refusal)?;
    let own = matches!(source, "manual" | "restore");
    let given = string(fields, "versionPrompt");
    let prompt = match given {
        Some(given) => Some(given.to_owned()),
        None if wanted.form || own => None,
        None => project.prompt(),
    };
    let prompt_source = if wanted.form || source == "manual" {
        Some("manual")
    } else if source == "restore" {
        Some("restore")
    } else {
        project.prompt().map(|_| "project")
    };
    let options = Options {
        prompt,
        prompt_source,
        source: Some(source),
        label: string(fields, "versionLabel").map(str::to_owned),
        restore_from: None,
        parent,
    };
    let kept = versions::user_file_name(&written).and_then(|safe| {
        versions::ensure_current(
            dir,
            &safe,
            &String::from_utf8_lossy(&bytes),
            options,
            &mut new_id,
        )
    });
    match kept {
        Ok(version) => answer["version"] = json!(version),
        Err(e) => {
            answer["version"] = Value::Null;
            answer["versionWarning"] = capture_warning(&e);
        }
    }
    Ok(Json(answer).into_response())
}

fn capture_warning(fail: &Fail) -> Value {
    json!({
        "code": "PROJECT_FILE_VERSION_CAPTURE_FAILED",
        "message": format!("HTML version could not be saved: {}", fail.message),
    })
}

/// `POST files`: a JSON body (`{name, content, encoding?}`) or a form with one `file`.
pub(super) async fn write_file(
    State(state): State<AppState>,
    Path(id): Path<String>,
    request: Request<Body>,
) -> Answer {
    let headers = request.headers().clone();
    let mut form: Option<Form> = None;
    let mut fields = Map::new();
    if is_form(&headers) {
        let multipart = Multipart::from_request(request, &state)
            .await
            .map_err(|_| failed())?;
        let read = read_form(multipart, "file", 1, FORM_FILE_LIMIT).await?;
        fields = read.fields.clone();
        form = Some(read);
    } else {
        let body = axum::body::to_bytes(request.into_body(), WRITE_REQUEST_LIMIT)
            .await
            .map_err(|_| failed())?;
        fields.append(&mut json_fields(&headers, &body)?);
    }
    let project = find_project(&state, &id)?;
    // The engine makes the folder of any safe id, with a record or without.
    if !names::is_safe_id(&id) {
        return Err(failed());
    }
    let dir = super::store(&state)?.folder(&id);
    disk::make_dir(&dir).map_err(|_| failed())?;
    let wanted = match form.and_then(|mut form| form.files.pop()) {
        Some(file) => {
            let name = match trimmed(&fields, "name") {
                Some(_) => string(&fields, "name").unwrap_or_default(),
                None => "",
            };
            let name = if name.is_empty() {
                names::sanitize_name(&file.original)
            } else {
                names::sanitize_path(name).map_err(|_| failed())?
            };
            Wanted {
                name,
                body: file.bytes,
                overwrite: true,
                form: true,
            }
        }
        None => from_json(&fields)?,
    };
    save(&state, project.as_ref(), &dir, &fields, wanted)
}

/// `POST files/rename` with `{from, to}`.
pub(super) fn rename(state: &AppState, id: &str, fields: &Map<String, Value>) -> Answer {
    let (Some(from), Some(to)) = (string(fields, "from"), string(fields, "to")) else {
        return Err(Refusal::bad("from and to required"));
    };
    no_version_path(from)?;
    no_version_path(to)?;
    let project = project(state, id)?;
    let _writing = state.engine_files.writing();
    let renamed = disk::rename(&project.dir, from, to).and_then(|(file, old, new)| {
        versions::rename(&project.dir, &old, &new)?;
        Ok(json!({"file": file, "oldName": old, "newName": new}))
    });
    let body = renamed.map_err(|e| match e.code {
        "EEXIST" => refuse(StatusCode::CONFLICT, "CONFLICT", e.message),
        "ENOENT" => refuse(StatusCode::NOT_FOUND, "FILE_NOT_FOUND", e.message),
        _ => Refusal::bad(e.message),
    })?;
    Ok(Json(body).into_response())
}

fn pages_only() -> Refusal {
    Refusal::bad("versions are only available for HTML files")
}

/// A failed version request, in the engine's words (no `Error:` in front).
fn missing(code: &'static str) -> impl Fn(Fail) -> Refusal {
    move |e| read_refusal(&e, code, e.message.clone())
}

/// `GET files/<name>/versions`: the history, and a first version of a page that has none
/// unless `bootstrap=0`.
pub(super) fn list_versions(state: &AppState, id: &str, name: &str, bootstrap: bool) -> Answer {
    no_version_path(name)?;
    let project = project(state, id)?;
    if !is_html(name) {
        return Err(pages_only());
    }
    let refusal = missing("FILE_NOT_FOUND");
    let working = match disk::read(&project.dir, name) {
        Ok(found) => Some(found),
        Err(e) if e.is_missing() => None,
        Err(e) => return Err(refusal(e)),
    };
    let mut history_name = name.to_owned();
    let mut file = None;
    let mut content = None;
    if let Some((bytes, mut described)) = working {
        history_name = described["name"].as_str().unwrap_or(name).to_owned();
        if !is_html(&history_name) {
            return Err(pages_only());
        }
        content = Some(String::from_utf8_lossy(&bytes).into_owned());
        // The engine sends the file's bytes with it, as Node writes a buffer in JSON.
        described.insert("buffer".into(), json!({"type": "Buffer", "data": bytes}));
        file = Some(Value::Object(described));
    }
    let safe = versions::user_file_name(&history_name).map_err(&refusal)?;
    let read = || versions::History::read(&project.dir, &safe).map(|h| h.versions());
    let list = {
        let _writing = state.engine_files.writing();
        let mut list = read().map_err(&refusal)?;
        if let Some(content) = content.filter(|_| bootstrap && list.is_empty()) {
            let options = Options {
                prompt_source: Some("manual"),
                source: Some("manual"),
                ..Options::default()
            };
            versions::ensure_current(&project.dir, &safe, &content, options, &mut new_id)
                .map_err(&refusal)?;
            list = read().map_err(&refusal)?;
        }
        list
    };
    // A deleted file is still described by its latest version.
    let file = match file {
        Some(file) => file,
        None => {
            let latest = list.last().ok_or_else(file_not_found)?;
            json!({
                "name": latest["fileName"], "path": latest["fileName"], "type": "file",
                "size": latest["size"], "mtime": latest["createdAt"],
                "kind": latest["kind"], "mime": latest["mime"],
            })
        }
    };
    Ok(Json(json!({"file": file, "versions": list})).into_response())
}

/// `GET files/<name>/versions/<id>`.
pub(super) fn read_version(state: &AppState, id: &str, name: &str, version: &str) -> Answer {
    no_version_path(name)?;
    let project = project(state, id)?;
    let (version, content) =
        versions::read_one(&project.dir, name, version).map_err(missing("VERSION_NOT_FOUND"))?;
    Ok(Json(json!({"version": version, "content": content})).into_response())
}

/// `POST files/<name>/versions`: keep the file as it is now.
pub(super) fn new_version(
    state: &AppState,
    id: &str,
    name: &str,
    fields: &Map<String, Value>,
) -> Answer {
    no_version_path(name)?;
    let project = project(state, id)?;
    let refusal = missing("FILE_NOT_FOUND");
    let _writing = state.engine_files.writing();
    let (bytes, file) = disk::read(&project.dir, name).map_err(&refusal)?;
    let found = file["name"].as_str().unwrap_or_default().to_owned();
    if !is_html(&found) {
        return Err(pages_only());
    }
    let said = trimmed(fields, "prompt").map(str::to_owned);
    let source = source(fields, "source")?;
    let fallback = project
        .prompt()
        .filter(|_| source == "ai" && said.is_none());
    let prompt_source = if said.is_some() || source == "manual" {
        Some("manual")
    } else if source == "restore" {
        Some("restore")
    } else {
        fallback.as_ref().map(|_| "project")
    };
    let content = String::from_utf8_lossy(&bytes);
    let safe = versions::user_file_name(&found).map_err(&refusal)?;
    let parent = trimmed(fields, "parentVersionId")
        .filter(|_| source == "manual")
        .and_then(|p| versions::matching_parent(&project.dir, &safe, &content, p));
    let options = Options {
        prompt: said.or(fallback),
        prompt_source,
        source: Some(source),
        label: string(fields, "label").map(str::to_owned),
        restore_from: None,
        parent,
    };
    let version =
        versions::create(&project.dir, &safe, &content, options, &mut new_id).map_err(&refusal)?;
    Ok(Json(json!({"version": version})).into_response())
}

/// `POST files/<name>/versions/<id>/restore`: the file takes that content again.
pub(super) fn restore(
    state: &AppState,
    id: &str,
    name: &str,
    version: &str,
    fields: &Map<String, Value>,
) -> Answer {
    no_version_path(name)?;
    let project = project(state, id)?;
    let refusal = missing("VERSION_NOT_FOUND");
    let _writing = state.engine_files.writing();
    let (kept, content) = versions::read_one(&project.dir, name, version).map_err(&refusal)?;
    let said = trimmed(fields, "prompt").map(str::to_owned);
    let prompt_source = if said.is_some() { "manual" } else { "restore" };
    let prompt = said
        .or_else(|| kept["prompt"].as_str().map(str::to_owned))
        .or_else(|| project.prompt());
    let safe = versions::user_file_name(name).map_err(&refusal)?;
    let file =
        disk::write(&project.dir, name, content.clone().into_bytes(), true).map_err(&refusal)?;
    let options = Options {
        prompt,
        prompt_source: Some(prompt_source),
        source: Some("restore"),
        restore_from: kept["id"].as_str().map(str::to_owned),
        ..Options::default()
    };
    let answer = match versions::create(&project.dir, &safe, &content, options, &mut new_id) {
        Ok(version) => json!({"file": file, "version": version}),
        Err(e) => json!({"file": file, "version": null, "versionWarning": capture_warning(&e)}),
    };
    Ok(Json(answer).into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_is_read_as_node_reads_it() {
        assert_eq!(base64("aGVsbG8="), b"hello");
        assert_eq!(base64("aGV sbG\n8"), b"hello");
        assert_eq!(base64("-_8"), [0xfb, 0xff]);
        assert_eq!(base64("!!"), b"");
    }
}
