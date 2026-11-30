//! The messages of a conversation: read as the engine answers them, written with its rules.
//!
//! The engine alone knows its runs, so a write here is the engine's write for a run it does not
//! know (`design.runs.get` answers nothing). While the web app's proxy keeps every write with the
//! engine (OD-B7), these rules are only exercised by the parity gate and tests.
//!
//! Ported from the OpenDesign daemon (Apache-2.0, copyright the OpenDesign authors; see NOTICE):
//! apps/daemon/src/db.ts, routes/project/conversations.ts and chat-artifacts/.

use rusqlite::{Connection, OptionalExtension, Row, params, params_from_iter};
use serde_json::{Map, Value, json};

use super::db::{bind, column, failed, js_number, parsed, put, text, truthy};
use super::events;
use crate::projects::{Refusal, new_id};

pub(crate) type Doc = Map<String, Value>;

const COLUMNS: &str = "id, role, content, agent_id, agent_name, run_id, run_status, \
    result_delivery_state, last_run_event_id, events_json, attachments_json, \
    comment_attachments_json, produced_files_json, trace_object_files_json, feedback_json, \
    pre_turn_file_names_json, session_mode, run_context_json, task_analytics_json, \
    applied_plugin_snapshot_json, forked_into_json, cancel_origin, created_at, started_at, \
    ended_at";

/// A run status that will not change.
pub(super) fn is_terminal(status: Option<&Value>) -> bool {
    matches!(
        status.and_then(Value::as_str),
        Some("succeeded" | "failed" | "canceled")
    )
}

fn one_of(value: Option<&Value>, known: &[&str]) -> Option<Value> {
    value
        .and_then(Value::as_str)
        .filter(|v| known.contains(v))
        .map(Value::from)
}

const SESSION_MODES: [&str; 3] = ["chat", "design", "plan"];
const DELIVERY_STATES: [&str; 3] = ["delivered", "no_result", "delivery_failed"];
const CANCEL_ORIGINS: [&str; 4] = ["user_stop", "project_cleanup", "daemon_shutdown", "unknown"];

/// The fork divider's note: only with a title to print.
fn forked_into(value: Option<&Value>) -> Option<Value> {
    let title = value?
        .get("title")
        .and_then(Value::as_str)
        .filter(|t| !t.is_empty())?;
    let mut note = json!({ "title": title });
    if let Some(from) = value?
        .get("conversationId")
        .and_then(Value::as_str)
        .filter(|c| !c.is_empty())
    {
        note["conversationId"] = json!(from);
    }
    Some(note)
}

fn event_list(text: Option<&Value>) -> Vec<Value> {
    match parsed(text) {
        Some(Value::Array(events)) => events,
        _ => Vec::new(),
    }
}

/// The batches a running turn has written and not yet folded into the row, oldest first.
fn batches(db: &Connection, message: &str) -> rusqlite::Result<Vec<Vec<Value>>> {
    let mut query = db.prepare_cached(
        "SELECT events_json FROM message_event_batches WHERE message_id = ?1 ORDER BY id ASC",
    )?;
    let rows = query.query_map([message], |row| column(row, "events_json"))?;
    rows.filter_map(|row| match row.map(|text| parsed(text.as_ref())) {
        Ok(Some(Value::Array(events))) => Some(Ok(events)),
        Ok(_) => None,
        Err(error) => Some(Err(error)),
    })
    .collect()
}

/// A row as it is read: its columns by name, before the answer is built from them.
struct Stored {
    columns: Doc,
    task_analytics: bool,
}

fn stored(row: &Row<'_>) -> rusqlite::Result<Stored> {
    let mut columns = Doc::new();
    for name in COLUMNS.split(',').map(str::trim) {
        put(&mut columns, name, column(row, name)?);
    }
    Ok(Stored {
        columns,
        task_analytics: true,
    })
}

/// `normalizeMessage`: the row, its unfolded batches and its cards, as the engine answers them.
fn message(db: &Connection, row: &Stored, cards: Vec<Value>) -> Result<Doc, Refusal> {
    let get = |key: &str| row.columns.get(key);
    let id = get("id").and_then(Value::as_str).unwrap_or_default();
    let batches = batches(db, id).map_err(failed)?;
    let events_text = get("events_json").filter(|v| v.is_string());
    let mut list = events::compact(&event_list(events_text));
    let mut delta = String::new();
    for batch in &batches {
        for event in batch {
            if event.get("kind").and_then(Value::as_str) == Some("text")
                && let Some(text) = event.get("text").and_then(Value::as_str)
            {
                delta.push_str(&events::without_markers(text));
            }
        }
        list = events::merge(&list, batch);
    }
    let mut list: Vec<Value> = list.into_iter().map(events::bounded).collect();
    let assistant = get("role").and_then(Value::as_str) == Some("assistant");
    let mut content = get("content")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned();
    content.push_str(&delta);
    if assistant {
        content = events::without_protocol_tail(&content);
        list = events::without_protocol_tail_in(list);
    }
    let json_of = |key: &str| parsed(get(key));
    let copy = |key: &str| get(key).cloned();
    let mut doc = Doc::new();
    let fields: [(&str, Option<Value>); 26] = [
        ("id", copy("id")),
        ("role", copy("role")),
        ("content", Some(Value::from(content))),
        ("agentId", copy("agent_id")),
        ("agentName", copy("agent_name")),
        ("runId", copy("run_id")),
        ("runStatus", copy("run_status")),
        (
            "resultDeliveryState",
            one_of(get("result_delivery_state"), &DELIVERY_STATES),
        ),
        ("lastRunEventId", copy("last_run_event_id")),
        (
            "events",
            (events_text.is_some() || !batches.is_empty()).then_some(Value::Array(list)),
        ),
        ("attachments", json_of("attachments_json")),
        ("commentAttachments", json_of("comment_attachments_json")),
        ("producedFiles", json_of("produced_files_json")),
        (
            "artifactRefs",
            (!cards.is_empty()).then_some(Value::Array(cards)),
        ),
        ("traceObjectFiles", json_of("trace_object_files_json")),
        ("feedback", json_of("feedback_json")),
        ("preTurnFileNames", json_of("pre_turn_file_names_json")),
        ("sessionMode", one_of(get("session_mode"), &SESSION_MODES)),
        ("runContext", json_of("run_context_json")),
        (
            "taskAnalytics",
            json_of("task_analytics_json").filter(|_| row.task_analytics),
        ),
        (
            "appliedPluginSnapshot",
            json_of("applied_plugin_snapshot_json"),
        ),
        (
            "forkedInto",
            forked_into(json_of("forked_into_json").as_ref()),
        ),
        (
            "cancelOrigin",
            one_of(get("cancel_origin"), &CANCEL_ORIGINS),
        ),
        ("createdAt", copy("created_at")),
        ("startedAt", copy("started_at")),
        ("endedAt", copy("ended_at")),
    ];
    for (key, value) in fields {
        put(&mut doc, key, value);
    }
    Ok(doc)
}

// ---- Cards (message artifacts) ----

const FILE_KINDS: [&str; 12] = [
    "html",
    "image",
    "video",
    "audio",
    "sketch",
    "text",
    "code",
    "pdf",
    "document",
    "presentation",
    "spreadsheet",
    "binary",
];

/// `encodeURIComponent`.
fn encoded(part: &str) -> String {
    part.bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
                char::from(b).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect()
}

/// The cards of one message, with what their snapshot can honestly offer.
pub(super) fn cards(db: &Connection, project: &str, message: &str) -> rusqlite::Result<Vec<Value>> {
    let mut query = db.prepare_cached(
        "SELECT a.id, a.label_at_capture, a.kind, a.display_policy, a.workspace_artifact_id, \
         s.id AS snapshot, s.capture_state, s.content_digest, s.thumbnail_digest, \
         s.motion_preview_json \
         FROM message_artifacts a LEFT JOIN chat_artifact_snapshots s ON s.id = a.snapshot_id \
         WHERE a.message_id = ?1 ORDER BY a.ordinal ASC",
    )?;
    let rows = query.query_map([message], |row| {
        let kind = text(row, "kind")?.filter(|k| FILE_KINDS.contains(&k.as_str()));
        let state = text(row, "capture_state")?;
        let mut card = Doc::new();
        put(&mut card, "id", column(row, "id")?);
        put(&mut card, "label", column(row, "label_at_capture")?);
        card.insert("kind".into(), json!(kind.as_deref().unwrap_or("binary")));
        put(&mut card, "displayPolicy", column(row, "display_policy")?);
        let snapshot_state = match state.as_deref() {
            None => "legacy_unavailable",
            Some(ready @ ("ready" | "pending")) => ready,
            Some(_) => "failed",
        };
        card.insert("snapshotState".into(), json!(snapshot_state));
        if let Some(artifact) = column(row, "workspace_artifact_id")?.filter(|v| truthy(Some(v))) {
            card.insert("workspaceArtifactId".into(), artifact);
        }
        if state.as_deref() == Some("ready")
            && let Some(snapshot) = text(row, "snapshot")?
        {
            if let Some(motion) = parsed(column(row, "motion_preview_json")?.as_ref()) {
                card.insert("motionPreview".into(), motion);
            }
            let base = format!(
                "/api/projects/{}/chat-artifact-snapshots/{}",
                encoded(project),
                encoded(&snapshot)
            );
            card.insert("snapshotId".into(), json!(snapshot));
            for (digest, key, route) in [
                ("content_digest", "snapshotUrl", "content"),
                ("thumbnail_digest", "thumbnailUrl", "thumbnail"),
            ] {
                if truthy(column(row, digest)?.as_ref()) {
                    card.insert(key.into(), json!(format!("{base}/{route}")));
                }
            }
        }
        Ok(Value::Object(card))
    })?;
    rows.collect()
}

/// A snapshot store problem never makes a message unreadable.
fn cards_or_none(db: &Connection, project: Option<&str>, message: &str) -> Vec<Value> {
    project
        .and_then(|project| cards(db, project, message).ok())
        .unwrap_or_default()
}

fn project_of(db: &Connection, conversation: &str) -> Option<String> {
    db.query_row(
        "SELECT project_id FROM conversations WHERE id = ?1",
        [conversation],
        |row| row.get(0),
    )
    .ok()
}

/// A copied message gets card rows of its own, pointing at the same snapshots. Only for a
/// message that has none: a stale copy from a browser cannot replace the engine's.
fn seed_cards(db: &Connection, message: &str, refs: Option<&Value>) {
    let Some(Value::Array(refs)) = refs else {
        return;
    };
    let seed = || -> rusqlite::Result<()> {
        let held: bool = db.query_row(
            "SELECT EXISTS(SELECT 1 FROM message_artifacts WHERE message_id = ?1)",
            [message],
            |row| row.get(0),
        )?;
        if held {
            return Ok(());
        }
        // One bad row drops them all, as the engine's transaction does.
        let write = db.unchecked_transaction()?;
        let usable = refs.iter().filter_map(|card| {
            let label = card.get("label")?.as_str()?;
            let kind = card.get("kind")?.as_str()?;
            let policy = card
                .get("displayPolicy")?
                .as_str()
                .filter(|p| matches!(*p, "immutable_snapshot" | "latest_with_static_preview"))?;
            let id = |key: &str| card.get(key).and_then(Value::as_str);
            Some((
                label,
                kind,
                policy,
                id("snapshotId"),
                id("workspaceArtifactId"),
            ))
        });
        let now = crate::projects::now();
        for (ordinal, (label, kind, policy, snapshot, artifact)) in usable.enumerate() {
            write.execute(
                "INSERT INTO message_artifacts (message_id, ordinal, id, snapshot_id, \
                 workspace_artifact_id, display_policy, label_at_capture, kind, \
                 html_version_id, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, NULL, ?9)",
                params![
                    message,
                    ordinal as i64,
                    new_id(),
                    snapshot,
                    artifact,
                    policy,
                    label,
                    kind,
                    now
                ],
            )?;
        }
        write.commit()
    };
    // A fork that cannot carry its cards still forks.
    let _ = seed();
}

// ---- Reads ----

/// A conversation's messages in their order (`listMessages`).
pub(super) fn list(db: &Connection, conversation: &str) -> Result<Vec<Doc>, Refusal> {
    let sql =
        format!("SELECT {COLUMNS} FROM messages WHERE conversation_id = ?1 ORDER BY position ASC");
    let mut query = db.prepare(&sql).map_err(failed)?;
    let rows: Vec<Stored> = query
        .query_map([conversation], stored)
        .and_then(Iterator::collect)
        .map_err(failed)?;
    let project = project_of(db, conversation);
    rows.iter()
        .map(|row| {
            let id = row.columns.get("id").and_then(Value::as_str).unwrap_or("");
            message(db, row, cards_or_none(db, project.as_deref(), id))
        })
        .collect()
}

fn row_of(
    db: &Connection,
    id: &str,
    conversation: Option<&str>,
) -> Result<Option<Stored>, Refusal> {
    let and = if conversation.is_some() {
        " AND conversation_id = ?2"
    } else {
        ""
    };
    let sql = format!("SELECT {COLUMNS} FROM messages WHERE id = ?1{and}");
    let values = [Some(id), conversation].into_iter().flatten();
    db.query_row(&sql, params_from_iter(values), stored)
        .optional()
        .map_err(failed)
}

/// One message (`getMessage`). As the engine's, it does not read the task analytics.
pub(super) fn get(
    db: &Connection,
    id: &str,
    conversation: Option<&str>,
) -> Result<Option<Doc>, Refusal> {
    let Some(mut row) = row_of(db, id, conversation)? else {
        return Ok(None);
    };
    row.task_analytics = false;
    let project: Option<String> = db
        .query_row(
            "SELECT c.project_id FROM messages m JOIN conversations c ON c.id = m.conversation_id \
             WHERE m.id = ?1",
            [id],
            |row| row.get(0),
        )
        .optional()
        .map_err(failed)?;
    message(db, &row, cards_or_none(db, project.as_deref(), id)).map(Some)
}

// ---- Writes ----

/// `upsertMessage`: change the message, or add it at the end of the conversation.
pub(super) fn upsert(db: &Connection, conversation: &str, m: &Doc) -> Result<Doc, Refusal> {
    let get = |key: &str| m.get(key);
    let id = bind(get("id"))?;
    let events = get("events").filter(|v| truthy(Some(v))).map(|v| match v {
        Value::Array(list) => events::compact(list),
        _ => Vec::new(),
    });
    let events_text = events.as_deref().map(events::for_storage);
    // `column ? JSON.stringify(column) : null`.
    let json_of = |key: &str| get(key).filter(|v| truthy(Some(v))).map(Value::to_string);
    let now = crate::projects::now();
    let existing = db
        .query_row(
            "SELECT run_id, run_status, content, events_json, task_analytics_json, \
             EXISTS(SELECT 1 FROM message_event_batches b WHERE b.message_id = messages.id) \
             AS batched FROM messages WHERE id = ?1",
            [&id],
            |row| {
                Ok((
                    column(row, "run_id")?,
                    column(row, "run_status")?,
                    text(row, "content")?,
                    text(row, "events_json")?,
                    text(row, "task_analytics_json")?,
                    row.get::<_, bool>("batched")?,
                ))
            },
        )
        .optional()
        .map_err(failed)?;
    let one = |key: &str, known: &[&str]| {
        one_of(get(key), known).and_then(|v| v.as_str().map(str::to_owned))
    };
    let shared: [rusqlite::types::Value; 4] = [
        bind(get("role"))?,
        bind(get("agentId"))?,
        bind(get("agentName"))?,
        bind(get("runId"))?,
    ];
    let [role, agent_id, agent_name, run_id] = shared;
    let run_status = bind(get("runStatus"))?;
    let cursor = bind(get("lastRunEventId"))?;
    let started = bind(get("startedAt"))?;
    let ended = bind(get("endedAt"))?;
    let delivery = one("resultDeliveryState", &DELIVERY_STATES);
    let mode = one("sessionMode", &SESSION_MODES);
    let origin = one("cancelOrigin", &CANCEL_ORIGINS);
    let forked = forked_into(get("forkedInto")).map(|v| v.to_string());
    let finalized = get("telemetryFinalized") == Some(&Value::Bool(true));
    if let Some((was_run, was_status, was_content, was_events, was_analytics, batched)) = existing {
        // While a run is writing, its own events and text are the truth.
        let running = was_run.as_ref().is_some_and(Value::is_string)
            && matches!(
                was_status.as_ref().and_then(Value::as_str),
                Some("queued" | "running")
            );
        let keep = batched || (running && !is_terminal(get("runStatus")));
        let events_text = if keep { was_events } else { events_text };
        let content = if keep {
            rusqlite::types::Value::Text(was_content.unwrap_or_default())
        } else {
            bind(get("content"))?
        };
        // Lineage is written once: a rewrite that says nothing about it keeps it.
        let analytics = match get("taskAnalytics") {
            None => was_analytics,
            Some(_) => json_of("taskAnalytics"),
        };
        db.execute(
            "UPDATE messages SET role = ?1, content = ?2, agent_id = ?3, agent_name = ?4, \
             run_id = ?5, run_status = ?6, result_delivery_state = ?7, last_run_event_id = ?8, \
             events_json = ?9, attachments_json = ?10, comment_attachments_json = ?11, \
             produced_files_json = ?12, trace_object_files_json = ?13, feedback_json = ?14, \
             pre_turn_file_names_json = ?15, session_mode = ?16, run_context_json = ?17, \
             task_analytics_json = ?18, applied_plugin_snapshot_json = ?19, \
             forked_into_json = ?20, cancel_origin = ?21, \
             telemetry_finalized_at = CASE WHEN ?22 THEN COALESCE(telemetry_finalized_at, ?23) \
             ELSE telemetry_finalized_at END, started_at = ?24, ended_at = ?25 WHERE id = ?26",
            params![
                role,
                content,
                agent_id,
                agent_name,
                run_id,
                run_status,
                delivery,
                cursor,
                events_text,
                json_of("attachments"),
                json_of("commentAttachments"),
                json_of("producedFiles"),
                json_of("traceObjectFiles"),
                json_of("feedback"),
                json_of("preTurnFileNames"),
                mode,
                json_of("runContext"),
                analytics,
                json_of("appliedPluginSnapshot"),
                forked,
                origin,
                finalized,
                now,
                started,
                ended,
                id,
            ],
        )
        .map_err(failed)?;
    } else {
        let position: i64 = db
            .query_row(
                "SELECT COALESCE(MAX(position), -1) + 1 FROM messages WHERE conversation_id = ?1",
                [conversation],
                |row| row.get(0),
            )
            .map_err(failed)?;
        let created = match get("createdAt") {
            Some(at @ Value::Number(_)) => bind(Some(at))?,
            _ => rusqlite::types::Value::Integer(now),
        };
        db.execute(
            "INSERT INTO messages (id, conversation_id, role, content, agent_id, agent_name, \
             run_id, run_status, result_delivery_state, last_run_event_id, events_json, \
             attachments_json, comment_attachments_json, produced_files_json, \
             trace_object_files_json, feedback_json, pre_turn_file_names_json, session_mode, \
             run_context_json, task_analytics_json, applied_plugin_snapshot_json, \
             forked_into_json, cancel_origin, telemetry_finalized_at, started_at, ended_at, \
             position, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, \
             ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26, ?27, ?28)",
            params![
                id,
                conversation,
                role,
                bind(get("content"))?,
                agent_id,
                agent_name,
                run_id,
                run_status,
                delivery,
                cursor,
                events_text,
                json_of("attachments"),
                json_of("commentAttachments"),
                json_of("producedFiles"),
                json_of("traceObjectFiles"),
                json_of("feedback"),
                json_of("preTurnFileNames"),
                mode,
                json_of("runContext"),
                json_of("taskAnalytics"),
                json_of("appliedPluginSnapshot"),
                forked,
                origin,
                finalized.then_some(now),
                started,
                ended,
                position,
                created,
            ],
        )
        .map_err(failed)?;
    }
    let key = get("id").and_then(Value::as_str).unwrap_or_default();
    seed_cards(db, key, get("artifactRefs"));
    db.execute(
        "UPDATE conversations SET updated_at = ?1 WHERE id = ?2",
        params![now, conversation],
    )
    .map_err(failed)?;
    // The answer to a write names no cards.
    let row = row_of(db, key, None)?.ok_or_else(|| {
        Refusal::new(
            axum::http::StatusCode::INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "the message was not saved",
        )
    })?;
    message(db, &row, Vec::new())
}

/// Each other assistant row's first `done_key`: the run it holds (`listSiblingRunDoneKeys`).
pub(super) fn sibling_done_keys(
    db: &Connection,
    conversation: &str,
    except: &str,
) -> Result<Vec<String>, Refusal> {
    let mut query = db
        .prepare(
            "SELECT events_json FROM messages WHERE conversation_id = ?1 AND role = 'assistant' \
             AND id <> ?2 AND events_json LIKE '%\"done_key\"%'",
        )
        .map_err(failed)?;
    let rows: Vec<Option<Value>> = query
        .query_map([conversation, except], |row| column(row, "events_json"))
        .and_then(Iterator::collect)
        .map_err(failed)?;
    Ok(rows
        .iter()
        .filter_map(|text| event_list(text.as_ref()).iter().find_map(done_key))
        .collect())
}

fn done_key(event: &Value) -> Option<String> {
    (event.get("kind")?.as_str()? == "done_key")
        .then(|| event.get("key")?.as_str())?
        .filter(|key| !key.is_empty())
        .map(str::to_owned)
}

/// A run event cursor: a number from zero up.
fn cursor(value: &Value) -> Option<f64> {
    if !value.is_string() && !value.is_number() {
        return None;
    }
    Some(js_number(Some(value))).filter(|c| c.is_finite() && *c >= 0.0)
}

fn later_cursor(stored: Option<&Value>, incoming: Option<&Value>) -> Option<Value> {
    let empty = |v: Option<&Value>| v.is_none_or(|v| v.is_null() || v.as_str() == Some(""));
    if empty(incoming) {
        return stored.cloned();
    }
    if empty(stored) {
        return incoming.cloned();
    }
    match (stored.and_then(cursor), incoming.and_then(cursor)) {
        (Some(was), Some(now)) if now >= was => incoming.cloned(),
        _ => stored.cloned(),
    }
}

/// The fields a run owns, which the stored row keeps.
fn keep(out: &mut Doc, stored: &Doc, keys: &[&str]) {
    for key in keys {
        put(out, key, stored.get(*key).cloned());
    }
}

/// `mergeMessageWriteForDaemonBacked`, for a run this server does not know: a late copy from a
/// browser never takes back what the run wrote.
pub(super) fn merged(stored: Option<&Doc>, incoming: Doc, foreign_keys: &[String]) -> Doc {
    let Some(stored) = stored.filter(|s| {
        s.get("role").and_then(Value::as_str) == Some("assistant") && truthy(s.get("runId"))
    }) else {
        return incoming;
    };
    let events_in = incoming.get("events").and_then(Value::as_array);
    let folded_sibling = events_in.is_some_and(|events| {
        events
            .iter()
            .any(|e| done_key(e).is_some_and(|key| foreign_keys.contains(&key)))
    });
    let older_run = incoming
        .get("runId")
        .is_some_and(|run| run.is_string() && Some(run) != stored.get("runId"));
    let mut out = incoming.clone();
    let stored_events = || stored.get("events").cloned().unwrap_or_else(|| json!([]));
    let stored_content = stored.get("content").and_then(Value::as_str);
    if folded_sibling || older_run {
        keep(
            &mut out,
            stored,
            &[
                "role",
                "runId",
                "runStatus",
                "producedFiles",
                "lastRunEventId",
                "startedAt",
                "endedAt",
            ],
        );
        out.insert("events".into(), stored_events());
        out.insert("content".into(), json!(stored_content.unwrap_or("")));
        return out;
    }
    let count_in = events_in.map_or(0, Vec::len);
    let count_stored = stored
        .get("events")
        .and_then(Value::as_array)
        .map_or(0, Vec::len);
    let status_in = incoming.get("runStatus").filter(|s| s.is_string());
    let status_stored = stored.get("runStatus");
    let shrinks = count_stored > 0 && count_in < count_stored;
    let regresses =
        status_stored.is_some() && is_terminal(status_stored) && status_in != status_stored;
    let number = |v: Option<&Value>| v.filter(|v| v.is_number()).and_then(Value::as_f64);
    let ended_in = number(incoming.get("endedAt"));
    let ended_stored = number(stored.get("endedAt"));
    // The end time only moves forward.
    let ended = if ended_in.is_some_and(|end| ended_stored.is_none_or(|was| end >= was)) {
        incoming.get("endedAt").cloned()
    } else {
        stored.get("endedAt").cloned()
    };
    // `stored ?? incoming`.
    let started = stored
        .get("startedAt")
        .filter(|v| !v.is_null())
        .or_else(|| incoming.get("startedAt"))
        .cloned();
    let text_in = incoming.get("content").and_then(Value::as_str);
    let latest = later_cursor(stored.get("lastRunEventId"), incoming.get("lastRunEventId"));
    keep(&mut out, stored, &["role", "runId"]);
    if is_terminal(status_in) && !is_terminal(status_stored) {
        // The end of a run the engine does not know: the browser is its writer.
        out.insert(
            "events".into(),
            json!(events_in.cloned().unwrap_or_default()),
        );
        out.insert(
            "content".into(),
            json!(text_in.or(stored_content).unwrap_or("")),
        );
        put(&mut out, "lastRunEventId", latest);
        put(&mut out, "startedAt", started);
        put(&mut out, "endedAt", ended);
        return out;
    }
    if !shrinks && !regresses {
        let grew = count_in > count_stored;
        let non_empty = |t: Option<&str>| t.filter(|t| !t.is_empty()).map(str::to_owned);
        let content = non_empty(text_in)
            .filter(|_| grew)
            .or_else(|| non_empty(stored_content))
            .unwrap_or_else(|| text_in.or(stored_content).unwrap_or("").to_owned());
        let status = incoming
            .get("runStatus")
            .filter(|v| !v.is_null())
            .or(status_stored)
            .cloned();
        out.insert("content".into(), json!(content));
        put(&mut out, "runStatus", status);
        put(&mut out, "lastRunEventId", latest);
        put(&mut out, "startedAt", started);
        put(&mut out, "endedAt", ended);
        return out;
    }
    let content = match stored_content.filter(|c| !c.is_empty()) {
        Some(content) => content,
        None => text_in
            .filter(|_| status_in.is_some() && status_in == status_stored)
            .or(stored_content)
            .unwrap_or(""),
    };
    out.insert("content".into(), json!(content));
    out.insert("events".into(), stored_events());
    keep(
        &mut out,
        stored,
        &["lastRunEventId", "runStatus", "startedAt"],
    );
    put(&mut out, "endedAt", ended);
    out
}
