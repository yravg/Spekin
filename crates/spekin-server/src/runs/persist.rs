//! OD-B9: what a run writes into the engine's database, as the daemon writes it
//! (vendor/open-design/apps/daemon/src/runtimes/chat-run-messages.ts and db.ts): the user's turn, the
//! assistant's turn claimed for the run, the run's events folded into that turn in batches (text
//! and thinking deltas wait up to 250 ms or 64 KiB, anything else is written at once), and at the end
//! the batches merged into `events_json` and the text appended to `content`.
//!
//! Ported from the OpenDesign daemon (Apache-2.0, copyright the OpenDesign authors; see NOTICE).

use std::sync::LazyLock;

use regex::Regex;
use rusqlite::{Connection, OptionalExtension, params};

use super::claude_stream::{bound_persisted_agent_event, serialize_run_events_for_storage};
use super::js::Js;

/// `RUN_MESSAGE_EVENT_FLUSH_INTERVAL_MS`.
pub(crate) const FLUSH_MS: u64 = 250;
/// `RUN_MESSAGE_EVENT_FLUSH_CHARS`.
const FLUSH_CHARS: usize = 64 * 1024;

/// JavaScript's `string.length`: UTF-16 code units.
fn js_len(s: &str) -> usize {
    s.encode_utf16().count()
}

fn kind(event: &Js) -> &str {
    event.get("kind").and_then(Js::as_str).unwrap_or_default()
}

/// `runSseEventToPersistedAgentEvent`: the stored form of one run event, or `None` for a
/// live-only one.
pub(crate) fn persisted(event: &str, data: &Js) -> Option<Js> {
    unbounded(event, data).map(|e| bound_persisted_agent_event(&e))
}

fn text_of(data: &Js, key: &str) -> Option<String> {
    data.get(key).and_then(Js::as_str).map(str::to_owned)
}

fn num_of(data: &Js, key: &str) -> Option<f64> {
    data.get(key).and_then(Js::as_f64)
}

fn unbounded(event: &str, data: &Js) -> Option<Js> {
    let empty = Js::obj();
    let record = if data.is_record() { data } else { &empty };
    match event {
        "start" => {
            let mut out = Js::obj().with("kind", "status").with("label", "starting");
            if let Some(bin) = text_of(record, "bin") {
                out.set("detail", bin.into());
            }
            Some(out)
        }
        "stdout" => {
            let chunk = text_of(record, "chunk").unwrap_or_default();
            (!chunk.is_empty()).then(|| Js::obj().with("kind", "text").with("text", chunk))
        }
        "error" => {
            let error = record
                .get("error")
                .filter(|e| e.is_record())
                .unwrap_or(&empty);
            let message = text_of(error, "message")
                .or_else(|| text_of(record, "message"))
                .unwrap_or_default();
            let tail = text_of(record, "stderrTail")
                .map(|t| t.trim().to_owned())
                .unwrap_or_default();
            let mut out = Js::obj().with("kind", "status").with("label", "error");
            if !message.is_empty() {
                out.set("detail", message.into());
            }
            if let Some(code) = text_of(error, "code") {
                out.set("code", code.into());
            }
            if !tail.is_empty() {
                out.set("stderrTail", tail.into());
            }
            Some(out)
        }
        "agent" => agent(data),
        _ => None,
    }
}

/// ACP labels that say nothing once the run is over.
const TRANSIENT: [&str; 5] = [
    "waiting_for_first_output",
    "tool_call",
    "tool_call_update",
    "session_update",
    "opencode_compaction",
];

/// `unboundedAgentPayloadToPersistedAgentEvent`.
#[allow(clippy::too_many_lines)] // One branch per event type, as in the daemon.
fn agent(data: &Js) -> Option<Js> {
    if !data.is_record() {
        return None;
    }
    let ty = data.get("type").and_then(Js::as_str).unwrap_or_default();
    let mut out = Js::obj();
    match ty {
        "status" => {
            let label = text_of(data, "label")?;
            if TRANSIENT.contains(&label.as_str()) {
                return None;
            }
            let detail = text_of(data, "detail")
                .or_else(|| text_of(data, "model"))
                .or_else(|| {
                    num_of(data, "ttftMs").map(|ms| {
                        format!(
                            "first token in {}s",
                            super::js::number(js_round(ms / 100.0) / 10.0)
                        )
                    })
                });
            out = out.with("kind", "status").with("label", label);
            if let Some(detail) = detail.filter(|d| !d.is_empty()) {
                out.set("detail", detail.into());
            }
        }
        "text_delta" => {
            out = out
                .with("kind", "text")
                .with("text", text_of(data, "delta")?)
        }
        "done_key" => {
            let key = text_of(data, "key").filter(|k| !k.is_empty())?;
            out = out.with("kind", "done_key").with("key", key);
        }
        "conversation_title" => {
            out = out
                .with("kind", "conversation_title")
                .with("title", text_of(data, "title")?);
        }
        "thinking_delta" => {
            out = out
                .with("kind", "thinking")
                .with("text", text_of(data, "delta")?)
        }
        "thinking_start" => out = out.with("kind", "status").with("label", "thinking"),
        "tool_use" => {
            let id = text_of(data, "id")?;
            let name = text_of(data, "name")?;
            let mut input = data.get("input").cloned().unwrap_or(Js::Null);
            if input.is_record()
                && let Some(path) = input
                    .get("filePath")
                    .and_then(Js::as_str)
                    .map(str::to_owned)
            {
                input.set("file_path", path.into());
            }
            out = out
                .with("kind", "tool_use")
                .with("id", id)
                .with("name", name)
                .with("input", input);
            if let Some(at) = num_of(data, "startedAt").filter(|n| n.is_finite()) {
                out.set("startedAt", at.into());
            }
        }
        "tool_result" => {
            let id = text_of(data, "toolUseId")?;
            let content = match data.get("content") {
                None | Some(Js::Null) => String::new(),
                Some(Js::Str(s)) => s.clone(),
                Some(other) => js_string(other),
            };
            out = out
                .with("kind", "tool_result")
                .with("toolUseId", id)
                .with("content", content)
                .with("isError", data.get("isError").is_some_and(Js::truthy));
            if let Some(at) = num_of(data, "completedAt").filter(|n| n.is_finite()) {
                out.set("completedAt", at.into());
            }
        }
        "usage" => {
            let empty = Js::obj();
            let usage = data
                .get("usage")
                .filter(|u| u.is_record())
                .unwrap_or(&empty);
            out = out.with("kind", "usage");
            if let Some(n) = num_of(usage, "input_tokens") {
                out.set("inputTokens", n.into());
            }
            if let Some(n) = num_of(usage, "output_tokens") {
                out.set("outputTokens", n.into());
            }
            if let Some(n) = num_of(data, "costUsd") {
                out.set("costUsd", n.into());
            }
            if let Some(n) = num_of(data, "durationMs") {
                out.set("durationMs", n.into());
            }
            if let Some(s) = text_of(data, "stopReason") {
                out.set("stopReason", s.into());
            }
        }
        "request_usage" => {
            let id = text_of(data, "requestId")?;
            let empty = Js::obj();
            let usage = data
                .get("usage")
                .filter(|u| u.is_record())
                .unwrap_or(&empty);
            out = out.with("kind", "request_usage").with("requestId", id);
            for (from, to) in [
                ("input_tokens", "inputTokens"),
                ("output_tokens", "outputTokens"),
                ("cache_creation_input_tokens", "cacheCreationInputTokens"),
                ("cache_read_input_tokens", "cacheReadInputTokens"),
            ] {
                if let Some(n) = num_of(usage, from) {
                    out.set(to, n.into());
                }
            }
        }
        "diagnostic" => {
            let name = text_of(data, "name")?;
            out = out.with("kind", "diagnostic").with("name", name);
            if let Some(s) = text_of(data, "source") {
                out.set("source", s.into());
            }
            if let Some(n) = num_of(data, "elapsedMs") {
                out.set("elapsedMs", n.into());
            }
            if let Some(s) = text_of(data, "reason") {
                out.set("reason", s.into());
            }
            for key in [
                "suppressedChars",
                "suppressedChunks",
                "openedBlocks",
                "closedBlocks",
                "fileCount",
            ] {
                if let Some(n) = num_of(data, key) {
                    out.set(key, n.into());
                }
            }
            if let Some(files) = data.get("files").and_then(Js::as_array) {
                let kept: Vec<Js> = files
                    .iter()
                    .filter(|f| matches!(f, Js::Str(_)))
                    .take(8)
                    .cloned()
                    .collect();
                out.set("files", Js::Arr(kept));
            }
            if let Some(n) = num_of(data, "pendingCandidateChars") {
                out.set("pendingCandidateChars", n.into());
            }
            if let Some(Js::Bool(b)) = data.get("suppressing") {
                out.set("suppressing", (*b).into());
            }
            if let Some(shape) = data.get("shape").filter(|s| s.is_record()) {
                out.set("shape", shape.clone());
            }
        }
        "fabricated_role_marker" => {
            let marker = text_of(data, "marker")?;
            out = out.with("kind", "status").with("label", "warning").with(
                "detail",
                format!("Model emitted fabricated role marker (\"{marker}\"). Response was truncated at this point to prevent unauthorized instruction injection. See issue #3247."),
            );
        }
        "raw" => {
            let line = text_of(data, "line")?;
            out = out.with("kind", "raw").with("line", line);
            if let Some(bytes) = data
                .get("truncated")
                .filter(|t| t.is_record())
                .and_then(|t| t.get("originalBytes"))
                .and_then(Js::as_f64)
            {
                out.set("truncated", Js::obj().with("originalBytes", bytes));
            }
        }
        // next_steps, artifact_focus, live artifacts and tool loops come from daemon features a run
        // started here does not have (OD-B9 limits); everything else is live-only.
        _ => return None,
    }
    Some(out)
}

/// `Math.round`.
fn js_round(n: f64) -> f64 {
    (n + 0.5).floor()
}

/// `String(value)` for an array or object.
fn js_string(value: &Js) -> String {
    match value {
        Js::Bool(b) => b.to_string(),
        Js::Num(n) => super::js::number(*n),
        Js::Obj(_) => "[object Object]".to_owned(),
        Js::Arr(items) => items
            .iter()
            .map(|item| match item {
                Js::Null => String::new(),
                Js::Str(s) => s.clone(),
                other => js_string(other),
            })
            .collect::<Vec<_>>()
            .join(","),
        Js::Str(s) => s.clone(),
        Js::Null => "null".to_owned(),
    }
}

fn is_delta(event: &Js) -> bool {
    matches!(kind(event), "text" | "thinking")
}

/// Events waiting to be written as one batch.
#[derive(Default)]
pub(crate) struct Pending {
    events: Vec<Js>,
    chars: usize,
    /// Whether the 250 ms timer is running.
    pub timer: bool,
}

impl Pending {
    /// Add one stored event; `true` when the batch must be written now.
    pub fn push(&mut self, event: Js) -> bool {
        let delta = is_delta(&event);
        let chars = if delta {
            js_len(event.get("text").and_then(Js::as_str).unwrap_or_default())
        } else {
            js_len(&event.stringify())
        };
        let merged = match (self.events.last_mut(), delta) {
            (Some(last), true) if kind(last) == kind(&event) => {
                let more = event.get("text").and_then(Js::as_str).unwrap_or_default();
                let text = format!(
                    "{}{more}",
                    last.get("text").and_then(Js::as_str).unwrap_or_default()
                );
                last.set("text", text.into());
                true
            }
            _ => false,
        };
        if !merged {
            self.events.push(event);
        }
        self.chars += chars;
        !delta || self.chars >= FLUSH_CHARS
    }

    pub fn is_empty(&self) -> bool {
        self.events.is_empty()
    }

    pub fn take(&mut self) -> Vec<Js> {
        self.chars = 0;
        self.timer = false;
        std::mem::take(&mut self.events)
    }
}

fn is_todo_write(name: Option<&Js>) -> bool {
    static TODO: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)^(?:todowrite|todo_write|update_plan|write_todos)$|(?:^|__)todo_?write$")
            .expect("pattern")
    });
    name.and_then(Js::as_str).is_some_and(|n| TODO.is_match(n))
}

/// `compactAdjacentMessageAgentEvents`.
fn compact(incoming: &[Js]) -> Vec<Js> {
    let mut events: Vec<Js> = Vec::new();
    for event in incoming {
        let delta = is_delta(event) && event.get("text").is_some_and(|t| matches!(t, Js::Str(_)));
        if let Some(last) = events.last_mut() {
            if delta && kind(last) == kind(event) && matches!(last.get("text"), Some(Js::Str(_))) {
                let text = format!(
                    "{}{}",
                    last.get("text").and_then(Js::as_str).unwrap_or_default(),
                    event.get("text").and_then(Js::as_str).unwrap_or_default()
                );
                last.set("text", text.into());
                continue;
            }
            let snapshots = kind(last) == "tool_use"
                && kind(event) == "tool_use"
                && is_todo_write(last.get("name"))
                && is_todo_write(event.get("name"))
                && last.get("id") == event.get("id")
                && last.get("name") == event.get("name");
            if snapshots && last.stringify() == event.stringify() {
                continue;
            }
        }
        events.push(event.clone());
    }
    events
}

/// `mergeMessageAgentEvents`.
fn merge(existing: &[Js], incoming: &[Js]) -> Vec<Js> {
    let mut events = compact(existing);
    for event in incoming {
        if !event.is_record() || kind(event).is_empty() {
            continue;
        }
        let delta = is_delta(event) && matches!(event.get("text"), Some(Js::Str(_)));
        if let Some(last) = events.last_mut() {
            if delta && kind(last) == kind(event) && matches!(last.get("text"), Some(Js::Str(_))) {
                let text = format!(
                    "{}{}",
                    last.get("text").and_then(Js::as_str).unwrap_or_default(),
                    event.get("text").and_then(Js::as_str).unwrap_or_default()
                );
                last.set("text", text.into());
                continue;
            }
            if !delta && last.stringify() == event.stringify() {
                continue;
            }
        }
        events.push(event.clone());
    }
    events
}

/// The three marker strippers the daemon runs over the stored body (packages/contracts/src/api).
fn strip_markers(text: &str) -> String {
    static DONE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)<od-done\b[^>]*>").expect("pattern"));
    static NEXT: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)<od-next\b[^>]*>[\s\S]*?</od-next\s*>|</?od-next\b[^>]*>")
            .expect("pattern")
    });
    static NEXT_TAIL: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"[ \t]*(?:\r?\n[ \t]*)+$").expect("pattern"));
    static FOCUS: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)</?od-focus\b[^>]*>").expect("pattern"));
    if !text.contains('<') {
        return text.to_owned();
    }
    let done = DONE.replace_all(text, "").into_owned();
    let next = if done.contains('<') {
        let stripped = NEXT.replace_all(&done, "").into_owned();
        NEXT_TAIL.replace(&stripped, "").into_owned()
    } else {
        done
    };
    if next.contains('<') {
        FOCUS.replace_all(&next, "").into_owned()
    } else {
        next
    }
}

fn parse_list(text: Option<String>) -> Vec<Js> {
    text.and_then(|t| Js::parse(&t))
        .and_then(|v| match v {
            Js::Arr(items) => Some(items),
            _ => None,
        })
        .unwrap_or_default()
}

/// `appendMessageAgentEvents`: one batch row.
pub(crate) fn append_batch(
    db: &Connection,
    message: &str,
    incoming: &[Js],
    now: f64,
) -> rusqlite::Result<()> {
    if incoming.is_empty() {
        return Ok(());
    }
    let events = merge(&[], incoming);
    if events.is_empty() {
        return Ok(());
    }
    db.execute(
        "INSERT INTO message_event_batches (message_id, events_json, created_at) \
         SELECT ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM messages WHERE id = ?1)",
        params![message, serialize_run_events_for_storage(&events), now],
    )?;
    Ok(())
}

/// `finalizeMessageAgentEvents`: fold the batches into the message.
/// OD-B18: a failed run's classification, merged into its message's last error status
/// (`persistRunFailureClassification`, chat-run-messages.ts 373-437), so a reload shows the
/// same failure guidance the live stream did.
pub(crate) struct Classification<'a> {
    pub category: Option<&'a str>,
    pub detail: Option<&'a str>,
    pub action: Option<&'a str>,
    pub retryable: Option<bool>,
    pub error_code: Option<&'a str>,
    pub error: Option<&'a str>,
}

pub(crate) fn failure_classification(
    db: &mut Connection,
    message: &str,
    c: &Classification<'_>,
) -> rusqlite::Result<()> {
    if c.category.is_none() && c.detail.is_none() {
        return Ok(());
    }
    finalize(db, message)?;
    let row: Option<Option<String>> = db
        .query_row(
            "SELECT events_json FROM messages WHERE id = ?1",
            [message],
            |r| r.get(0),
        )
        .optional()?;
    let Some(raw) = row else {
        return Ok(());
    };
    let mut events = parse_list(raw);
    let idx = events.iter().rposition(|e| {
        e.is_record() && kind(e) == "status" && e.get("label").and_then(Js::as_str) == Some("error")
    });
    let mut enriched = idx
        .map(|i| events[i].clone())
        .unwrap_or_else(|| Js::obj().with("kind", "status").with("label", "error"));
    for (key, value) in [
        ("failureCategory", c.category),
        ("failureDetail", c.detail),
        ("failureAction", c.action),
    ] {
        if let Some(value) = value {
            enriched.set(key, Js::from(value));
        }
    }
    if let Some(retryable) = c.retryable {
        enriched.set("retryable", Js::Bool(retryable));
    }
    if let Some(code) = c.error_code
        && enriched.get("code").and_then(Js::as_str).is_none()
    {
        enriched.set("code", Js::from(code));
    }
    match idx {
        Some(i) => {
            if enriched.stringify() == events[i].stringify() {
                return Ok(());
            }
            events[i] = enriched;
        }
        None => {
            if let Some(error) = c.error
                && enriched.get("detail").and_then(Js::as_str).is_none()
            {
                enriched.set("detail", Js::from(error));
            }
            events.push(enriched);
        }
    }
    db.execute(
        "UPDATE messages SET events_json = ?1 WHERE id = ?2",
        params![serialize_run_events_for_storage(&events), message],
    )?;
    Ok(())
}

pub(crate) fn finalize(db: &mut Connection, message: &str) -> rusqlite::Result<()> {
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let row: Option<Option<String>> = tx
        .query_row(
            "SELECT events_json FROM messages WHERE id = ?1",
            [message],
            |r| r.get(0),
        )
        .optional()?;
    let Some(base) = row else {
        return tx.commit();
    };
    let mut events = compact(&parse_list(base));
    let batches: Vec<String> = {
        let mut stmt = tx.prepare(
            "SELECT events_json FROM message_event_batches WHERE message_id = ?1 ORDER BY id ASC",
        )?;
        stmt.query_map([message], |r| r.get::<_, String>(0))?
            .collect::<rusqlite::Result<_>>()?
    };
    if batches.is_empty() {
        return tx.commit();
    }
    let mut text = String::new();
    for batch in batches {
        let batch = parse_list(Some(batch));
        for event in &batch {
            if kind(event) == "text"
                && let Some(t) = event.get("text").and_then(Js::as_str)
            {
                text.push_str(&strip_markers(t));
            }
        }
        events = merge(&events, &batch);
    }
    tx.execute(
        "UPDATE messages SET content = COALESCE(content, '') || ?1, events_json = ?2 WHERE id = ?3",
        params![text, serialize_run_events_for_storage(&events), message],
    )?;
    tx.execute(
        "DELETE FROM message_event_batches WHERE message_id = ?1",
        [message],
    )?;
    tx.commit()
}

/// What the run's request says about the two turns.
pub(crate) struct Turns<'a> {
    pub project: &'a str,
    pub conversation: &'a str,
    pub user_message: &'a str,
    pub user_text: &'a str,
    pub assistant_message: &'a str,
    pub run: &'a str,
    pub session_mode: &'a str,
    pub created_at: f64,
    /// OD-B14: the applied OD Next snapshot the user's message keeps (`applied_plugin_snapshot_json`).
    pub user_snapshot: Option<&'a str>,
    /// OD-B21 (card A4): the user turn's references and comments as the run-create seeds them
    /// (`seededUserMessageAttachmentFields`), `None` when the turn has none.
    pub attachments_json: Option<String>,
    pub comment_attachments_json: Option<String>,
}

/// The next position in a conversation.
fn next_position(db: &Connection, conversation: &str) -> rusqlite::Result<f64> {
    db.query_row(
        "SELECT COALESCE(MAX(position), -1) + 1 FROM messages WHERE conversation_id = ?1",
        [conversation],
        |r| r.get::<_, f64>(0),
    )
}

/// The run-create writes, in the daemon's order: the accepted submission (`acceptProjectUserSubmission`),
/// the user's turn (`upsertMessage`), the project's `updated_at` (`updateProject(db, id, {})`), then
/// the assistant's turn claimed for the run (`pinAssistantMessageOnRunCreate`, status `queued`).
pub(crate) fn seed(
    db: &mut Connection,
    t: &Turns<'_>,
    now: impl Fn() -> f64,
) -> rusqlite::Result<()> {
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let accepted = now();
    tx.execute(
        "INSERT INTO project_user_submissions(id, project_id, conversation_id, accepted_at) VALUES (?1, ?2, ?3, ?4)",
        params![t.user_message, t.project, t.conversation, accepted],
    )?;
    tx.execute(
        "UPDATE projects SET last_user_query_at = ?1 WHERE id = ?2 AND (last_user_query_at IS NULL OR last_user_query_at < ?1)",
        params![accepted, t.project],
    )?;
    let at = now();
    let position = next_position(&tx, t.conversation)?;
    tx.execute(
        "INSERT INTO messages (id, conversation_id, role, content, session_mode, started_at, ended_at, position, created_at, attachments_json, comment_attachments_json) \
         VALUES (?1, ?2, 'user', ?3, ?4, ?5, ?5, ?6, ?5, ?7, ?8)",
        params![
            t.user_message,
            t.conversation,
            t.user_text,
            t.session_mode,
            at,
            position,
            t.attachments_json,
            t.comment_attachments_json
        ],
    )?;
    if let Some(snapshot) = t.user_snapshot {
        tx.execute(
            "UPDATE messages SET applied_plugin_snapshot_json = ?1 WHERE id = ?2",
            params![snapshot, t.user_message],
        )?;
    }
    tx.execute(
        "UPDATE conversations SET updated_at = ?1 WHERE id = ?2",
        params![at, t.conversation],
    )?;
    tx.execute(
        "UPDATE projects SET updated_at = ?1 WHERE id = ?2",
        params![now(), t.project],
    )?;
    let at = now();
    let position = next_position(&tx, t.conversation)?;
    tx.execute(
        "INSERT INTO messages (id, conversation_id, role, content, agent_id, run_id, run_status, events_json, session_mode, started_at, position, created_at) \
         VALUES (?1, ?2, 'assistant', '', 'claude', ?3, 'queued', '[]', ?4, ?5, ?6, ?7)",
        params![t.assistant_message, t.conversation, t.run, t.session_mode, t.created_at, position, at],
    )?;
    tx.execute(
        "UPDATE conversations SET updated_at = ?1 WHERE id = ?2",
        params![at, t.conversation],
    )?;
    tx.commit()
}

/// OD-B15: the assistant's turn claimed for a production run the daemon starts itself
/// (`pinAssistantMessageOnRunCreate`, status `queued`): no user turn, no submission.
pub(crate) fn claim_assistant(
    db: &Connection,
    conversation: &str,
    message: &str,
    run: &str,
    session_mode: &str,
    created_at: f64,
    at: f64,
) -> rusqlite::Result<()> {
    let tx = db.unchecked_transaction()?;
    let position = next_position(&tx, conversation)?;
    tx.execute(
        "INSERT INTO messages (id, conversation_id, role, content, agent_id, run_id, run_status, events_json, session_mode, started_at, position, created_at) \
         VALUES (?1, ?2, 'assistant', '', 'claude', ?3, 'queued', '[]', ?4, ?5, ?6, ?7)",
        params![message, conversation, run, session_mode, created_at, position, at],
    )?;
    tx.execute(
        "UPDATE conversations SET updated_at = ?1 WHERE id = ?2",
        params![at, conversation],
    )?;
    tx.commit()
}

/// OD-B13: the steer route's writes after a delivered steer (routes/runs.ts `/api/runs/:id/steer`):
/// the user's words as a `user` message (`upsertMessage`), the project's `updated_at`
/// (`updateProject(db, id, {})`) and the accepted submission `steer-<id>`.
pub(crate) fn steer_message(
    db: &mut Connection,
    project: &str,
    conversation: &str,
    id: &str,
    text: &str,
    now: impl Fn() -> f64,
) -> rusqlite::Result<()> {
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let at = now();
    let position = next_position(&tx, conversation)?;
    tx.execute(
        "INSERT INTO messages (id, conversation_id, role, content, started_at, ended_at, position, created_at) \
         VALUES (?1, ?2, 'user', ?3, ?4, ?4, ?5, ?4)",
        params![id, conversation, text, at, position],
    )?;
    tx.execute(
        "UPDATE conversations SET updated_at = ?1 WHERE id = ?2",
        params![at, conversation],
    )?;
    tx.execute(
        "UPDATE projects SET updated_at = ?1 WHERE id = ?2",
        params![now(), project],
    )?;
    tx.execute(
        "INSERT INTO project_user_submissions(id, project_id, conversation_id, accepted_at) VALUES (?1, ?2, ?3, ?4)",
        params![format!("steer-{id}"), project, conversation, at],
    )?;
    tx.execute(
        "UPDATE projects SET last_user_query_at = ?1 WHERE id = ?2 AND (last_user_query_at IS NULL OR last_user_query_at < ?1)",
        params![at, project],
    )?;
    tx.commit()
}

/// `reconcileAssistantMessageOnRunEnd`: the turn takes the run's final status.
/// OD-B18: `dropTrailingMessageAgentDeltas` (db.ts 3797-3841): the text and thinking an attempt
/// left at the end of its message (stepping over its closing status rows, which stay) go, and the
/// body loses that text when it ends with it. A retry writes the passage again.
pub(crate) fn drop_trailing_deltas(db: &mut Connection, message: &str) -> rusqlite::Result<usize> {
    finalize(db, message)?;
    let row: Option<(Option<String>, Option<String>)> = db
        .query_row(
            "SELECT events_json, content FROM messages WHERE id = ?1",
            [message],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((raw, content)) = row else {
        return Ok(0);
    };
    let events = parse_list(raw);
    let mut end = events.len();
    while end > 0 && kind(&events[end - 1]) == "status" {
        end -= 1;
    }
    let mut cut = end;
    while cut > 0 {
        let e = &events[cut - 1];
        if matches!(kind(e), "text" | "thinking") && e.get("text").and_then(Js::as_str).is_some() {
            cut -= 1;
        } else {
            break;
        }
    }
    if cut == end {
        return Ok(0);
    }
    let dropped_text: String = events[cut..end]
        .iter()
        .filter(|e| kind(e) == "text")
        .filter_map(|e| e.get("text").and_then(Js::as_str))
        .map(strip_markers)
        .collect();
    let kept: Vec<Js> = events[..cut]
        .iter()
        .chain(&events[end..])
        .cloned()
        .collect();
    let content = content.unwrap_or_default();
    let next = if !dropped_text.is_empty() && content.ends_with(&dropped_text) {
        content[..content.len() - dropped_text.len()].to_owned()
    } else {
        content
    };
    db.execute(
        "UPDATE messages SET content = ?1, events_json = ?2 WHERE id = ?3",
        params![next, serialize_run_events_for_storage(&kept), message],
    )?;
    Ok(end - cut)
}

/// OD-B18: `appendMessageStatusEvent` (db.ts 3507-3532): a status row after the message's events
/// (its batches folded first), unless the last row already says the same.
pub(crate) fn append_status(
    db: &mut Connection,
    message: &str,
    label: &str,
    detail: &str,
) -> rusqlite::Result<()> {
    let label = crate::runs::prompt::js_trim(label);
    let detail = crate::runs::prompt::js_trim(detail);
    if label.is_empty() {
        return Ok(());
    }
    finalize(db, message)?;
    let row: Option<Option<String>> = db
        .query_row(
            "SELECT events_json FROM messages WHERE id = ?1",
            [message],
            |r| r.get(0),
        )
        .optional()?;
    let Some(raw) = row else {
        return Ok(());
    };
    let mut events = parse_list(raw);
    if let Some(last) = events.last()
        && kind(last) == "status"
        && last.get("label").and_then(Js::as_str) == Some(label)
        && last.get("detail").and_then(Js::as_str).unwrap_or_default() == detail
    {
        return Ok(());
    }
    let mut next = Js::obj().with("kind", "status").with("label", label);
    if !detail.is_empty() {
        next.set("detail", Js::from(detail));
    }
    events.push(next);
    db.execute(
        "UPDATE messages SET events_json = ?1 WHERE id = ?2",
        params![serialize_run_events_for_storage(&events), message],
    )?;
    Ok(())
}

pub(crate) fn settle(
    db: &Connection,
    message: &str,
    status: &str,
    now: f64,
) -> rusqlite::Result<()> {
    db.execute(
        "UPDATE messages SET run_status = ?1, ended_at = COALESCE(ended_at, ?2) \
         WHERE id = ?3 AND run_status IN ('queued', 'running')",
        params![status, now, message],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// OD-B18: what a retried attempt left at the end of its message goes; its status rows stay.
    #[test]
    fn a_retry_drops_the_trailing_passage_and_keeps_the_status_rows() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE messages (id TEXT PRIMARY KEY, conversation_id TEXT, position INTEGER, \
             content TEXT, events_json TEXT); \
             CREATE TABLE message_event_batches (id INTEGER PRIMARY KEY, message_id TEXT NOT NULL, \
             events_json TEXT NOT NULL, created_at INTEGER NOT NULL);",
        )
        .unwrap();
        let events = r#"[{"kind":"status","label":"starting","detail":"claude"},{"kind":"text","text":"Drew the gate "},{"kind":"thinking","text":"check"},{"kind":"status","label":"error","detail":"overloaded"}]"#;
        db.execute(
            "INSERT INTO messages (id, conversation_id, position, content, events_json) VALUES ('m1', 'c1', 0, 'Intro. Drew the gate ', ?1)",
            [events],
        )
        .unwrap();
        assert_eq!(drop_trailing_deltas(&mut db, "m1").unwrap(), 2);
        let (content, kept): (String, String) = db
            .query_row(
                "SELECT content, events_json FROM messages WHERE id = 'm1'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(content, "Intro. ");
        let kept = Js::parse(&kept).unwrap();
        let kinds: Vec<String> = match &kept {
            Js::Arr(list) => list.iter().map(|e| kind(e).to_owned()).collect(),
            _ => Vec::new(),
        };
        assert_eq!(kinds, ["status", "status"]);
        assert_eq!(
            drop_trailing_deltas(&mut db, "m1").unwrap(),
            0,
            "nothing left to drop"
        );
    }

    #[test]
    fn deltas_fold_and_markers_leave_the_body() {
        let a = Js::obj().with("kind", "text").with("text", "Hel");
        let b = Js::obj()
            .with("kind", "text")
            .with("text", "lo<od-done key=\"abcd\"/>");
        let merged = merge(&[], &[a, b]);
        assert_eq!(merged.len(), 1);
        assert_eq!(strip_markers("Hello<od-done key=\"abcd\"/>"), "Hello");
    }

    #[test]
    fn status_detail_reads_the_model() {
        let data = Js::obj()
            .with("type", "status")
            .with("label", "initializing")
            .with("model", "m");
        assert_eq!(
            agent(&data).unwrap().stringify(),
            r#"{"kind":"status","label":"initializing","detail":"m"}"#
        );
    }
}
