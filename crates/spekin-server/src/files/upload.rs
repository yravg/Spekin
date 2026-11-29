//! Files sent as a form: `POST upload` (up to 12 `files`, into the folder named by `dir`), and
//! the reading of the form that the write route shares.

use axum::{
    Json,
    body::Body,
    extract::{FromRequest, Multipart, Path, Request, State},
    http::{StatusCode, header},
    response::IntoResponse,
};
use serde_json::{Map, Value, json};
use spekin_store_fs::write_atomic;

use super::versions::{self, Options};
use super::{Answer, disk, find_project, names, store};
use crate::AppState;
use crate::projects::{Refusal, new_id};

/// This server's limit for one upload request (the engine allows 200 MB a file).
pub(crate) const UPLOAD_REQUEST_LIMIT: usize = 32 * 1024 * 1024;
const MOST_FILES: usize = 12;

pub(super) struct Sent {
    /// The name the sender gave, without any folder.
    pub original: String,
    pub bytes: Vec<u8>,
    /// The `dir` field as it stood when the file arrived.
    dir: String,
}

pub(super) struct Form {
    pub fields: Map<String, Value>,
    pub files: Vec<Sent>,
}

fn failed() -> Refusal {
    Refusal::new(
        StatusCode::INTERNAL_SERVER_ERROR,
        "INTERNAL_ERROR",
        "upload failed",
    )
}

/// The engine's refusals of a form, with the code its form reader gives them.
fn limit(code: &'static str) -> Refusal {
    let (status, kind, message) = match code {
        "LIMIT_FILE_SIZE" => (
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            "file too large",
        ),
        _ => (
            StatusCode::BAD_REQUEST,
            "BAD_REQUEST",
            "unexpected file field",
        ),
    };
    Refusal::new(status, kind, message).with_details(json!({"legacyCode": code}))
}

fn unreadable(error: axum::extract::multipart::MultipartError) -> Refusal {
    if error.status() == StatusCode::PAYLOAD_TOO_LARGE {
        limit("LIMIT_FILE_SIZE")
    } else {
        failed()
    }
}

/// Read a whole form before anything is written, so that a refused one leaves nothing.
pub(super) async fn read_form(
    mut multipart: Multipart,
    field: &str,
    most: usize,
    largest: usize,
) -> Result<Form, Refusal> {
    let mut form = Form {
        fields: Map::new(),
        files: Vec::new(),
    };
    while let Some(part) = multipart.next_field().await.map_err(unreadable)? {
        let name = part.name().unwrap_or_default().to_owned();
        let Some(file) = part.file_name().map(str::to_owned) else {
            let text = part.text().await.map_err(unreadable)?;
            form.fields.insert(name, Value::String(text));
            continue;
        };
        if name != field || form.files.len() == most {
            return Err(limit("LIMIT_UNEXPECTED_FILE"));
        }
        let bytes = part.bytes().await.map_err(unreadable)?;
        if bytes.len() > largest {
            return Err(limit("LIMIT_FILE_SIZE"));
        }
        let base = file.rsplit(['/', '\\']).next().unwrap_or_default();
        let dir = form.fields.get("dir").and_then(Value::as_str);
        form.files.push(Sent {
            original: match base {
                "." | ".." => String::new(),
                base => base.to_owned(),
            },
            bytes: bytes.to_vec(),
            dir: dir.unwrap_or_default().to_owned(),
        });
    }
    Ok(form)
}

/// `name`, or `name-1`, `name-2`… : the first that nothing in the folder has, not even a link.
fn free_name(folder: &std::path::Path, name: &str) -> String {
    let (base, extension) = match name.rfind('.') {
        Some(at) if at > 0 => name.split_at(at),
        _ => (name, ""),
    };
    (0..10_000)
        .map(|index| match index {
            0 => name.to_owned(),
            index => format!("{base}-{index}{extension}"),
        })
        .find(|candidate| folder.join(candidate).symlink_metadata().is_err())
        .unwrap_or_else(|| format!("{base}-{}{extension}", new_id()))
}

pub(super) async fn upload(
    State(state): State<AppState>,
    Path(id): Path<String>,
    request: Request<Body>,
) -> Answer {
    store(&state)?;
    let is_form = request
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.to_ascii_lowercase().starts_with("multipart/"));
    if !is_form {
        return Ok(Json(json!({"files": []})).into_response());
    }
    let multipart = Multipart::from_request(request, &state)
        .await
        .map_err(|_| failed())?;
    let form = read_form(multipart, "files", MOST_FILES, UPLOAD_REQUEST_LIMIT).await?;
    let project = find_project(&state, &id)?;
    if !names::is_safe_id(&id) {
        return Err(failed());
    }
    let root = store(&state)?.folder(&id);
    let _writing = state.engine_files.writing();
    // Every folder is checked before the first file is written.
    let mut folders = Vec::new();
    for file in &form.files {
        folders.push(disk::upload_folder(&root, &file.dir).map_err(|_| failed())?);
    }
    // The engine names every file by the last one's folder.
    let named = folders
        .last()
        .map(|(_, name)| name.clone())
        .unwrap_or_default();
    let mut files = Vec::new();
    for (file, (folder, _)) in form.files.into_iter().zip(folders) {
        let safe = names::sanitize_name(&file.original);
        let name = free_name(&folder, &safe);
        let path = folder.join(&name);
        write_atomic(&path, &file.bytes).map_err(|_| failed())?;
        let meta = path.metadata().map_err(|_| failed())?;
        let relative = if named.is_empty() {
            name
        } else {
            format!("{named}/{name}")
        };
        files.push(json!({
            "name": relative, "path": relative, "size": meta.len(),
            "mtime": disk::mtime_ms(&meta), "originalName": file.original,
        }));
        // An uploaded page gets its first version; a failure there does not fail the upload.
        if project.is_some() && names::is_html(&relative) {
            let options = Options {
                prompt_source: Some("manual"),
                source: Some("manual"),
                ..Options::default()
            };
            let _ = versions::user_file_name(&relative).and_then(|safe| {
                versions::ensure_current(
                    &root,
                    &safe,
                    &String::from_utf8_lossy(&file.bytes),
                    options,
                    &mut new_id,
                )
            });
        }
    }
    Ok(Json(json!({"files": files})).into_response())
}
