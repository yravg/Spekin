//! OD-B7: the `conversations` group of the engine's API (ADR 0009): a project's conversations,
//! their messages and message cards, and the preview comments kept under a conversation, with the
//! engine's ids, order and answers.
//!
//! With the engine's database they are its own tables ([`db`]), so what the daemon writes during
//! a run is read here at once. Since the web app's proxy keeps every write with the daemon, only
//! the reads are used there; the writes are held to the engine's answers by the parity gate.
//!
//! A staged strategy task's turns (every ordinary design run) also carry their place in the task
//! and its state ([`tasks`]).
//!
//! Left to the engine ([`kept_by_the_engine`]): the projects it keeps (`501`), and a conversation
//! whose answer it makes from more than the database: the transcript it writes into an empty brand
//! extraction, and comment files shared with a cloud workspace.

mod comments;
pub(crate) mod db;
mod events;
mod messages;
pub(crate) mod tasks;
mod threads;

use axum::{
    Json, Router,
    body::Bytes,
    extract::{Path, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    middleware,
    response::{IntoResponse, Response},
    routing::{get, patch, post, put},
};
use rusqlite::{Connection, Transaction};
use serde_json::{Value, json};

use self::db::failed;
use self::messages::Doc;
use crate::AppState;
use crate::local::local_only;
use crate::projects::{EngineProjects, ProjectDoc, Refusal};

/// The engine's limit for a JSON body.
pub(crate) const REQUEST_LIMIT: usize = 4 * 1024 * 1024;
/// The engine's ceiling for one comment's request.
const COMMENT_LIMIT: usize = 64 * 1024;
const NDJSON: &str = "application/x-ndjson";

type Answer = Result<Json<Value>, Refusal>;
type Ids = (String, String);

fn store(state: &AppState) -> Result<&EngineProjects, Refusal> {
    state.engine_projects.as_ref().ok_or_else(|| {
        Refusal::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "projects_unavailable",
            "this server keeps no real projects: start it with SPEKIN_DATA (npm run app does)",
        )
    })
}

/// The project, when there is one, and the database. `501` for a project left to the engine.
fn open<'a>(
    state: &'a AppState,
    project: &str,
) -> Result<(&'a EngineProjects, Option<ProjectDoc>, Connection), Refusal> {
    let store = store(state)?;
    let doc = store.get(project)?;
    let db = store.chat()?;
    Ok((store, doc, db))
}

/// One view of the database for a read: a turn the engine finishes meanwhile cannot move text
/// out from under it.
fn snapshot(db: &Connection) -> Result<Transaction<'_>, Refusal> {
    db.unchecked_transaction().map_err(failed)
}

fn no_project() -> Refusal {
    Refusal::plain(StatusCode::NOT_FOUND, "project not found")
}

fn no_conversation(message: &str) -> Refusal {
    Refusal::plain(StatusCode::NOT_FOUND, message)
}

/// The conversation a route names, or its 404 in the route's words.
fn named(db: &Connection, ids: &Ids, message: &str) -> Result<Doc, Refusal> {
    threads::routable(db, &ids.0, &ids.1)?.ok_or_else(|| no_conversation(message))
}

/// The request's fields as the engine's parser reads them: a JSON object or list, or nothing.
fn fields(headers: &HeaderMap, body: &Bytes) -> Result<Doc, Refusal> {
    let json_body = headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split(';').next())
        .is_some_and(|mime| mime.trim().eq_ignore_ascii_case("application/json"));
    if !json_body || body.is_empty() {
        return Ok(Doc::new());
    }
    let refused = || Refusal::bad("the body is not valid JSON");
    if !matches!(
        body.iter().find(|b| !b.is_ascii_whitespace()),
        Some(b'{' | b'[')
    ) {
        return Err(refused());
    }
    match serde_json::from_slice(body) {
        Ok(Value::Object(map)) => Ok(map),
        // A list has none of the fields a route reads.
        Ok(_) => Ok(Doc::new()),
        Err(_) => Err(refused()),
    }
}

fn exists(db: &Connection, sql: &str, value: &str) -> bool {
    // An older database without a table holds none of its rows.
    db.query_row(&format!("SELECT EXISTS({sql})"), [value], |row| row.get(0))
        .unwrap_or(false)
}

/// Why this server leaves a conversation's reads to the engine, if it does.
fn why_the_engine(
    db: &Connection,
    project: &ProjectDoc,
    conversation: &str,
) -> Option<&'static str> {
    let metadata = project.project.get("metadata");
    let field = |key: &str| metadata.and_then(|m| m.get(key));
    let brand = field("kind").and_then(Value::as_str) == Some("brand")
        && field("importedFrom").and_then(Value::as_str) == Some("brand-extraction");
    if brand
        && !exists(
            db,
            "SELECT 1 FROM messages WHERE conversation_id = ?1",
            conversation,
        )
    {
        return Some("a brand extraction's empty conversation");
    }
    let id = project.id();
    (field("_commentFiles").is_some()
        || exists(
            db,
            "SELECT 1 FROM comment_file_retirements WHERE project_id = ?1",
            id,
        ))
    .then_some("a project whose comment files a cloud workspace shares")
}

/// For the proxy's question (`/od/api/spekin/served`): whether the engine keeps this
/// conversation of a project this server can read.
pub(crate) fn kept_by_the_engine(
    store: &EngineProjects,
    project: &ProjectDoc,
    conversation: &str,
) -> Result<bool, Refusal> {
    Ok(why_the_engine(&store.chat()?, project, conversation).is_some())
}

/// `501` rather than an answer that would lack what the engine adds.
fn ported(
    db: &Connection,
    project: Option<&ProjectDoc>,
    conversation: &str,
) -> Result<(), Refusal> {
    match project.and_then(|p| why_the_engine(db, p, conversation)) {
        Some(what) => Err(Refusal::not_ported(what)),
        None => Ok(()),
    }
}

// ---- Conversations ----

async fn list(State(state): State<AppState>, Path(project): Path<String>) -> Answer {
    let (_, doc, db) = open(&state, &project)?;
    doc.ok_or_else(no_project)?;
    let view = snapshot(&db)?;
    Ok(Json(
        json!({"conversations": threads::list(&view, &project)?}),
    ))
}

async fn create(
    State(state): State<AppState>,
    Path(project): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let body = fields(&headers, &body);
    let (store, doc, db) = open(&state, &project)?;
    let body = body?;
    doc.ok_or_else(no_project)?;
    let _writing = store.writing();
    let made = threads::create(&db, &project, &body)?;
    Ok(Json(json!({"conversation": made})))
}

async fn update(
    State(state): State<AppState>,
    Path(ids): Path<Ids>,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let patch = fields(&headers, &body)?;
    let (store, _, db) = open(&state, &ids.0)?;
    let _writing = store.writing();
    let existing = named(&db, &ids, "not found")?;
    let updated = threads::update(&db, &existing, &patch)?;
    Ok(Json(json!({"conversation": updated})))
}

async fn remove(State(state): State<AppState>, Path(ids): Path<Ids>) -> Answer {
    let (store, _, db) = open(&state, &ids.0)?;
    let _writing = store.writing();
    named(&db, &ids, "not found")?;
    threads::delete(&db, &ids.1)?;
    Ok(Json(json!({"ok": true})))
}

// ---- Messages ----

/// Whether the request prefers the message stream to one JSON answer, as Express chooses:
/// by quality, then by how exactly a range names the type, then by the order it was listed.
fn prefers_stream(headers: &HeaderMap) -> bool {
    let Some(accept) = headers.get(header::ACCEPT).and_then(|v| v.to_str().ok()) else {
        return false;
    };
    let rank = |offered: &str| {
        accept
            .split(',')
            .enumerate()
            .filter_map(|(index, range)| {
                let mut parts = range.split(';').map(str::trim);
                let name = parts.next()?.to_ascii_lowercase();
                let exact = if name == offered {
                    3
                } else if name.strip_suffix("/*") == offered.split('/').next() {
                    2
                } else if name == "*/*" {
                    1
                } else {
                    return None;
                };
                let quality = parts
                    .find_map(|p| p.strip_prefix("q="))
                    .map_or(Some(1.0), |q| q.parse::<f32>().ok())?;
                Some((exact, quality, index))
            })
            // The range that names the type most exactly sets its quality.
            .max_by(|a, b| a.0.cmp(&b.0).then(b.2.cmp(&a.2)))
            .filter(|(_, quality, _)| *quality > 0.0)
    };
    let Some(stream) = rank(NDJSON) else {
        return false;
    };
    rank("application/json").is_none_or(|json| {
        stream
            .1
            .total_cmp(&json.1)
            .then(stream.0.cmp(&json.0))
            .then(json.2.cmp(&stream.2))
            .is_gt()
    })
}

async fn read_messages(
    State(state): State<AppState>,
    Path(ids): Path<Ids>,
    headers: HeaderMap,
) -> Result<Response, Refusal> {
    let (_, doc, db) = open(&state, &ids.0)?;
    let view = snapshot(&db)?;
    named(&view, &ids, "conversation not found")?;
    ported(&view, doc.as_ref(), &ids.1)?;
    let mut messages: Vec<Value> = messages::list(&view, &ids.1)?
        .into_iter()
        .map(Value::Object)
        .collect();
    tasks::mark(&view, &mut messages, &ids.0, &ids.1, crate::projects::now())?;
    let mut response = if prefers_stream(&headers) {
        let count = messages.len();
        let mut lines: String = messages
            .into_iter()
            .map(|message| format!("{}\n", json!({"type": "message", "message": message})))
            .collect();
        lines.push_str(&format!("{}\n", json!({"type": "end", "count": count})));
        let headers = [
            (header::CONTENT_TYPE, "application/x-ndjson"),
            (header::CACHE_CONTROL, "no-store"),
        ];
        (headers, lines).into_response()
    } else {
        Json(json!({"messages": messages})).into_response()
    };
    response
        .headers_mut()
        .append(header::VARY, HeaderValue::from_static("Accept"));
    Ok(response)
}

/// Add or change a message. A `createOnly` write claims the id once and answers what holds it.
async fn write_message(
    State(state): State<AppState>,
    Path((project, conversation, id)): Path<(String, String, String)>,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let mut message = fields(&headers, &body)?;
    let (store, _, db) = open(&state, &project)?;
    let _writing = store.writing();
    let ids = (project, conversation);
    named(&db, &ids, "conversation not found")?;
    let (project, conversation) = ids;
    let sent = message.get("id");
    if db::truthy(sent) && sent.and_then(Value::as_str) != Some(&id) {
        return Err(Refusal::plain(StatusCode::BAD_REQUEST, "id mismatch"));
    }
    let existing = messages::get(&db, &id, Some(&conversation))?;
    if existing.is_none() && messages::get(&db, &id, None)?.is_some() {
        return Err(Refusal::plain(StatusCode::NOT_FOUND, "message not found"));
    }
    if message.get("createOnly") == Some(&Value::Bool(true))
        && let Some(existing) = existing
    {
        return Ok(Json(json!({"message": existing})));
    }
    if let Some(Value::Array(list)) = message.get_mut("events") {
        *list = events::compact(list);
    }
    let foreign = messages::sibling_done_keys(&db, &conversation, &id)?;
    let mut merged = messages::merged(existing.as_ref(), message, &foreign);
    merged.insert("id".into(), json!(id));
    let saved = messages::upsert(&db, &conversation, &merged)?;
    store.touch(&project)?;
    Ok(Json(json!({"message": saved})))
}

async fn cards(
    State(state): State<AppState>,
    Path((project, conversation, message)): Path<(String, String, String)>,
) -> Result<Response, Refusal> {
    let (_, _, db) = open(&state, &project)?;
    let view = snapshot(&db)?;
    let owned = exists_for(&view, &message, &conversation, &project)?;
    if !owned {
        return Err(Refusal::new(
            StatusCode::NOT_FOUND,
            "NOT_FOUND",
            "message not found",
        ));
    }
    let cards = messages::cards(&view, &project, &message).map_err(failed)?;
    Ok((
        [(header::CACHE_CONTROL, "no-store")],
        Json(json!({"artifacts": cards})),
    )
        .into_response())
}

fn exists_for(
    db: &Connection,
    message: &str,
    conversation: &str,
    project: &str,
) -> Result<bool, Refusal> {
    db.query_row(
        "SELECT EXISTS(SELECT 1 FROM messages m JOIN conversations c ON c.id = m.conversation_id \
         WHERE m.id = ?1 AND m.conversation_id = ?2 AND c.project_id = ?3)",
        [message, conversation, project],
        |row| row.get(0),
    )
    .map_err(failed)
}

// ---- Preview comments ----

async fn read_comments(State(state): State<AppState>, Path(ids): Path<Ids>) -> Answer {
    let (_, doc, db) = open(&state, &ids.0)?;
    let view = snapshot(&db)?;
    named(&view, &ids, "conversation not found")?;
    ported(&view, doc.as_ref(), &ids.1)?;
    Ok(Json(
        json!({"comments": comments::list(&view, &ids.0, &ids.1)?}),
    ))
}

async fn save_comment(
    State(state): State<AppState>,
    Path(ids): Path<Ids>,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let fields = fields(&headers, &body)?;
    let (store, _, db) = open(&state, &ids.0)?;
    let _writing = store.writing();
    named(&db, &ids, "conversation not found")?;
    if body.len() > COMMENT_LIMIT {
        return Err(Refusal::new(
            StatusCode::PAYLOAD_TOO_LARGE,
            "PAYLOAD_TOO_LARGE",
            format!("comment request exceeds {COMMENT_LIMIT} bytes"),
        ));
    }
    // The page's id, the comment and the project's time change together.
    let write = snapshot(&db)?;
    let saved = comments::save(&write, &ids.0, &ids.1, &fields)?;
    write.commit().map_err(failed)?;
    store.touch(&ids.0)?;
    Ok(Json(json!({"comment": saved})))
}

type CommentIds = (String, String, String);

/// The database and the comment a route names, under the write lock the caller holds.
fn named_comment(db: &Connection, ids: &CommentIds) -> Result<Doc, Refusal> {
    comments::find(db, &ids.0, &ids.1, &ids.2)
}

fn require_conversation(db: &Connection, ids: &CommentIds) -> Result<(), Refusal> {
    named(
        db,
        &(ids.0.clone(), ids.1.clone()),
        "conversation not found",
    )
    .map(|_| ())
}

async fn comment_status(
    State(state): State<AppState>,
    Path(ids): Path<CommentIds>,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let body = fields(&headers, &body)?;
    let (store, _, db) = open(&state, &ids.0)?;
    let _writing = store.writing();
    require_conversation(&db, &ids)?;
    let comment = named_comment(&db, &ids)?;
    comments::may_change(&comment)?;
    let saved = comments::set_status(&db, &ids.0, &comment, body.get("status"))?;
    store.touch(&ids.0)?;
    Ok(Json(json!({"comment": saved})))
}

async fn comment_anchor(
    State(state): State<AppState>,
    Path(ids): Path<CommentIds>,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let body = fields(&headers, &body)?;
    let (store, _, db) = open(&state, &ids.0)?;
    let _writing = store.writing();
    require_conversation(&db, &ids)?;
    let comment = named_comment(&db, &ids)?;
    let saved = comments::set_anchor(&db, &ids.0, &comment, &body)?;
    Ok(Json(json!({"comment": saved})))
}

async fn comment_order(
    State(state): State<AppState>,
    Path(ids): Path<CommentIds>,
    headers: HeaderMap,
    body: Bytes,
) -> Answer {
    let body = fields(&headers, &body)?;
    let (store, _, db) = open(&state, &ids.0)?;
    let _writing = store.writing();
    require_conversation(&db, &ids)?;
    let key = comments::sort_key(&body)?;
    let comment = named_comment(&db, &ids)?;
    let saved = comments::reorder(&db, &ids.0, &comment, key)?;
    Ok(Json(json!({"comment": saved})))
}

async fn remove_comment(State(state): State<AppState>, Path(ids): Path<CommentIds>) -> Answer {
    let (store, _, db) = open(&state, &ids.0)?;
    let _writing = store.writing();
    require_conversation(&db, &ids)?;
    let comment = named_comment(&db, &ids)?;
    comments::may_change(&comment)?;
    comments::remove(&db, &ids.0, &comment)?;
    store.touch(&ids.0)?;
    Ok(Json(json!({"ok": true})))
}

/// Pulling comments needs a cloud workspace, and this server has none.
async fn pull_comments(
    State(state): State<AppState>,
    Path(ids): Path<Ids>,
) -> Result<Response, Refusal> {
    let (_, _, db) = open(&state, &ids.0)?;
    named(&db, &ids, "conversation not found")?;
    Ok((
        StatusCode::SERVICE_UNAVAILABLE,
        [(header::CACHE_CONTROL, "no-store")],
        Json(json!({"error": "COMMENT_PULL_UNAVAILABLE"})),
    )
        .into_response())
}

pub(crate) fn routes(state: &AppState) -> Router<AppState> {
    let base = "/od/api/projects/{id}/conversations";
    let at = |path: &str| format!("{base}/{{cid}}{path}");
    Router::new()
        .route(base, get(list).post(create))
        .route(&at(""), patch(update).delete(remove))
        .route(&at("/messages"), get(read_messages))
        .route(&at("/messages/{mid}"), put(write_message))
        .route(&at("/messages/{mid}/artifacts"), get(cards))
        .route(&at("/comments"), get(read_comments).post(save_comment))
        .route(&at("/comments/pull"), post(pull_comments))
        .route(
            &at("/comments/{comment}"),
            patch(comment_status).delete(remove_comment),
        )
        .route(&at("/comments/{comment}/anchor"), patch(comment_anchor))
        .route(&at("/comments/{comment}/reorder"), patch(comment_order))
        .route_layer(axum::extract::DefaultBodyLimit::max(REQUEST_LIMIT))
        .route_layer(middleware::from_fn_with_state(state.clone(), local_only))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn accepting(accept: &str) -> bool {
        let mut headers = HeaderMap::new();
        headers.insert(header::ACCEPT, accept.parse().expect("a header"));
        prefers_stream(&headers)
    }

    #[test]
    fn the_stream_is_chosen_only_when_the_request_prefers_it() {
        assert!(accepting("application/x-ndjson"));
        assert!(accepting("application/x-ndjson, application/json"));
        assert!(accepting("application/json;q=0.5, application/x-ndjson"));
        assert!(!accepting("application/json, application/x-ndjson;q=0.5"));
        assert!(!accepting("application/json, application/x-ndjson"));
        assert!(!accepting("*/*"));
        assert!(!accepting("text/html"));
        assert!(!prefers_stream(&HeaderMap::new()));
    }
}
