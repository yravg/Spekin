//! A project's conversations: listed with what their runs came to, made (also from a reply of
//! another conversation), changed and removed.
//!
//! Ported from the OpenDesign daemon (Apache-2.0, copyright the OpenDesign authors; see NOTICE):
//! apps/daemon/src/db.ts, conversation-fork-title.ts and routes/project/conversations.ts.

use axum::http::StatusCode;
use rusqlite::{Connection, OptionalExtension, Row, params};
use serde_json::{Map, Value, json};

use super::db::{bind, column, failed, js_number, number, parsed, put, text};
use super::messages::{self, Doc};
use crate::projects::{Refusal, new_id};

/// Preview comments synced from a team hang on a conversation of their own, which no route names.
pub(super) const ANCHOR_PREFIX: &str = "comment-anchor-";

/// How long the finished runs of a message took, from its times or its last usage event.
fn run_duration(alias: &str) -> String {
    format!(
        "CASE WHEN {alias}started_at IS NOT NULL AND {alias}ended_at IS NOT NULL THEN \
           CASE WHEN CAST({alias}ended_at AS INTEGER) >= CAST({alias}started_at AS INTEGER) \
             THEN CAST({alias}ended_at AS INTEGER) - CAST({alias}started_at AS INTEGER) ELSE 0 END \
         ELSE (SELECT CASE WHEN json_extract(u.value, '$.durationMs') >= 0 \
                 THEN json_extract(u.value, '$.durationMs') ELSE 0 END \
               FROM json_each(CASE WHEN json_valid({alias}events_json) \
                 AND json_type({alias}events_json) = 'array' THEN {alias}events_json ELSE '[]' END) AS u \
               WHERE u.type = 'object' AND json_extract(u.value, '$.kind') = 'usage' \
                 AND json_type(u.value, '$.durationMs') IN ('integer', 'real') \
               ORDER BY CAST(u.key AS INTEGER) DESC LIMIT 1) END"
    )
}

/// The latest run of a conversation: its status, its times and how long it took.
fn run_summary(
    status: Option<Value>,
    started: Option<Value>,
    ended: Option<Value>,
    events: Option<Value>,
) -> Option<Value> {
    let status = status.filter(Value::is_string)?;
    let time = |value: Option<Value>| value.map(|v| js_number(Some(&v))).filter(|n| n.is_finite());
    let (started, ended) = (time(started), time(ended));
    let duration = match (started, ended) {
        (Some(started), Some(ended)) => Some((ended - started).max(0.0)),
        _ => usage_duration(events.as_ref()),
    };
    let mut summary = Map::new();
    summary.insert("status".into(), status);
    put(&mut summary, "startedAt", started.map(number));
    put(&mut summary, "endedAt", ended.map(number));
    put(&mut summary, "durationMs", duration.map(number));
    Some(Value::Object(summary))
}

fn usage_duration(events: Option<&Value>) -> Option<f64> {
    let Value::Array(events) = parsed(events)? else {
        return None;
    };
    events.iter().rev().find_map(|event| {
        (event.get("kind")?.as_str()? == "usage")
            .then(|| event.get("durationMs")?.as_f64())?
            .map(|d| d.max(0.0))
    })
}

/// `normalizeConversation`.
fn conversation(row: &Row<'_>) -> rusqlite::Result<Doc> {
    let mut doc = Map::new();
    let count = column(row, "messageCount")?;
    put(&mut doc, "id", column(row, "id")?);
    put(&mut doc, "projectId", column(row, "projectId")?);
    doc.insert("title".into(), column(row, "title")?.unwrap_or(Value::Null));
    let mode = text(row, "sessionMode")?.filter(|m| m == "chat" || m == "plan");
    doc.insert(
        "sessionMode".into(),
        json!(mode.as_deref().unwrap_or("design")),
    );
    doc.insert(
        "messageCount".into(),
        number(count.map_or(0.0, |c| js_number(Some(&c)))),
    );
    for key in ["createdAt", "updatedAt"] {
        doc.insert(key.into(), number(js_number(column(row, key)?.as_ref())));
    }
    Ok(doc)
}

fn is_time(value: Option<&Value>) -> bool {
    value.is_some_and(|v| js_number(Some(v)).is_finite())
}

fn total_duration(doc: &mut Doc, total: Option<Value>) {
    let total = total.map(|t| js_number(Some(&t))).filter(|t| t.is_finite());
    put(doc, "totalDurationMs", total.map(number));
}

/// `listConversations`: the latest changed first.
pub(super) fn list(db: &Connection, project: &str) -> Result<Vec<Value>, Refusal> {
    let sql = format!(
        "WITH project_conversations AS (
           SELECT id, project_id AS projectId, title, session_mode AS sessionMode,
                  created_at AS createdAt, updated_at AS updatedAt
             FROM conversations WHERE project_id = ?1 AND id NOT LIKE '{ANCHOR_PREFIX}%'),
         latest_runs AS (
           SELECT conversation_id AS conversationId, run_status AS latestRunStatus,
                  started_at AS latestRunStartedAt, ended_at AS latestRunEndedAt,
                  id AS latestRunMessageId
             FROM (SELECT m.conversation_id, m.run_status, m.started_at, m.ended_at, m.id,
                          ROW_NUMBER() OVER (PARTITION BY m.conversation_id
                                             ORDER BY m.position DESC) AS rn
                     FROM messages m JOIN project_conversations c ON c.id = m.conversation_id
                    WHERE m.role = 'assistant' AND m.run_status IS NOT NULL)
            WHERE rn = 1),
         message_counts AS (
           SELECT m.conversation_id AS conversationId, COUNT(*) AS messageCount
             FROM messages m JOIN project_conversations c ON c.id = m.conversation_id
            GROUP BY m.conversation_id),
         total_run_durations AS (
           SELECT m.conversation_id AS conversationId, SUM({duration}) AS totalDurationMs
             FROM messages m JOIN project_conversations c ON c.id = m.conversation_id
            WHERE m.role = 'assistant' AND m.run_status IN ('succeeded', 'failed', 'canceled')
            GROUP BY m.conversation_id)
         SELECT c.id, c.projectId, c.title, c.sessionMode, c.createdAt, c.updatedAt,
                COALESCE(mc.messageCount, 0) AS messageCount,
                lr.latestRunStatus, lr.latestRunStartedAt, lr.latestRunEndedAt,
                lr.latestRunMessageId, trd.totalDurationMs
           FROM project_conversations c
           LEFT JOIN latest_runs lr ON lr.conversationId = c.id
           LEFT JOIN message_counts mc ON mc.conversationId = c.id
           LEFT JOIN total_run_durations trd ON trd.conversationId = c.id
          ORDER BY c.updatedAt DESC",
        duration = run_duration("m.")
    );
    let mut query = db.prepare(&sql).map_err(failed)?;
    let rows = query
        .query_map([project], |row| {
            Ok((
                conversation(row)?,
                column(row, "totalDurationMs")?,
                column(row, "latestRunStatus")?,
                column(row, "latestRunStartedAt")?,
                column(row, "latestRunEndedAt")?,
                column(row, "latestRunMessageId")?,
            ))
        })
        .and_then(Iterator::collect::<rusqlite::Result<Vec<_>>>)
        .map_err(failed)?;
    rows.into_iter()
        .map(|(mut doc, total, status, started, ended, message)| {
            total_duration(&mut doc, total);
            // The event log is read only when the times cannot say how long it took.
            let events = match message.as_ref().and_then(Value::as_str) {
                Some(id) if !(is_time(started.as_ref()) && is_time(ended.as_ref())) => db
                    .query_row(
                        "SELECT events_json FROM messages WHERE id = ?1",
                        [id],
                        |row| column(row, "events_json"),
                    )
                    .optional()
                    .map_err(failed)?
                    .flatten(),
                _ => None,
            };
            let run = run_summary(status, started, ended, events);
            put(&mut doc, "latestRun", run);
            Ok(Value::Object(doc))
        })
        .collect()
}

/// One conversation (`getConversation`), whatever its project.
pub(super) fn get(db: &Connection, id: &str) -> Result<Option<Doc>, Refusal> {
    let found = db
        .query_row(
            "SELECT id, project_id AS projectId, title, session_mode AS sessionMode, \
             created_at AS createdAt, updated_at AS updatedAt, \
             (SELECT COUNT(*) FROM messages WHERE conversation_id = conversations.id) \
             AS messageCount FROM conversations WHERE id = ?1",
            [id],
            conversation,
        )
        .optional()
        .map_err(failed)?;
    let Some(mut doc) = found else {
        return Ok(None);
    };
    let latest = db
        .query_row(
            "SELECT run_status, started_at, ended_at, events_json FROM messages \
             WHERE conversation_id = ?1 AND role = 'assistant' AND run_status IS NOT NULL \
             ORDER BY position DESC LIMIT 1",
            [id],
            |row| {
                Ok(run_summary(
                    column(row, "run_status")?,
                    column(row, "started_at")?,
                    column(row, "ended_at")?,
                    column(row, "events_json")?,
                ))
            },
        )
        .optional()
        .map_err(failed)?
        .flatten();
    put(&mut doc, "latestRun", latest);
    let total = db
        .query_row(
            &format!(
                "SELECT SUM({}) AS total FROM messages WHERE conversation_id = ?1 \
                 AND role = 'assistant' AND run_status IN ('succeeded', 'failed', 'canceled')",
                run_duration("")
            ),
            [id],
            |row| column(row, "total"),
        )
        .map_err(failed)?;
    total_duration(&mut doc, total);
    Ok(Some(doc))
}

/// The conversation a route names: one of this project's, never a comment anchor.
pub(super) fn routable(db: &Connection, project: &str, id: &str) -> Result<Option<Doc>, Refusal> {
    if id.starts_with(ANCHOR_PREFIX) {
        return Ok(None);
    }
    Ok(get(db, id)?.filter(|c| c.get("projectId").and_then(Value::as_str) == Some(project)))
}

const MODE_REFUSED: &str = "sessionMode must be one of design, chat, or plan";

/// The body's session mode: absent, one of the three, or refused.
fn session_mode(body: &Doc) -> Result<Option<&str>, Refusal> {
    match body.get("sessionMode") {
        None => Ok(None),
        Some(Value::String(mode)) if ["chat", "design", "plan"].contains(&mode.as_str()) => {
            Ok(Some(mode))
        }
        Some(_) => Err(Refusal::bad(MODE_REFUSED)),
    }
}

/// `updateConversation`: the title and the mode; every change moves the time.
pub(super) fn update(db: &Connection, existing: &Doc, patch: &Doc) -> Result<Value, Refusal> {
    let mode = session_mode(patch)?.or_else(|| existing.get("sessionMode").and_then(Value::as_str));
    let title = bind(patch.get("title").or_else(|| existing.get("title")))?;
    let updated = match patch.get("updatedAt") {
        Some(at @ Value::Number(_)) => bind(Some(at))?,
        _ => rusqlite::types::Value::Integer(crate::projects::now()),
    };
    let id = existing.get("id").and_then(Value::as_str).unwrap_or("");
    db.execute(
        "UPDATE conversations SET title = ?1, session_mode = ?2, updated_at = ?3 WHERE id = ?4",
        params![title, mode, updated, id],
    )
    .map_err(failed)?;
    Ok(get(db, id)?.map_or(Value::Null, Value::Object))
}

pub(super) fn delete(db: &Connection, id: &str) -> Result<(), Refusal> {
    db.execute("DELETE FROM conversations WHERE id = ?1", [id])
        .map(|_| ())
        .map_err(failed)
}

/// A title ending in a number this rule gives: the title without it, and the number.
fn numbered(title: &str) -> Option<(&str, u32)> {
    let (base, digits) = title.strip_suffix(')')?.rsplit_once(" (")?;
    let ours = (1..=3).contains(&digits.len())
        && digits.bytes().all(|b| b.is_ascii_digit())
        && !digits.starts_with('0')
        && base == base.trim_end();
    ours.then(|| digits.parse().ok().map(|n| (base, n)))?
}

/// The name of a conversation opened from another: its title with the next free number.
fn forked_title(source: &str, existing: &[Value]) -> Option<String> {
    let source = source.trim();
    if source.is_empty() {
        return None;
    }
    let base = numbered(source).map_or(source, |(base, _)| base);
    let highest = existing
        .iter()
        .filter_map(|c| numbered(c.get("title")?.as_str()?.trim()))
        .filter(|(other, _)| *other == base)
        .map(|(_, n)| n)
        .max()
        .unwrap_or(0);
    Some(format!("{base} ({})", highest + 1))
}

fn not_found(message: &str) -> Refusal {
    Refusal::plain(StatusCode::NOT_FOUND, message)
}

/// The messages a new conversation starts with: those the screen sent, or the source's up to the
/// reply it was opened from.
fn seed(db: &Connection, body: &Doc, source: Option<&Doc>) -> Result<Vec<Doc>, Refusal> {
    let text = |key: &str| {
        body.get(key)
            .and_then(Value::as_str)
            .filter(|v| !v.is_empty())
    };
    let at = text("forkAfterMessageId");
    let is = |message: &Doc, id: &str| message.get("id").and_then(Value::as_str) == Some(id);
    let sent: Vec<Doc> = body
        .get("seedMessages")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|m| m.as_object())
        .filter(|m| m.get("role").is_some_and(Value::is_string))
        .cloned()
        .collect();
    if !sent.is_empty() {
        let mut sent = sent;
        if let Some(index) = at.and_then(|at| sent.iter().position(|m| is(m, at))) {
            sent.truncate(index + 1);
        }
        return Ok(sent);
    }
    if source.is_none() {
        return match at {
            Some(_) => Err(not_found("fork source conversation not found")),
            None => Ok(Vec::new()),
        };
    }
    let mut history = messages::list(db, text("seedFromConversationId").unwrap_or(""))?;
    let Some(at) = at else {
        return Ok(history);
    };
    if let Some(index) = history.iter().position(|m| is(m, at)) {
        history.truncate(index + 1);
        return Ok(history);
    }
    // A reply the database never got: the screen sends it, with the one before it.
    let fallback = body
        .get("forkFallbackMessage")
        .and_then(Value::as_object)
        .filter(|m| {
            ["id", "role", "content"]
                .iter()
                .all(|key| m.get(*key).is_some_and(Value::is_string))
        })
        .filter(|m| is(m, at))
        .ok_or_else(|| not_found("fork message not found"))?;
    match body.get("forkFallbackPredecessorMessageId") {
        Some(Value::Null) => history.clear(),
        Some(Value::String(before)) if !before.is_empty() => {
            let index = history
                .iter()
                .position(|m| is(m, before))
                .ok_or_else(|| not_found("fork fallback predecessor not found"))?;
            history.truncate(index + 1);
        }
        _ => {
            return Err(Refusal::plain(
                StatusCode::BAD_REQUEST,
                "fork fallback predecessor is required",
            ));
        }
    }
    history.push(fallback.clone());
    Ok(history)
}

/// `POST …/conversations`. The answer is the conversation as it was made, before its messages.
pub(super) fn create(db: &Connection, project: &str, body: &Doc) -> Result<Value, Refusal> {
    let asked_mode = session_mode(body)?;
    let from = body
        .get("seedFromConversationId")
        .and_then(Value::as_str)
        .filter(|v| !v.is_empty());
    let source = match from {
        Some(id) => routable(db, project, id)?,
        None => None,
    };
    let seeds = seed(db, body, source.as_ref())?;
    let source_text = |key: &str| source.as_ref()?.get(key)?.as_str().map(str::to_owned);
    let mode = asked_mode
        .map(str::to_owned)
        .or_else(|| source_text("sessionMode"))
        .unwrap_or_else(|| "design".into());
    let asked_title = body
        .get("title")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|t| !t.is_empty())
        .map(str::to_owned);
    let title = match (asked_title, source_text("title")) {
        (Some(title), _) => Some(title),
        (None, Some(source)) => forked_title(&source, &list(db, project)?),
        (None, None) => None,
    };
    let id = new_id();
    let now = crate::projects::now();
    db.execute(
        "INSERT INTO conversations (id, project_id, title, session_mode, created_at, updated_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?5)",
        params![id, project, title, mode, now],
    )
    .map_err(failed)?;
    let made = get(db, &id)?.map_or(Value::Null, Value::Object);
    // The divider under the carried-over messages names where they came from.
    let inherited = source_text("title")
        .map(|t| t.trim().to_owned())
        .filter(|t| !t.is_empty());
    let count = seeds.len();
    for (index, mut message) in seeds.into_iter().enumerate() {
        message.insert("id".into(), json!(new_id()));
        // The pointers to the source's run stay behind; a finished turn keeps its verdict.
        message.remove("runId");
        message.remove("lastRunEventId");
        if !messages::is_terminal(message.get("runStatus")) {
            message.remove("runStatus");
        }
        let origin = body.get("seedFromConversationId");
        let divider = inherited
            .as_ref()
            .filter(|_| index + 1 == count && super::db::truthy(origin))
            .map(|title| json!({"title": title, "conversationId": origin}));
        put(&mut message, "forkedInto", divider);
        messages::upsert(db, &id, &message)?;
    }
    Ok(made)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_new_name_takes_the_next_number_and_never_stacks_them() {
        let titles = [json!({"title": "Gate (1)"}), json!({"title": "Gate (3)"})];
        assert_eq!(
            forked_title("Gate (1)", &titles).as_deref(),
            Some("Gate (4)")
        );
        assert_eq!(
            forked_title("Plan (2024)", &[]).as_deref(),
            Some("Plan (2024) (1)")
        );
        assert_eq!(
            forked_title("Plan (01)", &[]).as_deref(),
            Some("Plan (01) (1)")
        );
        assert_eq!(forked_title("  ", &[]), None);
    }
}
