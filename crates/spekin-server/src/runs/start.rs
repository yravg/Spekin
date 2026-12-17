//! OD-B9: `POST /od/api/runs` in Rust, behind `SPEKIN_ENGINE_RUNS=rust` (default `daemon`): one
//! writer for a run. This server creates the run, spawns the claude CLI, reads its stream-json
//! output with the daemon's own parser (`claude_stream`) and writes the run folder, the two
//! messages and their event batches as OpenDesign's daemon does (routes/runs.ts `handleRunCreate`,
//! services/internal-run-service.ts, server.ts `startChatRun`, runtimes/runs.ts).
//!
//! Only one kind of request is taken: the first turn of a conversation in a plain project (no
//! skill, design system, plugin, metadata or custom instructions), agent `claude`, design mode,
//! nothing attached. The daemon must run its legacy prompt path (`OD_NEXT_STRATEGY_ROLLOUT=off`,
//! which `npm run app` sets with `SPEKIN_ENGINE_RUNS=rust`). Every other request is the daemon's:
//! the web proxy asks `POST /od/api/spekin/served-run-start` first, and this route answers `501`
//! when asked directly. What is not at parity yet (the composed prompt, end-of-run files and
//! artifacts, failure classification, cancel timings) is listed in docs/handoff/real-app.md, OD-B9.
//!
//! OD-B14: this server also takes a first turn the engine's OD Next rollout puts on the OD Next
//! path, end to end: the create (`od_next_create.rs`), the bundle (`prompt/od_next.rs`), the reply
//! filter, the task's timing, settlement and write evidence (`od_next_run.rs`). OD-B15: and the
//! production run after a production-ready marker, follow-up turns and the resumed delta (run card
//! 3f); routed by default (card 3g), `SPEKIN_RUNS_OD_NEXT=daemon` leaves them to the daemon.
//!
//! Ported from the OpenDesign daemon (Apache-2.0, copyright the OpenDesign authors; see NOTICE).

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;

use axum::{
    Json,
    body::{Body, Bytes},
    extract::{Path as UrlPath, RawQuery, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
};
use rusqlite::OptionalExtension;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

use super::claude_stream::child::Termination;
use super::claude_stream::{ClaudeStream, Options, stamp_tool_timing};
use super::failure;
use super::js::Js;
use super::ledger;
use super::live::{Frame, LiveRun, Record};
use super::persist::{self, Pending, Turns};
use super::prompt;
use super::session;
use super::{
    artifact_fs, deliverable, html_versions, od_next_create, od_next_run, produced, syntax,
};
use crate::AppState;
use crate::projects::{self, EngineProjects, Refusal};

/// Milliseconds since 1970 as JavaScript's `Date.now()`.
#[allow(clippy::cast_precision_loss)] // Milliseconds since 1970 fit a float exactly.
pub(crate) fn now() -> f64 {
    projects::now() as f64
}

/// What an eligible request asks for.
#[derive(Debug, Clone)]
pub(crate) struct Ask {
    pub project: String,
    pub conversation: String,
    pub message: String,
    pub prompt: String,
    pub user_message: String,
    pub assistant_message: String,
    pub client_request: Option<String>,
    pub client_type: String,
    /// The run's UI locale (the prompt states it).
    pub locale: Option<String>,
    /// The model asked for; `None` for the CLI's default.
    pub model: Option<String>,
    /// The app's user-level custom instructions (`app-config.json`), read when the start is taken.
    pub user_instructions: String,
    /// OD-B13: `runRequestFingerprint` of the body (`requestFingerprint`, request dedupe).
    pub fingerprint: String,
    /// OD-B14: a first turn the engine's OD Next rollout puts on the OD Next path, which this server
    /// takes (unless `SPEKIN_RUNS_OD_NEXT=daemon`).
    pub od_next: bool,
    /// OD-B15 (run card 3f-2): an OD Next follow-up: the task it continues and its hand-off
    /// transcript (`resolveStrategyHandoff`, `strategyHandoffTranscript`).
    pub od_follow: Option<OdFollow>,
    /// OD-B19 (card 2b): the body says its message is a continuation directive (`resumeContinuation`).
    pub resume_continuation: bool,
    /// OD-B19 (A3): the body's `systemPrompt` (a Spekin project's accepted design-system instructions).
    pub system_prompt: Option<String>,
    /// OD-B19: the project's metadata on the OD Next path (a Spekin project's), stated in the bundle.
    pub project_metadata: Option<Js>,
    /// OD-B21 (lead review of OD-B20): what the dry run at the check read (memory, MCP servers,
    /// craft, the conversation's signals). The create composes from the same values, so a memory
    /// or MCP file changed between the check and the create cannot make a taken start fail.
    pub od_extras: Option<OdNextExtras>,
    /// OD-B21 (card A4): the body's `attachments` (project-relative paths, Spekin's references).
    pub attachments: Vec<String>,
    /// OD-B21: the body's `commentAttachments` as sent, and normalised (`normalizeCommentAttachments`).
    pub comments_raw: Js,
    pub comments: Vec<Js>,
    /// OD-B21: an OD Next turn's frozen task inputs (its references and the files a follow-up
    /// inherits), read once at the check.
    pub task_inputs: Option<super::task_inputs::TaskInputs>,
}

/// OD-B15: the earlier task an OD Next follow-up continues.
#[derive(Debug, Clone)]
pub(crate) struct OdFollow {
    pub task: String,
    /// The earlier task's frozen bundle (the resumed delta is composed against it).
    pub bundle: String,
    pub transcript: String,
}

/// `isBrowserUseRequested` (browser/browser-use-diagnostics.ts) for one text.
fn browser_use_requested(text: &str) -> bool {
    let tagged = text
        .split(prompt::is_js_space)
        .any(|word| word == "@agent-browser");
    tagged
        || text.contains("Browser tab context:")
        || text.contains("Use the selected OpenDesign Browser tab as the bound target.")
}

/// Body keys the web client sends for a plain turn, with the values that keep it plain.
fn plain_value(key: &str, value: &Js) -> bool {
    let empty_list = |v: &Js| v.as_array().is_some_and(Vec::is_empty);
    match key {
        "agentId" => value.as_str() == Some("claude"),
        "message" | "currentPrompt" => value.as_str().is_some_and(|s| !s.trim().is_empty()),
        "projectId" | "conversationId" | "userMessageId" | "assistantMessageId" => value
            .as_str()
            .is_some_and(|s| !s.is_empty() && s.len() <= 200),
        "clientRequestId" => {
            matches!(value, Js::Null) || value.as_str().is_some_and(|s| !s.is_empty())
        }
        // OD-B13: the chat sends the conversation so far on a follow-up turn; a legacy turn only
        // carries it into the request fingerprint (OD Next reads it, and the daemon keeps those).
        "priorTranscript" => matches!(value, Js::Null | Js::Str(_)),
        // OD-B19 (card 2b): a continuation directive (`od run continue`, the chat's Continue).
        "resumeContinuation" => matches!(value, Js::Null | Js::Bool(_)),
        // OD-B19 (A3): a project's design-system instructions; not blank, and not one that asks for the
        // browser (`isBrowserUseRequested`: its diagnostic is not ported).
        "systemPrompt" => {
            matches!(value, Js::Null)
                || value
                    .as_str()
                    .is_some_and(|s| !s.trim().is_empty() && !browser_use_requested(s))
        }
        "sessionMode" => value.as_str() == Some("design"),
        "submission" | "skillId" | "designSystemId" | "reasoning" | "serviceTier" => {
            matches!(value, Js::Null)
        }
        // A model name as claude takes it after `--model` (never a flag).
        "model" => {
            matches!(value, Js::Null)
                || value.as_str().is_some_and(|m| {
                    !m.is_empty()
                        && m.len() <= 100
                        && !m.starts_with('-')
                        && m.bytes()
                            .all(|b| b.is_ascii_alphanumeric() || b".-_:/[]".contains(&b))
                })
        }
        "skillIds" => empty_list(value),
        // OD-B21 (card A4): Spekin's references (project-relative paths) and comments (Edit element).
        // A comment of a kind not ported is refused below (`references::normalize_comments`).
        "attachments" => value
            .as_array()
            .is_some_and(|list| list.iter().all(|a| matches!(a, Js::Str(_)))),
        "commentAttachments" => matches!(value, Js::Arr(_)),
        // Only the prompt reads the locale (OD-B10 composes it).
        "locale" => matches!(value, Js::Null | Js::Str(_)),
        _ => false,
    }
}

/// Why a request is the daemon's, or what it asks for.
pub(crate) fn eligible(body: &[u8], headers: &HeaderMap) -> Result<Ask, String> {
    if projects::in_a_workspace(headers) {
        return Err("a workspace request".into());
    }
    let text = std::str::from_utf8(body).map_err(|_| "a body that is not UTF-8".to_owned())?;
    // A lone UTF-16 surrogate can only come as an escape; this server's strings cannot hold one, so
    // the prompt would not be the daemon's. Escaped pairs are left to the daemon too (browsers send
    // text as UTF-8).
    if surrogate_escape().is_match(text) {
        return Err("a body with an escaped UTF-16 surrogate".into());
    }
    let body = Js::parse(text).ok_or("a body that is not JSON")?;
    let Js::Obj(entries) = &body else {
        return Err("a body that is not an object".into());
    };
    for (key, value) in entries {
        if !plain_value(key, value) {
            return Err(format!("the field {key} as sent"));
        }
    }
    let fingerprint = request_fingerprint(entries);
    // OD-B21 (card A4): the references and comments the turn carries.
    let attachments: Vec<String> = body
        .get("attachments")
        .and_then(Js::as_array)
        .map(|list| {
            list.iter()
                .filter_map(Js::as_str)
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_default();
    let comments_raw = body.get("commentAttachments").cloned().unwrap_or(Js::Null);
    let comments = super::references::normalize_comments(&comments_raw)?;
    let text = |key: &str| body.get(key).and_then(Js::as_str).map(str::to_owned);
    let need = |key: &str| text(key).ok_or_else(|| format!("no {key}"));
    if body.get("sessionMode").is_none() {
        return Err("no sessionMode".into());
    }
    let client = headers
        .get("x-od-client")
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
        .to_ascii_lowercase();
    let agent = headers
        .get(header::USER_AGENT)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default();
    let client_type = if client == "web" || client == "desktop" {
        client
    } else if agent.contains("Electron/") {
        "desktop".to_owned()
    } else {
        "web".to_owned()
    };
    need("agentId")?;
    let (message, prompt) = (need("message")?, need("currentPrompt")?);
    Ok(Ask {
        project: need("projectId")?,
        conversation: need("conversationId")?,
        message,
        prompt,
        user_message: need("userMessageId")?,
        assistant_message: need("assistantMessageId")?,
        client_request: text("clientRequestId"),
        client_type,
        locale: text("locale"),
        model: text("model").filter(|m| m != "default"),
        user_instructions: String::new(),
        fingerprint,
        od_next: false,
        od_follow: None,
        resume_continuation: body.get("resumeContinuation") == Some(&Js::Bool(true)),
        system_prompt: body
            .get("systemPrompt")
            .and_then(Js::as_str)
            .map(str::to_owned),
        project_metadata: None,
        od_extras: None,
        attachments,
        comments_raw,
        comments,
        task_inputs: None,
    })
}

/// `runRequestFingerprint(meta, null)` for a plain body (routes/runs.ts): the body without the
/// ids the daemon leaves out, with what the route adds (`mediaExecution`, `toolBundle`,
/// `agentId`, `workspaceScope`, `appliedPluginSnapshot`), keys in `localeCompare` order at every
/// level, the SHA-256 of its JSON text.
fn request_fingerprint(entries: &[(String, Js)]) -> String {
    let mut meta: Vec<(String, Js)> = entries
        .iter()
        .filter(|(k, _)| {
            !matches!(
                k.as_str(),
                "clientRequestId" | "userMessageId" | "assistantMessageId"
            )
        })
        .cloned()
        .collect();
    let mut set = |key: &str, value: Js| {
        if let Some(entry) = meta.iter_mut().find(|(k, _)| k == key) {
            entry.1 = value;
        } else {
            meta.push((key.to_owned(), value));
        }
    };
    set("mediaExecution", Js::obj().with("mode", "enabled"));
    set(
        "toolBundle",
        Js::obj().with("mcpServers", Js::Arr(Vec::new())),
    );
    set("agentId", Js::from("claude"));
    set("workspaceScope", Js::Null);
    set("appliedPluginSnapshot", Js::Null);
    format!(
        "{:x}",
        Sha256::digest(canonical(&Js::Obj(meta)).stringify().as_bytes())
    )
}

/// `canonicalJsonValue`: object keys sorted with `localeCompare`. The keys reaching it are the
/// plain body's and the route's own, all ASCII letters, where the root collation compares case
/// insensitively first and puts lowercase before uppercase.
fn canonical(value: &Js) -> Js {
    match value {
        Js::Obj(entries) => {
            let mut entries: Vec<(String, Js)> = entries
                .iter()
                .map(|(k, v)| (k.clone(), canonical(v)))
                .collect();
            entries.sort_by(|(a, _), (b, _)| {
                a.to_ascii_lowercase()
                    .cmp(&b.to_ascii_lowercase())
                    .then_with(|| b.cmp(a))
            });
            Js::Obj(entries)
        }
        Js::Arr(items) => Js::Arr(items.iter().map(canonical).collect()),
        other => other.clone(),
    }
}

/// OD-B15 (run card 3f-2), `resolveStrategyHandoff` and `strategyHandoffTranscript` for a turn
/// with no explicit task: the task of the conversation's latest reply, and the transcript up to its
/// latest run. A latest reply with no OD Next task stays the daemon's (it starts a new task that
/// keeps the client's own transcript, not ported).
fn od_next_follow_of(db: &rusqlite::Connection, ask: &Ask) -> Result<OdFollow, String> {
    let fail = |e: rusqlite::Error| format!("the engine database: {e}");
    let latest: Option<Option<String>> = db
        .query_row(
            "SELECT run_id FROM messages WHERE conversation_id = ?1 AND role = 'assistant' \
             ORDER BY position DESC, created_at DESC LIMIT 1",
            [&ask.conversation],
            |r| r.get(0),
        )
        .optional()
        .map_err(fail)?;
    let run = latest
        .flatten()
        .ok_or("an OD Next follow-up whose latest reply has no run")?;
    // The task, project, bundle, latest run, stage, outcome and bundle schema.
    type FollowTask = (
        String,
        String,
        String,
        String,
        String,
        String,
        Option<String>,
    );
    let task: Option<FollowTask> = db
        .query_row(
            "SELECT e.task_execution_id, e.project_id, e.prompt_bundle_text, e.latest_run_id, \
                    e.input_stage, e.outcome, e.prompt_bundle_schema \
               FROM strategy_task_runs m JOIN strategy_task_executions e \
                 ON e.task_execution_id = m.task_execution_id WHERE m.run_id = ?1",
            [&run],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                ))
            },
        )
        .optional()
        .map_err(fail)?;
    let Some((task, project, bundle, latest_run, stage, outcome, schema)) = task else {
        return Err("an OD Next turn after a reply with no OD Next task (the daemon starts a new task with the client's transcript; not ported)".into());
    };
    if project != ask.project {
        return Err("an OD Next task of another project".into());
    }
    if schema.as_deref() != Some(prompt::od_next::bundle_schema()) {
        return Err("an earlier OD Next task with a bundle of another version".into());
    }
    if matches!(outcome.as_str(), "running" | "plan_ready") {
        return Err("an earlier OD Next task that has not ended".into());
    }
    let first = prompt::od_next_follow::first_prompt(&bundle)?;
    let mut rows = db
        .prepare(
            "SELECT role, content, run_id FROM messages WHERE conversation_id = ?1 \
             ORDER BY position, created_at",
        )
        .map_err(fail)?;
    let history: Vec<(String, String, Option<String>)> = rows
        .query_map([&ask.conversation], |r| {
            Ok((
                r.get(0)?,
                r.get::<_, Option<String>>(1)?.unwrap_or_default(),
                r.get(2)?,
            ))
        })
        .map_err(fail)?
        .collect::<Result<_, _>>()
        .map_err(fail)?;
    let said: Vec<prompt::od_next_follow::Said<'_>> = history
        .iter()
        .map(|(role, content, run)| prompt::od_next_follow::Said {
            role,
            content,
            run_id: run.as_deref(),
        })
        .collect();
    let transcript =
        prompt::od_next_follow::handoff_transcript(&first, &latest_run, &stage, &outcome, &said)?;
    Ok(OdFollow {
        task,
        bundle,
        transcript,
    })
}

/// The request fingerprint of a follow-up: the daemon fingerprints the body with the hand-off
/// transcript it set (`requestBody.priorTranscript`).
fn follow_fingerprint(body: &[u8], transcript: &str) -> Option<String> {
    let body = Js::parse(std::str::from_utf8(body).ok()?)?;
    let Js::Obj(mut entries) = body else {
        return None;
    };
    entries.retain(|(k, _)| k != "priorTranscript");
    entries.push(("priorTranscript".to_owned(), Js::from(transcript)));
    Some(request_fingerprint(&entries))
}

/// OD-B15: `latchConversationIntentSignals` for a production run: stored OR fresh, written when it
/// changes. OD-B20: the conversation may hold any signals its earlier turns latched.
fn latch_production_signals(db: &rusqlite::Connection, conversation: &str) -> rusqlite::Result<()> {
    let fresh = prompt::intent::parse(Some(prompt::od_next_follow::production_signals()));
    prompt::intent::latch(db, conversation, fresh).map(|_| ())
}

/// OD-B19: the project and conversation a turn here may have: a plain project (made through the engine
/// API without metadata), or, on the OD Next path, a project Spekin's Home and New project make
/// (`spekin_project`); a plain design conversation of it.
fn project_and_conversation(db: &rusqlite::Connection, ask: &Ask) -> Result<(), String> {
    let fail = |e: rusqlite::Error| format!("the engine database: {e}");
    type Row = (i64, Option<String>, Option<String>);
    let project: Option<Row> = db
        .query_row(
            "SELECT (skill_id IS NULL AND design_system_id IS NULL AND custom_instructions IS NULL), \
                    metadata_json, applied_plugin_snapshot_id FROM projects WHERE id = ?1",
            [&ask.project],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()
        .map_err(fail)?;
    let Some((bare, metadata, snapshot)) = project else {
        return Err("a project the engine does not have".into());
    };
    let plain = bare == 1 && metadata.is_none() && snapshot.is_none();
    let pending: Option<i64> = db
        .query_row(
            "SELECT pending_prompt IS NULL FROM projects WHERE id = ?1",
            [&ask.project],
            |r| r.get(0),
        )
        .map_err(fail)?;
    let spekin =
        bare == 1 && ask.od_next && spekin_project(metadata.as_deref(), snapshot.as_deref());
    if !(plain && pending == Some(1)) && !spekin {
        return Err(if ask.od_next {
            "a project with a skill, design system, plugin or metadata other than Spekin's own"
                .into()
        } else {
            "a project with a skill, design system, plugin or metadata (on the legacy composer, which does not compose the plugin, skill, stage and metadata blocks yet)".into()
        });
    }
    let conversation: Option<i64> = db
        .query_row(
            "SELECT ((applied_plugin_snapshot_id IS NULL OR applied_plugin_snapshot_id IS ?3) \
               AND COALESCE(session_mode, 'design') = 'design') \
               FROM conversations WHERE id = ?1 AND project_id = ?2",
            // OD-B19 (card 3c), OD-B20 (card 3h): a turn composes the signals a conversation latched,
            // on either path.
            rusqlite::params![ask.conversation, ask.project, snapshot],
            |r| r.get(0),
        )
        .optional()
        .map_err(fail)?;
    if conversation != Some(1) {
        return Err("a conversation that is not a plain one of this project".into());
    }
    Ok(())
}

/// OD-B19: the project Spekin's Home and New project make (`POST /api/projects` with
/// `metadata.kind = prototype`, `skipDiscoveryBrief` and a pending prompt): the engine binds it to its
/// automatic default scenario, `example-web-prototype`, and pins that plugin's snapshot. On the OD
/// Next path the rollout ignores the pin and the bundle only gains the metadata as a fact
/// (`project-metadata`); the pending prompt is never read at a run start.
fn spekin_project(metadata: Option<&str>, snapshot: Option<&str>) -> bool {
    let Some(Js::Obj(entries)) = metadata.and_then(Js::parse) else {
        return false;
    };
    let ok = entries.iter().all(|(key, value)| match key.as_str() {
        "kind" => value.as_str() == Some("prototype"),
        "skipDiscoveryBrief" => matches!(value, Js::Bool(_)),
        "scenarioBinding" => {
            let Js::Obj(binding) = value else {
                return false;
            };
            binding.iter().all(|(k, v)| match k.as_str() {
                "schemaVersion" | "boundAt" => matches!(v, Js::Num(_)),
                "provenance" => v.as_str() == Some("automatic_default"),
                "pluginId" => v.as_str() == Some("example-web-prototype"),
                "taskProfile" => v.as_str() == Some("prototype"),
                "snapshotId" => v.as_str().is_some() && v.as_str() == snapshot,
                _ => false,
            }) && value.get("snapshotId").is_some()
        }
        _ => false,
    });
    // ADR 0010: with no daemon, this server makes the project and binds no plugin, so a project
    // without a binding is Spekin's own too, as long as no plugin snapshot is pinned to it.
    let bound = entries.iter().any(|(k, _)| k == "scenarioBinding");
    ok && entries.iter().any(|(k, _)| k == "kind") && (bound || snapshot.is_none())
}

/// OD-B19: a project's metadata as the OD Next bundle states it (`server.ts` 10556); `None` for a
/// plain project.
pub(crate) fn project_metadata_of(db: &rusqlite::Connection, project: &str) -> Option<Js> {
    db.query_row(
        "SELECT metadata_json FROM projects WHERE id = ?1",
        [project],
        |r| r.get::<_, Option<String>>(0),
    )
    .ok()
    .flatten()
    .and_then(|m| Js::parse(&m))
}

/// The records that must be plain for this server to take the turn.
fn plain_records(projects: &EngineProjects, ask: &Ask) -> Result<(), String> {
    let db = projects
        .chat()
        .map_err(|_| "no engine database".to_owned())?;
    turn_in(&db, ask)
}

/// The engine's records of a plain first turn: a plain project and conversation, no message,
/// submission or agent session yet (OD-B12 reads it for the OD Next create too).
pub(crate) fn plain_in(db: &rusqlite::Connection, ask: &Ask) -> Result<(), String> {
    let fail = |e: rusqlite::Error| format!("the engine database: {e}");
    project_and_conversation(db, ask)?;
    let count = |sql: &str, id: &str| -> Result<i64, String> {
        db.query_row(sql, [id], |r| r.get(0)).map_err(fail)
    };
    if count(
        "SELECT COUNT(*) FROM messages WHERE conversation_id = ?1",
        &ask.conversation,
    )? > 0
    {
        return Err("a conversation with turns already (resume is not ported)".into());
    }
    for id in [&ask.user_message, &ask.assistant_message] {
        if count("SELECT COUNT(*) FROM messages WHERE id = ?1", id)? > 0 {
            return Err("a message id that is taken".into());
        }
    }
    if count(
        "SELECT COUNT(*) FROM project_user_submissions WHERE id = ?1",
        &ask.user_message,
    )? > 0
    {
        return Err("a submission that is taken".into());
    }
    if count(
        "SELECT COUNT(*) FROM agent_sessions WHERE conversation_id = ?1",
        &ask.conversation,
    )? > 0
    {
        return Err("a conversation with an agent session".into());
    }
    Ok(())
}

/// OD-B13: the engine's records of a plain turn, the first or a later one. A later turn is taken
/// when every earlier turn has ended and was folded into its message (OD-B17: a task list one of
/// them declared is recalled into the prompt).
pub(crate) fn turn_in(db: &rusqlite::Connection, ask: &Ask) -> Result<(), String> {
    let fail = |e: rusqlite::Error| format!("the engine database: {e}");
    let turns: i64 = db
        .query_row(
            "SELECT COUNT(*) FROM messages WHERE conversation_id = ?1",
            [&ask.conversation],
            |r| r.get(0),
        )
        .map_err(fail)?;
    if turns == 0 {
        return plain_in(db, ask);
    }
    // The project, the message ids and the submission as for a first turn.
    project_and_conversation(db, ask)?;
    let count = |sql: &str, id: &str| -> Result<i64, String> {
        db.query_row(sql, [id], |r| r.get(0)).map_err(fail)
    };
    for id in [&ask.user_message, &ask.assistant_message] {
        if count("SELECT COUNT(*) FROM messages WHERE id = ?1", id)? > 0 {
            return Err("a message id that is taken".into());
        }
    }
    if count(
        "SELECT COUNT(*) FROM project_user_submissions WHERE id = ?1",
        &ask.user_message,
    )? > 0
    {
        return Err("a submission that is taken".into());
    }
    if count(
        "SELECT COUNT(*) FROM messages WHERE conversation_id = ?1 AND role = 'assistant' \
           AND run_status IN ('queued', 'running')",
        &ask.conversation,
    )? > 0
    {
        return Err("a conversation with a turn still working".into());
    }
    if count(
        "SELECT COUNT(*) FROM message_event_batches b JOIN messages m ON m.id = b.message_id \
           WHERE m.conversation_id = ?1",
        &ask.conversation,
    )? > 0
    {
        return Err("a conversation with a turn whose events are not folded".into());
    }
    // OD-B17 (card 4d): a task list an earlier turn declared is recalled into this turn's request
    // (`compose`), as the daemon does.
    Ok(())
}

fn surrogate_escape() -> &'static regex::Regex {
    static PATTERN: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    PATTERN.get_or_init(|| regex::Regex::new(r"\\[uU][dD][89a-fA-F]").expect("pattern"))
}

/// OD-B20 (cards 3h, 3i): what an OD Next create reads besides the request
/// (initial-prompt-bundle-service.ts): the conversation's intent signals with this turn's
/// (`latchConversationIntentSignals`, written after the create), the craft a deck turn of a project with
/// no kind gets (`resolveCraftRequirements`, `loadCraftSections` from the daemon's craft folder), the
/// personal memory body (`composeMemoryBody`) and the connected external MCP servers
/// (`renderConnectedExternalMcpDirective`). A memory or MCP configuration this server does not read
/// as the daemon does, or a deck turn without the craft folder, is the daemon's.
#[derive(Debug, Clone)]
pub(crate) struct OdNextExtras {
    pub fresh: prompt::intent::Signals,
    pub craft: Option<prompt::craft::Craft>,
    pub memory: String,
    pub mcp: String,
}

pub(crate) fn od_next_extras(
    db: &rusqlite::Connection,
    data: &Path,
    od_root: Option<&Path>,
    ask: &Ask,
) -> Result<OdNextExtras, String> {
    od_next_extras_for(
        db,
        data,
        od_root,
        (&ask.message, &ask.prompt),
        &ask.conversation,
        ask.project_metadata.as_ref(),
    )
}

/// [`od_next_extras`] for a turn's message and current prompt, conversation and project metadata.
pub(crate) fn od_next_extras_for(
    db: &rusqlite::Connection,
    data: &Path,
    od_root: Option<&Path>,
    (message, current_prompt): (&str, &str),
    conversation: &str,
    metadata: Option<&Js>,
) -> Result<OdNextExtras, String> {
    let fresh = prompt::intent::fresh(message, current_prompt);
    let stored =
        prompt::intent::read(db, conversation).map_err(|e| format!("the engine database: {e}"))?;
    let signals = prompt::intent::merge(stored, fresh);
    let kind = metadata.and_then(|m| m.get("kind")).and_then(Js::as_str);
    let requested = prompt::craft::requirements(&prompt::craft::Requirements {
        metadata_kind: kind,
        freeform_deck_signal: signals.deck,
        ..prompt::craft::Requirements::default()
    });
    let craft = if requested.is_empty() {
        None
    } else {
        let dir = craft_dir(od_root)
            .ok_or("an OD Next deck turn (the daemon's craft references are not ported)")?;
        prompt::craft::load(&dir, &requested)
    };
    let memory = prompt::memory::read(data)
        .map_err(|why| {
            format!("personal memory this server does not read as the engine does ({why})")
        })?
        .body;
    let mcp = prompt::mcp::servers(data, now(), false).map_err(|why| {
        format!("an MCP configuration this server does not read as the engine does ({why})")
    })?;
    Ok(OdNextExtras {
        fresh,
        craft,
        memory,
        mcp: prompt::mcp::directive(&mcp.connected),
    })
}

/// OD-B19: the daemon's `CRAFT_DIR` when this server knows it: `<OpenDesign checkout>/craft`.
/// Under `OD_RESOURCE_ROOT` the daemon resolves its resources elsewhere (not ported): `None`.
fn craft_dir(od_root: Option<&Path>) -> Option<PathBuf> {
    if std::env::var_os("OD_RESOURCE_ROOT").is_some_and(|v| !v.is_empty()) {
        return None;
    }
    Some(od_root?.join("craft"))
}

/// OD-B19 (card 3c): a legacy turn whose effective signals (this turn's, or the conversation's
/// latched ones) name a deck gets the daemon's typography craft references (craft.ts); when this
/// server does not know the daemon's craft folder ([`craft_dir`]) the turn is the daemon's.
fn legacy_deck(projects: &EngineProjects, ask: &Ask, od_root: Option<&Path>) -> Result<(), String> {
    if craft_dir(od_root).is_some() {
        return Ok(());
    }
    let fresh = if std::env::var("OD_INTENT_SIGNAL_MODE").as_deref() == Ok("legacy") {
        prompt::intent::detect(&[&ask.message, &ask.prompt])
    } else {
        prompt::intent::fresh(&ask.message, &ask.prompt)
    };
    let stored = projects
        .chat()
        .ok()
        .and_then(|db| prompt::intent::read(&db, &ask.conversation).ok())
        .unwrap_or_default();
    if fresh.deck || stored.deck {
        return Err("a legacy deck turn (the daemon's craft references are not ported)".into());
    }
    Ok(())
}

/// OD-B19 (card 3c) & OD-B22: the engine's settings a legacy prompt reads: the user-level custom
/// instructions, or why the start is the daemon's: a custom memory extraction provider override,
/// a memory entry this port does not read as the daemon does, an MCP configuration it may read
/// differently or whose token the daemon would refresh over the network, instructions over 5,000
/// UTF-16 units. Enabled external MCP servers go to the project `.mcp.json` at spawn.
pub(crate) fn legacy_settings(runs: &Path) -> Result<String, String> {
    let data = runs.parent().unwrap_or(runs);
    let mem_cfg = prompt::memory::config(data);
    if mem_cfg.chat_extraction && mem_cfg.has_extraction_override {
        return Err("a computer with a custom memory extraction provider".into());
    }
    prompt::memory::read(data).map_err(|why| {
        format!("personal memory this server does not read as the engine does ({why})")
    })?;
    prompt::mcp::servers(data, now(), false).map_err(|why| {
        format!("an MCP configuration this server does not read as the engine does ({why})")
    })?;
    let instructions = std::fs::read(data.join("app-config.json"))
        .ok()
        .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
        .and_then(|c| {
            c.get("customInstructions")
                .and_then(Value::as_str)
                .map(str::to_owned)
        })
        .unwrap_or_default();
    if instructions.encode_utf16().count() > 5000 {
        return Err("custom instructions over 5,000 characters".into());
    }
    Ok(instructions)
}

/// The agent binary as the daemon resolves it: `CLAUDE_BIN`, else `claude` then `openclaude` on PATH.
fn agent_binary() -> Option<PathBuf> {
    if let Some(bin) = std::env::var_os("CLAUDE_BIN").filter(|v| !v.is_empty()) {
        return Some(PathBuf::from(bin));
    }
    on_path("claude").or_else(|| on_path("openclaude"))
}

fn on_path(name: &str) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path)
        .map(|dir| dir.join(name))
        .find(|candidate| candidate.is_file())
}

/// Whether this server takes the request, and the refusal when it does not.
/// What this server does with a start it takes.
pub(crate) enum Taken {
    /// A new run.
    Start(Box<Ask>, PathBuf),
    /// OD-B13: a request whose `clientRequestId` names a run this server started
    /// (`createOrReuse`): `conflict` when the body's fingerprint differs from that run's.
    Reuse { ask: Box<Ask>, run: String },
}

/// OD-B13: whether a run the engine wrote (`<data>/runs/*/state.json`) has this `clientRequestId`;
/// such a request is the engine's to reuse. The id sits near the start of the file.
fn engine_took(runs: &Path, request: &str) -> bool {
    let needle = format!("\"clientRequestId\":{}", Js::from(request).stringify());
    let Ok(dir) = std::fs::read_dir(runs) else {
        return false;
    };
    dir.flatten().any(|entry| {
        let Ok(mut file) = std::fs::File::open(entry.path().join("state.json")) else {
            return false;
        };
        let mut head = vec![0_u8; 8192];
        let n = std::io::Read::read(&mut file, &mut head).unwrap_or(0);
        String::from_utf8_lossy(&head[..n]).contains(&needle)
    })
}

fn check(state: &AppState, body: &[u8], headers: &HeaderMap) -> Result<Taken, Refusal> {
    let refuse = |why: String| Refusal::not_ported(&format!("a run start for {why}"));
    if !state.engine_runs_rust {
        return Err(refuse("this server without SPEKIN_ENGINE_RUNS=rust".into()));
    }
    let projects = projects::engine_projects(state)?;
    if !projects.shares_the_engine() {
        return Err(refuse("a server without the engine's records".into()));
    }
    let ask = eligible(body, headers).map_err(refuse)?;
    if let Some(request) = ask.client_request.as_deref() {
        if let Some(run) = state.live_runs.for_request(request) {
            return Ok(Taken::Reuse {
                ask: Box::new(ask),
                run,
            });
        }
        if engine_took(&projects.runs(), request) {
            return Err(refuse("a clientRequestId the engine already took".into()));
        }
    }
    if state.live_runs.working_in(&ask.conversation) {
        return Err(refuse("a conversation with a working run".into()));
    }
    let mut ask = ask;
    // OD-B15: on the OD Next path a conversation may hold the intent signals a production run
    // latched (`signals_ok`).
    ask.od_next = !state.od_next_rollout_off && state.od_next_takes_runs;
    plain_records(projects, &ask).map_err(refuse)?;
    if state.engine_url.is_none() {
        return Err(refuse(
            "a server not told the engine's address (the prompt names it)".into(),
        ));
    }
    if !state.od_next_rollout_off {
        // OD-B14/OD-B15: an OD Next run is this server's unless SPEKIN_RUNS_OD_NEXT=daemon, and only a
        // turn the rollout puts on the OD Next path (run cards 3d to 3g).
        if !state.od_next_takes_runs {
            return Err(refuse(
                "an engine whose OD Next rollout is not off, while this server leaves OD Next runs to it (SPEKIN_RUNS_OD_NEXT=daemon)".into(),
            ));
        }
        // OD-B15 (run card 3f-2): a later turn continues the task of the conversation's latest
        // reply, with the hand-off transcript in its bundle.
        let db = projects
            .chat()
            .map_err(|_| refuse("a server without the engine's database".into()))?;
        if plain_in(&db, &ask).is_err() {
            let follow = od_next_follow_of(&db, &ask).map_err(refuse)?;
            ask.fingerprint = follow_fingerprint(body, &follow.transcript)
                .ok_or_else(|| refuse("a body that is not JSON".into()))?;
            ask.od_follow = Some(follow);
        }
        drop(db);
        let Some(root) = state.od_root.as_deref() else {
            return Err(refuse(
                "a server not told the OpenDesign checkout (SPEKIN_OD_ROOT; the OD Next bundle names it)".into(),
            ));
        };
        let (decision, plugin) = od_next_create::decide(
            &od_next_create::Policy::from_process(),
            root,
            &ask.project,
            &ask.conversation,
        );
        if decision.get("effectiveMode").and_then(Js::as_str) != Some("active") || plugin.is_none()
        {
            return Err(refuse(
                "a turn the engine's OD Next rollout evaluates but does not put on the OD Next path".into(),
            ));
        }
        ask.od_next = true;
        // OD-B19: a Spekin project's metadata, as the create reads it (server.ts 10556).
        ask.project_metadata = projects
            .chat()
            .ok()
            .and_then(|db| project_metadata_of(&db, &ask.project));
        // OD-B21 (card A4): the turn's references frozen as the create freezes them, with the files
        // of the task a follow-up continues; a reference the daemon's freeze refuses is the daemon's
        // (its automatic rollout runs that turn on its legacy composer).
        let inherited = match &ask.od_follow {
            Some(follow) => inherited_inputs(projects, &follow.task).map_err(refuse)?,
            None => Vec::new(),
        };
        let comments = ask.comments_raw.as_array().map_or(0, Vec::len);
        let inputs = super::task_inputs::TaskInputs::freeze(
            &projects.folder(&ask.project),
            &ask.attachments,
            &inherited,
            comments,
        )
        .map_err(|why| refuse(format!("a reference the engine's freeze refuses ({why})")))?;
        ask.task_inputs = Some(inputs);
    }
    // OD-B19 (card 3c): a legacy deck turn needs the daemon's craft folder.
    if !ask.od_next {
        legacy_deck(projects, &ask, state.od_root.as_deref()).map_err(refuse)?;
    }
    // OD-B19 (card 3c), OD-B20 (card 3i): a turn reads the memory and MCP servers its prompt names.
    ask.user_instructions = legacy_settings(&projects.runs()).map_err(refuse)?;
    // OD-B20 (cards 3h, 3i): an OD Next turn's bundle is composed once here, so a start this server
    // says it takes never fails at its create (a guarded instruction with post-Build semantics, a
    // character XML forbids, a locale not ported: the daemon's).
    if ask.od_next {
        ask.od_extras = Some(od_next_dry_run(state, projects, &ask).map_err(refuse)?);
    }
    let bin = state
        .agent_bin
        .clone()
        .or_else(agent_binary)
        .ok_or_else(|| refuse("a computer without the claude CLI".into()))?;
    Ok(Taken::Start(Box::new(ask), bin))
}

/// OD-B21 (card A4): the frozen files of the task a follow-up continues
/// (`loadOdNextTaskInputSnapshot` with the manifest digest its frozen identity names).
fn inherited_inputs(
    projects: &EngineProjects,
    task: &str,
) -> Result<Vec<super::task_inputs::Frozen>, String> {
    let db = projects
        .chat()
        .map_err(|_| "a server without the engine's database".to_owned())?;
    let data = projects
        .runs()
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_default();
    super::task_inputs::inherited(&db, &data, task)
}

/// OD-B20: the bundle an OD Next create would compose for this turn, with stand-in ids, or why the
/// daemon's create would refuse it (or compose what this server does not). Answers what it read, which
/// the create then composes from (OD-B21).
fn od_next_dry_run(
    state: &AppState,
    projects: &EngineProjects,
    ask: &Ask,
) -> Result<OdNextExtras, String> {
    let root = state
        .od_root
        .as_deref()
        .ok_or("a server not told the OpenDesign checkout")?;
    let data = projects
        .runs()
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_default();
    let db = projects
        .chat()
        .map_err(|_| "a server without the engine's database".to_owned())?;
    let extras = od_next_extras(&db, &data, Some(root), ask)?;
    let inputs = ask.task_inputs.clone().unwrap_or_default();
    let root = root.to_string_lossy();
    prompt::od_next::compose_with_system_prompt(
        &prompt::od_next::Input {
            od_root: &root,
            locale: ask.locale.as_deref(),
            model: ask.model.as_deref(),
            user_instructions: &ask.user_instructions,
            daemon_url: state.engine_url.as_deref().unwrap_or_default(),
            snapshot_id: "00000000-0000-4000-8000-000000000000",
            done_key: "0000000000000000",
            current_prompt: &ask.prompt,
            prior_transcript: ask.od_follow.as_ref().map_or("", |f| f.transcript.as_str()),
            tool_token: true,
            metadata: ask.project_metadata.as_ref(),
            memory_body: &extras.memory,
            craft: extras.craft.as_ref(),
            connected_mcp: &extras.mcp,
            attachments: &inputs.attachment_facts(),
            request_input_facts: &inputs.workspace_facts(),
        },
        ask.system_prompt.as_deref(),
    )
    .map(|_| extras)
}

/// `POST /od/api/spekin/served-run-start`: whether `POST /od/api/runs` with this body is this
/// server's to answer.
pub(crate) async fn served_start(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Json<Value> {
    match check(&state, &body, &headers) {
        Ok(_) => Json(json!({"served": true})),
        Err(refusal) => Json(json!({"served": false, "reason": refusal.message()})),
    }
}

/// `stableOdNextAssignmentBucket` and the rollout decision the daemon records with the rollout off.
fn rollout_decision(project: &str, conversation: &str) -> Js {
    let digest = Sha256::digest(format!("od-next-v2-rollout:{project}:{conversation}"));
    let bucket = u32::from_be_bytes([digest[0], digest[1], digest[2], digest[3]]) % 10_000;
    Js::obj()
        .with("schemaVersion", 1.0)
        .with("decisionClass", "off")
        .with("requestedMode", "off")
        .with("effectiveMode", "off")
        .with("taskType", "discovery")
        .with("assignmentBucket", f64::from(bucket))
        .with("eligible", false)
        .with("syntheticCanary", false)
        .with(
            "reasonCodes",
            Js::Arr(vec![
                "od_next_rollout_off".into(),
                "od_next_rollout_bundled_identity_required".into(),
            ]),
        )
        .with("primaryReasonCode", "od_next_rollout_off")
}

/// `resolveAppVersionInfo` for an unpackaged engine.
fn app_version() -> Js {
    let platform = match std::env::consts::OS {
        "macos" => "darwin",
        "windows" => "win32",
        other => other,
    };
    let arch = match std::env::consts::ARCH {
        "aarch64" => "arm64",
        "x86_64" => "x64",
        other => other,
    };
    Js::obj()
        .with("version", crate::agents::engine_version())
        .with("channel", "development")
        .with("packaged", false)
        .with("platform", platform)
        .with("arch", arch)
}

/// A fresh lowercase hex key of 16 characters (`run.doneKey`).
fn done_key() -> String {
    projects::new_id().replace('-', "")[..16].to_owned()
}

/// `POST /od/api/runs` for a request this server takes.
pub(crate) async fn start(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Response, Refusal> {
    let (ask, bin) = match check(&state, &body, &headers)? {
        Taken::Start(ask, bin) => (*ask, bin),
        Taken::Reuse { ask, run } => return reuse(&state, &ask, &run),
    };
    let projects = projects::engine_projects(&state)?.clone();
    let id = projects::new_id();
    let created = now();
    // OD-B14: the OD Next create (run card 3d), written before the turn's messages.
    let od_next = if ask.od_next {
        Some(Box::new(od_next_turn(&state, &projects, &ask, &id)?))
    } else {
        None
    };
    let record = Record {
        id: id.clone(),
        project_id: ask.project.clone(),
        conversation_id: ask.conversation.clone(),
        assistant_message_id: ask.assistant_message.clone(),
        client_request_id: ask.client_request.clone().into(),
        request_fingerprint: ask.fingerprint.clone(),
        strategy_rollout_decision: od_next.as_ref().map_or_else(
            || rollout_decision(&ask.project, &ask.conversation),
            |c| c.decision.clone(),
        ),
        app_version_info: app_version(),
        status: "queued".into(),
        created_at: created,
        updated_at: created,
        started_at: None,
        terminal_at: None,
        exit_code: None,
        signal: None,
        error: None,
        error_code: None,
        cancel_origin: None,
        failure_category: None,
        failure_detail: None,
        failure_action: None,
        retryable: None,
        terminal_trigger: None,
        resumable: false,
        retry_attempt_count: None,
        ended_with_unfinished_work: false,
        user_prompt: ask.prompt.clone(),
        client_type: ask.client_type.clone(),
        model: ask.model.clone(),
        prompt_telemetry: None,
        prompt_cache: None,
        artifact_count: 0.0,
        artifact_paths: None,
        deliverable: Vec::new(),
        deliverable_syntax_repair: None,
        deliverable_syntax_validation: None,
        touched_paths: None,
        od_next: od_next.as_ref().map(|c| super::live::OdNextFields {
            snapshot_id: c.minted.snapshot_id.clone(),
            strategy_task: c.answer.get("strategyTask").cloned().unwrap_or(Js::Null),
            task_input_snapshot: c
                .state
                .get("odNextTaskInputSnapshot")
                .cloned()
                .unwrap_or(Js::Null),
        }),
    };
    let run = LiveRun::new(projects.runs().join(&id), record);
    run.save();
    let accepted = {
        let mut db = projects.chat()?;
        let at = std::cell::Cell::new(0.0);
        let turns = Turns {
            project: &ask.project,
            conversation: &ask.conversation,
            user_message: &ask.user_message,
            user_text: &ask.prompt,
            assistant_message: &ask.assistant_message,
            run: &id,
            session_mode: "design",
            created_at: created,
            user_snapshot: od_next.as_ref().map(|c| c.message_snapshot.as_str()),
            attachments_json: {
                let seeded = super::references::seeded_attachments(
                    &projects.folder(&ask.project),
                    &ask.attachments,
                );
                (!seeded.is_empty()).then(|| Js::Arr(seeded).stringify())
            },
            comment_attachments_json: {
                let seeded = super::references::seeded_comments(&ask.comments, &ask.comments_raw);
                (!seeded.is_empty()).then(|| Js::Arr(seeded).stringify())
            },
        };
        persist::seed(&mut db, &turns, || {
            let t = now();
            if at.get() == 0.0 {
                at.set(t);
            }
            t
        })
        .map_err(crate::conversations::db::failed)?;
        at.get()
    };
    state.live_runs.insert(Arc::clone(&run));
    // OD-B18: marked as in flight until it ends, so a restart in between settles it.
    super::restart::mark(&projects, &id);
    let marks = projects.clone();
    let answer = Js::obj()
        .with(
            "userSubmission",
            Js::obj()
                .with("id", ask.user_message.as_str())
                .with("projectId", ask.project.as_str())
                .with("conversationId", ask.conversation.as_str())
                .with("acceptedAt", accepted),
        )
        .with("runId", id.as_str())
        .with("conversationId", ask.conversation.as_str())
        .with("assistantMessageId", ask.assistant_message.as_str())
        .with("clientRequestId", ask.client_request.clone())
        .with("reused", false)
        .with("resumed", false);
    // OD-B14: the 202 answer's OD Next fields.
    let mut answer = answer;
    if let Some(Js::Obj(entries)) = od_next.as_ref().map(|c| &c.answer) {
        for (key, value) in entries {
            answer.set(key, value.clone());
        }
    }
    let job = Job {
        run: Arc::clone(&run),
        projects,
        ask,
        bin,
        engine_url: state.engine_url.clone(),
        od_root: state.od_root.clone(),
        claims_tool_token: state.prompt_claims_tool_token,
        od_next,
        production: None,
        live_runs: Arc::clone(&state.live_runs),
    };
    let live = Arc::clone(&state.live_runs);
    tokio::spawn(async move {
        // OD-B15: a run that hands its task on to a production run drives that run next.
        let mut next = Some((job, id));
        while let Some((job, id)) = next.take() {
            next = job.drive().await.map(|job| {
                let id = job.run_id();
                (job, id)
            });
            super::restart::unmark(&marks, &id);
            live.forget_later(id);
        }
    });
    Ok((
        StatusCode::ACCEPTED,
        [
            (header::CONTENT_TYPE, "application/json; charset=utf-8"),
            (header::HeaderName::from_static("x-spekin-engine"), "rust"),
        ],
        answer.stringify(),
    )
        .into_response())
}

/// OD-B14 (run card 3d, routed): the OD Next create of a first turn this server takes: the
/// rollout decision, the strategy snapshot, the task inputs, the frozen skills and the task rows.
fn od_next_turn(
    state: &AppState,
    projects: &EngineProjects,
    ask: &Ask,
    run: &str,
) -> Result<od_next_create::Created, Refusal> {
    let refuse = |why: String| {
        Refusal::not_ported(&format!("an OD Next create that did not complete ({why})"))
    };
    let root = state
        .od_root
        .as_deref()
        .ok_or_else(|| refuse("no OpenDesign checkout".into()))?
        .to_string_lossy()
        .into_owned();
    let data = projects
        .runs()
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_default();
    // OD-B21: the values the check's dry run composed from (a start taken there never fails here
    // because a memory or MCP file changed in between); read again only when none were kept.
    let extras = match ask.od_extras.clone() {
        Some(extras) => extras,
        None => {
            let db = projects.chat()?;
            od_next_extras(&db, &data, state.od_root.as_deref(), ask).map_err(refuse)?
        }
    };
    let no_inputs = super::task_inputs::TaskInputs::default();
    let mut minted = od_next_create::Minted::fresh();
    minted.run_id = run.to_owned();
    let turn = od_next_create::CreateTurn {
        od_root: &root,
        od_data: &data,
        daemon_url: state.engine_url.as_deref().unwrap_or_default(),
        project: &ask.project,
        conversation: &ask.conversation,
        locale: ask.locale.as_deref(),
        model: ask.model.as_deref(),
        current_prompt: &ask.prompt,
        user_instructions: &ask.user_instructions,
        prior_transcript: ask.od_follow.as_ref().map_or("", |f| f.transcript.as_str()),
        continued_from: ask.od_follow.as_ref().map(|f| f.task.as_str()),
        metadata: ask.project_metadata.as_ref(),
        system_prompt: ask.system_prompt.as_deref(),
        memory_body: &extras.memory,
        craft: extras.craft.as_ref(),
        connected_mcp: &extras.mcp,
        inputs: ask.task_inputs.as_ref().unwrap_or(&no_inputs),
    };
    let created = od_next_create::plan(&od_next_create::Policy::from_process(), &turn, minted)
        .map_err(refuse)?;
    let mut db = projects.chat()?;
    od_next_create::write(&mut db, &created).map_err(refuse)?;
    // OD-B20 (card 3h): the bundle service latches this turn's intent signals onto the conversation.
    if let Err(e) = prompt::intent::latch(&db, &ask.conversation, extras.fresh) {
        eprintln!("[intent-signals] latch failed: {e}");
    }
    Ok(created)
}

/// An API error as the daemon sends it (`sendApiError`).
fn api_error(status: StatusCode, code: &str, message: &str, details: Option<Js>) -> Response {
    let mut error = Js::obj().with("code", code).with("message", message);
    if let Some(details) = details {
        error = error.with("retryable", false).with("details", details);
    }
    (
        status,
        [
            (header::CONTENT_TYPE, "application/json; charset=utf-8"),
            (header::HeaderName::from_static("x-spekin-engine"), "rust"),
        ],
        Js::obj().with("error", error).stringify(),
    )
        .into_response()
}

/// OD-B13: a start whose `clientRequestId` names a run this server started (`createOrReuse` and the
/// route's `reused` answer): 409 when the body differs, else that run's 202 answer again.
fn reuse(state: &AppState, ask: &Ask, run_id: &str) -> Result<Response, Refusal> {
    let projects = projects::engine_projects(state)?;
    let record: Option<Value> = state
        .live_runs
        .get(run_id)
        .map(|run| run.lock().record.state().to_value())
        .or_else(|| {
            std::fs::read(projects.runs().join(run_id).join("state.json"))
                .ok()
                .and_then(|b| serde_json::from_slice(&b).ok())
        });
    let Some(record) = record else {
        return Err(Refusal::not_ported("a run start whose earlier run is gone"));
    };
    let text = |key: &str| record.get(key).and_then(Value::as_str).map(str::to_owned);
    let db = projects.chat()?;
    let previous: Option<(String, String, String, f64)> = db
        .query_row(
            "SELECT id, project_id, conversation_id, accepted_at FROM project_user_submissions WHERE id = ?1",
            [&ask.user_message],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()
        .map_err(crate::conversations::db::failed)?;
    if previous
        .as_ref()
        .is_some_and(|(_, _, conversation, _)| *conversation != ask.conversation)
    {
        return Ok(api_error(
            StatusCode::CONFLICT,
            "IDEMPOTENCY_CONFLICT",
            "submission belongs to another conversation",
            None,
        ));
    }
    if text("requestFingerprint").is_some_and(|f| !f.is_empty() && f != ask.fingerprint) {
        return Ok(api_error(
            StatusCode::CONFLICT,
            "IDEMPOTENCY_CONFLICT",
            "clientRequestId is already associated with a different logical run request",
            None,
        ));
    }
    let mut answer = Js::obj();
    if let Some((id, project, conversation, accepted)) = previous {
        answer.set(
            "userSubmission",
            Js::obj()
                .with("id", id)
                .with("projectId", project)
                .with("conversationId", conversation)
                .with("acceptedAt", accepted),
        );
    }
    let or_null = |key: &str| text(key).map_or(Js::Null, Js::Str);
    let answer = answer
        .with("runId", run_id)
        .with("conversationId", or_null("conversationId"))
        .with("assistantMessageId", or_null("assistantMessageId"))
        .with("clientRequestId", or_null("clientRequestId"))
        .with("reused", true)
        .with("resumed", false);
    Ok((
        StatusCode::ACCEPTED,
        [
            (header::CONTENT_TYPE, "application/json; charset=utf-8"),
            (header::HeaderName::from_static("x-spekin-engine"), "rust"),
        ],
        answer.stringify(),
    )
        .into_response())
}

/// Everything a run needs once it is answered.
struct Job {
    run: Arc<LiveRun>,
    projects: EngineProjects,
    ask: Ask,
    bin: PathBuf,
    engine_url: Option<String>,
    od_root: Option<PathBuf>,
    /// The prompt says a tool token is granted, as the daemon's does, though none is
    /// (`SPEKIN_RUNS_PROMPT_TOOL_TOKEN=claim`, parity scenarios only; run card 4 brings the token).
    claims_tool_token: bool,
    /// OD-B14: the OD Next create of this turn, for a run on the OD Next path.
    od_next: Option<Box<od_next_create::Created>>,
    /// OD-B15 (run card 3f-1): for the production run that follows a production-ready marker.
    production: Option<Box<Production>>,
    /// OD-B15: the live runs, where the production run this run starts is registered.
    live_runs: Arc<super::live::LiveRuns>,
}

/// OD-B15 (run card 3f-1): the production run of a task, after its request turn's production-ready
/// marker (`prepareMarkerContinuation`).
struct Production {
    source_run: String,
    /// OD-B21: task identity & manifest digest so production runs also project task inputs.
    task_execution_id: String,
    manifest_sha256: String,
    /// The task's frozen bundle.
    frozen: String,
    /// The production turn (the run's `finalText`): its prompt when it resumes the session.
    turn: String,
    /// The cold production bundle: its prompt when it cannot.
    cold: String,
    done_key: String,
}

/// OD-B13: the agent session of this turn and what its row records at the end.
struct Turn {
    session: String,
    resumed: bool,
    stable_hash: String,
    sections: String,
    cwd: String,
    /// `runStartTimeMs`: the inferred sidecars are written only for pages changed after it.
    run_start_ms: f64,
    /// `inferBaselineHtmlEntry` of the project before the run.
    baseline_entry: Option<String>,
}

/// OD-B13: the project snapshots taken before runs, by run id (`runArtifactBaselines`): one
/// per server, so two runs in one folder mark each other contended as the daemon's do.
fn baselines() -> &'static std::sync::Mutex<artifact_fs::RunArtifactBaselines> {
    static BASELINES: std::sync::OnceLock<std::sync::Mutex<artifact_fs::RunArtifactBaselines>> =
        std::sync::OnceLock::new();
    BASELINES.get_or_init(Default::default)
}

/// What the end of a run reads (owned, for a blocking task).
struct EndInput {
    projects: EngineProjects,
    ask: Ask,
    run_id: String,
    cwd: String,
    run_start_ms: f64,
    baseline_entry: Option<String>,
    succeeded: bool,
    /// OD-B18: whether this close reconciles the inferred sidecars (the close handler's main path;
    /// a stream error, an auth or empty-output verdict and the watchdog skip it).
    sidecars: bool,
    /// OD-B16: OpenDesign's checkout, whose daemon's parsers the syntax check asks.
    od_root: Option<PathBuf>,
    /// OD-B16: for an OD Next run, whether its task is a discovery task (the deliverable check's
    /// `allowIndependentOutput` and `allowMultipleOutputCandidates`).
    od_next_discovery: Option<bool>,
}

/// What the end of a run found.
#[derive(Default)]
struct EndWork {
    artifact_count: f64,
    artifact_paths: Option<Vec<String>>,
    touched_paths: Option<Vec<String>>,
    /// The `html_version_snapshot_failed` diagnostic's message and details.
    html_failure: Option<(String, Js)>,
    /// OD-B14: the diff's `filesWritten` and `filesWrittenUnknown` (none: no usable baseline).
    files_written: Option<(u64, bool)>,
    /// OD-B14: a succeeded run's deliverable verdict (`finalizeSuccessfulRunDeliverable`), and the
    /// record's fields it sets (`setDeliverableValidation`).
    deliverable: Option<(bool, Vec<(String, Js)>)>,
    /// OD-B16: the syntax check's validation (`deliverableSyntaxValidation`), when it ran.
    syntax: Option<Js>,
}

fn project_metadata(db: &rusqlite::Connection, project: &str) -> Option<Js> {
    let text: Option<String> = db
        .query_row(
            "SELECT metadata_json FROM projects WHERE id = ?1",
            [project],
            |r| r.get(0),
        )
        .ok()
        .flatten();
    text.and_then(|t| Js::parse(&t))
        .filter(|m| matches!(m, Js::Obj(_)))
}

/// OD-B13: the end of a run on disk and in the database, in the daemon's order (server.ts):
/// the inferred sidecars of the pages it wrote (17413-17443), its artifact outcome (12390-12440);
/// then, when it succeeded, the verified prototype entry kept (17647-17668), the produced files
/// and chat artifact rows (`captureChatArtifactsBeforeSuccess`, 12487-12555) and the AI versions
/// of its pages with their lineage (`snapshotAiHtmlVersionsBeforeSuccess`, 12557-12620). Each step
/// is best-effort, as there: none of them fails the run.
fn end_of_run(input: &EndInput) -> EndWork {
    let mut work = EndWork::default();
    let ask = &input.ask;
    if input.sidecars {
        let _ =
            html_versions::reconcile_run_html_manifests(Path::new(&input.cwd), input.run_start_ms);
    }
    let baseline = baselines()
        .lock()
        .ok()
        .and_then(|mut all| all.take(&input.run_id));
    // No baseline, or a contended one: the daemon falls back to the tool stream's count; a plain
    // run here always has its baseline unless another run shared its folder (a known limit).
    let Some(baseline) = baseline.filter(|b| !b.contended) else {
        return work;
    };
    let after = artifact_fs::snapshot_project_artifacts(&baseline.cwd);
    let diff = artifact_fs::diff_run_artifacts(&baseline.before, &after);
    work.files_written = Some((diff.files_written, diff.files_written_unknown));
    #[allow(clippy::cast_precision_loss)] // A count of files.
    let touched = diff.touched as f64;
    work.artifact_count = touched;
    let paths = artifact_fs::run_artifact_paths(&baseline.cwd, &diff.touched_paths);
    work.artifact_paths = Some(paths.clone());
    work.touched_paths = Some(diff.touched_paths.clone());
    if !input.succeeded {
        return work;
    }
    let Ok(db) = input.projects.chat() else {
        return work;
    };
    let root = PathBuf::from(&baseline.cwd);
    let folder = input.projects.folder(&ask.project);
    let projects_root = folder.parent().map(Path::to_path_buf).unwrap_or_default();
    // Adding a second page must not erase an unambiguous pre-run entry (17647-17668).
    let metadata = project_metadata(&db, &ask.project);
    let found = deliverable::validate_run_deliverable(&deliverable::DeliverableInput {
        projects_root: &projects_root,
        project_id: Some(&ask.project),
        project_metadata: metadata.as_ref(),
        run_status: "succeeded",
        artifact_count: touched,
        touched_paths: Some(&paths),
        baseline_entry_file: input.baseline_entry.as_deref(),
        allow_independent_output: input.od_next_discovery.is_some(),
        allow_multiple_output_candidates: input.od_next_discovery == Some(true),
    });
    work.deliverable = Some((found.valid(), deliverable_pairs(&found)));
    // OD-B16 (card 4c): the host syntax check of the delivered page, and its safe repair
    // (`finalizeSuccessfulRunDeliverable`), before the artifacts and versions read the files.
    let enabled = syntax::finalizer_enabled(
        std::env::var("OD_DELIVERABLE_SYNTAX_FINALIZER")
            .ok()
            .as_deref(),
    );
    if found.valid() && enabled {
        let node = on_path("node").unwrap_or_else(|| PathBuf::from("node"));
        let od_root = input.od_root.clone().unwrap_or_default();
        let mut oracle = syntax::oracle::NodeOracle::new(node, &od_root);
        let mut clock = syntax::SystemClock(std::time::Instant::now());
        let entry = found.linked_page().or(found.entry_file());
        let outcome = syntax::finalize(
            &syntax::FinalizeInput {
                artifact_kind: found.artifact_kind(),
                project_root: &folder,
                entry_file: entry,
                related_paths: &diff.render_dependency_touched_paths,
                process_tree_quiescent: true,
                previous_metrics: None,
            },
            &mut oracle,
            &mut clock,
        );
        work.syntax = outcome.map(|o| o.validation);
    }
    if found.valid()
        && found.linked_page().is_some()
        && found.entry_file() == input.baseline_entry.as_deref()
        && folder == root
        && let Some(entry) = found.entry_file()
        && let Some(mut current) = project_metadata(&db, &ask.project)
        && current.get("kind").and_then(Js::as_str) == Some("prototype")
        && !current.get("entryFile").is_some_and(Js::truthy)
    {
        current.set("entryFile", Js::from(entry));
        if db
            .execute(
                "UPDATE projects SET metadata_json = ?1 WHERE id = ?2",
                [current.stringify(), ask.project.clone()],
            )
            .is_err()
        {
            eprintln!("[deliverable] could not retain verified prototype entry");
        }
    }
    let data = input
        .projects
        .runs()
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_default();
    let blob_root = produced::blob_root(&data);
    let mut ids = projects::new_id;
    let mut clock = projects::now;
    let mut deps = produced::Deps {
        db: &db,
        blob_root: &blob_root,
        quota: produced::Quota::from_env(|key| std::env::var(key).ok()),
        ids: &mut ids,
        now: &mut clock,
    };
    let capture = produced::CaptureInput {
        project_id: &ask.project,
        project_root: &root,
        message_id: &ask.assistant_message,
        run_id: Some(&input.run_id),
        touched_paths: &diff.touched_paths,
        html_version_ids: None,
        max_refs: None,
    };
    let captured = match on_path("ffmpeg") {
        Some(ffmpeg) => {
            let mut extract = produced::ffmpeg_frame_extractor(ffmpeg);
            produced::capture_chat_artifacts_before_success(&mut deps, &capture, &mut extract)
        }
        None => {
            let mut extract = |_: &Path, _: &Path, _: u64| Err("ffmpeg is not on PATH".to_owned());
            produced::capture_chat_artifacts_before_success(&mut deps, &capture, &mut extract)
        }
    };
    if let Err(error) = captured {
        eprintln!("[chat-artifacts] run terminal capture failed {error}");
    }
    let latest: Option<String> = db
        .query_row(
            html_versions::LATEST_USER_MESSAGE_SQL,
            [&ask.conversation],
            |r| r.get(0),
        )
        .ok()
        .flatten();
    let prompt =
        html_versions::latest_run_prompt(latest.as_deref(), Some(&ask.prompt), Some(&ask.message));
    let mut ids = projects::new_id;
    let mut clock = html_versions::date_now;
    match html_versions::snapshot_ai_html_versions_for_run(
        &html_versions::SnapshotInput {
            projects_root: &projects_root,
            project_id: &ask.project,
            project_root: &root,
            touched_paths: &diff.touched_paths,
            prompt: prompt.prompt.as_deref(),
            prompt_source: prompt.prompt_source,
        },
        &mut ids,
        &mut clock,
    ) {
        Ok(snapshots) => {
            let lineage: Vec<(String, String)> = snapshots
                .iter()
                .filter_map(|s| {
                    s.version
                        .get("id")
                        .and_then(Js::as_str)
                        .map(|id| (s.file_name.clone(), id.to_owned()))
                })
                .collect();
            if !lineage.is_empty()
                && let Err(error) = produced::set_message_artifact_html_version_ids(
                    &db,
                    &ask.assistant_message,
                    &lineage,
                )
            {
                eprintln!("[chat-artifacts] html version lineage backfill failed {error}");
            }
        }
        Err(error) => {
            eprintln!("[html-version-snapshot] {}", error.message());
            work.html_failure = Some((error.message(), error.details()));
        }
    }
    work
}

/// OD-B16: `filesystemEmptyAnswerFallbackText(fileNames)`.
fn empty_answer_text(names: &[String]) -> String {
    match names {
        [] => "Wrote project files.".to_owned(),
        [one] => format!("Wrote {one}."),
        [.., last] if names.len() <= 3 => {
            format!("Wrote {} and {last}.", names[..names.len() - 1].join(", "))
        }
        _ => format!(
            "Wrote {}, and {} files total.",
            names[..3].join(", "),
            names.len()
        ),
    }
}

/// OD-B13: the deliverable verdict a status read gives a run that has none yet
/// (routes/runs.ts 3236-3268, `setDeliverableValidation`), kept on the run and in its state.json.
pub(crate) fn settle_deliverable(state: &AppState, run: &LiveRun) {
    let (project, status, count, touched) = {
        let inner = run.lock();
        if !inner.record.deliverable.is_empty() {
            return;
        }
        let count = if inner.finished() {
            inner.record.artifact_count
        } else {
            0.0
        };
        (
            inner.record.project_id.clone(),
            inner.record.status.clone(),
            count,
            inner.record.touched_paths.clone(),
        )
    };
    let Ok(projects) = projects::engine_projects(state) else {
        return;
    };
    let metadata = projects
        .chat()
        .ok()
        .and_then(|db| project_metadata(&db, &project));
    let folder = projects.folder(&project);
    let projects_root = folder.parent().map(Path::to_path_buf).unwrap_or_default();
    let found = deliverable::validate_chat_run_deliverable(&deliverable::ChatRunDeliverableInput {
        projects_root: &projects_root,
        project_id: Some(&project),
        record_metadata: metadata.as_ref(),
        run_project_metadata: None,
        run_status: &status,
        artifact_count: count,
        touched_paths: touched.as_deref(),
    });
    run.lock().record.deliverable = deliverable_pairs(&found);
    run.save();
}

/// The record's deliverable fields (`setDeliverableValidation`), in the daemon's order.
fn deliverable_pairs(found: &deliverable::Deliverable) -> Vec<(String, Js)> {
    let mut pairs = vec![
        ("deliverableValid".to_owned(), Js::from(found.valid())),
        (
            "deliverableValidation".to_owned(),
            Js::from(found.validation().as_str()),
        ),
    ];
    if let Some(entry) = found.entry_file() {
        pairs.push(("deliverableEntryFile".to_owned(), Js::from(entry)));
    }
    if let Some(kind) = found.artifact_kind() {
        pairs.push(("deliverableArtifactKind".to_owned(), Js::from(kind)));
    }
    pairs
}

/// What the agent's output has told us so far.
#[derive(Default)]
struct Seen {
    turn_completed_cleanly: bool,
    truncated: bool,
    todos: Option<Vec<Js>>,
    stream_error: Option<String>,
    stdout_bytes: usize,
    stderr_tail: String,
    /// OD-B18: the last 2000 characters of stdout (`agentStdoutTail`), whether any came
    /// (`childStdoutSeen`), the watchdog's phase notes (`lastAgentEventPhase`,
    /// `lastToolResultChars`), and whether a stream error came before a stop.
    stdout_tail: String,
    stdout_seen: bool,
    /// OD-B18: the session this attempt asked claude to resume.
    resume_session: Option<String>,
    /// OD-B19: the input tokens a continued session last saw (`createPhysicalAgentSessionUsageTracker`
    /// seeded with `nativeSessionContinuePending.lastInputTokens`).
    seed_input_tokens: Option<f64>,
    phase: String,
    tool_result_chars: usize,
    /// OD-B13: this attempt's `usage` events (`createPhysicalAgentSessionUsageTracker`).
    usage: Vec<super::journal::Record>,
    /// OD-B14: the reply filter of an OD Next run (`createOdNextRunProtocol`).
    protocol: Option<od_next_run::Protocol>,
    /// OD-B14: the text the run showed as it streamed (`visibleAssistantText`).
    visible: String,
    /// OD-B14: write tool calls awaiting their result, and the files written (the side-effect
    /// ledger's `writtenFilePaths`).
    pending_writes: Vec<(String, String)>,
    written: Vec<String>,
    /// OD-B14: the agent's tool and artifact events (the empty-answer fallback's file names).
    tool_events: Vec<Js>,
}

impl Job {
    /// `send(event, data)`: fold the event into the assistant's turn, then emit it.
    fn send(&self, pending: &mut Pending, event: &str, data: &Js) -> bool {
        // OD-B18: a second `start` on the message is a retry; the passage the torn-down attempt
        // was writing goes before the new one writes it again (`retireSupersededAttemptProse`).
        if event == "start" && self.run.lock().attempts.started > 1 {
            self.flush(pending);
            if let Ok(mut db) = self.projects.chat() {
                let _ = persist::drop_trailing_deltas(&mut db, &self.ask.assistant_message);
            }
        }
        // OD-B18: an error card carries the attempt's stderr tail (`withFailureStderrTail`).
        let decorated;
        let data = if event == "error"
            && data.is_record()
            && data.get("stderrTail").and_then(Js::as_str).is_none()
        {
            let window = self.run.lock().stderr_window.clone();
            match failure::failure_card_stderr_tail(&window) {
                Some(tail) => {
                    let mut with = data.clone();
                    with.set("stderrTail", Js::from(tail));
                    decorated = with;
                    &decorated
                }
                None => data,
            }
        } else {
            data
        };
        // OD-B22: capture streamed visible reply text up to 32 KiB for post-run memory extraction
        // (server.ts 13494-13504).
        let reply_piece =
            if event == "agent" && data.get("type").and_then(Js::as_str) == Some("text_delta") {
                data.get("delta").and_then(Js::as_str)
            } else if event == "stdout" {
                data.get("chunk").and_then(Js::as_str)
            } else {
                None
            };
        if let Some(piece) = reply_piece
            && !piece.is_empty()
        {
            let mut inner = self.run.lock();
            let inner_ref = &mut *inner;
            super::memory_extract::append_memory_reply(
                &mut inner_ref.memory_reply,
                &mut inner_ref.memory_reply_utf16,
                piece,
            );
        }
        let mut flush_now = false;
        if let Some(stored) = persist::persisted(event, data) {
            flush_now = pending.push(stored);
        }
        self.run.emit(event, data, now(), true);
        flush_now
    }

    fn flush(&self, pending: &mut Pending) {
        let events = pending.take();
        if events.is_empty() {
            return;
        }
        if let Ok(db) = self.projects.chat() {
            let _ = persist::append_batch(&db, &self.ask.assistant_message, &events, now());
        }
    }

    /// The claude CLI's argv (`runtimes/defs/claude.ts` `buildArgs`).
    async fn argv(&self, ctx: &session::Context) -> Vec<String> {
        let help = tokio::time::timeout(
            Duration::from_secs(5),
            tokio::process::Command::new(&self.bin)
                .args(["-p", "--help"])
                .stdin(Stdio::null())
                .kill_on_drop(true)
                .output(),
        )
        .await
        .ok()
        .and_then(Result::ok)
        .map(|out| {
            String::from_utf8_lossy(&out.stdout).into_owned()
                + &String::from_utf8_lossy(&out.stderr)
        })
        .unwrap_or_default();
        let mut args: Vec<String> = [
            "-p",
            "--input-format",
            "stream-json",
            "--output-format",
            "stream-json",
            "--verbose",
        ]
        .map(str::to_owned)
        .to_vec();
        if help.contains("--include-partial-messages") {
            args.push("--include-partial-messages".into());
        }
        if help.contains("--thinking-display") {
            args.extend(["--thinking-display".into(), "summarized".into()]);
        }
        // OD-B17: a claude run with a strategy task forwards its sub-agents' text (`observeNativeChildBehavior`).
        if self.on_od_next() && help.contains("--forward-subagent-text") {
            args.push("--forward-subagent-text".into());
        }
        if let Some(model) = &self.ask.model {
            args.extend(["--model".into(), model.clone()]);
        }
        if let Some(root) = &self.od_root {
            args.push("--add-dir".into());
            for dir in ["skills", "design-systems"] {
                args.push(root.join(dir).to_string_lossy().into_owned());
            }
            // OD-B21 (card A4): the task's projection folder the agent may read.
            if let Some(projection) = self.projection() {
                args.push(projection.access_root.to_string_lossy().into_owned());
            }
        }
        // OD-B13: a resumed session continues by id, a new one is named by the daemon's fresh id.
        match &ctx.resume_session_id {
            Some(id) if ctx.is_resuming => args.extend(["--resume".into(), id.clone()]),
            _ => args.extend(["--session-id".into(), ctx.new_session_id.clone()]),
        }
        args.extend(["--permission-mode".into(), "bypassPermissions".into()]);
        args
    }

    /// OD-B10: the daemon's legacy prompt for this turn (`prompt::compose`), with the run's done
    /// key, the project's files and folders as the files API lists them, and the engine's address.
    ///
    /// OD-B19 (card 2b): a post-tool continue sends `POST_TOOL_RESUME_CONTINUATION_PROMPT` as both
    /// the message and the current prompt (server.ts 13951-13956).
    fn compose(
        &self,
        cwd: &Path,
        key: &str,
        resume: Option<prompt::Resume>,
        continuing: bool,
        legacy: &Legacy,
    ) -> prompt::Composed {
        let entries = |list: Result<Vec<Value>, _>| -> Vec<prompt::Entry> {
            list.map(|v| v.iter().map(prompt::Entry::from_value).collect())
                .unwrap_or_default()
        };
        let files = entries(crate::files::disk::list(cwd, None));
        let folders = entries(crate::files::disk::folders(cwd));
        let cwd = cwd.to_string_lossy();
        // OD-B17 (card 4d): the task list an earlier turn last declared (`previousTurnTaskList`); an
        // OD Next run sends its bundle instead, which carries none.
        let task_list = if self.on_od_next() {
            Vec::new()
        } else {
            self.projects
                .chat()
                .map(|db| {
                    prompt::todo_recall::for_conversation(
                        &db,
                        &self.ask.conversation,
                        &self.ask.assistant_message,
                    )
                })
                .unwrap_or_default()
        };
        let input = prompt::Input {
            locale: self.ask.locale.as_deref(),
            user_instructions: &self.ask.user_instructions,
            daemon_url: self.engine_url.as_deref().unwrap_or_default(),
            tool_token: self.claims_tool_token,
            done_key: key,
            cwd: Some(&cwd),
            files: &files,
            folders: &folders,
            message: if continuing {
                failure::POST_TOOL_RESUME_CONTINUATION_PROMPT
            } else {
                &self.ask.message
            },
            current_prompt: if continuing {
                failure::POST_TOOL_RESUME_CONTINUATION_PROMPT
            } else {
                &self.ask.prompt
            },
            resume,
            task_list: &task_list,
        };
        // OD-B21 (card A4): the references inside the project folder that exist.
        let attachments =
            super::references::safe_project_attachments(Path::new(&*cwd), &self.ask.attachments);
        // OD-B19 (card 3c): the latched intent signals, the personal memory, the connected MCP
        // servers and (card 2b) the request a continuation directive continues.
        // OD-B19: a deck turn's craft references and (A3) the body's `systemPrompt`.
        prompt::compose_turn(
            &input,
            &prompt::Extra {
                signals: legacy.signals,
                memory: legacy.memory.clone(),
                mcp_connected: &legacy.mcp,
                resume_continuation_original_request: legacy.original_request.as_deref(),
                attachments: &attachments,
                comments: &self.ask.comments,
            },
            &prompt::Turn {
                craft: legacy.craft.as_ref(),
                system_prompt: self.ask.system_prompt.as_deref(),
            },
        )
    }

    /// OD-B19 (card 3c, card 2b): what a legacy turn's prompt reads besides its request, in
    /// `startChatRun`'s order: the intent signals latched on the conversation (`latchConversationIntentSignals`,
    /// or detected only under `OD_INTENT_SIGNAL_MODE=legacy`), the personal memory, the external MCP
    /// servers holding a live token, and for a `resumeContinuation` whose session cannot be resumed the
    /// request the stored session was working on (`resolveResumeContinuationSeed`,
    /// `userRequestBeforeAssistantMessage`).
    /// OD-B19: the project `.mcp.json` claude loads, as the daemon writes it before each spawn
    /// (server.ts 14146-14185): the enabled external MCP servers into a managed project's cwd, or a
    /// stale file unlinked when none is enabled. A failed write or unlink is only logged.
    fn project_mcp_json(&self, cwd: &Path) {
        let data = self
            .projects
            .runs()
            .parent()
            .map(Path::to_path_buf)
            .unwrap_or_default();
        let projects_dir = data.join("projects");
        if !prompt::mcp::managed_project_cwd(
            &cwd.to_string_lossy(),
            &projects_dir.to_string_lossy(),
        ) {
            return;
        }
        let Ok(servers) = prompt::mcp::servers(&data, now(), false) else {
            return;
        };
        let target = cwd.join(".mcp.json");
        match prompt::mcp::claude_mcp_json(&servers) {
            Some(text) => {
                let written =
                    std::fs::create_dir_all(cwd).and_then(|()| std::fs::write(&target, text));
                if let Err(e) = written {
                    eprintln!("[mcp-config] failed to write project .mcp.json: {e}");
                }
            }
            None => {
                if let Err(e) = std::fs::remove_file(&target)
                    && e.kind() != std::io::ErrorKind::NotFound
                {
                    eprintln!("[mcp-config] failed to remove stale .mcp.json: {e}");
                }
            }
        }
    }

    fn legacy_inputs(&self, ctx: &session::Context, continuing: bool) -> Legacy {
        if self.on_od_next() {
            return Legacy::default();
        }
        let data = self
            .projects
            .runs()
            .parent()
            .map(Path::to_path_buf)
            .unwrap_or_default();
        let (message, current) = if continuing {
            (
                failure::POST_TOOL_RESUME_CONTINUATION_PROMPT,
                failure::POST_TOOL_RESUME_CONTINUATION_PROMPT,
            )
        } else {
            (self.ask.message.as_str(), self.ask.prompt.as_str())
        };
        let signals = if std::env::var("OD_INTENT_SIGNAL_MODE").as_deref() == Ok("legacy") {
            prompt::intent::detect(&[message, current])
        } else {
            let fresh = prompt::intent::fresh(message, current);
            self.projects
                .chat()
                .ok()
                .and_then(|db| prompt::intent::latch(&db, &self.ask.conversation, fresh).ok())
                .unwrap_or(fresh)
        };
        let memory = prompt::memory::read(&data).unwrap_or_default();
        let mcp = prompt::mcp::servers(&data, now(), false)
            .map(|s| s.connected)
            .unwrap_or_default();
        let can_resume = ctx.is_resuming
            && ctx
                .resume_session_id
                .as_deref()
                .is_some_and(|s| !s.is_empty())
            && ctx.invalidation.is_none();
        let anchor = ctx
            .stored_last_message
            .as_deref()
            .filter(|_| self.ask.resume_continuation && !can_resume)
            .filter(|_| {
                ctx.stored_session_id
                    .as_deref()
                    .is_some_and(|s| !s.is_empty())
            })
            .filter(|m| !m.is_empty());
        let original_request = anchor.and_then(|anchor| {
            let db = self.projects.chat().ok()?;
            user_request_before(&db, &self.ask.conversation, anchor)
        });
        // OD-B19: the craft references the signals request (`resolveCraftRequirements`,
        // `loadCraftSections` from the checkout's craft folder).
        let craft = craft_dir(self.od_root.as_deref()).and_then(|dir| {
            prompt::craft::load(&dir, &prompt::craft::plain_requirements(signals.deck))
        });
        Legacy {
            signals,
            memory,
            mcp,
            original_request,
            craft,
        }
    }

    async fn drive(self) -> Option<Job> {
        // OD-B18 (run card 2): a same-run retry and the resume reseed run the turn again on the
        // same run (`scheduleRetryRestart`), after the policy's backoff.
        loop {
            match self.attempt().await {
                Step::Done(next) => return next.map(|job| *job),
                Step::Again(delay) => {
                    if !self.backoff(delay).await {
                        return None;
                    }
                }
            }
        }
    }

    /// OD-B18: the retry's backoff, cancel-aware: a stop while the run waits ends it `canceled`
    /// (`cancel` with no child, runs.ts 2497-2510). False when the run ended so.
    async fn backoff(&self, delay: u64) -> bool {
        let until = tokio::time::Instant::now() + Duration::from_millis(delay);
        loop {
            if self.run.lock().cancel_requested {
                self.end_queued_cancel().await;
                return false;
            }
            let left = until.saturating_duration_since(tokio::time::Instant::now());
            if left.is_zero() {
                return true;
            }
            tokio::time::sleep(left.min(Duration::from_millis(25))).await;
        }
    }

    /// One attempt (`startChatRun`): the session, the start, the prompt, the agent, its close.
    async fn attempt(&self) -> Step {
        let first_attempt = {
            let mut inner = self.run.lock();
            inner.stderr_window.clear();
            inner.memory_reply.clear();
            inner.memory_reply_utf16 = 0;
            inner.attempts.started += 1;
            inner.attempts.started == 1
        };
        // OD-B22: pre-prompt heuristic + form profile extraction (`extractFromMessage`,
        // server.ts 11843-11855). Awaited on the first attempt so legacy prompt composition reads
        // any facts extracted from this message; best-effort (never blocks the run).
        if first_attempt && !prompt::js_trim(&self.ask.message).is_empty() {
            let data = self.engine_data();
            let msg = self.ask.message.clone();
            let _ = tokio::task::spawn_blocking(move || {
                super::memory_extract::extract_from_message(&data, &msg);
            })
            .await;
        }
        let cwd = self.projects.folder(&self.ask.project);
        let _ = std::fs::create_dir_all(&cwd);
        let cwd_text = cwd.to_string_lossy().into_owned();
        // OD-B21 (card A4): an OD Next run (initial or production continuation) reads its task's
        // frozen inputs from a read-only copy (`createOdNextRunInputProjection`), removed when the
        // run finishes or its task drops. Any tamper or projection failure fails the run before
        // spawning Claude (server.ts 11906-11931).
        let mut projection_guard = None;
        if let Some((task_id, sha)) = self.projection_target() {
            if let Ok(db) = self.projects.chat()
                && let Ok(persisted) = super::task_inputs::manifest_sha256(&db, task_id)
                && persisted != sha
            {
                return self
                    .fail_before_spawn(
                        "OD_NEXT_INPUT_SNAPSHOT_TAMPERED",
                        "OD Next Run input descriptor no longer matches the persisted task identity.",
                    )
                    .await;
            }
            match super::task_inputs::Projection::create(
                &self.engine_data(),
                task_id,
                sha,
                &self.run_id(),
            ) {
                Ok(projection) => {
                    projection_guard = Some(super::task_inputs::ProjectionGuard::new(projection));
                }
                Err(error) => {
                    return self.fail_before_spawn(error.code, &error.message).await;
                }
            }
        }
        // OD-B13: `resolveAgentResumeContext`: continue the conversation's claude session when
        // the model, the folder and the latest finished turn still match it.
        let ctx = self
            .projects
            .chat()
            .ok()
            .and_then(|db| {
                session::resolve(
                    &db,
                    &self.ask.conversation,
                    self.ask.model.as_deref(),
                    &cwd_text,
                    &self.ask.assistant_message,
                    projects::new_id(),
                )
                .ok()
            })
            .unwrap_or_else(|| session::Context {
                stored_session_id: None,
                resume_session_id: None,
                new_session_id: projects::new_id(),
                is_resuming: false,
                stored_stable_hash: None,
                stored_sections: None,
                invalidation: None,
                stored_last_message: None,
            });
        // OD-B19 (card 2b): a post-tool continue resumes the exact session the interrupted attempt
        // drove, with its stable prompt hash (`forceInternalResume`, server.ts 12812-12834).
        let continuing = self.run.lock().attempts.continue_pending.take();
        let ctx = match &continuing {
            Some(p) => session::Context {
                stored_session_id: Some(p.session.clone()),
                resume_session_id: Some(p.session.clone()),
                is_resuming: true,
                stored_stable_hash: Some(p.stable_hash.clone()),
                stored_sections: session::parse_sections(Some(&p.sections)),
                invalidation: None,
                ..ctx
            },
            None => ctx,
        };
        let session = if ctx.is_resuming {
            ctx.resume_session_id.clone().unwrap_or_default()
        } else {
            ctx.new_session_id.clone()
        };
        let mut pending = Pending::default();
        // OD-B14: an OD Next run's pipeline frames, devloop rows and staged device shells first.
        // OD-B18: once per run; a retry's attempt does not plan again (the daemon makes them at
        // the create, before the first attempt).
        if let Some(created) = &self.od_next
            && self.run.lock().attempts.started == 1
        {
            self.before_od_next(created, &cwd);
        }
        // OD-B15: a production run latches the intent signals its own text names onto the
        // conversation (`latchConversationIntentSignals`), then says whether it resumes the session or
        // starts it cold.
        if self.production.is_some()
            && let Ok(db) = self.projects.chat()
        {
            let _ = latch_production_signals(&db, &self.ask.conversation);
        }
        if let Some(p) = &self.production {
            let (transport, text) = if ctx.is_resuming {
                ("resume", &p.turn)
            } else {
                ("cold_start", &p.cold)
            };
            self.send(
                &mut pending,
                "diagnostic",
                &Js::obj()
                    .with("type", "strategy_production_transport")
                    .with("transport", transport)
                    .with("sourceRunId", p.source_run.as_str())
                    .with("promptSha256", prompt::od_next::sha256_hex(text).as_str()),
            );
        }
        self.send(
            &mut pending,
            "diagnostic",
            &session::diagnostic(session::initial_recovery(&ctx, now())),
        );
        let argv = self.argv(&ctx).await;
        {
            let mut inner = self.run.lock();
            inner.record.status = "running".into();
            inner.record.updated_at = now();
        }
        let start = Js::obj()
            .with("runId", self.run.lock().record.id.as_str())
            .with("agentId", "claude")
            .with("bin", "claude")
            .with("streamFormat", "claude-stream-json")
            .with("projectId", self.ask.project.as_str())
            .with("cwd", cwd.to_string_lossy().into_owned())
            .with("model", self.ask.model.clone())
            .with("reasoning", Js::Null)
            .with("serviceTier", Js::Null)
            .with("toolTokenExpiresAt", Js::Null);
        let start = self.with_task(start, Some(od_next_run::Phase::Start), "running");
        self.send(&mut pending, "start", &start);
        let key = match (&self.od_next, &self.production) {
            (Some(created), _) => created.minted.done_key.clone(),
            (None, Some(p)) => p.done_key.clone(),
            (None, None) => done_key(),
        };
        let resume = ctx.is_resuming.then(|| prompt::Resume {
            stored_hash: ctx.stored_stable_hash.clone(),
        });
        let legacy = self.legacy_inputs(&ctx, continuing.is_some());
        let mut composed = self.compose(&cwd, &key, resume, continuing.is_some(), &legacy);
        // OD-B14/OD-B15: an OD Next run sends its exact final text (the bundle, a resumed delta, the
        // production turn or the cold production bundle) and keeps its records.
        let od_sections = self.od_final_text(&key, &ctx).map(|od| {
            composed.prompt = od.prompt;
            composed.telemetry = od.telemetry;
            composed.cache = od.cache;
            composed.stable_hash = od.stable_hash;
            od.stable_sections
        });
        self.discovery_policy(&composed.prompt);
        self.send(
            &mut pending,
            "agent",
            &Js::obj().with("type", "done_key").with("key", key.as_str()),
        );
        // OD-B13: the stable sections the session is seeded with, and the ones that moved.
        let data = self
            .projects
            .runs()
            .parent()
            .map(Path::to_path_buf)
            .unwrap_or_default();
        let tool = prompt::runtime_tool_prompt(
            self.engine_url.as_deref().unwrap_or_default(),
            self.claims_tool_token,
        );
        let sections = session::sections(&session::SectionInputs {
            memory_hooks: session::memory_hooks(&data),
            memory_body: &legacy.memory.body,
            signals: [
                legacy.signals.deck,
                legacy.signals.media,
                legacy.signals.platform,
            ],
            user_instructions: &self.ask.user_instructions,
            locale: self.ask.locale.as_deref(),
            runtime_tool_prompt: &tool,
            craft: legacy.craft.as_ref(),
            client_system_prompt: self.ask.system_prompt.as_deref(),
        });
        if composed.cache.get("missReason").and_then(Js::as_str) == Some("stable-prompt-changed") {
            composed.cache.set(
                "changedSections",
                session::changed_sections(ctx.stored_sections.as_deref(), &sections),
            );
        }
        {
            let mut inner = self.run.lock();
            inner.record.prompt_telemetry = Some(composed.telemetry.clone());
            inner.record.prompt_cache = Some(composed.cache.clone());
        }
        // OD-B18: kept on disk now, as the daemon's state is by the time the agent runs, so a
        // restart that cuts the run off still finds the prompt's record.
        self.run.save();
        // OD-B13: the project's artifact files before the agent runs (server.ts 12341-12357), so
        // the end of the run can tell what it wrote.
        let run_start_ms = now();
        let run_id = self.run.lock().record.id.clone();
        let root = cwd_text.clone();
        let before =
            tokio::task::spawn_blocking(move || artifact_fs::snapshot_project_artifacts(&root))
                .await
                .ok();
        let baseline_entry = before.and_then(|before| {
            let entry = artifact_fs::infer_baseline_html_entry(&cwd_text, before.keys());
            if let Ok(mut all) = baselines().lock() {
                all.remember(&run_id, &cwd_text, before);
            }
            entry
        });
        let turn = Turn {
            session,
            resumed: ctx.is_resuming,
            stable_hash: composed.stable_hash.clone(),
            sections: od_sections.unwrap_or_else(|| session::sections_json(&sections)),
            cwd: cwd_text,
            run_start_ms,
            baseline_entry,
        };
        self.project_mcp_json(&cwd);
        let mut command = tokio::process::Command::new(&self.bin);
        command
            .args(&argv)
            .current_dir(&cwd)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .envs(self.env(&cwd))
            .kill_on_drop(false);
        #[cfg(unix)]
        command.process_group(0);
        for key in std::env::vars()
            .map(|(k, _)| k)
            .filter(|k| k.eq_ignore_ascii_case("OD_API_TOKEN"))
        {
            command.env_remove(key);
        }
        let mut seen = Seen {
            protocol: self.on_od_next().then(|| od_next_run::Protocol::new(&key)),
            resume_session: turn.resumed.then(|| turn.session.clone()),
            seed_input_tokens: continuing.as_ref().and_then(|p| p.input_tokens),
            phase: "spawn pending".to_owned(),
            ..Seen::default()
        };
        let outcome = match command.spawn() {
            Ok(child) => {
                self.pump(child, &composed.prompt, &mut pending, &mut seen)
                    .await
            }
            Err(error) => {
                // OD-B18: `spawn failed: …`, then the run ends `failed` with no retry decision
                // (server.ts 15501-15514).
                let message = format!("spawn failed: {error}");
                self.send(
                    &mut pending,
                    "error",
                    &failure::sse_error_payload("AGENT_EXECUTION_FAILED", &message, &Js::obj()),
                );
                Outcome {
                    code: Some(1.0),
                    signal: None,
                    watchdog: false,
                    spawn_failed: true,
                }
            }
        };
        self.finish(&mut pending, &mut seen, outcome, &turn, projection_guard)
            .await
    }

    /// Fail an attempt before spawning the agent (`failRun` in server.ts 11722-11725).
    async fn fail_before_spawn(&self, code: &str, message: &str) -> Step {
        let mut pending = Pending::default();
        let mut seen = Seen::default();
        {
            let mut inner = self.run.lock();
            inner.record.error = Some(message.to_owned());
            inner.record.error_code = Some(code.to_owned());
        }
        self.send(
            &mut pending,
            "error",
            &failure::sse_error_payload(code, message, &Js::obj()),
        );
        self.flush(&mut pending);
        let work = EndWork::default();
        if self.on_od_next() {
            let _ = self.settle_task("failed", &work, &seen, None, &mut pending);
            self.release_reply(&mut pending, &mut seen);
        }
        self.conclude(&mut pending, &mut seen, "failed", Some(1.0), None, &work)
            .await;
        Step::Done(None)
    }

    /// The agent's environment additions (`createAgentRuntimeEnv`, `spawnEnvForAgent`).
    /// OD-B21: the engine's data folder.
    fn engine_data(&self) -> PathBuf {
        self.projects
            .runs()
            .parent()
            .map(Path::to_path_buf)
            .unwrap_or_default()
    }

    /// OD-B21: the `(task_execution_id, manifest_sha256)` pair for any OD Next run (request turn
    /// or automatic production continuation).
    fn projection_target(&self) -> Option<(&str, &str)> {
        if let Some(created) = &self.od_next {
            Some((
                created.minted.task_execution_id.as_str(),
                created.manifest_sha256.as_str(),
            ))
        } else if let Some(prod) = &self.production {
            Some((
                prod.task_execution_id.as_str(),
                prod.manifest_sha256.as_str(),
            ))
        } else {
            None
        }
    }

    /// OD-B21 (card A4): an OD Next run's projection of its task inputs
    /// (`<data>/od-next-run-inputs/<task>/<run>`).
    fn projection(&self) -> Option<super::task_inputs::Projection> {
        let (task_id, _) = self.projection_target()?;
        let access_root = self.engine_data().join("od-next-run-inputs").join(task_id);
        Some(super::task_inputs::Projection {
            dir: access_root.join(self.run_id()),
            access_root,
        })
    }

    fn env(&self, cwd: &Path) -> Vec<(String, String)> {
        let data = self.engine_data();
        let mut env = vec![
            (
                "OD_DATA_DIR".to_owned(),
                data.to_string_lossy().into_owned(),
            ),
            ("OD_PROJECT_ID".to_owned(), self.ask.project.clone()),
            (
                "OD_PROJECT_DIR".to_owned(),
                cwd.to_string_lossy().into_owned(),
            ),
            ("OD_WORKSPACE_ID".to_owned(), String::new()),
            ("OD_WORKSPACE_MEMBER_ID".to_owned(), String::new()),
        ];
        if let Some(url) = &self.engine_url
            && !url.trim().is_empty()
        {
            env.push(("OD_DAEMON_URL".into(), url.clone()));
        }
        if let Some(node) = on_path("node") {
            env.push(("OD_NODE_BIN".into(), node.to_string_lossy().into_owned()));
        }
        if let Some(root) = &self.od_root {
            let cli = root.join("apps").join("daemon").join("dist").join("cli.js");
            if cli.is_file() {
                env.push(("OD_BIN".into(), cli.to_string_lossy().into_owned()));
            }
        }
        if std::env::var_os("CLAUDE_CODE_ENABLE_TODO_TOOLS").is_none() {
            env.push(("CLAUDE_CODE_ENABLE_TODO_TOOLS".into(), "1".into()));
        }
        // OD-B21 (card A4): where the run's task-input references resolve.
        if let Some(projection) = self.projection() {
            env.push((
                "OD_TASK_INPUT_DIR".into(),
                projection.dir.to_string_lossy().into_owned(),
            ));
        }
        env
    }

    /// Feed the agent its prompt, read its output until it exits; the exit code and signal.
    async fn pump(
        &self,
        mut child: tokio::process::Child,
        prompt: &str,
        pending: &mut Pending,
        seen: &mut Seen,
    ) -> Outcome {
        if let Some(pid) = child.id().and_then(|p| i32::try_from(p).ok()) {
            self.run.lock().child_group = Some(pid);
        }
        let frame = Js::obj().with("type", "user").with(
            "message",
            Js::obj().with("role", "user").with(
                "content",
                Js::Arr(vec![Js::obj().with("type", "text").with("text", prompt)]),
            ),
        );
        // OD-B13: stdin stays open for steering until a clean turn end closes it.
        {
            let mut stdin = child.stdin.take();
            if let Some(input) = stdin.as_mut() {
                let line = frame.stringify() + "\n";
                if input.write_all(line.as_bytes()).await.is_err() {
                    stdin = None;
                }
            }
            *self.run.stdin.lock().await = stdin;
        }
        let mut stdout = child.stdout.take();
        let mut stderr = child.stderr.take();
        // OD-B17 (card 4e-2): a claude run with a strategy task observes its sub-agents
        // (`observeClaudeNativeChildBehavior`).
        let mut parser = ClaudeStream::new(Options {
            suppress_html_artifacts_after_file_write: true,
            observe_children: self.on_od_next(),
        });
        let mut out_buf = vec![0_u8; 64 * 1024];
        let mut err_buf = vec![0_u8; 8 * 1024];
        // OD-B18: stderr is read as UTF-8 text across chunks (`setEncoding('utf8')`).
        let mut err_bytes: Vec<u8> = Vec::new();
        let mut deadline: Option<tokio::time::Instant> = None;
        // OD-B18 (run card 2): the inactivity watchdog (`noteAgentActivity`), armed at the spawn and
        // pushed back by every stdout and stderr chunk.
        let inactivity = inactivity_timeout_ms();
        let arm = || {
            (inactivity > 0)
                .then(|| tokio::time::Instant::now() + Duration::from_millis(inactivity))
        };
        let mut stall = arm();
        loop {
            if stdout.is_none() && stderr.is_none() {
                break;
            }
            let timer = deadline;
            let stall_at = stall;
            tokio::select! {
                read = async { stdout.as_mut().expect("open").read(&mut out_buf).await }, if stdout.is_some() => {
                    match read {
                        Ok(n) if n > 0 => {
                            seen.stdout_bytes += n;
                            seen.stdout_seen = true;
                            stall = arm();
                            push_tail(&mut seen.stdout_tail, &String::from_utf8_lossy(&out_buf[..n]), 2000);
                            let events = parser.feed(&out_buf[..n], now());
                            self.handle(events, pending, seen, &mut deadline).await;
                        }
                        _ => stdout = None,
                    }
                }
                read = async { stderr.as_mut().expect("open").read(&mut err_buf).await }, if stderr.is_some() => {
                    match read {
                        Ok(n) if n > 0 => {
                            stall = arm();
                            err_bytes.extend_from_slice(&err_buf[..n]);
                            let text = take_utf8(&mut err_bytes);
                            if !text.is_empty() {
                                self.stderr_chunk(pending, seen, &text);
                            }
                        }
                        _ => stderr = None,
                    }
                }
                () = async { tokio::time::sleep_until(timer.expect("set")).await }, if timer.is_some() => {
                    deadline = None;
                    self.flush(pending);
                }
                () = async { tokio::time::sleep_until(stall_at.expect("set")).await }, if stall_at.is_some() => {
                    // `failForInactivity`: the stall error, then the verdict; the agent is signalled
                    // after it (TERM now, TERM again after the grace, KILL after twice the grace).
                    self.stall(pending, seen, inactivity);
                    drop(self.run.stdin.lock().await.take());
                    let group = self.run.lock().child_group;
                    let grace = kill_grace_ms();
                    // OD-B19: an OD Next run's sub-agent evidence closes when the stopped agent's
                    // stream ends, after the run has ended: the daemon keeps the facts and the
                    // coverage on the message only, and drops them for an attempt it retries
                    // (`publishRuntimeChildEvidenceCoverage`, `tearDownAttemptForRetry`).
                    let late = self.late_child_evidence(&mut parser);
                    let attempt = self.run.lock().attempts.started;
                    let (run, projects, message) = (
                        self.run.clone(),
                        self.projects.clone(),
                        self.ask.assistant_message.clone(),
                    );
                    tokio::spawn(async move {
                        if let Some(group) = group {
                            signal_group(group, "TERM");
                        }
                        tokio::time::sleep(Duration::from_millis(grace)).await;
                        if let Some(group) = group {
                            signal_group(group, "TERM");
                        }
                        tokio::time::sleep(Duration::from_millis(grace)).await;
                        if let Some(group) = group {
                            signal_group(group, "KILL");
                        }
                        let _ = child.wait().await;
                        keep_late_events(&run, &projects, &message, attempt, &late).await;
                    });
                    return Outcome {
                        code: Some(1.0),
                        signal: None,
                        watchdog: true,
                        spawn_failed: false,
                    };
                }
            }
        }
        if !err_bytes.is_empty() {
            let text = String::from_utf8_lossy(&err_bytes).into_owned();
            self.stderr_chunk(pending, seen, &text);
        }
        let status = child.wait().await.ok();
        let events = parser.flush(now());
        self.handle(events, pending, seen, &mut deadline).await;
        drop(self.run.stdin.lock().await.take());
        let code = status.and_then(|s| s.code()).map(f64::from);
        #[cfg(unix)]
        let signal = {
            use std::os::unix::process::ExitStatusExt as _;
            status.and_then(|s| s.signal()).map(signal_name)
        };
        #[cfg(not(unix))]
        let signal = None;
        // OD-B14, OD-B17 (card 4e-2): an OD Next claude run closes its sub-agents' evidence
        // (`finishOpenChildEvidence`: the facts of those still open) and reports the coverage.
        let trigger = self.run.lock().record.terminal_trigger.clone();
        let termination = if self.run.lock().cancel_requested {
            Termination::Canceled
        } else if matches!(
            trigger.as_deref(),
            Some("first_output_deadline" | "inactivity_watchdog")
        ) {
            // OD-B18: a watchdog stop closes the open sub-agents as timed out.
            Termination::Timeout
        } else if code == Some(0.0) && signal.is_none() && seen.stream_error.is_none() {
            Termination::Complete
        } else {
            Termination::StreamIncomplete
        };
        let (facts, coverage) = parser.finish_children(termination, now());
        self.handle(facts, pending, seen, &mut deadline).await;
        if let Some(coverage) = coverage {
            self.send(
                pending,
                "agent",
                &Js::obj()
                    .with("type", "diagnostic")
                    .with("name", "child_evidence_coverage_v1")
                    .with("coverage", coverage),
            );
        }
        Outcome {
            code,
            signal,
            watchdog: false,
            spawn_failed: false,
        }
    }

    /// OD-B19: what an OD Next run's stream would still say about its sub-agents when a watchdog
    /// stop ends it (`finishOpenChildEvidence` with `timeout`), as the message keeps it.
    fn late_child_evidence(&self, parser: &mut ClaudeStream) -> Vec<Js> {
        if !self.on_od_next() {
            return Vec::new();
        }
        let (facts, coverage) = parser.finish_children(Termination::Timeout, now());
        let coverage = coverage.map(|c| {
            Js::obj()
                .with("type", "diagnostic")
                .with("name", "child_evidence_coverage_v1")
                .with("coverage", c)
        });
        facts
            .iter()
            .chain(coverage.iter())
            .filter_map(|ev| persist::persisted("agent", ev))
            .collect()
    }

    /// The claude callback of `startChatRun` and `emitAgentEvent` for each parsed event.
    async fn handle(
        &self,
        events: Vec<Js>,
        pending: &mut Pending,
        seen: &mut Seen,
        deadline: &mut Option<tokio::time::Instant>,
    ) {
        for mut ev in events {
            let ty = ev
                .get("type")
                .and_then(Js::as_str)
                .unwrap_or_default()
                .to_owned();
            // OD-B17: the sub-agent evidence facts go out as they are (`sendAgentEvent`), not through
            // the claude callback.
            if ty == "diagnostic" {
                if self.send(pending, "agent", &ev) {
                    *deadline = None;
                    self.flush(pending);
                } else if deadline.is_none() && !pending.is_empty() {
                    *deadline = Some(
                        tokio::time::Instant::now() + Duration::from_millis(persist::FLUSH_MS),
                    );
                }
                continue;
            }
            if ty == "error" {
                if self.run.lock().cancel_requested || seen.stream_error.is_some() {
                    continue;
                }
                // OD-B18: an error frame on a refused `--resume` is held back, so the close
                // handler's reseed stays invisible (`agent_resume_failed_suppressed`).
                let reseeded = self.run.lock().attempts.reseeded;
                if let Some(session) = seen.resume_session.clone()
                    && !reseeded
                    && resume_refused(seen, &session)
                {
                    self.run.emit(
                        "diagnostic",
                        &Js::obj()
                            .with("type", "agent_resume_failed_suppressed")
                            .with("agent_id", "claude")
                            .with("reason", "resume_failed")
                            .with("previous_session_id", session.as_str()),
                        now(),
                        true,
                    );
                    continue;
                }
                self.stream_error(pending, seen, &ev);
                continue;
            }
            // OD-B18: what the watchdog's message names (`summarizeAgentEventForInactivity`).
            seen.phase = phase_of(&ev, &mut seen.tool_result_chars);
            // OD-B14: an OD Next run's text goes through the reply filter; what it holds is not sent.
            if ty == "text_delta" {
                if let Some(protocol) = seen.protocol.as_mut()
                    && let Some(delta) = ev.get("delta").and_then(Js::as_str).map(str::to_owned)
                {
                    let shown = protocol.push(&delta);
                    if shown.is_empty() {
                        continue;
                    }
                    ev.set("delta", Js::Str(shown));
                }
                if let Some(delta) = ev.get("delta").and_then(Js::as_str) {
                    seen.visible.push_str(delta);
                }
            }
            if self.on_od_next() {
                self.observe_writes(&ev, &ty, seen);
            } else if ty == "tool_use" || ty == "artifact" {
                // OD-B16 (card 4e): the written file names of a legacy run's empty answer.
                seen.tool_events.push(ev.clone());
            }
            stamp_tool_timing(&mut ev, now());
            if ty == "usage" {
                #[allow(clippy::cast_precision_loss)] // Counts stay far below 2^53.
                let id = seen.usage.len() as f64 + 1.0;
                seen.usage.push(super::journal::Record {
                    id,
                    event: "agent".into(),
                    data: ev.to_value(),
                    raw: None,
                    timestamp: Some(now()),
                });
            }
            if ty == "tool_use" && is_todo_write(ev.get("name").and_then(Js::as_str)) {
                let input = ev.get("input");
                let todos = input
                    .and_then(|i| i.get("todos").or_else(|| i.get("plan")))
                    .and_then(Js::as_array)
                    .cloned();
                if todos.is_some() {
                    seen.todos = todos;
                }
            }
            let stop = ev.get("stopReason").and_then(Js::as_str).map(str::to_owned);
            if (ty == "turn_end" || ty == "usage")
                && matches!(stop.as_deref(), Some("max_tokens" | "max_output_tokens"))
            {
                seen.truncated = true;
            }
            if self.send(pending, "agent", &ev) {
                *deadline = None;
                self.flush(pending);
            } else if deadline.is_none() && !pending.is_empty() {
                *deadline =
                    Some(tokio::time::Instant::now() + Duration::from_millis(persist::FLUSH_MS));
            }
            // applyClaudeStreamJsonRunBookkeeping: a clean end of the turn closes stdin.
            if (ty == "turn_end" || ty == "usage") && stop.as_deref() != Some("tool_use") {
                let is_error = ev.get("isError").is_some_and(Js::truthy);
                if !is_error {
                    seen.turn_completed_cleanly = true;
                }
                let open = self.run.stdin.lock().await.take();
                if let Some(mut input) = open {
                    let _ = input.shutdown().await;
                }
            }
        }
    }

    /// OD-B22: fire-and-forget post-run memory extraction (`child.on('close')`, server.ts 15538).
    fn trigger_post_run_memory(&self) {
        let assistant_message = self.run.lock().memory_reply.clone();
        super::memory_extract::spawn_post_run(super::memory_extract::PostRunInput {
            data: self.engine_data(),
            bin: self.bin.clone(),
            od_root: self.od_root.clone(),
            chat_model: self.ask.model.clone(),
            conversation_id: self.ask.conversation.clone(),
            user_message: self.ask.message.clone(),
            assistant_message,
            comments: self.ask.comments.clone(),
        });
    }

    /// The child closed, or the watchdog gave up on it: the close handler (server.ts 16979-17420)
    /// up to its verdict, the end of the run on disk, then `finishWithRetryDecision` (13787-14101).
    async fn finish(
        &self,
        pending: &mut Pending,
        seen: &mut Seen,
        outcome: Outcome,
        turn: &Turn,
        mut projection_guard: Option<super::task_inputs::ProjectionGuard>,
    ) -> Step {
        // OD-B21 (card A4): `cleanupOdNextRunInputProjection` as the run finishes.
        if let Some(guard) = projection_guard.as_mut() {
            guard.cleanup();
        }
        let Outcome {
            code,
            signal,
            watchdog,
            spawn_failed,
        } = outcome;
        let canceled = self.run.lock().cancel_requested;
        let close = if spawn_failed {
            // A spawn that throws ends the run with no close diagnostic and no retry decision.
            Close::new("failed", code, signal).direct()
        } else if watchdog {
            // `failForInactivity` sent its error; the verdict is `failed` with code 1.
            Close::new("failed", Some(1.0), None).without_sidecars()
        } else if let Some(step) = self.reseed(pending, seen, canceled, code, signal.as_deref()) {
            match step {
                Reseed::Again => {
                    self.trigger_post_run_memory();
                    return Step::Again(0);
                }
                Reseed::Fail(close) => close,
            }
        } else if seen.stream_error.is_some() {
            // A stream error seen before any stop (17184-17187); code 0 becomes 1.
            let code = if code == Some(0.0) {
                Some(1.0)
            } else {
                code.or(Some(1.0))
            };
            Close::new("failed", code, signal)
                .rpc("stream_error")
                .without_sidecars()
        } else if let Some(close) =
            self.auth_or_empty(pending, seen, canceled, code, signal.as_deref())
        {
            close
        } else {
            // `classifyChatRunCloseStatus` (chat-run-lifecycle.ts 67-101).
            let effects = self.run.lock().ledger.side_effects();
            let produced = effects.artifact_write_seen || effects.live_artifact_seen;
            let status = if canceled {
                "canceled"
            } else if code == Some(0.0)
                || (code.is_some_and(|c| c != 0.0) && produced)
                || seen.turn_completed_cleanly
            {
                "succeeded"
            } else {
                "failed"
            };
            if status == "failed" {
                self.close_error(pending, seen, code, signal.as_deref(), &turn.cwd);
            }
            Close::new(status, code, signal)
        };
        let status = close.status;
        // OD-B14: success releases the reply the filter still holds before anything else.
        let mut reply = None;
        if status == "succeeded" {
            reply = self.release_reply(pending, seen);
        }
        if !spawn_failed {
            self.trigger_post_run_memory();
        }
        // OD-B13: the end of the run on disk: sidecars, the artifact outcome, and on success the
        // produced files, chat artifact rows and AI versions (`end_of_run`).
        let od_next_discovery = self.on_od_next().then(|| {
            let inner = self.run.lock();
            inner
                .record
                .strategy_rollout_decision
                .get("taskType")
                .and_then(Js::as_str)
                == Some("discovery")
        });
        let end_input = EndInput {
            projects: self.projects.clone(),
            ask: self.ask.clone(),
            run_id: self.run.lock().record.id.clone(),
            cwd: turn.cwd.clone(),
            run_start_ms: turn.run_start_ms,
            baseline_entry: turn.baseline_entry.clone(),
            succeeded: status == "succeeded",
            sidecars: close.sidecars,
            od_root: self.od_root.clone(),
            od_next_discovery,
        };
        let work = tokio::task::spawn_blocking(move || end_of_run(&end_input))
            .await
            .unwrap_or_default();
        // OD-B14: the write evidence of an OD Next run, from the diff or else the tool stream.
        if self.on_od_next() {
            self.finish_evidence(&work, seen);
        }
        // OD-B16: the syntax check's verdict on the run, persisted, then its diagnostic.
        if let Some(validation) = &work.syntax {
            {
                let mut inner = self.run.lock();
                if let Some(repair) = validation.get("repairState") {
                    inner.record.deliverable_syntax_repair = Some(repair.clone());
                }
                inner.record.deliverable_syntax_validation = Some(validation.clone());
            }
            self.run.save();
            self.send(pending, "diagnostic", &syntax::diagnostic_event(validation));
        }
        if let Some((message, details)) = &work.html_failure {
            self.send(
                pending,
                "agent",
                &Js::obj()
                    .with("type", "diagnostic")
                    .with("name", "html_version_snapshot_failed")
                    .with("source", "daemon-run-finalize")
                    .with("code", html_versions::HTML_VERSION_SNAPSHOT_FAILED)
                    .with("message", message.as_str())
                    .with("details", details.clone()),
            );
        }
        if status == "succeeded" {
            // OD-B13: `persistDeliveredAgentSessionState`: the session the next turn resumes.
            self.save_session(seen, turn);
            self.send(
                pending,
                "diagnostic",
                &session::diagnostic(session::captured_recovery(
                    &turn.session,
                    turn.resumed,
                    now(),
                )),
            );
        }
        self.decide(pending, seen, turn, close, &work, reply).await
    }

    /// OD-B13: the conversation's agent session row after a delivered (or resumable) turn.
    /// The input tokens this attempt's session saw (`observedInputTokensForSession`).
    fn session_tokens(seen: &Seen) -> Option<f64> {
        let tokens = super::usage::scan(&seen.usage, None);
        tokens
            .get("input_tokens_effective")
            .and_then(Value::as_f64)
            .or_else(|| tokens.get("input_tokens").and_then(Value::as_f64))
            .or(seen.seed_input_tokens)
    }

    fn save_session(&self, seen: &Seen, turn: &Turn) {
        let tokens = Self::session_tokens(seen);
        if let Ok(db) = self.projects.chat() {
            let known: bool = db
                .query_row(
                    "SELECT COUNT(*) > 0 FROM conversations WHERE id = ?1",
                    [&self.ask.conversation],
                    |r| r.get(0),
                )
                .unwrap_or(false);
            if known {
                let _ = session::upsert(
                    &db,
                    &self.ask.conversation,
                    &turn.session,
                    &turn.stable_hash,
                    &turn.sections,
                    self.ask.model.as_deref(),
                    &turn.cwd,
                    &self.ask.assistant_message,
                    tokens,
                    now(),
                );
            }
        }
    }

    /// OD-B18 (card item 4): a refused `--resume` (17109-17178). The stale session row is
    /// cleared and the turn runs once more with a fresh session and the full prompt; a second
    /// refusal in one run ends it. An OD Next run that cannot prove a safe cold restart ends
    /// `AGENT_SESSION_RESUME_FAILED`.
    fn reseed(
        &self,
        pending: &mut Pending,
        seen: &Seen,
        canceled: bool,
        code: Option<f64>,
        signal: Option<&str>,
    ) -> Option<Reseed> {
        if canceled {
            return None;
        }
        let session = seen.resume_session.clone()?;
        let policy = failure::resolve_agent_resume_failure_policy(
            &Js::obj()
                .with("agentId", "claude")
                .with("stderr", seen.stderr_tail.as_str())
                .with("stdout", seen.stdout_tail.as_str())
                .with("isResuming", true)
                .with("resumeSessionId", session.as_str()),
        );
        if !policy
            .get("autoReseedFullTranscript")
            .is_some_and(Js::truthy)
        {
            return None;
        }
        let signal = signal.map(str::to_owned);
        let code = code.or(Some(1.0));
        if self.on_od_next() {
            let effects = self.run.lock().ledger.side_effects();
            let quiet = !effects.tool_call_seen
                && !effects.artifact_write_seen
                && !effects.live_artifact_seen
                && !effects.user_visible_output_seen;
            // `(!isOdNextInitialRun && !safeColdProduction) || side effects`: a task's first run
            // (`self.od_next`) reseeds when quiet; a later run only as a quiet cold production.
            let initial = self.od_next.is_some();
            let safe_cold_production = self.production.is_some() && quiet;
            if (!initial && !safe_cold_production) || !quiet {
                self.send(
                    pending,
                    "error",
                    &failure::sse_error_payload(
                        "AGENT_SESSION_RESUME_FAILED",
                        "The OD Next native session is unavailable and a safe cold restart cannot be proven.",
                        &Js::obj().with("retryable", false),
                    ),
                );
                return Some(Reseed::Fail(
                    Close::new("failed", code, signal).without_sidecars(),
                ));
            }
        }
        if let Ok(db) = self.projects.chat() {
            let _ = session::clear(&db, &self.ask.conversation);
        }
        let first = {
            let mut inner = self.run.lock();
            let first = !inner.attempts.reseeded;
            inner.attempts.reseeded = true;
            first
        };
        if first {
            self.flush(pending);
            let at = now();
            let previous = self.last_recovery().unwrap_or_else(Js::obj);
            let recovery = session::auto_reseeded_recovery(&previous, Some(&session), at);
            self.run.emit(
                "diagnostic",
                &session::diagnostic(recovery.clone()),
                at,
                true,
            );
            self.run.emit(
                "diagnostic",
                &Js::obj()
                    .with("type", "agent_resume_auto_reseed")
                    .with("agent_id", "claude")
                    .with("reason", "resume_failed")
                    .with("previous_session_id", session.as_str())
                    .with("stale_session_cleared", true)
                    .with("nativeSessionRecovery", recovery),
                now(),
                true,
            );
            self.tear_down();
            return Some(Reseed::Again);
        }
        self.send(
            pending,
            "error",
            &failure::sse_error_payload(
                "AGENT_EXECUTION_FAILED",
                "The previous session could not be resumed (it may have expired). Resend your message to continue with a fresh session.",
                &Js::obj().with("retryable", true),
            ),
        );
        Some(Reseed::Fail(
            Close::new("failed", code, signal)
                .direct()
                .without_sidecars(),
        ))
    }

    /// The latest recovery record this run published (`run.nativeSessionRecovery`).
    fn last_recovery(&self) -> Option<Js> {
        let inner = self.run.lock();
        inner.frames.iter().rev().find_map(|f| {
            if f.event != "diagnostic" {
                return None;
            }
            let data = Js::parse(&f.data)?;
            (data.get("type").and_then(Js::as_str) == Some("native_session_recovery"))
                .then(|| data.get("nativeSessionRecovery").cloned())
                .flatten()
        })
    }

    /// OD-B18: the auth and empty-output checks of the close handler (17188-17303).
    fn auth_or_empty(
        &self,
        pending: &mut Pending,
        seen: &Seen,
        canceled: bool,
        code: Option<f64>,
        signal: Option<&str>,
    ) -> Option<Close> {
        if canceled {
            return None;
        }
        let tails = format!("{}\n{}", seen.stderr_tail, seen.stdout_tail);
        let auth = failure::classify_agent_auth_failure("claude", &tails);
        let missing = auth
            .as_ref()
            .is_some_and(|a| a.get("status").and_then(Js::as_str) == Some("missing"));
        let message = |fallback: &str| {
            auth.as_ref()
                .and_then(|a| a.get("message"))
                .and_then(Js::as_str)
                .map_or_else(|| fallback.to_owned(), str::to_owned)
        };
        let signal = signal.map(str::to_owned);
        let auth_error = |pending: &mut Pending, text: String| {
            self.send(
                pending,
                "error",
                &failure::sse_error_payload(
                    "AGENT_AUTH_REQUIRED",
                    &text,
                    &Js::obj().with("retryable", true),
                ),
            );
        };
        if code != Some(0.0) {
            if missing {
                auth_error(pending, message(failure::CURSOR_AUTH_GUIDANCE));
                return Some(Close::new("failed", code.or(Some(1.0)), signal).without_sidecars());
            }
            return None;
        }
        if seen.stdout_seen {
            if missing {
                auth_error(
                    pending,
                    message(
                        "Claude Code authentication required. Please re-authenticate and retry.",
                    ),
                );
                return Some(Close::new("failed", Some(0.0), signal).without_sidecars());
            }
            return None;
        }
        if auth.is_some() {
            auth_error(
                pending,
                message("Claude Code authentication expired. Please re-authenticate and retry."),
            );
            return Some(
                Close::new("failed", Some(0.0), signal)
                    .rpc("empty_output")
                    .without_sidecars(),
            );
        }
        let empty = failure::sse_error_payload(
            "AGENT_EXECUTION_FAILED",
            "Claude Code returned an empty response. This may indicate an expired session — try re-authenticating the agent.",
            &Js::obj().with("retryable", true),
        );
        Some(
            Close::new("failed", Some(0.0), signal)
                .rpc("empty_output")
                .empty_reply(empty)
                .without_sidecars(),
        )
    }

    /// OD-B18: the error of a failed close (17343-17412): the claude CLI's own diagnosis, the
    /// service classifier, or the agent's stderr (or stdout) as it is; nothing when both are empty.
    fn close_error(
        &self,
        pending: &mut Pending,
        seen: &Seen,
        code: Option<f64>,
        signal: Option<&str>,
        cwd: &str,
    ) {
        let tails = format!("{}\n{}", seen.stderr_tail, seen.stdout_tail);
        let diagnostic = failure::diagnose_claude_cli_failure(&self.diagnosis_input(
            code,
            signal,
            &seen.stderr_tail,
            &seen.stdout_tail,
            cwd,
        ));
        let service = failure::classify_agent_service_failure(&tails);
        let either = if seen.stderr_tail.is_empty() {
            seen.stdout_tail.as_str()
        } else {
            seen.stderr_tail.as_str()
        };
        let payload = if let Some(diagnostic) = diagnostic {
            let code = diagnostic
                .get("code")
                .and_then(Js::as_str)
                .map(str::to_owned)
                .or(service.map(str::to_owned))
                .unwrap_or_else(|| "AGENT_EXECUTION_FAILED".to_owned());
            let message = diagnostic
                .get("message")
                .and_then(Js::as_str)
                .unwrap_or_default();
            let mut init = Js::obj();
            if let Some(retryable) = diagnostic.get("retryable") {
                init.set("retryable", retryable.clone());
            }
            init.set(
                "details",
                Js::obj().with(
                    "detail",
                    diagnostic.get("detail").cloned().unwrap_or(Js::Null),
                ),
            );
            failure::sse_error_payload(&code, message, &init)
        } else if let Some(service) = service {
            let detail = ledger::js_trim(either);
            let detail = if detail.is_empty() {
                "The model service returned an error."
            } else {
                detail
            };
            failure::sse_error_payload(service, detail, &Js::obj().with("retryable", true))
        } else {
            let rewritten = failure::rewrite_known_agent_stream_error(
                "claude",
                ledger::js_trim(either),
                &tails,
            );
            if rewritten == "Agent stream error" {
                return;
            }
            failure::with_acp_handshake_failure_guidance(
                &failure::sse_error_payload(
                    "AGENT_EXECUTION_FAILED",
                    &rewritten,
                    &Js::obj().with("retryable", true),
                ),
                Some("Claude Code"),
            )
        };
        self.send(pending, "error", &payload);
    }

    /// OD-B18: a claude stream `error` frame (server.ts 16343-16408).
    fn stream_error(&self, pending: &mut Pending, seen: &mut Seen, ev: &Js) {
        let message = ev
            .get("message")
            .and_then(Js::as_str)
            .filter(|m| !m.is_empty())
            .unwrap_or("Claude Code stream error")
            .to_owned();
        let code = ev.get("code").and_then(Js::as_str).unwrap_or_default();
        let failure_text =
            [message.as_str(), code, &seen.stdout_tail, &seen.stderr_tail].join("\n");
        let structured =
            matches!(ev.get("terminal"), Some(Js::Bool(true))) && code == "AGENT_PROMPT_TOO_LARGE";
        let cwd = self
            .projects
            .folder(&self.ask.project)
            .to_string_lossy()
            .into_owned();
        let (diagnostic, service) = if structured {
            (None, None)
        } else {
            (
                failure::diagnose_claude_cli_failure(&self.diagnosis_input(
                    Some(1.0),
                    None,
                    &seen.stderr_tail,
                    &failure_text,
                    &cwd,
                )),
                failure::classify_agent_service_failure(&failure_text),
            )
        };
        let shown = if structured {
            message.clone()
        } else {
            diagnostic
                .as_ref()
                .and_then(|d| d.get("message"))
                .and_then(Js::as_str)
                .map_or_else(
                    || failure::rewrite_known_agent_stream_error("claude", &message, &failure_text),
                    str::to_owned,
                )
        };
        seen.stream_error = Some(shown.clone());
        let error_code = if structured {
            "AGENT_PROMPT_TOO_LARGE".to_owned()
        } else {
            diagnostic
                .as_ref()
                .and_then(|d| d.get("code"))
                .and_then(Js::as_str)
                .map(str::to_owned)
                .or_else(|| service.map(str::to_owned))
                .unwrap_or_else(|| "AGENT_EXECUTION_FAILED".to_owned())
        };
        let retryable = if structured {
            Js::Bool(false)
        } else {
            diagnostic
                .as_ref()
                .and_then(|d| d.get("retryable"))
                .filter(|r| !matches!(r, Js::Null))
                .cloned()
                .unwrap_or({
                    Js::Bool(matches!(
                        service,
                        Some("AGENT_AUTH_REQUIRED" | "RATE_LIMITED")
                    ))
                })
        };
        let mut init = Js::obj().with("retryable", retryable);
        if let Some(d) = &diagnostic {
            init.set(
                "details",
                Js::obj().with("detail", d.get("detail").cloned().unwrap_or(Js::Null)),
            );
        }
        let payload = failure::with_acp_handshake_failure_guidance(
            &failure::sse_error_payload(&error_code, &shown, &init),
            Some("Claude Code"),
        );
        self.send(pending, "error", &payload);
    }

    /// `diagnoseClaudeCliFailure`'s input: the exit, the tails, the agent's environment and binary.
    fn diagnosis_input(
        &self,
        code: Option<f64>,
        signal: Option<&str>,
        stderr: &str,
        stdout: &str,
        cwd: &str,
    ) -> Js {
        let mut env = Js::obj();
        for (k, v) in std::env::vars() {
            if !k.eq_ignore_ascii_case("OD_API_TOKEN") {
                env.set(&k, Js::Str(v));
            }
        }
        for (k, v) in self.env(Path::new(cwd)) {
            env.set(&k, Js::Str(v));
        }
        Js::obj()
            .with("agentId", "claude")
            .with("exitCode", code.map_or(Js::Null, Js::Num))
            .with("signal", signal.map_or(Js::Null, Js::from))
            .with("stderrTail", stderr)
            .with("stdoutTail", stdout)
            .with("env", env)
            .with("resolvedBin", self.bin.to_string_lossy().into_owned())
    }

    /// OD-B18: one stderr chunk: kept for the failure text and sent (`emitVisibleAgentStderr`).
    fn stderr_chunk(&self, pending: &mut Pending, seen: &mut Seen, text: &str) {
        push_tail(&mut seen.stderr_tail, text, 2000);
        {
            let mut inner = self.run.lock();
            push_tail(&mut inner.stderr_window, text, 32 * 1024);
        }
        if self.send(pending, "stderr", &Js::obj().with("chunk", text)) {
            self.flush(pending);
        }
    }

    /// OD-B18: `failForInactivity` (server.ts 14845-14937): the stall error, and the trigger.
    fn stall(&self, pending: &mut Pending, seen: &Seen, timeout_ms: u64) {
        #[allow(clippy::cast_precision_loss)] // A timeout far below 2^53 ms.
        let seconds = js_round(timeout_ms as f64 / 1000.0);
        let message = format!(
            "Agent stalled without emitting any new output for {}s. The model or CLI likely hung while generating. Phase details: spawned agent claude; stdout arrived: {}; last agent event: {}; largest tool result observed: {} chars. Retry the turn, pick a different model, or start a new conversation if the prior context is very large.",
            super::js::number(seconds),
            if seen.stdout_seen { "yes" } else { "no" },
            seen.phase,
            seen.tool_result_chars,
        );
        self.run.lock().record.terminal_trigger = Some("inactivity_watchdog".into());
        self.send(
            pending,
            "error",
            &failure::sse_error_payload(
                "AGENT_EXECUTION_FAILED",
                &message,
                &Js::obj().with("retryable", true),
            ),
        );
    }

    /// OD-B18: `tearDownAttemptForRetry`: the attempt's process group is stopped and the run
    /// goes back to `queued` with the attempt's verdict cleared.
    fn tear_down(&self) {
        let group = {
            let mut inner = self.run.lock();
            inner.record.status = "queued".into();
            inner.record.updated_at = now();
            inner.record.exit_code = None;
            inner.record.signal = None;
            inner.record.error = None;
            inner.record.error_code = None;
            inner.record.terminal_trigger = None;
            inner.child_group.take()
        };
        if let Some(group) = group {
            signal_group(group, "TERM");
        }
    }

    /// OD-B18: `finishWithRetryDecision`: the close diagnostic, the failure classification, a
    /// same-run retry or the end of the run.
    async fn decide(
        &self,
        pending: &mut Pending,
        seen: &mut Seen,
        turn: &Turn,
        close: Close,
        work: &EndWork,
        reply: Option<od_next_run::Reply>,
    ) -> Step {
        let canceled = self.run.lock().cancel_requested;
        if close.direct {
            self.flush(pending);
            let next = if self.on_od_next() {
                let next = self.settle_task(close.status, work, seen, reply.as_ref(), pending);
                if reply.is_none() {
                    self.release_reply(pending, seen);
                }
                next
            } else {
                None
            };
            self.conclude(pending, seen, close.status, close.code, close.signal, work)
                .await;
            return Step::Done(next.map(Box::new));
        }
        if let Some(empty) = &close.empty_reply {
            let mut inner = self.run.lock();
            let error = empty.get("error");
            if let Some(m) = error.and_then(|e| e.get("message")).and_then(Js::as_str) {
                inner.record.error = Some(m.to_owned());
            }
            if let Some(c) = error.and_then(|e| e.get("code")).and_then(Js::as_str) {
                inner.record.error_code = Some(c.to_owned());
            }
        }
        self.flush(pending);
        let (code, signal) = (close.code, close.signal.clone());
        let rpc = close.rpc.map_or_else(
            || {
                if canceled || close.status == "canceled" {
                    "cancel_requested"
                } else if signal.is_some() {
                    "signal"
                } else {
                    match code {
                        Some(0.0) => "exit_0",
                        Some(_) => "exit_nonzero",
                        None => "unknown",
                    }
                }
                .to_owned()
            },
            str::to_owned,
        );
        let mut runtime_close = Js::obj()
            .with("type", "runtime_close")
            .with("rpc_close_reason", rpc)
            .with("status", close.status);
        if let Some(c) = code {
            runtime_close.set("exit_code", Js::Num(c));
        }
        if let Some(s) = &signal {
            runtime_close.set("signal", Js::from(s.as_str()));
        }
        let (failure, error_code, decision) =
            self.classify(close.status, code, signal.as_deref(), Some(&runtime_close));
        // OD-B19 (card 2b): `decidePostToolResumeRecovery` before the same-run retry.
        let post_tool = self.post_tool_decision(close.status, failure.as_ref(), canceled, turn);
        let retry = post_tool.is_some() || decision.get("shouldRetry").is_some_and(Js::truthy);
        // A transient empty reply that is not retried ends normally (P0-24 Q6).
        let mut status = close.status;
        if close.empty_reply.is_some() && !retry {
            status = "succeeded";
        }
        let mut next = None;
        if !retry && self.on_od_next() {
            next = self.settle_task(status, work, seen, reply.as_ref(), pending);
            if reply.is_none() {
                self.release_reply(pending, seen);
            }
        }
        self.run.emit("diagnostic", &runtime_close, now(), true);
        if let Some(post) = &post_tool {
            return self.continue_session(pending, seen, turn, &close, post, failure, error_code);
        }
        if retry {
            let index = decision
                .get("retryAttemptIndex")
                .and_then(Js::as_f64)
                .unwrap_or(1.0);
            {
                let mut inner = self.run.lock();
                if inner.attempts.count <= 0.0 {
                    inner.attempts.origin_failure.clone_from(&failure);
                    inner.attempts.origin_error_code.clone_from(&error_code);
                }
                inner.attempts.count = index;
                inner.attempts.max_attempts = decision.get("retryMaxAttempts").cloned();
                inner.attempts.strategy = decision.get("retryStrategy").cloned();
                inner.record.retry_attempt_count = Some(index);
            }
            if let Some(empty) = &close.empty_reply {
                self.send(pending, "error", empty);
                self.flush(pending);
            }
            let data = self
                .analytics_base(&decision, failure.as_ref(), error_code.as_deref())
                .with(
                    "retry_reason",
                    decision.get("retryReason").cloned().unwrap_or(Js::Null),
                )
                .with(
                    "retry_delay_ms",
                    decision.get("retryDelayMs").cloned().unwrap_or(Js::Null),
                );
            self.run.emit("run_retry_attempted", &data, now(), true);
            self.tear_down();
            #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)] // A delay in ms.
            let delay = decision
                .get("retryDelayMs")
                .and_then(Js::as_f64)
                .unwrap_or(0.0)
                .max(0.0) as u64;
            return Step::Again(delay);
        }
        let (failure, error_code, decision) = if status == close.status {
            (failure, error_code, decision)
        } else {
            {
                let mut inner = self.run.lock();
                inner.record.error = None;
                inner.record.error_code = None;
            }
            let empty = close.empty_reply.as_ref().and_then(|e| e.get("error"));
            self.send(
                pending,
                "agent",
                &Js::obj()
                    .with("type", "diagnostic")
                    .with("name", "empty_reply_ended_normally")
                    .with("source", "daemon-run-finalize")
                    .with(
                        "code",
                        empty
                            .and_then(|e| e.get("code"))
                            .cloned()
                            .unwrap_or(Js::Null),
                    )
                    .with(
                        "message",
                        empty
                            .and_then(|e| e.get("message"))
                            .cloned()
                            .unwrap_or(Js::Null),
                    ),
            );
            self.flush(pending);
            self.classify(status, code, signal.as_deref(), None)
        };
        let failed = status == "failed";
        let effects = self.run.lock().ledger.side_effects();
        let committed =
            effects.tool_call_seen || effects.artifact_write_seen || effects.live_artifact_seen;
        let resumable = failed
            && committed
            && !turn.session.is_empty()
            && failure.as_ref().is_some_and(failure::is_resumable_failure);
        let field = |key: &str| {
            failure
                .as_ref()
                .filter(|_| failed)
                .and_then(|f| f.get(key))
                .and_then(Js::as_str)
                .map(str::to_owned)
        };
        let (category, detail, action) = (
            field("failure_category"),
            field("failure_detail"),
            field("user_action"),
        );
        let retryable = failure
            .as_ref()
            .filter(|_| failed)
            .and_then(|f| f.get("retryable"))
            .and_then(|r| match r {
                Js::Bool(b) => Some(*b),
                _ => None,
            });
        {
            let mut inner = self.run.lock();
            inner.record.resumable = resumable;
            inner.record.failure_category.clone_from(&category);
            inner.record.failure_detail.clone_from(&detail);
            inner.record.failure_action.clone_from(&action);
            inner.record.retryable = retryable;
        }
        if failed && (category.is_some() || detail.is_some()) {
            let (error, code_now) = {
                let inner = self.run.lock();
                (inner.record.error.clone(), inner.record.error_code.clone())
            };
            if let Ok(mut db) = self.projects.chat() {
                let _ = persist::failure_classification(
                    &mut db,
                    &self.ask.assistant_message,
                    &persist::Classification {
                        category: category.as_deref(),
                        detail: detail.as_deref(),
                        action: action.as_deref(),
                        retryable,
                        error_code: code_now.as_deref(),
                        error: error.as_deref(),
                    },
                );
            }
        }
        if resumable {
            self.save_session(seen, turn);
            self.send(
                pending,
                "diagnostic",
                &session::diagnostic(session::captured_recovery(
                    &turn.session,
                    turn.resumed,
                    now(),
                )),
            );
            self.flush(pending);
        }
        self.finalize_retry_telemetry(status, &decision, failure.as_ref(), error_code.as_deref());
        self.conclude(pending, seen, status, code, signal, work)
            .await;
        Step::Done(next.map(Box::new))
    }

    /// OD-B19 (card 2b): `decidePostToolResumeRecovery` for this attempt (server.ts 13893-13902): claude
    /// resumes a session by id, and every attempt here drives one. `None` unless it continues.
    fn post_tool_decision(
        &self,
        status: &str,
        failure: Option<&Js>,
        canceled: bool,
        turn: &Turn,
    ) -> Option<Js> {
        let (continues, total, effects) = {
            let inner = self.run.lock();
            (
                inner.attempts.native_continues,
                inner.attempts.count,
                inner.ledger.side_effects(),
            )
        };
        let mut side = effects.to_js();
        side.set("cancelRequested", Js::Bool(canceled));
        failure::decide_post_tool_resume(
            &Js::obj()
                .with("result", failure::run_result_from_status(status))
                .with("failure", failure.cloned().unwrap_or(Js::Null))
                .with("continuationAttemptCount", continues)
                .with("totalRetryAttemptCount", total)
                .with("sideEffects", side)
                .with("supportsNativeSessionContinue", true)
                .with("hasVerifiedAmrContinuation", false)
                .with("hasNativeSession", !turn.session.is_empty()),
            random_unit(),
        )
        .filter(|d| d.get("shouldRetry").is_some_and(Js::truthy))
    }

    /// OD-B19 (card 2b): the post-tool native-session continue (server.ts 13903-13958): the retry
    /// state, the session row the next attempt resumes, its recovery record, the retry frame, then the
    /// same run again with the continuation prompt and no backoff.
    #[allow(clippy::too_many_arguments)] // The decision's inputs, as `decide` holds them.
    fn continue_session(
        &self,
        pending: &mut Pending,
        seen: &Seen,
        turn: &Turn,
        close: &Close,
        post: &Js,
        failure: Option<Js>,
        error_code: Option<String>,
    ) -> Step {
        let index = post
            .get("retryAttemptIndex")
            .and_then(Js::as_f64)
            .unwrap_or(1.0);
        {
            let mut inner = self.run.lock();
            inner.attempts.origin_failure.clone_from(&failure);
            inner.attempts.origin_error_code.clone_from(&error_code);
            inner.attempts.count = index;
            inner.attempts.native_continues += 1.0;
            inner.attempts.max_attempts = post.get("retryMaxAttempts").cloned();
            inner.attempts.strategy = post.get("retryStrategy").cloned();
            inner.record.retry_attempt_count = Some(index);
        }
        self.save_session(seen, turn);
        self.send(
            pending,
            "diagnostic",
            &session::diagnostic(session::captured_recovery(
                &turn.session,
                turn.resumed,
                now(),
            )),
        );
        if let Some(empty) = &close.empty_reply {
            self.send(pending, "error", empty);
        }
        self.flush(pending);
        let data = self
            .analytics_base(post, failure.as_ref(), error_code.as_deref())
            .with(
                "retry_reason",
                post.get("retryReason").cloned().unwrap_or(Js::Null),
            )
            .with(
                "retry_delay_ms",
                post.get("retryDelayMs").cloned().unwrap_or(Js::Null),
            );
        self.run.emit("run_retry_attempted", &data, now(), true);
        self.run.lock().attempts.continue_pending = Some(super::live::ContinuePending {
            session: turn.session.clone(),
            stable_hash: turn.stable_hash.clone(),
            sections: turn.sections.clone(),
            input_tokens: Self::session_tokens(seen),
        });
        self.tear_down();
        Step::Again(0)
    }

    /// `classifyRunFailure` and `decideSafeRunRetry` over the run's events (with the close
    /// diagnostic about to be sent, which the classifier reads).
    fn classify(
        &self,
        status: &str,
        code: Option<f64>,
        signal: Option<&str>,
        runtime_close: Option<&Js>,
    ) -> (Option<Js>, Option<String>, Js) {
        let (record, mut events, effects, admission, attempts) = {
            let inner = self.run.lock();
            #[allow(clippy::cast_precision_loss)] // Event numbers stay far below 2^53.
            let events: Vec<Js> = inner
                .frames
                .iter()
                .map(|f| {
                    Js::obj()
                        .with("id", f.id as f64)
                        .with("event", f.event.as_str())
                        .with("data", Js::parse(&f.data).unwrap_or(Js::Null))
                        .with("timestamp", f.timestamp)
                })
                .collect();
            (
                inner.record.clone(),
                events,
                inner.ledger.side_effects(),
                inner.ledger.admission,
                inner.attempts.count,
            )
        };
        if let Some(close) = runtime_close {
            let id = events
                .last()
                .and_then(|e| e.get("id"))
                .and_then(Js::as_f64)
                .unwrap_or(0.0)
                + 1.0;
            events.push(
                Js::obj()
                    .with("id", id)
                    .with("event", "diagnostic")
                    .with("data", close.clone())
                    .with("timestamp", now()),
            );
        }
        let opt = |v: &Option<String>| v.as_deref().map_or(Js::Null, Js::from);
        let status_js = Js::obj()
            .with("status", status)
            .with("error", opt(&record.error))
            .with("errorCode", opt(&record.error_code))
            .with("exitCode", code.map_or(Js::Null, Js::Num))
            .with("signal", signal.map_or(Js::Null, Js::from));
        let result = failure::run_result_from_status(status);
        let error_code = failure::derive_run_error_code(&status_js);
        let mut input = Js::obj().with("result", result).with("status", status_js);
        if let Some(c) = &error_code {
            input.set("errorCode", Js::from(c.as_str()));
        }
        let input = input
            .with("agentId", "claude")
            .with("cancelOrigin", opt(&record.cancel_origin))
            .with("terminalTrigger", opt(&record.terminal_trigger))
            .with("events", Js::Arr(events))
            .with("admissionEvidence", admission.to_js());
        let failure = failure::classify_run_failure(&input);
        let decision = failure::decide_safe_run_retry(
            &Js::obj()
                .with("result", result)
                .with("failure", failure.clone().unwrap_or(Js::Null))
                .with("attemptCount", attempts)
                .with("sideEffects", effects.to_js()),
            random_unit(),
        );
        (failure, error_code, decision)
    }

    /// `retryAnalyticsBase` for this run (a plain project: never a design-system run).
    fn analytics_base(&self, decision: &Js, failure: Option<&Js>, error_code: Option<&str>) -> Js {
        let run_id = self.run.lock().record.id.clone();
        let model = self
            .ask
            .model
            .as_deref()
            .map(ledger::js_trim)
            .filter(|m| !m.is_empty())
            .unwrap_or("default")
            .to_owned();
        let mut input = Js::obj()
            .with("runProjectKind", Js::Null)
            .with("designSystemId", Js::Null)
            .with("projectId", self.ask.project.as_str())
            .with("conversationId", self.ask.conversation.as_str())
            .with(
                "run",
                Js::obj()
                    .with("id", run_id.as_str())
                    .with("projectId", self.ask.project.as_str())
                    .with("conversationId", self.ask.conversation.as_str()),
            )
            .with("agentProviderId", "claude_code")
            .with("modelId", model)
            .with("decision", decision.clone());
        if let Some(f) = failure {
            input.set("failure", f.clone());
        }
        if let Some(c) = error_code {
            input.set("errorCode", Js::from(c));
        }
        failure::retry_analytics_base(&input)
    }

    /// `finalizeRetryTelemetry`: `run_retry_finished` once a retry was decided or a failure was not retried.
    fn finalize_retry_telemetry(
        &self,
        status: &str,
        decision: &Js,
        failure: Option<&Js>,
        error_code: Option<&str>,
    ) {
        let (count, max, strategy, origin_failure, origin_code, canceled) = {
            let inner = self.run.lock();
            (
                inner.attempts.count,
                inner.attempts.max_attempts.clone(),
                inner.attempts.strategy.clone(),
                inner.attempts.origin_failure.clone(),
                inner.attempts.origin_error_code.clone(),
                inner.cancel_requested,
            )
        };
        let result = failure::run_result_from_status(status);
        if count <= 0.0 && result != "failed" {
            return;
        }
        let retry_result = if count > 0.0 {
            match result {
                "success" => "success",
                "failed" => "failed",
                _ => "suppressed",
            }
        } else {
            "suppressed"
        };
        let suppressed = if retry_result == "suppressed" {
            if canceled {
                Some(Js::from("cancel_requested"))
            } else {
                decision
                    .get("retrySuppressedReason")
                    .filter(|r| r.truthy())
                    .cloned()
            }
        } else {
            None
        };
        let mut event_decision = decision.clone();
        if count > 0.0 {
            event_decision.set("retryAttemptIndex", Js::Num(count));
            if let Some(max) = max {
                event_decision.set("retryMaxAttempts", max);
            }
            if let Some(strategy) = strategy {
                event_decision.set("retryStrategy", strategy);
            }
        }
        let success = retry_result == "success";
        let event_failure = if success {
            origin_failure.as_ref().or(failure)
        } else {
            failure
        };
        let event_code = if success {
            origin_code.as_deref().or(error_code)
        } else {
            error_code
        };
        let mut data = self
            .analytics_base(&event_decision, event_failure, event_code)
            .with("retry_result", retry_result);
        if let Some(reason) = suppressed {
            data.set("retry_suppressed_reason", reason);
        }
        self.run.emit("run_retry_finished", &data, now(), true);
    }

    /// `commitFinish`: the record, `state.json`, the message and the `end` event.
    async fn conclude(
        &self,
        pending: &mut Pending,
        seen: &mut Seen,
        status: &str,
        code: Option<f64>,
        signal: Option<String>,
        work: &EndWork,
    ) {
        let canceled = self.run.lock().cancel_requested;
        // OD-B16 (card 4e): legacy runs too, as the daemon does for every filesystem run.
        if status == "succeeded" {
            self.empty_answer(pending, seen);
        }
        self.flush(pending);
        let terminal = now();
        let unfinished = seen.truncated
            || seen.todos.as_ref().is_some_and(|todos| {
                todos.iter().any(|t| {
                    t.is_record() && t.get("status").and_then(Js::as_str) != Some("completed")
                })
            });
        {
            let mut inner = self.run.lock();
            inner.record.status = status.into();
            inner.record.exit_code = code;
            inner.record.signal.clone_from(&signal);
            inner.record.updated_at = terminal;
            inner.record.terminal_at = Some(terminal);
            // OD-B16: `beforeFinish` freezes the syntax repair window at the terminal time.
            if let Some(validation) = inner.record.deliverable_syntax_validation.as_mut()
                && let Some(metrics) = validation.get("metrics").cloned()
            {
                validation.set("metrics", syntax::record_delivery(&metrics, terminal));
            }
            inner.record.ended_with_unfinished_work = unfinished;
            inner.record.artifact_count = work.artifact_count;
            inner.record.artifact_paths.clone_from(&work.artifact_paths);
            inner.record.touched_paths.clone_from(&work.touched_paths);
            if canceled {
                inner.record.cancel_origin = Some("user_stop".into());
            }
        }
        self.run.save();
        if let Ok(mut db) = self.projects.chat() {
            let _ = persist::finalize(&mut db, &self.ask.assistant_message);
        }
        self.run.save();
        let (resumable, category, detail, action, retryable) = {
            let inner = self.run.lock();
            (
                inner.record.resumable,
                inner.record.failure_category.clone(),
                inner.record.failure_detail.clone(),
                inner.record.failure_action.clone(),
                inner.record.retryable,
            )
        };
        let opt = |v: &Option<String>| v.as_deref().map_or(Js::Null, Js::from);
        let end = Js::obj()
            .with("code", code.map_or(Js::Null, Js::Num))
            .with("signal", signal.clone())
            .with("status", status)
            .with("terminalAt", terminal)
            .with("resumable", resumable)
            .with("endedWithUnfinishedWork", unfinished)
            .with("artifactCount", work.artifact_count);
        let end = match &work.artifact_paths {
            Some(paths) => end.with(
                "artifactPaths",
                Js::Arr(paths.iter().map(|p| Js::from(p.as_str())).collect()),
            ),
            None => end,
        };
        let mut end = end
            .with("failureCategory", opt(&category))
            .with("failureDetail", opt(&detail));
        {
            let inner = self.run.lock();
            if let Some(repair) = &inner.record.deliverable_syntax_repair {
                end.set("deliverableSyntaxRepair", repair.clone());
            }
            if let Some(validation) = &inner.record.deliverable_syntax_validation {
                end.set("deliverableSyntaxValidation", validation.clone());
            }
        }
        let end = end
            .with("failureAction", opt(&action))
            .with("retryable", retryable.map_or(Js::Null, Js::Bool));
        let end = self.with_task_end(end, terminal, status);
        // OD-B18: the end saves the record (runs.ts `emit`), so it keeps the ended task.
        self.run.emit("end", &end, terminal, true);
        if self.on_od_next() {
            self.after_end(seen);
        }
        if let Ok(db) = self.projects.chat() {
            let _ = persist::settle(&db, &self.ask.assistant_message, status, now());
            if canceled {
                let _ = db.execute(
                    "UPDATE messages SET cancel_origin = 'user_stop' WHERE id = ?1",
                    [&self.ask.assistant_message],
                );
            }
        }
    }

    /// OD-B18: a stop while the run waits out a retry's backoff: no child, so the run ends
    /// `canceled` with `SIGTERM` (runs.ts 2497-2510), and the message is settled.
    async fn end_queued_cancel(&self) {
        let terminal = now();
        let (artifact_count, artifact_paths) = {
            let mut inner = self.run.lock();
            inner.record.status = "canceled".into();
            inner.record.exit_code = None;
            inner.record.signal = Some("SIGTERM".into());
            inner.record.updated_at = terminal;
            inner.record.terminal_at = Some(terminal);
            inner.record.cancel_origin = Some("user_stop".into());
            (
                inner.record.artifact_count,
                inner.record.artifact_paths.clone(),
            )
        };
        self.run.save();
        if let Ok(mut db) = self.projects.chat() {
            let _ = persist::finalize(&mut db, &self.ask.assistant_message);
        }
        let mut end = Js::obj()
            .with("code", Js::Null)
            .with("signal", "SIGTERM")
            .with("status", "canceled")
            .with("terminalAt", terminal)
            .with("resumable", false)
            .with("endedWithUnfinishedWork", false)
            .with("artifactCount", artifact_count);
        if let Some(paths) = artifact_paths {
            end.set(
                "artifactPaths",
                Js::Arr(paths.iter().map(|p| Js::from(p.as_str())).collect()),
            );
        }
        let end = end
            .with("failureCategory", Js::Null)
            .with("failureDetail", Js::Null)
            .with("failureAction", Js::Null)
            .with("retryable", Js::Null);
        let end = self.with_task_end(end, terminal, "canceled");
        self.run.emit("end", &end, terminal, false);
        if let Ok(db) = self.projects.chat() {
            let _ = persist::settle(&db, &self.ask.assistant_message, "canceled", now());
            let _ = db.execute(
                "UPDATE messages SET cancel_origin = 'user_stop' WHERE id = ?1",
                [&self.ask.assistant_message],
            );
        }
    }
}

/// OD-B18: what an attempt's agent did: its exit, or the watchdog's give-up, or a failed spawn.
struct Outcome {
    code: Option<f64>,
    signal: Option<String>,
    watchdog: bool,
    spawn_failed: bool,
}

/// OD-B18: after an attempt: run it again after a delay (ms), or the run ended.
enum Step {
    Again(u64),
    Done(Option<Box<Job>>),
}

/// OD-B18: what the resume reseed decided.
enum Reseed {
    Again,
    Fail(Close),
}

/// OD-B18: the verdict the close handler hands `finishWithRetryDecision`.
struct Close {
    status: &'static str,
    code: Option<f64>,
    signal: Option<String>,
    /// `markRpcCloseReason`.
    rpc: Option<&'static str>,
    /// An empty reply's error frame, sent only if the attempt is retried.
    empty_reply: Option<Js>,
    /// `finishStrategyAwarePhysicalRun` with no close diagnostic or retry decision.
    direct: bool,
    /// Whether the close reconciles the inferred sidecars (the close handler's main path only).
    sidecars: bool,
}

impl Close {
    fn new(status: &'static str, code: Option<f64>, signal: Option<String>) -> Close {
        Close {
            status,
            code,
            signal,
            rpc: None,
            empty_reply: None,
            direct: false,
            sidecars: true,
        }
    }
    fn rpc(mut self, reason: &'static str) -> Close {
        self.rpc = Some(reason);
        self
    }
    fn empty_reply(mut self, payload: Js) -> Close {
        self.empty_reply = Some(payload);
        self
    }
    fn direct(mut self) -> Close {
        self.direct = true;
        self
    }
    fn without_sidecars(mut self) -> Close {
        self.sidecars = false;
        self
    }
}

/// OD-B18: `resolveChatRunInactivityTimeoutMs` for claude (no def default):
/// `OD_CHAT_RUN_INACTIVITY_TIMEOUT_MS` read as JavaScript's `Number()` reads it (empty is 0, which
/// turns the watchdog off), floored and capped at 24 h; else 600000.
/// OD-B19 (card 3c, card 2b): what a legacy turn's prompt reads besides its request.
#[derive(Default)]
struct Legacy {
    signals: prompt::intent::Signals,
    memory: prompt::memory::Memory,
    mcp: Vec<prompt::mcp::Server>,
    original_request: Option<String>,
    /// OD-B19: the craft references the turn's signals request (a deck: typography).
    craft: Option<prompt::craft::Craft>,
}

/// `userRequestBeforeAssistantMessage` (db.ts 2941-2957): the latest user turn before the stored
/// session's last reply, trimmed; `None` when the anchor is gone or nothing precedes it.
fn user_request_before(
    db: &rusqlite::Connection,
    conversation: &str,
    assistant: &str,
) -> Option<String> {
    let content: Option<String> = db
        .query_row(
            "SELECT content FROM messages WHERE conversation_id = ?1 AND role = 'user' \
               AND position < (SELECT position FROM messages WHERE id = ?2) \
             ORDER BY position DESC LIMIT 1",
            rusqlite::params![conversation, assistant],
            |r| r.get(0),
        )
        .optional()
        .ok()
        .flatten()
        .flatten();
    content
        .map(|c| prompt::js_trim(&c).to_owned())
        .filter(|c| !c.is_empty())
}

/// OD-B19: the late events of a stopped attempt, on its message once the run has ended with it; an
/// attempt the run retried drops them.
async fn keep_late_events(
    run: &Arc<LiveRun>,
    projects: &EngineProjects,
    message: &str,
    attempt: u32,
    late: &[Js],
) {
    if late.is_empty() {
        return;
    }
    let until = tokio::time::Instant::now() + Duration::from_secs(30);
    loop {
        {
            let inner = run.lock();
            if inner.attempts.started != attempt {
                return;
            }
            if inner.ended() {
                break;
            }
        }
        if tokio::time::Instant::now() >= until {
            return;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    if let Ok(mut db) = projects.chat() {
        let _ = persist::append_batch(&db, message, late, now());
        let _ = persist::finalize(&mut db, message);
    }
}

fn inactivity_timeout_ms() -> u64 {
    match env_number("OD_CHAT_RUN_INACTIVITY_TIMEOUT_MS") {
        #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)] // Clamped first.
        Some(v) if v.is_finite() => v.floor().clamp(0.0, 86_400_000.0) as u64,
        _ => 600_000,
    }
}

/// OD-B18: `OD_CHAT_RUN_INACTIVITY_KILL_GRACE_MS` (> 0), else 3000.
fn kill_grace_ms() -> u64 {
    grace_env("OD_CHAT_RUN_INACTIVITY_KILL_GRACE_MS").unwrap_or(3_000)
}

/// A positive finite millisecond setting, as `Number(raw) > 0` reads it.
fn grace_env(name: &str) -> Option<u64> {
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)] // Positive and finite.
    env_number(name)
        .filter(|v| v.is_finite() && *v > 0.0)
        .map(|v| v.min(86_400_000.0) as u64)
}

/// JavaScript's `Number(process.env[name])`: None when unset or not a number, 0 for an empty value.
fn env_number(name: &str) -> Option<f64> {
    js_number(&std::env::var(name).ok()?)
}

/// JavaScript's `Number(text)` for a setting: None when not a number, 0 for an empty text.
fn js_number(raw: &str) -> Option<f64> {
    let t = ledger::js_trim(raw);
    if t.is_empty() {
        return Some(0.0);
    }
    if let Some(hex) = t.strip_prefix("0x").or_else(|| t.strip_prefix("0X")) {
        #[allow(clippy::cast_precision_loss)]
        return u64::from_str_radix(hex, 16).ok().map(|v| v as f64);
    }
    match t {
        "Infinity" | "+Infinity" => Some(f64::INFINITY),
        "-Infinity" => Some(f64::NEG_INFINITY),
        _ if t
            .chars()
            .any(|c| c.is_ascii_alphabetic() && c != 'e' && c != 'E') =>
        {
            None
        }
        _ => t.parse::<f64>().ok(),
    }
}

/// JavaScript's `Math.round`.
fn js_round(v: f64) -> f64 {
    (v + 0.5).floor()
}

/// A number in [0, 1) for the retry jitter (`Math.random`).
fn random_unit() -> f64 {
    let id = projects::new_id().replace('-', "");
    let bits = u64::from_str_radix(id.get(..13).unwrap_or("0"), 16).unwrap_or(0);
    #[allow(clippy::cast_precision_loss)] // 52 bits fit a double.
    let unit = bits as f64 / 4_503_599_627_370_496.0;
    unit
}

/// Keep the last `units` UTF-16 units of `buf + add` (`.slice(-units)`).
fn push_tail(buf: &mut String, add: &str, units: usize) {
    buf.push_str(add);
    let mut count = 0;
    let mut cut = buf.len();
    for (i, c) in buf.char_indices().rev() {
        let n = c.len_utf16();
        if count + n > units {
            break;
        }
        count += n;
        cut = i;
    }
    if cut > 0 {
        buf.drain(..cut);
    }
}

/// The complete UTF-8 text at the start of `bytes`, leaving an unfinished character for the next chunk.
fn take_utf8(bytes: &mut Vec<u8>) -> String {
    let keep = match std::str::from_utf8(bytes) {
        Err(e) if e.error_len().is_none() => bytes.len() - e.valid_up_to(),
        _ => 0,
    };
    let rest = bytes.split_off(bytes.len() - keep);
    let text = String::from_utf8_lossy(bytes).into_owned();
    *bytes = rest;
    text
}

/// `summarizeAgentEventForInactivity`.
fn phase_of(ev: &Js, tool_result_chars: &mut usize) -> String {
    let ty = ev.get("type").and_then(Js::as_str).unwrap_or("unknown");
    let len = |v: Option<&Js>| {
        v.and_then(Js::as_str)
            .map_or(0, |s| s.encode_utf16().count())
    };
    match ty {
        "tool_result" => {
            let n = len(ev.get("content"));
            *tool_result_chars = (*tool_result_chars).max(n);
            format!("tool_result:{n} chars")
        }
        "tool_use" => format!(
            "tool_use:{}",
            ev.get("name")
                .and_then(Js::as_str)
                .filter(|n| !n.is_empty())
                .unwrap_or("unknown")
        ),
        "text_delta" | "thinking_delta" => {
            let n = if ev.get("delta").and_then(Js::as_str).is_some() {
                len(ev.get("delta"))
            } else {
                len(ev.get("text"))
            };
            format!("{ty}:{n} chars")
        }
        "status" => format!(
            "status:{}",
            ev.get("label")
                .and_then(Js::as_str)
                .filter(|l| !l.is_empty())
                .unwrap_or("unknown")
        ),
        other => other.to_owned(),
    }
}

/// `resolveAgentResumeFailurePolicy(...).resumeFailed` for this attempt's tails.
fn resume_refused(seen: &Seen, session: &str) -> bool {
    failure::resolve_agent_resume_failure_policy(
        &Js::obj()
            .with("agentId", "claude")
            .with("stderr", seen.stderr_tail.as_str())
            .with("stdout", seen.stdout_tail.as_str())
            .with("isResuming", true)
            .with("resumeSessionId", session),
    )
    .get("resumeFailed")
    .is_some_and(Js::truthy)
}

fn is_todo_write(name: Option<&str>) -> bool {
    name.is_some_and(|n| {
        let lower = n.to_ascii_lowercase();
        matches!(
            lower.as_str(),
            "todowrite" | "todo_write" | "update_plan" | "write_todos"
        ) || lower.ends_with("__todowrite")
            || lower.ends_with("__todo_write")
    })
}

/// An `error` event's data: the message and the engine's error shape.
fn error_payload(code: &str, message: &str) -> Js {
    Js::obj().with("message", message).with(
        "error",
        Js::obj()
            .with("code", code)
            .with("message", message)
            .with("retryable", false),
    )
}

#[cfg(unix)]
fn signal_name(n: i32) -> String {
    match n {
        1 => "SIGHUP",
        2 => "SIGINT",
        9 => "SIGKILL",
        15 => "SIGTERM",
        _ => return format!("SIG{n}"),
    }
    .to_owned()
}

/// OD-B18: whether a process group still has a member (`kill -0`; the daemon's `processGroupIsAlive`).
fn group_alive(group: i32) -> bool {
    std::process::Command::new("kill")
        .args(["-0", "--", &format!("-{group}")])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|s| s.success())
}

/// OD-B18: polls the group every 25 ms until it is gone or `ms` pass (`waitForProcessGroupExit`).
async fn wait_group_exit(group: i32, ms: f64) -> bool {
    let deadline = tokio::time::Instant::now() + Duration::from_secs_f64(ms.max(0.0) / 1000.0);
    while tokio::time::Instant::now() < deadline {
        if !group_alive(group) {
            return true;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    !group_alive(group)
}

/// OD-B18: `cancelGraceMs`: `OD_CHAT_RUN_CANCEL_GRACE_MS || OD_CHAT_RUN_SHUTDOWN_GRACE_MS` read as a
/// JavaScript number, positive and finite, else 3 s.
fn cancel_grace_ms() -> f64 {
    let raw = std::env::var("OD_CHAT_RUN_CANCEL_GRACE_MS")
        .ok()
        .filter(|v| !v.is_empty())
        .or_else(|| std::env::var("OD_CHAT_RUN_SHUTDOWN_GRACE_MS").ok());
    positive_or(raw.as_deref().and_then(js_number), 3_000.0)
}

/// OD-B18: `forceWaitMs`: `OD_CHAT_RUN_CANCEL_FORCE_WAIT_MS`, positive and finite, else 500 ms.
fn cancel_force_wait_ms() -> f64 {
    positive_or(env_number("OD_CHAT_RUN_CANCEL_FORCE_WAIT_MS"), 500.0)
}

/// `Number.isFinite(raw) && raw > 0 ? raw : fallback`.
fn positive_or(raw: Option<f64>, fallback: f64) -> f64 {
    raw.filter(|v| v.is_finite() && *v > 0.0)
        .unwrap_or(fallback)
}

/// Send a signal to a process group with the system's `kill` (this crate forbids unsafe code).
fn signal_group(group: i32, signal: &str) {
    let _ = std::process::Command::new("kill")
        .args(["-s", signal, "--", &format!("-{group}")])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
}

/// `POST /od/api/runs/{id}/cancel` for a run this server started: stdin closed, SIGTERM to the
/// group, SIGKILL after the cancel grace, then the run's status (OD-B18: the daemon's timings).
pub(crate) async fn cancel(
    State(state): State<AppState>,
    UrlPath(id): UrlPath<String>,
) -> Result<Response, Refusal> {
    let run = state
        .live_runs
        .get(&id)
        .ok_or_else(|| Refusal::not_ported("a run this server did not start"))?;
    let (group, od_next) = {
        let mut inner = run.lock();
        let working = !inner.finished();
        if working {
            inner.cancel_requested = true;
        }
        // Lead review of #155: a finished run keeps its old pid in `child_group`; signalling it could
        // reach another process group that reused the pid, so only a working run is signalled.
        (
            inner.child_group.filter(|_| working),
            working && inner.record.od_next.is_some(),
        )
    };
    // OD-B14: the stop cancels the OD Next task first (`cancelStrategyTaskExecution`), so the end
    // event carries the canceled task.
    if od_next
        && let Ok(projects) = projects::engine_projects(&state)
        && let Ok(mut db) = projects.chat()
    {
        let id = run.lock().record.id.clone();
        let _ = od_next_run::cancel(&mut db, &id, now());
    }
    // OD-B18: the daemon's stop (runs.ts `cancel`, `terminateProcessTree`): stdin closed, SIGTERM to
    // the group, the group's exit awaited for the cancel grace, SIGKILL, the exit awaited for the
    // force wait; a group still alive then is recorded as `termination_failed`.
    *run.stdin.lock().await = None;
    if let Some(group) = group
        && group_alive(group)
    {
        signal_group(group, "TERM");
        if !wait_group_exit(group, cancel_grace_ms()).await {
            signal_group(group, "KILL");
            if !wait_group_exit(group, cancel_force_wait_ms()).await {
                // The agent leads its own group, so its pid is the group's id.
                run.emit(
                    "diagnostic",
                    &Js::obj()
                        .with("type", "termination_failed")
                        .with("reason", "run_cancel")
                        .with("child_pid", f64::from(group))
                        .with("process_group_id", f64::from(group))
                        .with("remaining_pids", Js::Arr(vec![Js::from(f64::from(group))])),
                    now(),
                    true,
                );
            }
        }
    }
    for _ in 0..200 {
        if run.lock().ended() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    // `finishCanceledFromChildState`: an agent seen gone is recorded as observed now.
    {
        let mut inner = run.lock();
        if inner.cancel_requested
            && group.is_some()
            && inner.child_exit_observed_at.is_none()
            && inner.finished()
        {
            inner.child_exit_observed_at = Some(now());
        }
    }
    // OD-B18: the run in the answer is the status a read gives (`statusWithStrategyTask`).
    let mut status = status_of(&run);
    if run.lock().record.od_next.is_some() {
        super::live_task(&state, &run, &mut status)?;
    }
    let body = json!({"ok": true, "run": status});
    Ok((
        [(header::HeaderName::from_static("x-spekin-engine"), "rust")],
        Json(body),
    )
        .into_response())
}

/// OD-B13: `POST /od/api/runs/{id}/steer` for a run this server started: one more stream-json
/// `user` frame onto the agent's open stdin (`classifyRunSteering`, `writeSteeringUserMessage`),
/// the `steering_message` event, then the words kept as a user message.
pub(crate) async fn steer(
    State(state): State<AppState>,
    UrlPath(id): UrlPath<String>,
    body: Bytes,
) -> Result<Response, Refusal> {
    let run = state
        .live_runs
        .get(&id)
        .ok_or_else(|| Refusal::not_ported("a run this server did not start"))?;
    let text = std::str::from_utf8(&body)
        .ok()
        .and_then(Js::parse)
        .and_then(|b| b.get("text").and_then(Js::as_str).map(str::to_owned))
        .unwrap_or_default();
    let text = prompt::js_trim(&text).to_owned();
    if text.is_empty() {
        return Ok(api_error(
            StatusCode::BAD_REQUEST,
            "BAD_REQUEST",
            "text is required and must be a non-empty string",
            None,
        ));
    }
    let closed = |refusal: &str| {
        let message = if refusal == "run_terminal" {
            "run already finished; send the message as a new turn"
        } else {
            "the turn already ended and stopped reading input; send the message as a new turn"
        };
        api_error(
            StatusCode::CONFLICT,
            "RUN_STEERING_CLOSED",
            message,
            Some(Js::obj().with("refusal", refusal)),
        )
    };
    if run.lock().finished() {
        return Ok(closed("run_terminal"));
    }
    {
        let mut stdin = run.stdin.lock().await;
        let Some(input) = stdin.as_mut() else {
            return Ok(closed("stdin_closed"));
        };
        let frame = Js::obj().with("type", "user").with(
            "message",
            Js::obj().with("role", "user").with(
                "content",
                Js::Arr(vec![
                    Js::obj().with("type", "text").with("text", text.as_str()),
                ]),
            ),
        );
        let line = frame.stringify() + "\n";
        if input.write_all(line.as_bytes()).await.is_err() {
            *stdin = None;
            return Ok(closed("stdin_closed"));
        }
    }
    let at = now();
    #[allow(clippy::cast_precision_loss)] // A message's UTF-16 length stays far below 2^53.
    let length = text.encode_utf16().count() as f64;
    run.lock().record.updated_at = at;
    run.emit(
        "steering_message",
        &Js::obj()
            .with("runId", id.as_str())
            .with("length", length)
            .with("at", at),
        at,
        false,
    );
    run.save();
    let message = projects::new_id();
    let (project, conversation) = {
        let inner = run.lock();
        (
            inner.record.project_id.clone(),
            inner.record.conversation_id.clone(),
        )
    };
    if let Ok(projects) = projects::engine_projects(&state)
        && let Ok(mut db) = projects.chat()
    {
        let _ = persist::steer_message(&mut db, &project, &conversation, &message, &text, now);
    }
    // The status is a serde map, as in OD-B8 (its key order is not the daemon's); the answer's own
    // keys are in the daemon's order.
    let status = Js::parse(&status_of(&run).to_string()).unwrap_or(Js::Null);
    let body = Js::obj()
        .with("ok", true)
        .with("delivered", true)
        .with("messageId", message.as_str())
        .with("run", status);
    Ok((
        [
            (header::CONTENT_TYPE, "application/json; charset=utf-8"),
            (header::HeaderName::from_static("x-spekin-engine"), "rust"),
        ],
        body.stringify(),
    )
        .into_response())
}

/// A run this server holds, as OD-B8 builds a status from a run folder.
/// The status of a run this server holds, as the daemon answers for a run in its memory: the body
/// it would read back from disk, plus what only the live run knows (the child's process and
/// process group, and the session recovery the latest diagnostic reported).
pub(crate) fn status_of(run: &LiveRun) -> Value {
    let (state, records, pid, finished, canceled, observed) = {
        let inner = run.lock();
        let state = inner.record.state().to_value();
        let records: Vec<super::journal::Record> = inner.frames.iter().map(record_of).collect();
        (
            state,
            records,
            inner.child_group,
            inner.finished(),
            inner.cancel_requested,
            inner.child_exit_observed_at,
        )
    };
    let mut map = state.as_object().cloned().unwrap_or_default();
    let recovery = records.iter().rev().find_map(|r| {
        (r.event == "diagnostic" && r.data["type"] == json!("native_session_recovery"))
            .then(|| r.data["nativeSessionRecovery"].clone())
    });
    if let Some(recovery) = recovery {
        map.insert("nativeSessionRecovery".into(), recovery);
    }
    let path = run.folder.join("events.jsonl");
    let mut body = super::status::body(&map, &records, &path.to_string_lossy());
    body.insert("childPid".into(), json!(pid));
    body.insert("processGroupId".into(), json!(pid));
    // OD-B18: a run in memory says whether a stop was asked for and when it saw the agent gone.
    body.insert("cancelRequested".into(), json!(canceled));
    body.insert("childExitObservedAt".into(), json!(observed));
    // OD-B13: while the agent works, `statusBody` reads the live child, and the artifact count is
    // only set once the end of the run has diffed the project.
    if !finished {
        body.insert("childExited".into(), json!(pid.is_none()));
        body.remove("artifactCount");
    }
    Value::Object(body)
}

#[allow(clippy::cast_precision_loss)] // Event numbers stay far below 2^53.
fn record_of(frame: &Frame) -> super::journal::Record {
    super::journal::Record {
        id: frame.id as f64,
        event: frame.event.clone(),
        data: serde_json::from_str(&frame.data).unwrap_or(Value::Null),
        raw: Some(frame.data.clone()),
        timestamp: Some(frame.timestamp),
    }
}

fn wire(frame: &Frame) -> String {
    format!(
        "id: {}\nevent: {}\ndata: {}\n\n",
        frame.id, frame.event, frame.data
    )
}

/// `GET /od/api/runs/{id}/events` for a run this server holds: what came after the cursor, then
/// the live events until `end`, with `: keepalive` every 25 s. An ended run replays as OD-B8 does.
pub(crate) fn events(run: &Arc<LiveRun>, headers: &HeaderMap, query: &RawQuery) -> Response {
    let last = headers.get("last-event-id").and_then(|v| v.to_str().ok());
    let cursor = super::stream::cursor(last, query.0.as_deref().unwrap_or_default());
    let (after, rx) = run.follow(cursor);
    let head = [
        (header::CONTENT_TYPE, "text/event-stream"),
        (header::CACHE_CONTROL, "no-cache, no-transform"),
        (header::HeaderName::from_static("x-accel-buffering"), "no"),
    ];
    let Some(rx) = rx else {
        let records: Vec<super::journal::Record> =
            run.lock().frames.iter().map(record_of).collect();
        return (head, super::stream::replay(&records, cursor)).into_response();
    };
    #[allow(clippy::cast_precision_loss)] // Event numbers stay far below 2^53.
    let sent = after.last().map_or(cursor, |f| f.id as f64);
    let first: String = after.iter().map(wire).collect();
    let ended = after.iter().any(|f| f.event == "end");
    let stream = futures_util::stream::unfold(
        (Some(first), rx, ended, sent),
        |(first, mut rx, ended, mut sent)| async move {
            if let Some(first) = first {
                return Some((
                    Ok::<_, std::io::Error>(Bytes::from(first)),
                    (None, rx, ended, sent),
                ));
            }
            if ended {
                return None;
            }
            loop {
                match tokio::time::timeout(Duration::from_secs(25), rx.recv()).await {
                    Err(_) => {
                        return Some((
                            Ok(Bytes::from_static(b": keepalive\n\n")),
                            (None, rx, false, sent),
                        ));
                    }
                    Ok(Ok(frame)) => {
                        #[allow(clippy::cast_precision_loss)]
                        let id = frame.id as f64;
                        if id <= sent {
                            continue;
                        }
                        sent = id;
                        let end = frame.event == "end";
                        return Some((Ok(Bytes::from(wire(&frame))), (None, rx, end, sent)));
                    }
                    Ok(Err(tokio::sync::broadcast::error::RecvError::Lagged(_))) => continue,
                    Ok(Err(_)) => return None,
                }
            }
        },
    );
    (head, Body::from_stream(stream)).into_response()
}

/// OD-B14 (run cards 3d and 3e): what an OD Next run adds to a run this server starts.
impl Job {
    fn run_id(&self) -> String {
        self.run.lock().record.id.clone()
    }

    /// `projectStrategyTask` of this run's task, as the run's own record sees it.
    fn task(&self, db: &rusqlite::Connection) -> Option<Js> {
        let (id, state) = {
            let inner = self.run.lock();
            (inner.record.id.clone(), inner.record.state().to_value())
        };
        let shown = super::strategy::projection(db, &id, state.as_object()?, projects::now())
            .ok()
            .flatten()?;
        Some(od_next_run::task_in_order(&Value::Object(shown)))
    }

    /// The `start` event's `strategyTask`, after the task's display timing records the start
    /// (`onEventEmitted`); the run keeps it (`run.strategyTask`).
    fn with_task(&self, data: Js, phase: Option<od_next_run::Phase>, status: &str) -> Js {
        if !self.on_od_next() {
            return data;
        }
        let Ok(db) = self.projects.chat() else {
            return data;
        };
        if let Some(phase) = phase {
            let _ = od_next_run::lifecycle(&db, &self.run_id(), phase, now(), status, None);
        }
        match self.task(&db) {
            Some(task) => {
                if let Some(od) = self.run.lock().record.od_next.as_mut() {
                    od.strategy_task = task.clone();
                }
                data.with("strategyTask", task)
            }
            None => data,
        }
    }

    /// The `end` event's `strategyTask`, after the display timing records the end. The record
    /// keeps the task as it was settled (the daemon does not save the run again).
    fn with_task_end(&self, data: Js, at: f64, status: &str) -> Js {
        if !self.on_od_next() {
            return data;
        }
        let Ok(db) = self.projects.chat() else {
            return data;
        };
        let _ = od_next_run::lifecycle(
            &db,
            &self.run_id(),
            od_next_run::Phase::End,
            at,
            status,
            None,
        );
        match self.task(&db) {
            Some(task) => {
                // OD-B18: a failed or stopped run's record keeps the ended task (`beforeFinish`
                // reads it back after the task's end); a succeeded run's keeps the one it had.
                if matches!(status, "failed" | "canceled")
                    && let Some(od) = self.run.lock().record.od_next.as_mut()
                {
                    od.strategy_task = task.clone();
                }
                data.with("strategyTask", task)
            }
            None => data,
        }
    }

    /// Before the agent starts (`firePipelineForRun`, device frames): the pipeline frames into the
    /// run journal, the `run_devloop_iterations` rows and the staged `.od-frames` shells.
    fn before_od_next(&self, created: &od_next_create::Created, cwd: &Path) {
        let times: Vec<od_next_create::StageTimes> = created
            .stages
            .iter()
            .map(|_| {
                let t = now();
                od_next_create::StageTimes {
                    row_id: projects::new_id(),
                    started_at: t,
                    ended_at: t,
                    completed_at: t,
                    started_stamp: t,
                    completed_stamp: t,
                }
            })
            .collect();
        if let Ok((frames, rows)) = od_next_create::pipeline(created, &times) {
            if let Ok(mut db) = self.projects.chat() {
                let _ = od_next_create::insert(&mut db, &rows);
            }
            for frame in &frames {
                let event = frame.get("event").and_then(Js::as_str).unwrap_or_default();
                let at = frame
                    .get("timestamp")
                    .and_then(Js::as_f64)
                    .unwrap_or_else(now);
                if let Some(data) = frame.get("data") {
                    self.run.emit(event, data, at, false);
                }
            }
        }
        let _ = od_next_create::stage_shells(cwd, &created.resources);
    }

    /// The bundle the run sends (`initialPromptBundleText`).
    fn bundle(created: &od_next_create::Created) -> String {
        created
            .rows
            .iter()
            .find(|r| r.table == "strategy_task_executions")
            .and_then(|r| r.columns.iter().find(|(k, _)| *k == "prompt_bundle_text"))
            .and_then(|(_, v)| v.as_str())
            .unwrap_or_default()
            .to_owned()
    }

    /// `recordDiscoveryPromptDelivered`, before the run's first agent event.
    /// OD-B15: `injected` says whether the text sent (`sent`) carries the discovery skill (a resumed
    /// delta or a production turn does not); a production run's `source` is
    /// `production_continuation`.
    fn discovery_policy(&self, sent: &str) {
        let frozen = match (&self.od_next, &self.production) {
            (Some(created), _) => Self::bundle(created),
            (None, Some(p)) => p.frozen.clone(),
            (None, None) => return,
        };
        if !frozen.contains("skill_name=\"discovery\"") {
            return;
        }
        let root = self
            .od_root
            .as_deref()
            .map(|r| {
                r.join("plugins/_official/scenarios/od-next-strategy/assets/task-profiles")
                    .to_string_lossy()
                    .into_owned()
            })
            .unwrap_or_default();
        let data = Js::obj()
            .with("type", "skill_discovery_policy")
            .with("skillId", "deliverable-discovery")
            .with("injected", sent.contains("skill_name=\"discovery\""))
            .with("skillRoot", root)
            .with(
                "source",
                if self.production.is_some() {
                    "production_continuation"
                } else {
                    "request"
                },
            );
        self.run.emit("diagnostic", &data, now(), true);
    }

    /// The bundle and its records for this run's done key and tool token.
    fn compose_od_next(
        &self,
        created: &od_next_create::Created,
        key: &str,
    ) -> prompt::od_next::Composed {
        let root = self
            .od_root
            .as_deref()
            .map(|r| r.to_string_lossy().into_owned())
            .unwrap_or_default();
        let input = |tool_token: bool| prompt::od_next::Input {
            od_root: &root,
            locale: self.ask.locale.as_deref(),
            model: self.ask.model.as_deref(),
            user_instructions: &self.ask.user_instructions,
            daemon_url: self.engine_url.as_deref().unwrap_or_default(),
            snapshot_id: &created.minted.snapshot_id,
            done_key: key,
            current_prompt: &self.ask.prompt,
            prior_transcript: self
                .ask
                .od_follow
                .as_ref()
                .map_or("", |f| f.transcript.as_str()),
            tool_token,
            metadata: self.ask.project_metadata.as_ref(),
            memory_body: &created.memory_body,
            craft: created.craft.as_ref(),
            connected_mcp: &created.connected_mcp,
            attachments: &created.attachment_facts,
            request_input_facts: &created.request_input_facts,
        };
        let system_prompt = self.ask.system_prompt.as_deref();
        prompt::od_next::compose_with_system_prompt(&input(self.claims_tool_token), system_prompt)
            .or_else(|_| prompt::od_next::compose_with_system_prompt(&input(true), system_prompt))
            .unwrap_or_else(|_| prompt::od_next::Composed {
                prompt: Self::bundle(created),
                telemetry: Js::Null,
                cache: Js::Null,
                stable_hash: String::new(),
                stable_sections: String::new(),
            })
    }

    /// The side-effect ledger's write paths (`foldEventIntoRunSideEffectLedger`) and the tool
    /// stream's write evidence (`observeToolStream`).
    fn observe_writes(&self, ev: &Js, ty: &str, seen: &mut Seen) {
        match ty {
            "tool_use" => {
                seen.tool_events.push(ev.clone());
                let name = ev.get("name").and_then(Js::as_str).unwrap_or_default();
                if !od_next_run::is_write_tool(name) {
                    return;
                }
                let path = od_next_run::tool_file_path(ev.get("input"));
                let id = ev.get("id").and_then(Js::as_str).filter(|s| !s.is_empty());
                if let (Some(path), Some(id)) = (path, id) {
                    seen.pending_writes.retain(|(k, _)| k != id);
                    seen.pending_writes.push((id.to_owned(), path));
                }
            }
            "artifact" => seen.tool_events.push(ev.clone()),
            "tool_result" => {
                let Some(id) = ev.get("toolUseId").and_then(Js::as_str) else {
                    return;
                };
                let Some(at) = seen.pending_writes.iter().position(|(k, _)| k == id) else {
                    return;
                };
                let (_, path) = seen.pending_writes.remove(at);
                if ev
                    .get("isError")
                    .is_some_and(|e| matches!(e, Js::Bool(true)))
                    || seen.written.contains(&path)
                {
                    return;
                }
                seen.written.push(path);
                if let Ok(db) = self.projects.chat() {
                    let _ = od_next_run::write_evidence(
                        &db,
                        &self.run_id(),
                        seen.written.len() as u64,
                        false,
                        od_next_run::Source::ToolStream,
                    );
                }
            }
            _ => {}
        }
    }

    /// `finishStrategyProtocol`: the reply the filter still holds, sent as one text delta.
    fn release_reply(&self, pending: &mut Pending, seen: &mut Seen) -> Option<od_next_run::Reply> {
        let reply = seen.protocol.take()?.finish();
        if !reply.tail.is_empty() {
            self.send(
                pending,
                "agent",
                &Js::obj()
                    .with("type", "text_delta")
                    .with("delta", reply.tail.as_str()),
            );
        }
        Some(reply)
    }

    /// `strategyWriteEvidence.finish` with the run's artifact outcome.
    fn finish_evidence(&self, work: &EndWork, seen: &Seen) {
        let Ok(db) = self.projects.chat() else {
            return;
        };
        let ledger = seen.written.len() as u64;
        let run = self.run_id();
        let _ = match work.files_written {
            Some((written, unknown)) => od_next_run::write_evidence(
                &db,
                &run,
                written.max(ledger),
                unknown,
                od_next_run::Source::Filesystem,
            ),
            None => od_next_run::write_evidence(
                &db,
                &run,
                ledger,
                true,
                od_next_run::Source::ToolStream,
            ),
        };
    }

    /// The task's verdict at the end of the run, and the task the record keeps.
    fn settle_task(
        &self,
        status: &str,
        work: &EndWork,
        seen: &Seen,
        reply: Option<&od_next_run::Reply>,
        pending: &mut Pending,
    ) -> Option<Job> {
        let Ok(mut db) = self.projects.chat() else {
            return None;
        };
        let mut next = None;
        let run = self.run_id();
        let at = now();
        if status == "succeeded" {
            if let Some((_, pairs)) = &work.deliverable {
                self.run.lock().record.deliverable = pairs.clone();
            }
            let todo_unfinished = seen.todos.as_ref().is_some_and(|todos| {
                todos.iter().any(|t| {
                    t.is_record() && t.get("status").and_then(Js::as_str) != Some("completed")
                })
            });
            let empty = od_next_run::Reply {
                visible_text: String::new(),
                production_ready: false,
                tail: String::new(),
            };
            let evidence = od_next_run::Evidence {
                physical: "succeeded",
                deliverable_valid: work.deliverable.as_ref().is_some_and(|(valid, _)| *valid),
                truncated: seen.truncated,
                todo_unfinished,
            };
            let reply = reply.unwrap_or(&empty);
            // OD-B15 (run card 3f-1): a request turn whose reply carries the production-ready
            // marker hands its task on to a production run this server starts.
            let ready =
                od_next_run::settle(&mut db, &run, reply, &evidence, at, self.od_next.is_some());
            if matches!(ready, Ok(od_next_run::Settled::ProductionReady)) {
                match self.production_job(&mut db, reply, &evidence, at) {
                    Ok(Some(job)) => next = Some(job),
                    Ok(None) => {
                        let _ = od_next_run::settle(&mut db, &run, reply, &evidence, at, false);
                    }
                    Err(message) => {
                        // `OD_NEXT_CONTINUATION_FAILED`: the task ends; no marker reply is left
                        // waiting for a production run nobody starts.
                        self.send(
                            pending,
                            "error",
                            &error_payload("OD_NEXT_CONTINUATION_FAILED", &message)
                                .with("retryable", false),
                        );
                        let _ = od_next_run::reconcile_terminal(&mut db, &run, "failed", at);
                    }
                }
            }
        } else {
            // OD-B18: `beforeFinish` for a failed or stopped run records its write evidence as
            // unknown (no measured outcome on the run) before the task ends.
            let _ = od_next_run::write_evidence(
                &db,
                &run,
                seen.written.len() as u64,
                true,
                od_next_run::Source::Unknown,
            );
            let _ = od_next_run::reconcile_terminal(&mut db, &run, status, at);
        }
        if let Some(task) = self.task(&db)
            && let Some(od) = self.run.lock().record.od_next.as_mut()
        {
            od.strategy_task = task;
        }
        next
    }

    /// OD-B15 (run card 3f-1), `prepareMarkerContinuation`: the production turn and the cold
    /// production bundle, the source turn settled `plan_ready` and the task moved on to the next run
    /// (one transaction), then that run's record and assistant message, registered as live. `None`
    /// when the turn may not continue after all (nothing written).
    fn production_job(
        &self,
        db: &mut rusqlite::Connection,
        reply: &od_next_run::Reply,
        evidence: &od_next_run::Evidence<'_>,
        at: f64,
    ) -> Result<Option<Job>, String> {
        use prompt::od_next_follow as follow;
        let source = self.run_id();
        let Some(task) = od_next_run::task_of_run(db, &source).map_err(|e| e.to_string())? else {
            return Ok(None);
        };
        let index = task.runs;
        let key = done_key();
        let turn = follow::production_turn(&task.task, index, &key, self.ask.locale.as_deref())?;
        let cold = follow::cold_production(&task.bundle, &reply.visible_text, &turn)?;
        let cold_json = follow::final_text_json("bundle", prompt::od_next::bundle_schema(), &cold);
        let next_id = projects::new_id();
        let created = now();
        let identity = prompt::od_next::sha256_hex(&format!("{}:production:{index}", task.task));
        let assistant = format!("odnext_assistant_{}", &identity[..32]);
        let client = format!("odnext_run_{}", &identity[..40]);
        let mut record = self.run.lock().record.clone();
        let snapshot = record
            .od_next
            .as_ref()
            .map(|od| od.snapshot_id.clone())
            .unwrap_or_default();
        #[allow(clippy::cast_precision_loss)] // A run index.
        let fingerprint = prompt::od_next::sha256_hex(
            &Js::obj()
                .with("taskExecutionId", task.task.as_str())
                .with("sourceRunId", source.as_str())
                .with("stage", "production")
                .with("taskRunIndex", index as f64)
                .with("projectId", self.ask.project.as_str())
                .with("conversationId", self.ask.conversation.as_str())
                .with("agentId", "claude")
                .with("snapshotId", snapshot.as_str())
                .stringify(),
        );
        let moved = od_next_run::continue_production(
            db,
            &source,
            reply,
            evidence,
            &od_next_run::NextRun {
                run_id: &next_id,
                final_text: &turn,
                cold_json: &cold_json,
            },
            at,
        )
        .map_err(|e| e.to_string())?;
        if !moved {
            return Ok(None);
        }
        record.id.clone_from(&next_id);
        record.assistant_message_id.clone_from(&assistant);
        record.client_request_id = Some(client.clone()).into();
        record.request_fingerprint.clone_from(&fingerprint);
        record.status = "queued".into();
        record.created_at = created;
        record.updated_at = created;
        record.started_at = None;
        record.terminal_at = None;
        record.exit_code = None;
        record.signal = None;
        record.error = None;
        record.error_code = None;
        record.cancel_origin = None;
        record.ended_with_unfinished_work = false;
        record.user_prompt.clone_from(&turn);
        record.client_type = String::new();
        record.prompt_telemetry = None;
        record.prompt_cache = None;
        record.artifact_count = 0.0;
        record.artifact_paths = None;
        record.deliverable = Vec::new();
        record.touched_paths = None;
        let run = LiveRun::new(self.projects.runs().join(&next_id), record);
        run.save();
        persist::claim_assistant(
            db,
            &self.ask.conversation,
            &assistant,
            &next_id,
            "design",
            created,
            now(),
        )
        .map_err(|e| e.to_string())?;
        self.live_runs.insert(Arc::clone(&run));
        super::restart::mark(&self.projects, &next_id);
        let mut ask = self.ask.clone();
        ask.assistant_message = assistant;
        ask.client_request = Some(client);
        ask.fingerprint = fingerprint;
        ask.message.clone_from(&turn);
        ask.prompt.clone_from(&turn);
        ask.od_follow = None;
        let manifest_sha256 = self
            .od_next
            .as_ref()
            .map(|c| c.manifest_sha256.clone())
            .or_else(|| self.production.as_ref().map(|p| p.manifest_sha256.clone()))
            .map_or_else(|| super::task_inputs::manifest_sha256(db, &task.task), Ok)?;
        Ok(Some(Job {
            run,
            projects: self.projects.clone(),
            ask,
            bin: self.bin.clone(),
            engine_url: self.engine_url.clone(),
            od_root: self.od_root.clone(),
            claims_tool_token: self.claims_tool_token,
            od_next: None,
            production: Some(Box::new(Production {
                source_run: source,
                task_execution_id: task.task,
                manifest_sha256,
                frozen: task.bundle,
                turn,
                cold,
                done_key: key,
            })),
            live_runs: Arc::clone(&self.live_runs),
        }))
    }

    /// Whether this run is on the OD Next path: a request turn or a production run.
    fn on_od_next(&self) -> bool {
        self.od_next.is_some() || self.production.is_some()
    }

    /// OD-B15: the exact final text of an OD Next run and its records. A request turn sends its
    /// bundle, or on a resumed session the delta against the task it follows
    /// (`composeResumedRequest`, kept as `resume_final_text_json`); a production run sends its
    /// production turn on a resumed session, else the cold production bundle.
    fn od_final_text(
        &self,
        key: &str,
        ctx: &session::Context,
    ) -> Option<prompt::od_next::Composed> {
        use prompt::od_next_follow as follow;
        let resume = prompt::Resume {
            stored_hash: ctx.stored_stable_hash.clone(),
        };
        let cache = |hash: &str, base: Js| {
            if ctx.is_resuming {
                prompt::prompt_cache(Some(&resume), hash)
            } else {
                base
            }
        };
        if let Some(created) = &self.od_next {
            let mut od = self.compose_od_next(created, key);
            od.cache = cache(&od.stable_hash, od.cache);
            if ctx.is_resuming
                && let Some(follow_up) = &self.ask.od_follow
                && let Ok(Some(delta)) = follow::resumed_request(&od.prompt, &follow_up.bundle)
            {
                if let Ok(db) = self.projects.chat() {
                    let identity =
                        follow::final_text_json("turn", follow::resume_request_schema(), &delta);
                    let _ = od_next_run::keep_resume_text(&db, &self.run_id(), &identity);
                }
                od.telemetry = prompt::od_next::exact_send(
                    &delta,
                    "turn",
                    follow::resume_request_schema(),
                    "request",
                );
                od.prompt = delta;
            }
            return Some(od);
        }
        let p = self.production.as_ref()?;
        let (text, kind, schema) = if ctx.is_resuming {
            (&p.turn, "turn", follow::request_turn_schema())
        } else {
            (&p.cold, "bundle", prompt::od_next::bundle_schema())
        };
        // OD-B19 (A3): the production run copies the chat body, `systemPrompt` included.
        let (stable_hash, stable_sections) = prompt::od_next::stable_with(
            self.engine_url.as_deref().unwrap_or_default(),
            self.claims_tool_token,
            self.ask.system_prompt.as_deref(),
        );
        let base = Js::obj()
            .with("stablePromptHash", stable_hash.as_str())
            .with("hit", false)
            .with("missReason", "new-session")
            .with("changedSections", Js::Null);
        Some(prompt::od_next::Composed {
            prompt: text.clone(),
            telemetry: prompt::od_next::exact_send(text, kind, schema, "production"),
            cache: cache(&stable_hash, base),
            stable_hash,
            stable_sections,
        })
    }

    /// `filesystem_empty_answer_autofilled`: a succeeded run that showed no text but wrote files.
    /// On an OD Next run the fallback text goes through the finished reply filter, which holds it for
    /// good; a legacy run (OD-B16) shows it (`filesystemEmptyAnswerFallbackText`).
    fn empty_answer(&self, pending: &mut Pending, seen: &Seen) {
        if !od_next_run::js_trim(&seen.visible).is_empty() {
            return;
        }
        let names = od_next_run::written_file_names(seen.tool_events.iter());
        if names.is_empty() {
            return;
        }
        #[allow(clippy::cast_precision_loss)] // A count of files.
        let count = names.len() as f64;
        self.send(
            pending,
            "agent",
            &Js::obj()
                .with("type", "diagnostic")
                .with("name", "filesystem_empty_answer_autofilled")
                .with("source", "daemon-run-finalize")
                .with("fileCount", count)
                .with(
                    "files",
                    Js::Arr(names.iter().take(8).cloned().map(Js::Str).collect()),
                ),
        );
        if !self.on_od_next() {
            self.send(
                pending,
                "agent",
                &Js::obj()
                    .with("type", "text_delta")
                    .with("delta", empty_answer_text(&names)),
            );
        }
    }

    /// Once the run is over: the devloop rows' `tokens_used`.
    fn after_end(&self, seen: &Seen) {
        let total = super::usage::total_tokens(&seen.usage);
        if let (Some(total), Ok(db)) = (total, self.projects.chat()) {
            let _ = od_next_run::devloop_tokens(&db, &self.run_id(), total);
        }
    }
}

#[cfg(test)]
mod spekin_project_tests {
    use super::spekin_project;

    const BOUND: &str = r#"{"kind":"prototype","skipDiscoveryBrief":true,"scenarioBinding":{"schemaVersion":1,"boundAt":1,"provenance":"automatic_default","pluginId":"example-web-prototype","taskProfile":"prototype","snapshotId":"s1"}}"#;

    #[test]
    fn a_project_the_daemon_made_and_bound_still_counts() {
        assert!(spekin_project(Some(BOUND), Some("s1")));
        assert!(!spekin_project(Some(BOUND), Some("other")));
    }

    /// ADR 0010: with no daemon, this server makes the project itself and binds no plugin.
    #[test]
    fn a_project_this_server_made_without_a_binding_counts() {
        let own = r#"{"kind":"prototype","skipDiscoveryBrief":true}"#;
        assert!(spekin_project(Some(own), None));
        // A pinned plugin snapshot without the binding that explains it is not Spekin's own.
        assert!(!spekin_project(Some(own), Some("s1")));
    }

    #[test]
    fn other_metadata_does_not_count() {
        assert!(!spekin_project(Some(r#"{"kind":"deck"}"#), None));
        assert!(!spekin_project(
            Some(r#"{"kind":"prototype","extra":1}"#),
            None
        ));
        assert!(!spekin_project(
            Some(r#"{"skipDiscoveryBrief":true}"#),
            None
        ));
        assert!(!spekin_project(None, None));
    }
}
