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

use super::claude_stream::{ClaudeStream, Options, stamp_tool_timing};
use super::js::Js;
use super::live::{Frame, LiveRun, Record};
use super::persist::{self, Pending, Turns};
use super::prompt;
use crate::AppState;
use crate::projects::{self, EngineProjects, Refusal};

/// Milliseconds since 1970 as JavaScript's `Date.now()`.
#[allow(clippy::cast_precision_loss)] // Milliseconds since 1970 fit a float exactly.
fn now() -> f64 {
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
        "priorTranscript" => matches!(value, Js::Null) || value.as_str() == Some(""),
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
        "skillIds" | "attachments" | "commentAttachments" => empty_list(value),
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
    // OD-B10: what the ported composer does not compose stays the daemon's.
    if prompt::may_signal(&message) || prompt::may_signal(&prompt) {
        return Err(
            "a turn that names a deck, media or a platform (the daemon adds its blocks for those)"
                .into(),
        );
    }
    if prompt::may_be_form_answers(&prompt) {
        return Err("a turn of form answers".into());
    }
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
    })
}

/// The records that must be plain for this server to take the turn.
fn plain_records(projects: &EngineProjects, ask: &Ask) -> Result<(), String> {
    let db = projects
        .chat()
        .map_err(|_| "no engine database".to_owned())?;
    plain_in(&db, ask)
}

/// The engine's records of a plain first turn: a plain project and conversation, no message,
/// submission or agent session yet (OD-B12 reads it for the OD Next create too).
pub(crate) fn plain_in(db: &rusqlite::Connection, ask: &Ask) -> Result<(), String> {
    let fail = |e: rusqlite::Error| format!("the engine database: {e}");
    let project: Option<(i64, i64)> = db
        .query_row(
            "SELECT (skill_id IS NULL AND design_system_id IS NULL AND pending_prompt IS NULL \
               AND metadata_json IS NULL AND custom_instructions IS NULL \
               AND applied_plugin_snapshot_id IS NULL), 1 FROM projects WHERE id = ?1",
            [&ask.project],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(fail)?;
    match project {
        None => return Err("a project the engine does not have".into()),
        Some((0, _)) => {
            return Err("a project with a skill, design system, plugin or metadata".into());
        }
        Some(_) => {}
    }
    let conversation: Option<i64> = db
        .query_row(
            "SELECT (applied_plugin_snapshot_id IS NULL AND COALESCE(session_mode, 'design') = 'design' \
               AND intent_signals_json IS NULL) \
               FROM conversations WHERE id = ?1 AND project_id = ?2",
            [&ask.conversation, &ask.project],
            |r| r.get(0),
        )
        .optional()
        .map_err(fail)?;
    if conversation != Some(1) {
        return Err("a conversation that is not a plain one of this project".into());
    }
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

fn surrogate_escape() -> &'static regex::Regex {
    static PATTERN: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    PATTERN.get_or_init(|| regex::Regex::new(r"\\[uU][dD][89a-fA-F]").expect("pattern"))
}

/// The engine's own settings a plain prompt reads, from its data folder (the parent of `runs`):
/// the user-level custom instructions (`app-config.json`), or why the start is the daemon's:
/// personal memory to inject or extract (`memory/`), or external MCP servers (`mcp-config.json`).
pub(crate) fn engine_settings(runs: &Path) -> Result<String, String> {
    let data = runs.parent().unwrap_or(runs);
    let read = |path: PathBuf| -> Option<Value> {
        serde_json::from_slice(&std::fs::read(path).ok()?).ok()
    };
    let memory = data.join("memory");
    let config = read(memory.join(".config.json")).unwrap_or(Value::Null);
    if config.get("chatExtractionEnabled") == Some(&Value::Bool(true)) {
        return Err("a computer that extracts personal memory from chat".into());
    }
    let has_entries = std::fs::read_dir(&memory).is_ok_and(|dir| {
        dir.flatten().any(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            name.ends_with(".md") && name != "MEMORY.md"
        })
    });
    if has_entries && config.get("enabled") != Some(&Value::Bool(false)) {
        return Err("a computer with personal memory".into());
    }
    let mcp = read(data.join("mcp-config.json"));
    if mcp
        .as_ref()
        .and_then(|m| m.get("servers"))
        .and_then(Value::as_array)
        .is_some_and(|s| !s.is_empty())
    {
        return Err("a computer with external MCP servers".into());
    }
    let instructions = read(data.join("app-config.json"))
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
fn check(state: &AppState, body: &[u8], headers: &HeaderMap) -> Result<(Ask, PathBuf), Refusal> {
    let refuse = |why: String| Refusal::not_ported(&format!("a run start for {why}"));
    if !state.engine_runs_rust {
        return Err(refuse("this server without SPEKIN_ENGINE_RUNS=rust".into()));
    }
    let projects = projects::engine_projects(state)?;
    if !projects.shares_the_engine() {
        return Err(refuse("a server without the engine's records".into()));
    }
    let ask = eligible(body, headers).map_err(refuse)?;
    if state.live_runs.working_in(&ask.conversation) {
        return Err(refuse("a conversation with a working run".into()));
    }
    plain_records(projects, &ask).map_err(refuse)?;
    if state.engine_url.is_none() {
        return Err(refuse(
            "a server not told the engine's address (the prompt names it)".into(),
        ));
    }
    if !state.od_next_rollout_off {
        return Err(refuse(
            "an engine whose OD Next rollout is not off (OD Next runs are not ported: the bundle and the create are, runs/prompt/od_next.rs and runs/od_next_create.rs, the agent start, settlement and follow-up turns are not)".into(),
        ));
    }
    let mut ask = ask;
    ask.user_instructions = engine_settings(&projects.runs()).map_err(refuse)?;
    let bin = state
        .agent_bin
        .clone()
        .or_else(agent_binary)
        .ok_or_else(|| refuse("a computer without the claude CLI".into()))?;
    Ok((ask, bin))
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

/// `nativeSessionRecovery` as the daemon records it for a daemon-chosen claude session.
fn session_recovery(state: &str, session: Option<&str>, at: f64) -> Js {
    let handle = match session {
        Some(id) => Js::obj()
            .with("present", true)
            .with("kind", "opaque-id")
            .with("display", Js::Null)
            .with("sha256", format!("{:x}", Sha256::digest(id.as_bytes())))
            .with("redacted", true),
        None => Js::obj()
            .with("present", false)
            .with("kind", "opaque-id")
            .with("display", Js::Null)
            .with("sha256", Js::Null)
            .with("redacted", false),
    };
    Js::obj().with("type", "native_session_recovery").with(
        "nativeSessionRecovery",
        Js::obj()
            .with("agentId", "claude")
            .with("state", state)
            .with("acquisition", "daemon-specified")
            .with("continuation", "native-resume-by-id")
            .with("handle", handle)
            .with("guardReason", Js::Null)
            .with("fallbackReason", Js::Null)
            .with("updatedAt", at),
    )
}

/// `POST /od/api/runs` for a request this server takes.
pub(crate) async fn start(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Response, Refusal> {
    let (ask, bin) = check(&state, &body, &headers)?;
    let projects = projects::engine_projects(&state)?.clone();
    let id = projects::new_id();
    let created = now();
    let record = Record {
        id: id.clone(),
        project_id: ask.project.clone(),
        conversation_id: ask.conversation.clone(),
        assistant_message_id: ask.assistant_message.clone(),
        client_request_id: ask.client_request.clone().into(),
        request_fingerprint: format!("{:x}", Sha256::digest(&body)),
        strategy_rollout_decision: rollout_decision(&ask.project, &ask.conversation),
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
        ended_with_unfinished_work: false,
        user_prompt: ask.prompt.clone(),
        client_type: ask.client_type.clone(),
        model: ask.model.clone(),
        prompt_telemetry: None,
        prompt_cache: None,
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
    let job = Job {
        run: Arc::clone(&run),
        projects,
        ask,
        bin,
        engine_url: state.engine_url.clone(),
        od_root: state.od_root.clone(),
        claims_tool_token: state.prompt_claims_tool_token,
    };
    let live = Arc::clone(&state.live_runs);
    tokio::spawn(async move {
        job.drive().await;
        live.forget_later(id);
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
}

impl Job {
    /// `send(event, data)`: fold the event into the assistant's turn, then emit it.
    fn send(&self, pending: &mut Pending, event: &str, data: &Js) -> bool {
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
    async fn argv(&self, session: &str) -> Vec<String> {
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
        if let Some(model) = &self.ask.model {
            args.extend(["--model".into(), model.clone()]);
        }
        if let Some(root) = &self.od_root {
            args.push("--add-dir".into());
            for dir in ["skills", "design-systems"] {
                args.push(root.join(dir).to_string_lossy().into_owned());
            }
        }
        args.extend(["--session-id".into(), session.to_owned()]);
        args.extend(["--permission-mode".into(), "bypassPermissions".into()]);
        args
    }

    /// OD-B10: the daemon's legacy prompt for this turn (`prompt::compose`), with the run's done
    /// key, the project's files and folders as the files API lists them, and the engine's address.
    fn compose(&self, cwd: &Path, key: &str) -> prompt::Composed {
        let entries = |list: Result<Vec<Value>, _>| -> Vec<prompt::Entry> {
            list.map(|v| v.iter().map(prompt::Entry::from_value).collect())
                .unwrap_or_default()
        };
        let files = entries(crate::files::disk::list(cwd, None));
        let folders = entries(crate::files::disk::folders(cwd));
        let cwd = cwd.to_string_lossy();
        prompt::compose(&prompt::Input {
            locale: self.ask.locale.as_deref(),
            user_instructions: &self.ask.user_instructions,
            daemon_url: self.engine_url.as_deref().unwrap_or_default(),
            tool_token: self.claims_tool_token,
            done_key: key,
            cwd: Some(&cwd),
            files: &files,
            folders: &folders,
            message: &self.ask.message,
            current_prompt: &self.ask.prompt,
            resume: None,
        })
    }

    async fn drive(self) {
        let cwd = self.projects.folder(&self.ask.project);
        let _ = std::fs::create_dir_all(&cwd);
        let session = projects::new_id();
        let mut pending = Pending::default();
        self.send(
            &mut pending,
            "diagnostic",
            &session_recovery("no_recoverable_session", None, now()),
        );
        let argv = self.argv(&session).await;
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
        self.send(&mut pending, "start", &start);
        let key = done_key();
        self.send(
            &mut pending,
            "agent",
            &Js::obj().with("type", "done_key").with("key", key.as_str()),
        );
        let composed = self.compose(&cwd, &key);
        {
            let mut inner = self.run.lock();
            inner.record.prompt_telemetry = Some(composed.telemetry.clone());
            inner.record.prompt_cache = Some(composed.cache.clone());
        }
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
        let mut seen = Seen::default();
        let outcome = match command.spawn() {
            Ok(child) => {
                self.pump(child, &session, &composed.prompt, &mut pending, &mut seen)
                    .await
            }
            Err(error) => {
                let message = format!("failed to start claude: {error}");
                self.send(
                    &mut pending,
                    "error",
                    &error_payload("AGENT_EXECUTION_FAILED", &message),
                );
                (Some(1.0), None)
            }
        };
        self.finish(&mut pending, &seen, outcome, &session);
    }

    /// The agent's environment additions (`createAgentRuntimeEnv`, `spawnEnvForAgent`).
    fn env(&self, cwd: &Path) -> Vec<(String, String)> {
        let data = self
            .projects
            .runs()
            .parent()
            .map(Path::to_path_buf)
            .unwrap_or_default();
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
        if let Some(url) = &self.engine_url {
            env.push(("OD_DAEMON_URL".into(), url.clone()));
        }
        if let Some(node) = on_path("node") {
            env.push(("OD_NODE_BIN".into(), node.to_string_lossy().into_owned()));
        }
        if let Some(root) = &self.od_root {
            let cli = root.join("apps").join("daemon").join("dist").join("cli.js");
            env.push(("OD_BIN".into(), cli.to_string_lossy().into_owned()));
        }
        if std::env::var_os("CLAUDE_CODE_ENABLE_TODO_TOOLS").is_none() {
            env.push(("CLAUDE_CODE_ENABLE_TODO_TOOLS".into(), "1".into()));
        }
        env
    }

    /// Feed the agent its prompt, read its output until it exits; the exit code and signal.
    async fn pump(
        &self,
        mut child: tokio::process::Child,
        _session: &str,
        prompt: &str,
        pending: &mut Pending,
        seen: &mut Seen,
    ) -> (Option<f64>, Option<String>) {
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
        let mut stdin = child.stdin.take();
        if let Some(input) = stdin.as_mut() {
            let line = frame.stringify() + "\n";
            if input.write_all(line.as_bytes()).await.is_err() {
                stdin = None;
            }
        }
        let mut stdout = child.stdout.take();
        let mut stderr = child.stderr.take();
        let mut parser = ClaudeStream::new(Options {
            suppress_html_artifacts_after_file_write: true,
        });
        let mut out_buf = vec![0_u8; 64 * 1024];
        let mut err_buf = vec![0_u8; 8 * 1024];
        let mut deadline: Option<tokio::time::Instant> = None;
        loop {
            if stdout.is_none() && stderr.is_none() {
                break;
            }
            let timer = deadline;
            tokio::select! {
                read = async { stdout.as_mut().expect("open").read(&mut out_buf).await }, if stdout.is_some() => {
                    match read {
                        Ok(n) if n > 0 => {
                            seen.stdout_bytes += n;
                            let events = parser.feed(&out_buf[..n], now());
                            self.handle(events, pending, seen, &mut stdin, &mut deadline).await;
                        }
                        _ => stdout = None,
                    }
                }
                read = async { stderr.as_mut().expect("open").read(&mut err_buf).await }, if stderr.is_some() => {
                    match read {
                        Ok(n) if n > 0 => {
                            seen.stderr_tail.push_str(&String::from_utf8_lossy(&err_buf[..n]));
                            let keep = seen.stderr_tail.len().saturating_sub(2000);
                            let at = (keep..=seen.stderr_tail.len()).find(|i| seen.stderr_tail.is_char_boundary(*i)).unwrap_or(0);
                            seen.stderr_tail.drain(..at);
                        }
                        _ => stderr = None,
                    }
                }
                () = async { tokio::time::sleep_until(timer.expect("set")).await }, if timer.is_some() => {
                    deadline = None;
                    self.flush(pending);
                }
            }
        }
        let status = child.wait().await.ok();
        let events = parser.flush(now());
        self.handle(events, pending, seen, &mut stdin, &mut deadline)
            .await;
        drop(stdin);
        let code = status.and_then(|s| s.code()).map(f64::from);
        #[cfg(unix)]
        let signal = {
            use std::os::unix::process::ExitStatusExt as _;
            status.and_then(|s| s.signal()).map(signal_name)
        };
        #[cfg(not(unix))]
        let signal = None;
        (code, signal)
    }

    /// The claude callback of `startChatRun` and `emitAgentEvent` for each parsed event.
    async fn handle(
        &self,
        events: Vec<Js>,
        pending: &mut Pending,
        seen: &mut Seen,
        stdin: &mut Option<tokio::process::ChildStdin>,
        deadline: &mut Option<tokio::time::Instant>,
    ) {
        for mut ev in events {
            let ty = ev
                .get("type")
                .and_then(Js::as_str)
                .unwrap_or_default()
                .to_owned();
            if ty == "error" {
                if self.run.lock().cancel_requested || seen.stream_error.is_some() {
                    continue;
                }
                let message = ev
                    .get("message")
                    .and_then(Js::as_str)
                    .filter(|m| !m.is_empty())
                    .unwrap_or("Claude Code stream error")
                    .to_owned();
                seen.stream_error = Some(message.clone());
                self.send(
                    pending,
                    "error",
                    &error_payload("AGENT_EXECUTION_FAILED", &message),
                );
                continue;
            }
            stamp_tool_timing(&mut ev, now());
            if ty == "tool_use" && is_todo_write(ev.get("name")) {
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
                if let Some(mut input) = stdin.take() {
                    let _ = input.shutdown().await;
                }
            }
        }
    }

    /// The child closed: the verdict, the closing diagnostics and `commitFinish`.
    fn finish(
        &self,
        pending: &mut Pending,
        seen: &Seen,
        (code, signal): (Option<f64>, Option<String>),
        session: &str,
    ) {
        let canceled = self.run.lock().cancel_requested;
        let status = if canceled {
            "canceled"
        } else if seen.stream_error.is_none() && code == Some(0.0) {
            "succeeded"
        } else {
            "failed"
        };
        if status == "failed" && seen.stream_error.is_none() {
            let tail = seen.stderr_tail.trim();
            let message = if tail.is_empty() {
                format!(
                    "Agent exited with code {}",
                    code.map_or("null".into(), super::js::number)
                )
            } else {
                tail.to_owned()
            };
            self.send(
                pending,
                "error",
                &error_payload("AGENT_EXECUTION_FAILED", &message),
            );
        }
        if status == "succeeded" {
            self.send(
                pending,
                "diagnostic",
                &session_recovery("captured_not_resumed", Some(session), now()),
            );
        }
        let reason = match (code, &signal) {
            (Some(c), _) => format!("exit_{}", super::js::number(c)),
            (None, Some(s)) => format!("signal_{s}"),
            _ => "exit_unknown".to_owned(),
        };
        let close = Js::obj()
            .with("type", "runtime_close")
            .with("rpc_close_reason", reason)
            .with("status", status)
            .with("exit_code", code.map_or(Js::Null, Js::Num));
        self.send(pending, "diagnostic", &close);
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
            inner.record.ended_with_unfinished_work = unfinished;
            if canceled {
                inner.record.cancel_origin = Some("user_stop".into());
            }
        }
        self.run.save();
        if let Ok(mut db) = self.projects.chat() {
            let _ = persist::finalize(&mut db, &self.ask.assistant_message);
        }
        self.run.save();
        let end = Js::obj()
            .with("code", code.map_or(Js::Null, Js::Num))
            .with("signal", signal.clone())
            .with("status", status)
            .with("terminalAt", terminal)
            .with("resumable", false)
            .with("endedWithUnfinishedWork", unfinished)
            .with("failureCategory", Js::Null)
            .with("failureDetail", Js::Null)
            .with("failureAction", Js::Null)
            .with("retryable", Js::Null);
        self.run.emit("end", &end, terminal, false);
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
}

fn is_todo_write(name: Option<&Js>) -> bool {
    name.and_then(Js::as_str).is_some_and(|n| {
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

/// Send a signal to a process group with the system's `kill` (this crate forbids unsafe code).
fn signal_group(group: i32, signal: &str) {
    let _ = std::process::Command::new("kill")
        .args(["-s", signal, "--", &format!("-{group}")])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
}

/// `POST /od/api/runs/{id}/cancel` for a run this server started: stdin closed, SIGTERM to the
/// group, SIGKILL after 3 s, then the run's status. Not compared with the daemon yet (OD-B9 limits).
pub(crate) async fn cancel(
    State(state): State<AppState>,
    UrlPath(id): UrlPath<String>,
) -> Result<Response, Refusal> {
    let run = state
        .live_runs
        .get(&id)
        .ok_or_else(|| Refusal::not_ported("a run this server did not start"))?;
    let group = {
        let mut inner = run.lock();
        if !inner.finished() {
            inner.cancel_requested = true;
        }
        inner.child_group
    };
    if let Some(group) = group {
        signal_group(group, "TERM");
        for _ in 0..120 {
            if run.lock().finished() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
        if !run.lock().finished() {
            signal_group(group, "KILL");
        }
    }
    for _ in 0..200 {
        if run.lock().finished() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    let body = json!({"ok": true, "run": status_of(&run)});
    Ok((
        [(header::HeaderName::from_static("x-spekin-engine"), "rust")],
        Json(body),
    )
        .into_response())
}

/// A run this server holds, as OD-B8 builds a status from a run folder.
/// The status of a run this server holds, as the daemon answers for a run in its memory: the body
/// it would read back from disk, plus what only the live run knows (the child's process and
/// process group, and the session recovery the latest diagnostic reported).
pub(crate) fn status_of(run: &LiveRun) -> Value {
    let (state, records, pid) = {
        let inner = run.lock();
        let state = inner.record.state().to_value();
        let records: Vec<super::journal::Record> = inner.frames.iter().map(record_of).collect();
        (state, records, inner.child_group)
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
