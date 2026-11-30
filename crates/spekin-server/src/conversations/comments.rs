//! The preview comments kept under a conversation, as a project with no cloud workspace has
//! them: written locally, never relayed. A comment on a page carries the page's artifact id.
//!
//! Ported from the OpenDesign daemon (Apache-2.0, copyright the OpenDesign authors; see NOTICE):
//! apps/daemon/src/db.ts, routes/project/comments.ts and collab/local-comment-files.ts.

use axum::http::StatusCode;
use rusqlite::{Connection, OptionalExtension, Row, params};
use serde_json::{Map, Value, json};

use super::db::{bind, column, failed, js_number, number, parsed, put, truthy};
use super::events::head;
use super::messages::Doc;
use super::threads::ANCHOR_PREFIX;
use crate::projects::{Refusal, new_id, now};

const COLUMNS: &str = "id, project_id, conversation_id, file_path, source_file_id, element_id, \
    selector, label, text, position_json, html_hint, selection_kind, member_count, \
    pod_members_json, style_json, attachments_json, slide_index, anchor_state, anchored_version, \
    author_member_id, last_good_position_json, author_kind, author_app_user_id, \
    author_display_name, author_key, pin_seq, sort_key, note, status, created_at, updated_at";
const STATUSES: [&str; 6] = [
    "open",
    "attached",
    "applying",
    "needs_review",
    "resolved",
    "failed",
];
const ANCHOR_STATES: [&str; 4] = ["anchored", "reanchored", "stale", "lost"];
const STYLE_KEYS: [&str; 12] = [
    "color",
    "backgroundColor",
    "fontSize",
    "fontWeight",
    "lineHeight",
    "textAlign",
    "fontFamily",
    "paddingTop",
    "paddingRight",
    "paddingBottom",
    "paddingLeft",
    "borderRadius",
];

fn refused(status: StatusCode, message: &str) -> Refusal {
    Refusal::plain(status, message)
}

fn missing() -> Refusal {
    refused(StatusCode::NOT_FOUND, "comment not found")
}

fn compact_space(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn short_text(value: Option<&Value>, units: usize) -> String {
    let text = value.and_then(Value::as_str).map(compact_space);
    head(text.as_deref().unwrap_or(""), units).to_owned()
}

fn required(value: Option<&Value>, name: &str) -> Result<String, Refusal> {
    value
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .map(str::to_owned)
        .ok_or_else(|| refused(StatusCode::BAD_REQUEST, &format!("{name} required")))
}

/// JavaScript's `Math.round` of a number, at least zero when `floor` is set.
fn rounded(value: Option<&Value>) -> Option<f64> {
    value.and_then(Value::as_f64).map(|v| (v + 0.5).floor())
}

fn position(value: Option<&Value>) -> Value {
    let side = |key: &str| number(rounded(value.and_then(|v| v.get(key))).unwrap_or(0.0));
    json!({"x": side("x"), "y": side("y"), "width": side("width"), "height": side("height")})
}

fn style(value: Option<&Value>) -> Option<Value> {
    let map: Map<String, Value> = STYLE_KEYS
        .iter()
        .filter_map(|key| {
            let text = compact_space(value?.get(key)?.as_str()?);
            (!text.is_empty()).then(|| ((*key).to_owned(), json!(head(&text, 120))))
        })
        .collect();
    (!map.is_empty()).then_some(Value::Object(map))
}

fn attachments(value: Option<&Value>) -> Vec<Value> {
    value
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|item| {
            let text = |key: &str| item.get(key).and_then(Value::as_str).map(str::trim);
            let path = text("path").filter(|p| !p.is_empty())?;
            let name = text("name")
                .filter(|n| !n.is_empty())
                .or_else(|| path.rsplit('/').next().filter(|n| !n.is_empty()))
                .unwrap_or(path);
            Some(json!({"path": path, "name": name}))
        })
        .take(20)
        .collect()
}

fn pod_members(value: Option<&Value>) -> Result<Vec<Value>, Refusal> {
    value
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|member| member.is_object() || member.is_array())
        .map(|member| {
            let mut out = json!({
                "elementId": required(member.get("elementId"), "podMember.elementId")?,
                "selector": required(member.get("selector"), "podMember.selector")?,
                "label": required(member.get("label"), "podMember.label")?,
                "text": short_text(member.get("text"), 160),
                "position": position(member.get("position")),
                "htmlHint": short_text(member.get("htmlHint"), 180),
            });
            if let Some(style) = style(member.get("style")) {
                out["style"] = style;
            }
            Ok(out)
        })
        .collect()
}

/// `normalizePreviewComment`.
fn comment(row: &Row<'_>) -> rusqlite::Result<Doc> {
    let get = |name: &str| column(row, name);
    let json_of = |name: &str| Ok::<_, rusqlite::Error>(parsed(get(name)?.as_ref()));
    let text_of = |name: &str| Ok::<_, rusqlite::Error>(get(name)?.filter(Value::is_string));
    let number_of = |name: &str| Ok::<_, rusqlite::Error>(get(name)?.filter(Value::is_number));
    let members = json_of("pod_members_json")?.filter(Value::is_array);
    let selection = get("selection_kind")?;
    let pod = selection.as_ref().and_then(Value::as_str) == Some("pod");
    let counted = members
        .as_ref()
        .and_then(Value::as_array)
        .map_or(0, Vec::len);
    let count = if counted > 0 {
        Some(json!(counted))
    } else {
        number_of("member_count")?
    };
    let mut doc = Map::new();
    let fields = [
        ("id", get("id")?),
        ("projectId", get("project_id")?),
        ("conversationId", get("conversation_id")?),
        ("filePath", get("file_path")?),
        ("sourceFileId", text_of("source_file_id")?),
        ("elementId", get("element_id")?),
        ("selector", get("selector")?),
        ("label", get("label")?),
        ("text", get("text")?),
        (
            "position",
            Some(
                json_of("position_json")?
                    .filter(|v| !v.is_null())
                    .unwrap_or_else(|| json!({"x": 0, "y": 0, "width": 0, "height": 0})),
            ),
        ),
        ("htmlHint", get("html_hint")?),
        ("style", style(json_of("style_json")?.as_ref())),
        (
            "selectionKind",
            Some(json!(if pod { "pod" } else { "element" })),
        ),
        ("memberCount", count),
        ("podMembers", members),
        ("slideIndex", number_of("slide_index")?),
        ("note", get("note")?),
        (
            "attachments",
            Some(Value::Array(attachments(
                json_of("attachments_json")?.as_ref(),
            ))),
        ),
        ("status", get("status")?),
        ("createdAt", get("created_at")?),
        ("updatedAt", get("updated_at")?),
        (
            "anchorState",
            text_of("anchor_state")?
                .filter(|s| s.as_str().is_some_and(|s| ANCHOR_STATES.contains(&s))),
        ),
        ("anchoredVersion", number_of("anchored_version")?),
        ("authorMemberId", text_of("author_member_id")?),
        (
            "authorKind",
            text_of("author_kind")?.filter(|k| matches!(k.as_str(), Some("user" | "member"))),
        ),
        ("authorAppUserId", text_of("author_app_user_id")?),
        ("authorDisplayName", text_of("author_display_name")?),
        ("authorKey", text_of("author_key")?),
        ("lastGoodPosition", json_of("last_good_position_json")?),
        ("pinSeq", number_of("pin_seq")?),
        ("sortKey", number_of("sort_key")?),
    ];
    for (key, value) in fields {
        put(&mut doc, key, value);
    }
    Ok(doc)
}

/// The project's anchor conversation, whose comments every conversation shows.
fn anchor(db: &Connection, project: &str) -> Result<Option<String>, Refusal> {
    db.query_row(
        "SELECT id FROM conversations WHERE project_id = ?1 AND id LIKE ?2 \
         ORDER BY created_at ASC, rowid ASC LIMIT 1",
        params![project, format!("{ANCHOR_PREFIX}%")],
        |row| row.get(0),
    )
    .optional()
    .map_err(failed)
}

/// Whether a comment's page is still the file it was made on.
fn still_its_page(db: &Connection, project: &str, comment: &Doc) -> Result<bool, Refusal> {
    let Some(source) = comment
        .get("sourceFileId")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
    else {
        return Ok(true);
    };
    let path: Option<Option<String>> = db
        .query_row(
            "SELECT current_path FROM workspace_artifacts \
             WHERE project_id = ?1 AND id = ?2 AND deleted_at IS NULL",
            [project, source],
            |row| row.get(0),
        )
        .optional()
        .map_err(failed)?;
    Ok(path.flatten().as_deref() == comment.get("filePath").and_then(Value::as_str))
}

/// `listPreviewComments`, with the anchor's.
pub(super) fn list(
    db: &Connection,
    project: &str,
    conversation: &str,
) -> Result<Vec<Value>, Refusal> {
    let sql = format!(
        "SELECT {COLUMNS} FROM preview_comments \
         WHERE project_id = ?1 AND (conversation_id = ?2 OR conversation_id = ?3) \
         ORDER BY created_at ASC, rowid ASC"
    );
    let anchor = anchor(db, project)?;
    let mut query = db.prepare(&sql).map_err(failed)?;
    let rows: Vec<Doc> = query
        .query_map(params![project, conversation, anchor], comment)
        .and_then(Iterator::collect)
        .map_err(failed)?;
    let mut shown = Vec::with_capacity(rows.len());
    for row in rows {
        if still_its_page(db, project, &row)? {
            shown.push(Value::Object(row));
        }
    }
    Ok(shown)
}

/// The comment a route names, on this conversation or the anchor.
pub(super) fn find(
    db: &Connection,
    project: &str,
    conversation: &str,
    id: &str,
) -> Result<Doc, Refusal> {
    let sql = format!(
        "SELECT {COLUMNS} FROM preview_comments \
         WHERE id = ?1 AND project_id = ?2 AND (conversation_id = ?3 OR conversation_id = ?4)"
    );
    let anchor = anchor(db, project)?;
    db.query_row(&sql, params![id, project, conversation, anchor], comment)
        .optional()
        .map_err(failed)?
        .ok_or_else(missing)
}

fn owned_by(comment: &Doc) -> &str {
    comment
        .get("conversationId")
        .and_then(Value::as_str)
        .unwrap_or("")
}

/// Another person's comment (a member's, or one from a shared page) is theirs to change.
pub(super) fn may_change(comment: &Doc) -> Result<(), Refusal> {
    if truthy(comment.get("authorMemberId")) {
        return Err(refused(StatusCode::FORBIDDEN, "not permitted"));
    }
    Ok(())
}

/// A page's path as the engine accepts it for an artifact id.
fn canonical_page(path: &str) -> bool {
    path == path.trim()
        && !path.contains('\0')
        && !path.contains('\\')
        && !path.starts_with('/')
        && path.split('/').all(|part| !matches!(part, "" | "." | ".."))
}

/// `prepareLocalProjectCommentFile`: an HTML page gets one artifact id for its lifetime.
fn page_id(db: &Connection, project: &str, path: &str) -> Result<Option<String>, Refusal> {
    let lower = path.to_ascii_lowercase();
    if !(lower.ends_with(".html") || lower.ends_with(".htm")) {
        return Ok(None);
    }
    if !canonical_page(path) {
        return Err(refused(
            StatusCode::BAD_REQUEST,
            "COMMENT_FILE_AUTHORITY_UNAVAILABLE",
        ));
    }
    let found = db
        .query_row(
            "SELECT id FROM workspace_artifacts \
             WHERE project_id = ?1 AND current_path = ?2 AND deleted_at IS NULL",
            [project, path],
            |row| row.get(0),
        )
        .optional()
        .map_err(failed)?;
    if let Some(id) = found {
        return Ok(Some(id));
    }
    let id = new_id();
    db.execute(
        "INSERT INTO workspace_artifacts (id, project_id, current_path, kind, created_at, \
         updated_at) VALUES (?1, ?2, ?3, 'html', ?4, ?4)",
        params![id, project, path, now()],
    )
    .map_err(failed)?;
    Ok(Some(id))
}

/// `POST …/comments`: a new comment, or the change of one the body names.
pub(super) fn save(
    db: &Connection,
    project: &str,
    conversation: &str,
    body: &Doc,
) -> Result<Value, Refusal> {
    let requested = body
        .get("id")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|id| !id.is_empty());
    let existing = match requested {
        Some(id) => {
            let found = find(db, project, conversation, id)?;
            let outsider = found.get("authorKind").and_then(Value::as_str) == Some("user")
                || found
                    .get("authorAppUserId")
                    .and_then(Value::as_str)
                    .is_some_and(|a| !a.trim().is_empty());
            if outsider {
                return Err(refused(StatusCode::FORBIDDEN, "not permitted"));
            }
            may_change(&found)?;
            Some(found)
        }
        None => None,
    };
    let empty = json!({});
    let target = body.get("target").unwrap_or(&empty);
    // A client cannot name the page's id: it is kept, or made here for a new comment.
    let source = match &existing {
        Some(existing) => existing
            .get("sourceFileId")
            .and_then(Value::as_str)
            .map(str::to_owned),
        None => page_id(
            db,
            project,
            target.get("filePath").and_then(Value::as_str).unwrap_or(""),
        )?,
    };
    let conversation = existing.as_ref().map_or(conversation, owned_by);
    let note = body
        .get("note")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or("");
    let file = required(target.get("filePath"), "filePath")?;
    let element = required(target.get("elementId"), "elementId")?;
    let selector = required(target.get("selector"), "selector")?;
    let label = required(target.get("label"), "label")?;
    let pod = target.get("selectionKind").and_then(Value::as_str) == Some("pod");
    let members = if pod {
        pod_members(target.get("podMembers"))?
    } else {
        Vec::new()
    };
    let member_count = pod.then(|| {
        if members.is_empty() {
            rounded(target.get("memberCount")).map_or(0.0, |c| c.max(0.0))
        } else {
            members.len() as f64
        }
    });
    let counted = |key: &str| rounded(target.get(key)).map(|v| v.max(0.0));
    let slide = counted("slideIndex");
    let found: Option<(i64, Option<String>)> = db
        .query_row(
            "SELECT created_at, attachments_json FROM preview_comments \
             WHERE id = ?1 AND project_id = ?2 AND conversation_id = ?3",
            [requested.unwrap_or(""), project, conversation],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
        .map_err(failed)?;
    let kept = match body.get("attachments") {
        Some(sent) => attachments(Some(sent)),
        None => {
            let stored = found.as_ref().and_then(|(_, a)| a.clone()).map(Value::from);
            attachments(parsed(stored.as_ref()).as_ref())
        }
    };
    if note.is_empty() && kept.is_empty() {
        return Err(refused(StatusCode::BAD_REQUEST, "comment note required"));
    }
    let id = requested.map_or_else(
        || format!("cmt_{}", new_id().replace('-', "")),
        str::to_owned,
    );
    let at = now();
    // A comment's pin number and its place in the list are given once, when it is made.
    let next = |column: &str| -> Result<Option<f64>, Refusal> {
        if found.is_some() {
            return Ok(None);
        }
        db.query_row(
            &format!(
                "SELECT COALESCE(MAX({column}), 0) + 1.0 FROM preview_comments \
                 WHERE project_id = ?1 AND file_path = ?2"
            ),
            [project, file.as_str()],
            |row| row.get(0),
        )
        .map(Some)
        .map_err(failed)
    };
    let pin = next("pin_seq")?;
    let sort = next("sort_key")?;
    db.execute(
        "INSERT INTO preview_comments (id, project_id, conversation_id, file_path, \
         source_file_id, element_id, selector, label, text, position_json, html_hint, \
         selection_kind, member_count, pod_members_json, style_json, attachments_json, \
         slide_index, slide_key, note, status, created_at, updated_at, anchored_version, \
         author_member_id, author_kind, author_display_name, pin_seq, pin_seq_confirmed, \
         sort_key) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, \
         ?16, ?17, ?18, ?19, 'open', ?20, ?21, ?22, NULL, NULL, NULL, ?23, 1, ?24) \
         ON CONFLICT(id) DO UPDATE SET selector = excluded.selector, label = excluded.label, \
         text = excluded.text, position_json = excluded.position_json, \
         html_hint = excluded.html_hint, selection_kind = excluded.selection_kind, \
         member_count = excluded.member_count, pod_members_json = excluded.pod_members_json, \
         style_json = excluded.style_json, attachments_json = excluded.attachments_json, \
         slide_index = excluded.slide_index, note = excluded.note, status = 'open', \
         anchored_version = excluded.anchored_version, \
         author_member_id = excluded.author_member_id, updated_at = excluded.updated_at \
         WHERE preview_comments.project_id = excluded.project_id \
         AND preview_comments.conversation_id = excluded.conversation_id",
        params![
            id,
            project,
            conversation,
            file,
            source,
            element,
            selector,
            label,
            short_text(target.get("text"), 160),
            position(target.get("position")).to_string(),
            short_text(target.get("htmlHint"), 180),
            if pod { "pod" } else { "element" },
            member_count,
            pod.then(|| Value::Array(members).to_string()),
            style(target.get("style")).map(|s| s.to_string()),
            (!kept.is_empty()).then(|| Value::Array(kept).to_string()),
            slide,
            slide.unwrap_or(-1.0),
            note,
            found.as_ref().map_or(at, |(created, _)| *created),
            at,
            counted("anchoredVersion"),
            pin,
            sort,
        ],
    )
    .map_err(failed)?;
    // Another conversation's comment with this id is left alone, and none is answered.
    match find(db, project, conversation, &id) {
        Ok(saved) => Ok(Value::Object(saved)),
        Err(_) => Ok(Value::Null),
    }
}

fn changed(db: &Connection, project: &str, comment: &Doc) -> Result<Value, Refusal> {
    let id = comment.get("id").and_then(Value::as_str).unwrap_or("");
    find(db, project, owned_by(comment), id).map(Value::Object)
}

fn keys<'a>(project: &'a str, comment: &'a Doc) -> (&'a str, &'a str, &'a str) {
    let id = comment.get("id").and_then(Value::as_str).unwrap_or("");
    (id, project, owned_by(comment))
}

/// The status of a comment sent to the agent.
pub(super) fn set_status(
    db: &Connection,
    project: &str,
    comment: &Doc,
    status: Option<&Value>,
) -> Result<Value, Refusal> {
    let status = status
        .and_then(Value::as_str)
        .filter(|s| STATUSES.contains(s))
        .ok_or_else(|| refused(StatusCode::BAD_REQUEST, "invalid comment status"))?;
    let (id, project_id, conversation) = keys(project, comment);
    db.execute(
        "UPDATE preview_comments SET status = ?1, updated_at = ?2 \
         WHERE id = ?3 AND project_id = ?4 AND conversation_id = ?5",
        params![status, now(), id, project_id, conversation],
    )
    .map_err(failed)?;
    changed(db, project, comment)
}

/// Where the screen last found the commented element. It is not a change of the comment.
pub(super) fn set_anchor(
    db: &Connection,
    project: &str,
    comment: &Doc,
    body: &Doc,
) -> Result<Value, Refusal> {
    let state = body.get("anchorState").and_then(Value::as_str);
    let last = body
        .get("lastGoodPosition")
        .filter(|v| truthy(Some(v)))
        .map(|v| position(Some(v)).to_string());
    let version = rounded(body.get("anchoredVersion")).map(|v| v.max(0.0));
    let (id, project_id, conversation) = keys(project, comment);
    db.execute(
        "UPDATE preview_comments SET anchor_state = ?1, \
         last_good_position_json = COALESCE(?2, last_good_position_json), \
         anchored_version = COALESCE(?3, anchored_version) \
         WHERE id = ?4 AND project_id = ?5 AND conversation_id = ?6",
        params![state, last, version, id, project_id, conversation],
    )
    .map_err(failed)?;
    changed(db, project, comment)
}

/// The sort key a body asks for.
pub(super) fn sort_key(body: &Doc) -> Result<f64, Refusal> {
    Some(js_number(body.get("sortKey")))
        .filter(|key| key.is_finite())
        .ok_or_else(|| refused(StatusCode::BAD_REQUEST, "sortKey must be a finite number"))
}

pub(super) fn reorder(
    db: &Connection,
    project: &str,
    comment: &Doc,
    key: f64,
) -> Result<Value, Refusal> {
    let (id, project_id, conversation) = keys(project, comment);
    db.execute(
        "UPDATE preview_comments SET sort_key = ?1 \
         WHERE id = ?2 AND project_id = ?3 AND conversation_id = ?4",
        params![bind(Some(&number(key)))?, id, project_id, conversation],
    )
    .map_err(failed)?;
    changed(db, project, comment)
}

pub(super) fn remove(db: &Connection, project: &str, comment: &Doc) -> Result<(), Refusal> {
    let (id, project_id, conversation) = keys(project, comment);
    let removed = db
        .execute(
            "DELETE FROM preview_comments \
             WHERE id = ?1 AND project_id = ?2 AND conversation_id = ?3",
            [id, project_id, conversation],
        )
        .map_err(failed)?;
    if removed == 0 {
        return Err(missing());
    }
    Ok(())
}
